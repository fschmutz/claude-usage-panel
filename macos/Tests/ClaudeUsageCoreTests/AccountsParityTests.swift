import Foundation
import XCTest

@testable import ClaudeUsageCore

/// Named-account parity against the fixture lib/pure/accounts.js asserts
/// (tests/accounts-contract.test.js, tests/parity.test.js).
final class AccountsParityTests: XCTestCase {
    private func fixture() throws -> [String: Any] { try Fixtures.load("accounts.json") }

    private func profiles(_ fix: [String: Any]) -> [AccountProfile] {
        (fix["profiles"] as! [Any]).compactMap(AccountProfile.parse)
    }

    func testConstantsArePinned() throws {
        let fix = try fixture()
        XCTAssertEqual(
            AccountProfile.refreshLeadMs, (fix["refreshLeadMs"] as! NSNumber).doubleValue)
        XCTAssertEqual(AutoSwitch.threshold, (fix["threshold"] as! NSNumber).intValue)
        XCTAssertEqual(AutoSwitch.margin, (fix["margin"] as! NSNumber).intValue)
        XCTAssertEqual(AutoSwitch.cooldownMs, (fix["cooldownMs"] as! NSNumber).doubleValue)
    }

    func testProfilesParseAndSummarize() throws {
        let fix = try fixture()
        let now = (fix["now"] as! NSNumber).doubleValue
        let raw = fix["profiles"] as! [Any]
        let parsed = profiles(fix)
        XCTAssertEqual(parsed.count, raw.count, "every fixture profile parses")
        let expected = fix["summaries"] as! [[String: Any]]
        XCTAssertEqual(parsed.count, expected.count)
        for (p, e) in zip(parsed, expected) {
            let want = AccountSummary(
                name: e["name"] as! String,
                email: e["email"] as? String,
                accountUuid: e["accountUuid"] as? String,
                plan: e["plan"] as? String,
                tier: e["tier"] as? String,
                tokenState: TokenState(rawValue: e["tokenState"] as! String)!)
            XCTAssertEqual(p.summary(nowMs: now), want, p.name)
        }
        // round-trips through toJSON
        for p in parsed {
            let again = try XCTUnwrap(AccountProfile.parse(p.toJSON()), p.name)
            XCTAssertEqual(again.summary(nowMs: now), p.summary(nowMs: now), p.name)
            XCTAssertEqual(again.accessToken, p.accessToken)
        }
    }

    func testInvalidProfilesAreRejected() throws {
        let fix = try fixture()
        for raw in fix["invalidProfiles"] as! [Any] {
            XCTAssertNil(AccountProfile.parse(raw), "\(raw)")
        }
    }

    func testNameRules() throws {
        let fix = try fixture()
        for n in fix["validNames"] as! [String] { XCTAssertTrue(Accounts.isValidName(n), n) }
        for n in fix["invalidNames"] as! [String] { XCTAssertFalse(Accounts.isValidName(n), n) }
    }

    /// The fixture, then its `orgs` section: the same cases against its own profiles.
    private func sections(_ fix: [String: Any]) -> [[String: Any]] {
        [fix, fix["orgs"] as! [String: Any]]
    }

    func testActiveName() throws {
        for fix in sections(try fixture()) {
            let ps = profiles(fix)
            for c in fix["active"] as! [[String: Any]] {
                let name = c["name"] as! String
                let live = c["live"] as? [String: Any]
                XCTAssertEqual(
                    Accounts.activeName(profiles: ps, live: live), c["expected"] as? String, name)
            }
        }
    }

    /// Fixture cards: key, percent, and optionally percentKnown and an ISO
    /// resetsAt, the two things an honest reading depends on.
    private func cards(_ raw: [[String: Any]]) -> [LimitCard] {
        raw.map {
            LimitCard(
                id: $0["key"] as! String, label: $0["key"] as! String,
                percent: ($0["percent"] as! NSNumber).intValue, severity: .normal,
                resetsAt: ($0["resetsAt"] as? String).flatMap {
                    ISO8601DateFormatter().date(from: $0)
                }, active: true, percentKnown: $0["percentKnown"] as? Bool ?? true)
        }
    }

