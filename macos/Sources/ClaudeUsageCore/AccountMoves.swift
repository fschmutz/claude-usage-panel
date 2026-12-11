import Foundation

// Account-move approvals. Mirrors the GNOME extension's lib/pure.js
// (accountMoves.js: loginKey, accountMovesPlan); tests/fixtures/account-moves.json
// pins both.
//
// Claude Code ties a running session to the login it started with. After a
// switch it asks "This session belongs to another account" and, until that is
// answered, kills the session's subagents and workflow agents. Its "don't ask
// again" answer is two keys of ~/.claude.json (approvedAccountMoves,
// knownAccounts). Every port writes both for every directed pair of saved
// logins on save and on switch. Only ever adds: an entry already there stays
// exactly as it is, and no other key is touched.

public enum AccountMoves {
    public struct Move: Equatable, Sendable {
        public let from: String
        public let to: String
        public let key: String
    }

    public struct Plan: @unchecked Sendable {
        /// Directed pairs with no approval entry, in profile order.
        public let missing: [Move]
        /// knownAccounts uuids added or given an organization.
        public let known: [String]
        /// Profiles with no account / organization uuid.
        public let skipped: [String]
        /// The keys to replace in ~/.claude.json, or nil when nothing is missing.
        public let patch: [String: Any]?

        /// `config` with the patch laid over it.
        public func applied(to config: [String: Any]) -> [String: Any] {
            config.merging(patch ?? [:]) { _, new in new }
        }
    }

    private static func id(_ v: Any?) -> String? {
        guard let s = v as? String, !s.isEmpty else { return nil }
        return s
    }

    /// Claude Code's name for a login: `login:<accountUuid>:<orgUuid>`.
    public static func loginKey(_ account: [String: Any]?) -> String? {
        guard let a = account, let u = id(a["accountUuid"]), let o = id(a["organizationUuid"])
        else { return nil }
        return "login:\(u):\(o)"
    }

    private static func orgLabel(_ a: [String: Any]) -> String {
        if let name = id(a["organizationName"]) { return name }
        if let email = id(a["emailAddress"]) { return "\(email)'s Organization" }
        return id(a["organizationUuid"]) ?? ""
    }

    /// What `config` lacks for `profiles` (name, account block) to move
    /// between any two of them without a question. Two profiles of the same
    /// login count once; a login never pairs with itself.
    public static func plan(
        profiles: [(name: String, account: [String: Any]?)], config: [String: Any]
    ) -> Plan {
        var logins: [(name: String, key: String, account: [String: Any])] = []
        var skipped: [String] = []
        var seen = Set<String>()
        for p in profiles {
            guard let key = loginKey(p.account), let account = p.account else {
                skipped.append(p.name)
                continue
            }
            if seen.insert(key).inserted { logins.append((p.name, key, account)) }
        }
        var approved = config["approvedAccountMoves"] as? [String: Any] ?? [:]
        var missing: [Move] = []
        for (i, from) in logins.enumerated() {
            for (j, to) in logins.enumerated() where i != j {
                let key = "\(from.key)>\(to.key)"
                if approved[key] != nil { continue }
                approved[key] = true
                missing.append(Move(from: from.name, to: to.name, key: key))
            }
        }
        var known = config["knownAccounts"] as? [String: Any] ?? [:]
        var knownAdded: [String] = []
        // Only a store with two logins has a move to approve.
        for login in logins.count > 1 ? logins : [] {
            let a = login.account
            guard let uuid = id(a["accountUuid"]), let org = id(a["organizationUuid"]) else {
                continue
            }
            let existing = known[uuid] as? [String: Any]
            var entry = existing ?? [:]
            var orgs = entry["organizations"] as? [String: Any] ?? [:]
            var changed = existing == nil
            if entry["emailAddress"] == nil, let email = id(a["emailAddress"]) {
                entry["emailAddress"] = email
                changed = true
            }
            if orgs[org] == nil {
                orgs[org] = orgLabel(a)
                changed = true
            }
            if changed {
                entry["organizations"] = orgs
                known[uuid] = entry
                if !knownAdded.contains(uuid) { knownAdded.append(uuid) }
            }
        }
        var patch: [String: Any] = [:]
        if !missing.isEmpty { patch["approvedAccountMoves"] = approved }
        if !knownAdded.isEmpty { patch["knownAccounts"] = known }
        return Plan(
            missing: missing, known: knownAdded, skipped: skipped,
            patch: patch.isEmpty ? nil : patch)
    }
}
