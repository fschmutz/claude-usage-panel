import ClaudeUsageCore
import CryptoKit
import Foundation

// Named accounts - the I/O half. Mirrors claude-code/accounts.js: the same
// store (one 0600 file per saved login under Application Support), the same
// switch order, the same refresh contract. The pure decisions (who is active,
// token state, auto-switch) live in ClaudeUsageCore/Accounts.swift.
//
// A login is two things: the credentials blob (the "Claude Code-credentials"
// login-Keychain item, or ~/.claude/.credentials.json when that file exists)
// and the `oauthAccount` block of ~/.claude.json. Switching swaps exactly
// those two and nothing else. Claude Code rotates its tokens as it runs, so
// the live login is written back into its own profile BEFORE anything is
// overwritten; an idle profile is refreshed with its refresh token when it is
// needed, and the result goes to OUR store only. The live login is Claude
// Code's to refresh. The token and usage half (refresh under the per-profile
// lock, accessTokenFor, usageFor, the usage cache) is AccountUsage.swift.

struct SwitchResult: Sendable {
    let from: String?
    let to: String
    let changed: Bool
    let running: Int
    let email: String?
}

enum AccountError: LocalizedError {
    case message(String)
    /// A failure the UI has to classify rather than just print: `code` is the
    /// same string the Node store files it under, so `Notices.health` reads a
    /// broken login identically in every port ("refresh_failed",
    /// "login_expired", "no_account").
    case coded(code: String, message: String)

    var errorDescription: String? {
        switch self {
        case .message(let m), .coded(_, let m): return m
        }
    }

    var code: String? {
        if case .coded(let c, _) = self { return c }
        return nil
    }
}

enum AccountStore {
    static let tokenEndpoint = URL(string: "https://platform.claude.com/v1/oauth/token")!
    /// Claude Code's public OAuth client - the same id the CLI refreshes with.
    static let clientId = "9d1c250a-e61b-44d9-88ed-5944d1962f5e"
    /// Claude Code's credentials item for THIS config dir, then (for the
    /// default dir only) the names older releases used. Read tries each; write
    /// updates the one that exists, else creates the first. The same rule as
    /// the Node port (Accounts.keychainServices, pinned by the fixture).
    static var keychainServices: [String] {
        Accounts.keychainServices(env: ProcessInfo.processInfo.environment) { text in
            SHA256.hash(data: Data(text.utf8)).map { String(format: "%02x", $0) }.joined()
        }
    }
    static let usageCacheFile = ".usage-cache.json"
    private static let lastSwitchFile = ".last-switch.json"
    // A switch in progress: {at, from, to}, written before the live login is
    // touched and removed once both halves are installed. While it is there no
    // client snapshots the live login (Accounts.syncBackPlan).
    private static let switchPendingFile = ".switch-pending.json"
    // A rename in progress (the Node port's RENAME_PENDING_FILE).
    private static let renamePendingFile = ".rename-pending.json"

    // MARK: paths