    /// The fixture's clock, as the Swift port reads time.
    private func now(_ fix: [String: Any]) -> Date {
        Date(timeIntervalSince1970: (fix["now"] as! NSNumber).doubleValue / 1000)
    }

    func testAutoSwitchTarget() throws {
        let fix = try fixture()
        let now = (fix["now"] as! NSNumber).doubleValue
        for c in fix["autoSwitch"] as! [[String: Any]] {
            let name = c["name"] as! String
            let worst = (c["worst"] as! [String: Any]).mapValues { ($0 as? NSNumber)?.intValue }
            let resets = (c["resets"] as? [String: Any] ?? [:]).compactMapValues {
                ($0 as? NSNumber)?.doubleValue
            }
            let got = Accounts.autoSwitchTarget(
                active: c["active"] as? String, worst: worst, resets: resets,
                threshold: (fix["threshold"] as! NSNumber).intValue,
                margin: (fix["margin"] as! NSNumber).intValue,
                cooldownMs: (fix["cooldownMs"] as! NSNumber).doubleValue,
                lastSwitchMs: (c["lastSwitchMs"] as? NSNumber)?.doubleValue, nowMs: now)
            guard let e = c["expected"] as? [String: Any] else {
                XCTAssertNil(got, name)
                continue
            }
            XCTAssertEqual(
                got,
                AutoSwitchDecision(
                    from: e["from"] as! String, to: e["to"] as! String,
                    activePercent: (e["activePercent"] as! NSNumber).intValue,
                    targetPercent: (e["targetPercent"] as! NSNumber).intValue), name)
        }
    }

    func testLiveProfileName() throws {
        let fix = try fixture()
        let ps = profiles(fix)
        for c in fix["liveLogin"] as! [[String: Any]] {
            XCTAssertEqual(
                Accounts.liveProfileName(
                    profiles: ps, token: c["token"] as? String,
                    account: c["account"] as? [String: Any]),
                c["expected"] as? String, c["name"] as! String)
        }
    }

    func testSyncBackPlan() throws {
        for fix in sections(try fixture()) {
            let ps = profiles(fix)
            for c in fix["syncBack"] as! [[String: Any]] {
                let e = c["expected"] as! [String: Any]
                XCTAssertEqual(
                    Accounts.syncBackPlan(
                        profiles: ps, token: c["token"] as? String,
                        account: c["account"] as? [String: Any],
                        pendingTo: (c["pending"] as? [String: Any])?["to"] as? String),
                    SyncBackPlan(
                        name: e["name"] as? String, snapshot: e["snapshot"] as! Bool,
                        pendingDone: e["pendingDone"] as! Bool), c["name"] as! String)
            }
        }
    }

    func testSameAndParkName() throws {
        let fix = try fixture()
        for pair in fix["sameName"] as! [[Any]] {
            let a = pair[0] as! String
            let b = pair[1] as! String
            XCTAssertEqual(Accounts.sameName(a, b), pair[2] as! Bool, "\(a)/\(b)")
        }
        for c in fix["parkName"] as! [[String: Any]] {
            let got = Accounts.parkName(
                email: c["email"] as? String, taken: c["taken"] as! [String])
            XCTAssertEqual(got, c["expected"] as? String, c["name"] as! String)
            XCTAssertTrue(Accounts.isValidName(got), got)
        }
    }

    func testFormatUsage() throws {
        let fix = try fixture()
        for c in fix["formatUsage"] as! [[String: Any]] {
            XCTAssertEqual(
                Accounts.formatUsage(
                    cards(c["cards"] as! [[String: Any]]), now: now(fix),
                    keptResetMs: (c["keptResetMs"] as? NSNumber)?.doubleValue),
                c["expected"] as? String, c["name"] as! String)
        }
    }

