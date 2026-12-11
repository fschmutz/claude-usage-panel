import Foundation
import XCTest

@testable import ClaudeUsageCore

/// tests/fixtures/account-moves.json, the same cases tests/account-moves.test.js
/// runs through lib/pure/accountMoves.js.
final class AccountMovesParityTests: XCTestCase {
    func testPlanMatchesSharedFixture() throws {
        let fix = try Fixtures.load("account-moves.json")
        for c in try XCTUnwrap(fix["cases"] as? [[String: Any]]) {
            let name = c["name"] as? String ?? "?"
            let profiles = try XCTUnwrap(c["profiles"] as? [[String: Any]]).map {
                (name: $0["name"] as? String ?? "", account: $0["account"] as? [String: Any])
            }
            let config = try XCTUnwrap(c["config"] as? [String: Any])
            let expect = try XCTUnwrap(c["expect"] as? [String: Any])
            let plan = AccountMoves.plan(profiles: profiles, config: config)
            XCTAssertEqual(
                plan.missing.map { [$0.from, $0.to] }, expect["missing"] as? [[String]], name)
            XCTAssertEqual(plan.known, expect["known"] as? [String], name)
            XCTAssertEqual(plan.skipped, expect["skipped"] as? [String], name)
            if let want = expect["config"] as? [String: Any] {
                let got = NSDictionary(dictionary: plan.applied(to: config))
                XCTAssertEqual(got, NSDictionary(dictionary: want), name)
            } else {
                XCTAssertNil(plan.patch, name)
            }
        }
    }

    func testLoginKey() {
        XCTAssertEqual(
            AccountMoves.loginKey(["accountUuid": "a", "organizationUuid": "o"]), "login:a:o")
        XCTAssertNil(AccountMoves.loginKey(["accountUuid": "a"]))
        XCTAssertNil(AccountMoves.loginKey(["accountUuid": "a", "organizationUuid": ""]))
        XCTAssertNil(AccountMoves.loginKey(nil))
    }
}