    /// Same root as the usage warehouse, so every client reads one store.
    static var directory: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/claude-usage-panel/accounts")
    }

    private static var configDir: URL {
        if let dir = ProcessInfo.processInfo.environment["CLAUDE_CONFIG_DIR"], !dir.isEmpty {
            return URL(fileURLWithPath: dir)
        }
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".claude")
    }

    static var credentialsURL: URL { configDir.appendingPathComponent(".credentials.json") }

    /// ~/.claude.json follows CLAUDE_CONFIG_DIR when that is set.
    static var claudeConfigURL: URL {
        if let dir = ProcessInfo.processInfo.environment["CLAUDE_CONFIG_DIR"], !dir.isEmpty {
            return URL(fileURLWithPath: dir).appendingPathComponent(".claude.json")
        }
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(
            ".claude.json")
    }

    private static func profileURL(_ name: String) -> URL {
        directory.appendingPathComponent("\(name).json")
    }

    static func nowMs() -> Double { Date().timeIntervalSince1970 * 1000 }

    static func stamp() -> String {
        ISO8601DateFormatter().string(from: Date())
    }

    // MARK: private, atomic files

    /// Atomic, private write - the one both credential stores use
    /// (PrivateFile: tmp created 0600 with O_EXCL under a random name, then
    /// rename(2), so the result is 0600 even over a wider file).
    static func writePrivate(_ data: Data, to url: URL) throws {
        try PrivateFile.write(data, to: url)
    }

    static func readJSON(_ url: URL) -> Any? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONSerialization.jsonObject(with: data)
    }

    private static func pretty(_ obj: Any) throws -> Data {
        var data = try JSONSerialization.data(
            withJSONObject: obj, options: [.prettyPrinted, .sortedKeys])
        data.append(0x0a)
        return data
    }

    // MARK: store

    /// Every valid profile, in code-point name order. Unreadable files skip.
    static func list() -> [AccountProfile] {
        guard let names = try? FileManager.default.contentsOfDirectory(atPath: directory.path)
        else { return [] }
        var out: [AccountProfile] = []
        for file in names where file.hasSuffix(".json") && !file.hasPrefix(".") {
            guard let p = AccountProfile.parse(readJSON(directory.appendingPathComponent(file))),
                "\(p.name).json" == file
            else { continue }
            out.append(p)
        }
        let hidden = Accounts.renameHides(names: out.map(\.name), pending: readPendingRename())
        return Accounts.sortedByName(out.filter { $0.name != hidden })
    }

    static var renamePendingURL: URL { directory.appendingPathComponent(renamePendingFile) }

    static func readPendingRename() -> RenamePending? {
        Accounts.parseRenamePending(readJSON(renamePendingURL))
    }

    /// The `name` inside the file at `name`'s path, whatever it says.
    private static func nameAt(_ name: String) -> String? {
        AccountProfile.parse(readJSON(profileURL(name)))?.name
    }

    /// Finish or undo a rename a crash left behind (Accounts.renameRecovery);
    /// a fresh one is left alone, it may be running in another process.
    static func recoverRename() {
        guard FileManager.default.fileExists(atPath: renamePendingURL.path) else { return }
        let p = readPendingRename()
        let plan = Accounts.renameRecovery(
            pending: p, atFrom: p.flatMap { nameAt($0.from) }, atTo: p.flatMap { nameAt($0.to) },
            nowMs: nowMs())
        if plan.action == .wait { return }
        if let p {
            if plan.removeFrom { try? FileManager.default.removeItem(at: profileURL(p.from)) }
            if plan.moveBack { _ = rename(profileURL(p.to).path, profileURL(p.from).path) }
            if plan.action == .finish { renameCacheEntries(from: p.from, to: p.to) }
        }
        try? FileManager.default.removeItem(at: renamePendingURL)
    }

    static func read(_ name: String) -> AccountProfile? {
        guard Accounts.isValidName(name),
            let p = AccountProfile.parse(readJSON(profileURL(name))), p.name == name
        else { return nil }
        return p
    }

    @discardableResult
    static func write(_ profile: AccountProfile) throws -> AccountProfile {
        try writePrivate(pretty(profile.toJSON()), to: profileURL(profile.name))
        return profile
    }

    static func remove(_ name: String) throws {
        recoverRename()
        guard read(name) != nil else {
            throw AccountError.message("no saved account named \(name)")
        }
        try FileManager.default.removeItem(at: profileURL(name))
    }

    /// Rename saved account `from` to `to` (the Node port's renameProfile), under
    /// `from`'s refresh lock so a refresh cannot write the old file back. The
    /// live login is matched by token and account, never by name, so nothing
    /// in ~/.claude changes. The new file is written before the old one goes;
    /// a change of case renames the file itself, since writing over a
    /// case-insensitive name keeps the old spelling.
    @discardableResult
    static func renameProfile(_ from: String, to: String) async throws -> AccountProfile {
        recoverRename()
        @Sendable func check() throws {
            if let standing = readPendingRename() {
                throw AccountError.message(
                    "a rename of \(standing.from) is in progress - try again in a moment")
            }
            guard
                let refusal = Accounts.renameRefusal(
                    profiles: list(), from: from, to: to, pendingTo: readPendingSwitch()?.to)
            else { return }
            switch refusal.kind {
            case .invalid:
                throw AccountError.message(
                    "invalid name \"\(to)\": letters, digits, . _ - only, up to 32 characters")
            case .missing: throw AccountError.message("no saved account named \(from)")
            case .pending:
                throw AccountError.message(
                    "the switch to \(refusal.profile ?? "?") did not finish - "
                        + "switch to it again, then rename")
            case .taken:
                throw AccountError.message(
                    "\(refusal.profile ?? to) already exists - names ignore case, pick another name"
                )
            }
        }
        try check()
        if from == to, let same = read(from) { return same }
        return try await withRefreshLock(from) {
            try check()  // a switch or a save may have landed while we waited
            guard let profile = read(from) else {
                throw AccountError.message("no saved account named \(from)")
            }
            let caseOnly = Accounts.sameName(from, to)
            // Journaled first: a crash below is finished or undone by recoverRename.
            try writePrivate(
                JSONSerialization.data(
                    withJSONObject: ["at": nowMs(), "from": from, "to": to] as [String: Any]),
                to: renamePendingURL)
            if caseOnly, rename(profileURL(from).path, profileURL(to).path) != 0 {
                let code = errno
                try? FileManager.default.removeItem(at: renamePendingURL)
                throw AccountError.message("could not rename \(from): errno \(code)")
            }
            let renamed: AccountProfile
            do {
                renamed = try write(
                    AccountProfile(
                        name: to, savedAt: profile.savedAt, account: profile.account,
                        credentials: profile.credentials))
            } catch {
                // A file named `to` that still says `from` is listed by no
                // port: put the name back before failing. A put-back that
                // fails keeps the journal for recoverRename.
                if !caseOnly || rename(profileURL(to).path, profileURL(from).path) == 0 {
                    try? FileManager.default.removeItem(at: renamePendingURL)
                }
                throw error
            }
            if !caseOnly { try FileManager.default.removeItem(at: profileURL(from)) }
            renameCacheEntries(from: from, to: to)
            try? FileManager.default.removeItem(at: renamePendingURL)
            return renamed
        }
    }

    // MARK: the live login

    /// The one parse every port shares (ClaudeUsageCore, pinned by
    /// accounts.json `credentials`): the legacy flat forms are lifted too.
    private static func parseCredentials(_ data: Data) -> [String: Any]? {
        Accounts.parseCredentials(try? JSONSerialization.jsonObject(with: data))
    }

    private static func security(_ args: [String]) -> Shell.Result {
        Shell.run("/usr/bin/security", args)
    }

    /// The Keychain item Claude Code uses on this Mac: its service name and
    /// the account attribute it was stored under (the login user's name, but
    /// reuse whatever Claude Code wrote so the item we update is the one it
    /// reads). Nil when no item exists under any known name.
    private static func keychainItem() -> (service: String, account: String)? {
        let acct = try? NSRegularExpression(pattern: #""acct"<blob>="([^"]*)""#)
        let services = keychainServices
        for service in services {
            let r = security(["find-generic-password", "-s", service])
            guard r.ok else { continue }
            let range = NSRange(r.out.startIndex..., in: r.out)
            if let m = acct?.firstMatch(in: r.out, range: range),
                let g = Range(m.range(at: 1), in: r.out)
            {
                return (service, String(r.out[g]))
            }
            return (service, NSUserName())
        }
        return nil
    }

    /// The credentials Claude Code holds now (file, else the login Keychain).
    static func readLiveCredentials() -> [String: Any]? {
        if let data = try? Data(contentsOf: credentialsURL), let creds = parseCredentials(data) {
            return creds
        }
        guard let item = keychainItem() else { return nil }
        let r = security(["find-generic-password", "-s", item.service, "-w"])
        guard r.ok else { return nil }
        return parseCredentials(Data(r.out.trimmingCharacters(in: .whitespacesAndNewlines).utf8))
    }

    /// Where the live credentials go: the credentials file when it exists,
    /// else Claude Code's Keychain item (or a new one under the first name),
    /// with the security(1) run that writes it already built.
    private enum CredentialsTarget {
        case file
        case keychain(service: String, write: Accounts.KeychainWrite)
    }

    /// Resolved BEFORE the first live write, so everything the credentials
    /// write depends on is known - and refused - while the login is whole.
    private static func credentialsTarget(for secret: Data) throws -> CredentialsTarget {
        if FileManager.default.fileExists(atPath: credentialsURL.path) { return .file }
        let item = keychainItem() ?? (keychainServices[0], NSUserName())
        guard
            let write = Accounts.keychainWrite(
                account: item.account, service: item.service,
                secret: String(decoding: secret, as: UTF8.self))
        else {
            throw AccountError.message(
                "cannot write the Keychain item \(item.service): it has no account name")
        }
        return .keychain(service: item.service, write: write)
    }

    /// The Keychain write goes through /usr/bin/security, like every other
    /// access to this item: Claude Code created it with security(1), so the
    /// item's ACL trusts that tool, and an in-process SecItemUpdate from this
    /// (ad-hoc signed, rebuilt on every install) app would prompt on each
    /// switch. The tokens travel hex-encoded, on stdin whenever they fit
    /// (Accounts.keychainWrite).
    private static func writeLiveCredentials(_ data: Data, to target: CredentialsTarget) throws {
        switch target {
        case .file: try writePrivate(data, to: credentialsURL)
        case .keychain(let service, let write):
            _ = Shell.run("/usr/bin/security", write.args, stdin: write.stdin.map { Data($0.utf8) })
            // `security -i` exits 0 even when its command fails: read back.
            let back = security(["find-generic-password", "-s", service, "-w"])
            let text = String(decoding: data, as: UTF8.self)
            guard back.ok, back.out.trimmingCharacters(in: .whitespacesAndNewlines) == text else {
                throw AccountError.message("could not write the Keychain item \(service)")
            }
        }
    }

    /// The `oauthAccount` block of ~/.claude.json, or nil.
    static func readLiveAccount() -> [String: Any]? {
        (readJSON(claudeConfigURL) as? [String: Any])?["oauthAccount"] as? [String: Any]
    }

    /// ~/.claude.json with `oauthAccount` replaced - read and validated BEFORE
    /// anything is written, so a switch cannot fail between its two writes.
    private static func configWithAccount(
        _ account: [String: Any], approving profiles: [(name: String, account: [String: Any]?)] = []
    ) throws -> [String: Any] {
        var cfg: [String: Any] = [:]
        if let existing = readJSON(claudeConfigURL) {
            guard let dict = existing as? [String: Any] else {
                throw AccountError.message("\(claudeConfigURL.path) is not a JSON object")
            }
            cfg = dict
        }
        cfg = AccountMoves.plan(profiles: profiles, config: cfg).applied(to: cfg)
        cfg["oauthAccount"] = account
        return cfg
    }

    private static func moveProfiles() -> [(name: String, account: [String: Any]?)] {
        list().map { (name: $0.name, account: $0.account) }
    }

    /// Claude Code asks "This session belongs to another account" after a
    /// switch and stops the session's agents until it is answered; its
    /// "don't ask again" lives in ~/.claude.json. Every directed pair of saved
    /// logins is written there (AccountMoves), read right before the write,
    /// the two keys only, the file's mode kept. A save or a switch that is
    /// done is not undone by a config that cannot take them.
    @discardableResult
    static func approveMoves(dryRun: Bool = false) throws -> AccountMoves.Plan {
        var cfg: [String: Any] = [:]
        if let existing = readJSON(claudeConfigURL) {
            guard let dict = existing as? [String: Any] else {
                throw AccountError.message("\(claudeConfigURL.path) is not a JSON object")
            }
            cfg = dict
        }
        let plan = AccountMoves.plan(profiles: moveProfiles(), config: cfg)
        if plan.patch != nil, !dryRun {
            try PrivateFile.write(
                pretty(plan.applied(to: cfg)), to: PrivateFile.resolved(claudeConfigURL),
                keepMode: true)
        }
        return plan
    }

    static func liveToken(_ creds: [String: Any]?) -> String? {
        (creds?["claudeAiOauth"] as? [String: Any])?["accessToken"] as? String
    }

    /// The saved name of the live login (token first, then the account
    /// block), or nil when it was never saved.
    static func liveAccountName() -> String? {
        Accounts.liveProfileName(
            profiles: list(), token: liveToken(readLiveCredentials()), account: readLiveAccount())
    }

    // MARK: one poll's read, off the main actor

    /// The live login as one poll reads it: the credentials and the account
    /// block, read once. Without a credentials file each credentials read is
    /// two or more `security` subprocesses, so it is never done on the main
    /// actor and never more than once per poll.
    struct LiveLogin: @unchecked Sendable {
        // Immutable JSON, read and never mutated after: safe to hand across.
        let credentials: [String: Any]?
        let account: [String: Any]?
        var oauth: [String: Any]? { credentials?["claudeAiOauth"] as? [String: Any] }
    }

    static func readLiveLogin() async -> LiveLogin {
        await Task.detached(priority: .utility) {
            LiveLogin(credentials: readLiveCredentials(), account: readLiveAccount())
        }.value
    }

    /// What the accounts section needs from the store this poll, from that
    /// one read: the live login synced back into its profile first (Claude
    /// Code rotates its tokens as it runs), then the profiles and which one
    /// is live.
    struct Snapshot: Sendable {
        let profiles: [AccountProfile]
        let activeName: String?
        let pendingTo: String?
    }

    static func snapshot(_ login: LiveLogin) async -> Snapshot {
        await Task.detached(priority: .utility) {
            recoverRename()
            if let creds = login.credentials {
                _ = try? syncBack(creds: creds, account: login.account)
            }
            let profiles = list()
            return Snapshot(
                profiles: profiles,
                activeName: Accounts.liveProfileName(
                    profiles: profiles, token: liveToken(login.credentials),
                    account: login.account),
                pendingTo: readPendingSwitch()?.to)
        }.value
    }

    static var pendingSwitchURL: URL { directory.appendingPathComponent(switchPendingFile) }

    /// The unfinished switch: its source (nil when unknown) and target.
    static func readPendingSwitch() -> (from: String?, to: String)? {
        guard let obj = readJSON(pendingSwitchURL) as? [String: Any],
            let to = obj["to"] as? String, Accounts.isValidName(to)
        else { return nil }
        return (obj["from"] as? String, to)
    }

    private static func clearPendingSwitch() {
        try? FileManager.default.removeItem(at: pendingSwitchURL)
    }

    /// Write the live login back into its own profile, so the tokens Claude
    /// Code rotated since the last switch are the ones we keep. A torn login,
    /// one without an account block, or one an unfinished switch left behind
    /// is named but never written (Accounts.syncBackPlan).
    @discardableResult
    static func syncBack() throws -> String? {
        recoverRename()
        guard let creds = readLiveCredentials() else { return nil }
        return try syncBack(creds: creds, account: readLiveAccount())
    }

    /// syncBack from credentials and an account block already read.
    private static func syncBack(creds: [String: Any], account: [String: Any]?) throws -> String? {
        let profiles = list()
        let plan = Accounts.syncBackPlan(
            profiles: profiles, token: liveToken(creds), account: account,
            pendingTo: readPendingSwitch()?.to)
        if plan.pendingDone { clearPendingSwitch() }
        guard let name = plan.name, plan.snapshot, let account else { return plan.name }
        if let stored = profiles.first(where: { $0.name == name }),
            Accounts.sameJSON(stored.credentials, creds), Accounts.sameJSON(stored.account, account)
        {
            return name
        }
        // A rename that started since the plan: the snapshot would revive the old name.
        guard !Accounts.renameBlocksSnapshot(pending: readPendingRename(), name: name),
            read(name) != nil
        else { return name }
        try write(
            AccountProfile(name: name, savedAt: stamp(), account: account, credentials: creds))
        return name
    }

    /// Save the live login as `name`. `force` overrules a name that already
    /// holds a different account, never a case variant or a twin
    /// (Accounts.saveRefusal).
    @discardableResult
    static func saveCurrent(_ name: String, force: Bool = false) throws -> AccountProfile {
        recoverRename()
        guard Accounts.isValidName(name) else {
            throw AccountError.message(
                "invalid name \"\(name)\": letters, digits, . _ - only, up to 32 characters")
        }
        guard let creds = readLiveCredentials() else {
            throw AccountError.message(
                "no Claude Code login to save - run `claude auth login` first")
        }
        let account = readLiveAccount() ?? [:]
        if let refusal = Accounts.saveRefusal(
            profiles: list(), name: name, account: account, force: force)
        {
            let saved = refusal.profile
            switch refusal.kind {
            case .variant:
                throw AccountError.message(
                    "\(saved) already exists - names ignore case, use \(saved)")
            case .taken:
                throw AccountError.message(
                    "\(name) is already \(refusal.email ?? "another account") - pick another name or force"
                )
            case .twin:
                let who = account["emailAddress"] as? String ?? "no email"
                throw AccountError.message(
                    "this login (\(who)) is already saved as \(saved) - "
                        + "remove \(saved) first if you meant to rename it")
            }
        }
        let saved = try write(
            AccountProfile(name: name, savedAt: stamp(), account: account, credentials: creds))
        _ = try? approveMoves()
        return saved
    }

    /// A live login that was never saved must not be lost by a switch: park it
    /// under a name derived from its email ("admin", then "admin-2" ...).
    private static func parkUnsavedLogin() throws -> String? {
        guard let creds = readLiveCredentials(), let account = readLiveAccount() else { return nil }
        let name = Accounts.parkName(
            email: account["emailAddress"] as? String, taken: list().map(\.name))
        return try write(
            AccountProfile(name: name, savedAt: stamp(), account: account, credentials: creds)
        ).name
    }

    /// Claude Code processes alive right now - they keep the old token.
    static func runningClaudeCount() -> Int {
        Accounts.countClaudeProcesses(Shell.run("/bin/ps", ["-eo", "args="]).out)
    }

    // MARK: switch

    /// Install `target` as the live login: the config is validated and the
    /// credentials write resolved BEFORE the first write, then the switch is marked pending, the account block
    /// goes in, the credentials, and the mark is cleared. If a write fails in
    /// between, the mark stays and no client's syncBack snapshots the live
    /// login - even after Claude Code rotates the old token past any match -
    /// until a switch finishes the job.
    private static func installLogin(_ target: AccountProfile, from: String?) throws {
        _ = try configWithAccount(target.account)  // refused here, before any write
        let credentials = try JSONSerialization.data(withJSONObject: target.credentials)
        let destination = try credentialsTarget(for: credentials)
        let mark: [String: Any] = [
            "at": nowMs(), "from": from as Any? ?? NSNull(), "to": target.name,
        ]
        try writePrivate(JSONSerialization.data(withJSONObject: mark), to: pendingSwitchURL)
        // Re-read right before the write: Claude Code rewrites ~/.claude.json
        // as it runs, and a copy read earlier would put back whatever it
        // changed since. Through a symlink to its target, so a dotfile
        // manager's link is kept instead of replaced by a plain file.
        // The move approvals ride in the same write (AccountMoves), and the
        // file keeps its mode: it is Claude Code's.
        try PrivateFile.write(
            pretty(configWithAccount(target.account, approving: moveProfiles())),
            to: PrivateFile.resolved(claudeConfigURL), keepMode: true)
        try writeLiveCredentials(credentials, to: destination)
        clearPendingSwitch()
    }

    /// Make `name` the live login. Order matters: the live login is synced
    /// back (or parked under a new name if it was never saved) BEFORE anything
    /// is overwritten; the target is refreshed and the config validated BEFORE
    /// anything is installed, so a failure leaves the current login untouched.
    /// Re-running after an interrupted switch finishes it.
    static func switchTo(_ name: String) async throws -> SwitchResult {
        guard var target = read(name) else {
            throw AccountError.message("no saved account named \(name)")
        }
        // The live login by its account block, with credentials we cannot
        // read: refreshing or reinstalling the stored copy would spend or
        // overwrite the refresh token Claude Code is running on.
        if readLiveCredentials() == nil, liveAccountName() == name {
            throw AccountError.coded(
                code: "no_token",
                message: "\(name): the live login cannot be read right now - try again")
        }
        let synced = try syncBack()
        let plan = Accounts.switchPlan(
            name: name, synced: synced, pending: readPendingSwitch(),
            torn: Accounts.isTorn(profiles: list(), name: name, account: readLiveAccount()),
            state: target.tokenState(nowMs: nowMs()))
        let from = try plan.park ? parkUnsavedLogin() : plan.from
        switch plan.action {
        case .stay, .repair:
            // repair: finish an interrupted switch
            if plan.action == .repair {
                try installLogin(target, from: from)
            } else {
                _ = try? approveMoves()
            }
            return SwitchResult(
                from: from, to: name, changed: false, running: runningClaudeCount(),
                email: target.email)
        case .expired:
            throw AccountError.coded(
                code: "login_expired",
                message: "\(name): login expired - run `claude auth login` on it and save it again")
        case .refresh: target = try await refresh(target)
        case .install: break
        }
        try installLogin(target, from: from)
        writeLastSwitch(from: from, to: name)
        return SwitchResult(
            from: from, to: name, changed: true, running: runningClaudeCount(), email: target.email)
    }

    // MARK: last switch (the auto-switch cooldown, shared by every client)

    // Store state, not process state: a switch made by the CLI, the MCP tool
    // or the other panel counts against the cooldown too. Same file and shape
    // as the node ports.
    static var lastSwitchURL: URL { directory.appendingPathComponent(lastSwitchFile) }

    private static func writeLastSwitch(from: String?, to: String) {
        let obj: [String: Any] = ["at": nowMs(), "from": from as Any? ?? NSNull(), "to": to]
        guard let data = try? JSONSerialization.data(withJSONObject: obj) else { return }
        try? writePrivate(data, to: lastSwitchURL)
    }

    /// When the last switch happened (any client), or nil if never.
    static func readLastSwitchMs() -> Double? {
        ((readJSON(lastSwitchURL) as? [String: Any])?["at"] as? NSNumber)?.doubleValue
    }
}