    func testKeepWeeklyResets() throws {
        let fix = try fixture()
        for c in fix["weeklyResets"] as! [[String: Any]] {
            let fresh = (c["fresh"] as! [String: [[String: Any]]]).mapValues { cards($0) }
            let got = Accounts.keepWeeklyResets(
                c["prev"] as? [String: Any], fresh: fresh, names: c["names"] as! [String],
                now: now(fix))
            let want = (c["expected"] as! [String: NSNumber]).mapValues(\.doubleValue)
            XCTAssertEqual(got, want, c["name"] as! String)
        }
    }

    func testWorstPercentSkipsCardsWithNoHonestReading() throws {
        let fix = try fixture()
        for c in fix["worstPercent"] as! [[String: Any]] {
            XCTAssertEqual(
                Accounts.worstPercent(cards(c["cards"] as! [[String: Any]]), now: now(fix)),
                (c["expected"] as? NSNumber)?.intValue, c["name"] as! String)
        }
    }

    func testRefreshLockAndFailureCodes() throws {
        let fix = try fixture()
        let lock = fix["refreshLock"] as! [String: Any]
        XCTAssertEqual(Accounts.refreshLockFile(lock["name"] as! String), lock["file"] as! String)
        XCTAssertEqual(Accounts.RefreshLock.staleMs, (lock["staleMs"] as! NSNumber).doubleValue)
        XCTAssertEqual(Accounts.RefreshLock.waitMs, (lock["waitMs"] as! NSNumber).doubleValue)
        XCTAssertEqual(Accounts.RefreshLock.pollMs, (lock["pollMs"] as! NSNumber).doubleValue)
        for pair in fix["refreshFailure"] as! [[Any]] {
            let status = (pair[0] as! NSNumber).intValue
            XCTAssertEqual(Accounts.refreshFailureCode(status), pair[1] as! String, "\(status)")
        }
        for c in fix["refreshRaced"] as! [[String: Any]] {
            XCTAssertEqual(
                Accounts.refreshRaced(
                    sent: c["sent"] as! [String: Any], stored: c["stored"] as! [String: Any]),
                c["expected"] as! Bool, c["name"] as! String)
        }
    }

    func testKeychainServices() throws {
        let fix = try fixture()
        let keychain = fix["keychain"] as! [String: Any]
        // No hash library on Linux: the fixture's digests stand in (the JS
        // test checks them against a real sha256), keyed by the NFC input.
        let digests = keychain["sha256"] as! [String: String]
        for c in keychain["cases"] as! [[String: Any]] {
            let got = Accounts.keychainServices(env: c["env"] as! [String: String]) { text in
                digests[text] ?? "missing digest for \(text)"
            }
            XCTAssertEqual(got, c["expected"] as! [String], c["name"] as! String)
        }
    }

    func testKeychainWrite() throws {
        let fix = try fixture()
        for c in fix["keychainWrite"] as! [[String: Any]] {
            let name = c["name"] as! String
            let secret = String(
                repeating: c["secret"] as! String, count: c["repeat"] as? Int ?? 1)
            let got = Accounts.keychainWrite(
                account: c["account"] as! String, service: c["service"] as! String,
                secret: secret)
            if let bytes = c["expectedStdinBytes"] as? Int {
                XCTAssertEqual(got?.args, ["-i"], name)
                XCTAssertEqual(got?.stdin?.utf8.count, bytes, name)
            } else if let want = c["expected"] as? [String: Any] {
                XCTAssertEqual(
                    got,
                    Accounts.KeychainWrite(
                        args: want["args"] as! [String], stdin: want["stdin"] as? String), name)
            } else {
                XCTAssertNil(got, name)
            }
        }
    }

    // MARK: the store decisions each port's I/O layer only carries out

