import Foundation

// The auto-switch decision. Mirrors lib/pure/accounts.js autoSwitchTarget,
// pinned by tests/fixtures/accounts.json (`autoSwitch`).

/// Auto-switch contract - the same numbers in every port.
public enum AutoSwitch {
    public static let threshold = 90
    public static let margin = 15
    public static let cooldownMs = 300_000.0
}

public struct AutoSwitchDecision: Equatable, Sendable {
    public let from: String
    public let to: String
    public let activePercent: Int
    public let targetPercent: Int

    public init(from: String, to: String, activePercent: Int, targetPercent: Int) {
        self.from = from
        self.to = to
        self.activePercent = activePercent
        self.targetPercent = targetPercent
    }
}

extension Accounts {
    /// The account to switch to, or nil to stay. `worst` maps each saved name
    /// to its worst limit percent (nil = usage unknown). Switch only when the
    /// active account is at/over the threshold, and only to a candidate at
    /// least `margin` points under the threshold (so two busy accounts do not
    /// ping-pong); never within the cooldown of the previous switch. Among the
    /// candidates the one whose weekly window resets soonest wins (`resets`:
    /// name -> epoch ms, the card's reset else the kept one); one with no
    /// reset still ahead ranks after those with one; then lowest worst
    /// percent; then name, code-point order.
    public static func autoSwitchTarget(
        active: String?, worst: [String: Int?], resets: [String: Double] = [:],
        threshold: Int = AutoSwitch.threshold, margin: Int = AutoSwitch.margin,
        cooldownMs: Double = AutoSwitch.cooldownMs, lastSwitchMs: Double? = nil, nowMs: Double
    ) -> AutoSwitchDecision? {
        guard let active, let activePercent = worst[active] ?? nil, activePercent >= threshold
        else { return nil }
        if let last = lastSwitchMs, nowMs - last < cooldownMs { return nil }
        var best: (name: String, percent: Int, reset: Double)?
        let names = worst.keys.sorted {
            $0.unicodeScalars.lexicographicallyPrecedes($1.unicodeScalars)
        }
        for name in names where name != active {
            guard let p = worst[name] ?? nil, p <= threshold - margin else { continue }
            let reset = resets[name].flatMap { $0.isFinite && $0 > nowMs ? $0 : nil } ?? .infinity
            if let b = best, reset > b.reset || (reset == b.reset && p >= b.percent) { continue }
            best = (name, p, reset)
        }
        guard let best else { return nil }
        return AutoSwitchDecision(
            from: active, to: best.name, activePercent: activePercent, targetPercent: best.percent)
    }
}