    func testSaveRefusal() throws {
        for fix in sections(try fixture()) {
            let ps = profiles(fix)
            for c in fix["saveRefusal"] as! [[String: Any]] {
                let name = c["name"] as! String
                let got = Accounts.saveRefusal(
                    profiles: ps, name: c["save"] as! String,
                    account: c["account"] as? [String: Any], force: c["force"] as! Bool)
                guard let e = c["expected"] as? [String: Any] else {
                    XCTAssertNil(got, name)
                    continue
                }
                XCTAssertEqual(
                    got,
                    SaveRefusal(
                        kind: SaveRefusal.Kind(rawValue: e["kind"] as! String)!,
                        profile: e["profile"] as! String, email: e["email"] as? String), name)
            }
        }
    }

    func testRenameRefusal() throws {
        let fix = try fixture()
        let ps = profiles(fix)
        for c in fix["renameRefusal"] as! [[String: Any]] {
            let name = c["name"] as! String
            let got = Accounts.renameRefusal(
                profiles: ps, from: c["from"] as! String, to: c["to"] as! String,
                pendingTo: (c["pending"] as? [String: Any])?["to"] as? String)
            guard let e = c["expected"] as? [String: Any] else {
                XCTAssertNil(got, name)
                continue
            }
            XCTAssertEqual(
                got,
                RenameRefusal(
                    kind: RenameRefusal.Kind(rawValue: e["kind"] as! String)!,
                    profile: e["profile"] as? String, email: e["email"] as? String), name)
        }
    }

    func testRenameKey() throws {
        for c in try fixture()["renameKey"] as! [[String: Any]] {
            let got = Accounts.renameKey(
                c["map"], from: c["from"] as! String, to: c["to"] as! String)
            XCTAssertEqual(
                got as NSDictionary, c["expected"] as! NSDictionary, c["name"] as! String)
        }
    }

    private func pending(_ v: Any?) -> RenamePending? {
        guard let o = v as? [String: Any] else { return nil }
        return RenamePending(
            at: (o["at"] as! NSNumber).doubleValue, from: o["from"] as! String,
            to: o["to"] as! String)
    }

    func testRenamePending() throws {
        for c in try fixture()["renamePending"] as! [[String: Any]] {
            XCTAssertEqual(
                Accounts.parseRenamePending(c["raw"]), pending(c["expected"]),
                c["name"] as! String)
        }
    }

    func testRenameHides() throws {
        for c in try fixture()["renameHides"] as! [[String: Any]] {
            XCTAssertEqual(
                Accounts.renameHides(
                    names: c["names"] as! [String], pending: pending(c["pending"])),
                c["expected"] as? String, c["name"] as! String)
        }
    }

    func testRenameBlocksSnapshot() throws {
        for c in try fixture()["renameBlocksSnapshot"] as! [[String: Any]] {
            XCTAssertEqual(
                Accounts.renameBlocksSnapshot(
                    pending: pending(c["pending"]), name: c["profile"] as? String),
                c["expected"] as! Bool, c["name"] as! String)
        }
    }

    func testRenameRecovery() throws {
        for c in try fixture()["renameRecovery"] as! [[String: Any]] {
            let e = c["expected"] as! [String: Any]
            XCTAssertEqual(
                Accounts.renameRecovery(
                    pending: pending(c["pending"]), atFrom: c["atFrom"] as? String,
                    atTo: c["atTo"] as? String, nowMs: (c["now"] as! NSNumber).doubleValue),
                RenameRecovery(
                    action: RenameRecovery.Action(rawValue: e["action"] as! String)!,
                    removeFrom: e["removeFrom"] as! Bool, moveBack: e["moveBack"] as! Bool),
                c["name"] as! String)
        }
        XCTAssertEqual(Accounts.renameStaleMs, Accounts.RefreshLock.staleMs)
    }

    func testRefreshedOauth() throws {
        let fix = try fixture()
        let now = (fix["now"] as! NSNumber).doubleValue
        let base = fix["refreshOauth"] as! [String: Any]
        for c in fix["refresh"] as! [[String: Any]] {
            let name = c["name"] as! String
            let got = Accounts.refreshedOauth(base, body: c["body"], nowMs: now)
            guard let e = c["expected"] as? [String: Any] else {
                XCTAssertNil(got, name)
                continue
            }
            let block = try XCTUnwrap(got, name)
            XCTAssertTrue(Accounts.sameJSON(block, e), "\(name): \(block)")
        }
    }

    func testIsTorn() throws {
        let fix = try fixture()
        let ps = profiles(fix)
        for c in fix["torn"] as! [[String: Any]] {
            XCTAssertEqual(
                Accounts.isTorn(
                    profiles: ps, name: c["profile"] as! String,
                    account: c["account"] as? [String: Any]),
                c["expected"] as! Bool, c["name"] as! String)
        }
    }

    func testSwitchPlan() throws {
        let fix = try fixture()
        for c in fix["switchPlan"] as! [[String: Any]] {
            let pending = (c["pending"] as? [String: Any]).map {
                (from: $0["from"] as? String, to: $0["to"] as! String)
            }
            let e = c["expected"] as! [String: Any]
            XCTAssertEqual(
                Accounts.switchPlan(
                    name: c["target"] as! String, synced: c["synced"] as? String,
                    pending: pending, torn: c["torn"] as! Bool,
                    state: TokenState(rawValue: c["state"] as! String)!),
                SwitchPlan(
                    from: e["from"] as? String, park: e["park"] as! Bool,
                    action: SwitchPlan.Action(rawValue: e["action"] as! String)!),
                c["name"] as! String)
        }
    }

    func testSameJSON() throws {
        let fix = try fixture()
        for pair in fix["sameJSON"] as! [[Any]] {
            let label = "\(pair[0]) / \(pair[1])"
            XCTAssertEqual(Accounts.sameJSON(pair[0], pair[1]), pair[2] as! Bool, label)
            XCTAssertEqual(Accounts.sameJSON(pair[1], pair[0]), pair[2] as! Bool, label)
        }
    }

    func testUsageCacheEntry() throws {
        let fix = try fixture()
        for c in fix["usageCacheEntry"] as! [[String: Any]] {
            let e = c["expected"] as! [String: Any]
            let got = Accounts.usageCacheEntry(cards(c["cards"] as! [[String: Any]]), now: now(fix))
            let name = c["name"] as! String
            XCTAssertEqual(
                got,
                UsageCacheEntry(
                    worst: (e["worst"] as? NSNumber)?.intValue,
                    session: (e["session"] as? NSNumber)?.intValue,
                    weekly: (e["weekly"] as? NSNumber)?.intValue), name)
            XCTAssertTrue(Accounts.sameJSON(got.json, e), name)
        }
    }

    func testSortAndFormat() {
        let mk = { (n: String) in
            AccountProfile(
                name: n, savedAt: nil, account: [:],
                credentials: ["claudeAiOauth": ["accessToken": "x"]])
        }
        XCTAssertEqual(
            Accounts.sortedByName([mk("admin"), mk("PERSO"), mk("PRO")]).map(\.name),
            ["PERSO", "PRO", "admin"])
        XCTAssertEqual(
            Accounts.formatUsage(
                cards([["key": "session", "percent": 42], ["key": "weekly_all", "percent": 12]])),
            "S 42% · W 12%")
        // The row already names the account, so the store's prefix goes.
        XCTAssertEqual(
            Accounts.rowError(name: "PRO", message: "PRO: token refresh rejected (HTTP 400)"),
            "token refresh rejected (HTTP 400)")
        XCTAssertEqual(Accounts.rowError(name: "PRO", message: "HTTP 424"), "HTTP 424")
        XCTAssertEqual(Accounts.rowError(name: "PRO", message: "PROD: nope"), "PROD: nope")
    }
}
