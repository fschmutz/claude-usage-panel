# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Four native clients that surface Claude Code plan-usage limits from the official
Anthropic usage endpoint: a **GNOME Shell extension**, a **macOS SwiftUI menu-bar
app**, a **Node status line** for under the Claude Code prompt, and an **MCP
server** (`mcp/server.js`) exposing a `get_usage` tool to Claude Code / Cursor
(installable as a Claude Code plugin from `.claude-plugin/marketplace.json` +
`plugin/`, or via `npx -y github:fschmutz/claude-usage-panel` - package.json has
a `bin` entry). All read a locally-stored OAuth token read-only and render the
same `limits[]` data. An optional Cursor team-spend section is available in the
two desktop clients. `linux/usage-bar.mjs` is a one-line printer for
waybar/tmux/polybar (no install target), and the macOS app also ships as a
Homebrew cask (`Casks/claude-usage-panel.rb` is the unpinned template;
`release.yml` pins and publishes it via `scripts/make-cask.sh` /
`publish-cask.sh`).

## Commands

```bash
# JS unit tests (GNOME lib + status line) - the primary test gate
npm test                          # node --test tests/*.test.js
node --test tests/pure.test.js    # single file
node --test --test-name-pattern="sparkline" tests/pure.test.js  # single test

# Swift core unit tests (runs on Linux CI too - no macOS needed)
cd macos && swift test

# Lint / format everything (same set runs in CI on every push, as the `lint` job)
pre-commit run --all-files
pre-commit run eslint --all-files   # single hook
pre-commit run zizmor --all-files   # workflow security audit (actionlint = validity)
scripts/knip.sh                     # unused files/exports/deps (pinned knip, knip.jsonc); also a pre-commit hook

# Dependency freshness + advisories (network; the CI `deps` job, weekly too)
node scripts/check-deps.mjs            # both
node scripts/check-deps.mjs freshness  # every pin vs upstream; exceptions in .github/dependency-holds
node scripts/check-deps.mjs audit      # OSV for direct pins + npm audit of every .github/<tool> tree

# Install - one unified entrypoint for all clients (also reachable with
# curl -fsSL https://fschmutz.github.io/claude-usage-panel/install | bash [-s -- target…])
./install.sh                 # auto-detect OS → install the sensible set
./install.sh gnome           # GNOME extension only → then log out/in (Wayland)
./install.sh statusline      # status line → merges into ~/.claude/settings.json
./install.sh footer          # usage-footer plugin (opt-in) from a marketplace of our own; replaces the status line only when named
./install.sh mcp             # MCP server → claude mcp add + ~/.cursor/mcp.json
./install.sh cli             # claudectl: `account` (named logins) + `session` (snapshot/reopen as tabs) + `codex` (Codex logins) + 30-min autosave
./install.sh macos           # build macos/ClaudeUsagePanel.app
./install.sh autoupdate      # schedule the daily update check (systemd timer / launchd / cron)
./install.sh sessionping 05:30 10:35 --days=mon-fri  # scheduled claude pings that open the 5h session window (opt-in)
./install.sh cost            # pinned ccusage (tools/ccusage, Dependabot) + cost line on (opt-in)
./install.sh waiting         # Claude Code hooks for "Waiting on you" + the panel section on (opt-in: node per tool call)
./install.sh pause           # Claude Code hooks for `claudectl session pause|resume` (opt-in: asyncRewake waiter + node per tool call)
./install.sh update [target...]        # reinstall installed targets (upgrade); --pull to git pull first
./install.sh --uninstall [target...]   # reverse it (default: all installed)   |   --list (detected + installed)   |   -h
./install.sh --dry-run [target...]     # print actions without touching anything

# Screenshots are GENERATED - after any UI-visible contract change:
node scripts/screenshots/render.mjs          # rewrites docs/screenshot.svg + og.svg
node scripts/screenshots/render.mjs --check  # what CI runs; exits 1 on drift

# GNOME i18n: after changing any _() string in the extension (needs gettext)
scripts/update-po.sh          # regenerate po/*.pot, merge into every .po
scripts/update-po.sh --check  # the i18n-catalogs hook / CI

# Release: only on a ci-gate-green commit, batched, on demand (PUBLISHING.md)
scripts/release.sh --dry-run   # the version the commits imply, the guards
scripts/release.sh             # bump, commit, push, wait for ci-gate, then tag

# Daily auto-update worker (what the timer runs) - safe to run by hand
./scripts/auto-update.sh --status    # installed vs newest released tag, last check
./scripts/auto-update.sh --check     # check only; exit 10 = update available

# Session-ping worker (what the sessionping schedule runs) - safe to run by hand
./scripts/session-ping.sh --status   # configured times/days, last ping, log path
./scripts/session-ping.sh --force    # ping now, whatever the day is
```

**Never tag, or hand a bump + tag, in the same push as untested code.** Work
commits go to main with a `CHANGELOG.md` `[Unreleased]` entry and no version
change; `scripts/release.sh` is the only release path. It cuts a version from
the conventional commits since the last tag (breaking major, feat minor, else
patch), refuses a lower one, and tags only once `ci-gate` is green on the
release commit itself. `release.yml` refuses a tag whose commit is not green,
and auto-update installs the highest `vX.Y.Z` tag on `origin` **whose GitHub
Release exists** - bumping `package.json` on main, or a tag release.yml
refused, reaches nobody. It only ever `merge --ff-only`s, **to that tag** and not to the
branch tip, and skips a dirty, diverged or detached checkout rather than
touching it; `tests/autoupdate.test.js` asserts each of those guards against a
throwaway local bare remote (offline). `docs/install` (the curl one-liner)
lands on the newest `vX.Y.Z` tag with the branch placed on it, never on main;
`tests/install-bootstrap.test.js` pins it.

**Every update decision reads the DEPLOYED version, never the checkout's
`package.json`.** Four files under `<state dir>/claude-usage-panel` carry it,
and `install.sh` writes the first three on every successful run - not only the
daily job: `installed-version` (what the clients run), `checkout-path` (so the
extension's copy of the worker finds the checkout without a scheduled job;
the macOS app runs only the `auto-update.sh` symlink install.sh also writes
there, after `UpdateStatus.trustedScript` checks it and its target are the
user's alone), `update-pending` (a reinstall that was owed and did not finish;
retried until it does) and `loaded-version` (written by the GNOME extension at
enable(), so a shell still running the old code is reported instead of being
called up to date). Comparing the checkout instead is what made a manual pull,
a failed reinstall or a dropped target read as "up to date" forever.

**A target that could not be reinstalled fails `install.sh update`** (`skip_fatal`
in `scripts/install/ui.sh`), so nothing is stamped and the next run retries. The
scheduler's PATH has no node on it: `installed_targets` must therefore never
need node or the `claude` CLI to answer, and the worker puts a version-manager
node back on PATH before installing. `tests/install-shape.test.js` pins all of
it in the shape an update actually runs in - a stubbed installer cannot see any
of these failures.

There is **no build step for the GNOME extension or the status line** - they run
the source files directly. `npm` is only a test runner; there are no runtime deps.

## CI - one required check, never edit branch protection

Every gate is a job in `.github/workflows/ci.yml`. The `ci-gate` job `needs:`
all of them and is the **only** context the branch ruleset requires.

**To add a gate: add the job, add its id to `ci-gate`'s `needs:`. Never add a
required status check to the ruleset.** A required context that names a
specific job goes stale the moment that job is renamed or disabled, and a
stale context blocks every PR forever with nothing red to point at - which is
exactly what happened here with CodeQL's `analyze` job. `ci-gate` also runs
`if: always()` on purpose: a skipped required check reports neutral, which
GitHub counts as a pass, so without it a failed dependency would wave the PR
through.

Shell changes are gated on **bash 3.2** (`bash32` job, `scripts/bash32-smoke.sh`
in a container) because that is what macOS ships as `/bin/bash`; ubuntu's bash 5
hides real traps, notably `"${arr[@]}"` on an empty array under `set -u`.

The `attribution guard` job runs `scripts/attribution-guard.sh`: **the author
of record is the human who owns the change.** It fails a commit whose author or
committer address is not on `.github/attribution-allow.txt` (plus the built-in
`committer:noreply@github.com` and the `dependabot[bot]` /
`github-actions[bot]` / `renovate[bot]` logins), whose author or committer
NAME reads as a tool whatever address it carries (a real person who collides
needs a `name:` line; nothing else gets past it), a `Co-authored-by:` trailer
naming anyone else, an assistant footer in a commit message, and the same in
the PR title and body. Prose is safe on purpose: only footer shapes, trailer
keys and URLs count, and the bare agent phrases only at the head of a line. A
missing or unreadable allow file warns and falls back to the built-in address
rather than failing open. The script,
`scripts/tests/attribution-guard-test.sh` (33 cases) and
`scripts/tests/fixtures/` are copied BYTE FOR BYTE from the shared
GITHUB-TEMPLATE repository: fix a rule there and copy it again, never fork it
in place - which is why they keep that repo's formatting and are the one
exclusion in the `no-em-dash` hook. Only the allow list is ours. The guard
needs the pull request (it reads `pulls/:number/commits`), so the ci.yml job
runs it on `pull_request` only, and `.github/workflows/attribution-guard.yml`
re-runs the same two commands on the `edited` type - the title and body are
editable after the fact, and rebuilding every other gate for a description edit
is not worth it. It is the one gate deliberately outside `ci-gate`.

The `plugin-validate` job runs `claude plugin validate` on the marketplace
and on `plugin/` with the CLI pinned in `tools/claude-cli` (Dependabot's npm
ecosystem), and fails on any warning.

The same job validates `footer/` (the opt-in `usage-footer` plugin, a Claude
Code mod drawing the line under the prompt) and runs `claude plugin test
footer` (which transpiles, it does not check types).
`scripts/typecheck-footer.sh` typechecks it, strict, with the TypeScript pinned
in `tools/typescript`, against the mod API declarations Claude Code lays in
`footer/.claude-plugin/types/` (gitignored) or `$CLAUDE_CODE_TYPES`. It is a **declared local gate**
(maintainer's decision R14c): not in `ci-gate`, not a pre-commit hook - no
package ships the declarations and CI has no login to have Claude Code lay
them - so run it by hand on every `footer/` change. The footer's gauges go through
`footer/hooks/gauges.js` (usageReading, panelGauge, samples keyed
`<account>|<kind>` and merged on write, the toast latch in `$.store`), pinned
by `tests/footer-gauges.test.js` on the shared fixtures. A plugin may only import files inside its own
folder, so **`footer/hooks/pure/` is the one generated-copy exception to "the
Node side never copies a pure module"**: byte-identical copies of the
`lib/pure/` modules the footer imports, written by
`scripts/sync-footer-pure.sh` and failed on drift by its `--check`
(pre-commit + CI). Never edit them; change `lib/pure/` and re-run the script.
`./install.sh footer` (`scripts/install/footer.sh`) installs it from a
directory marketplace it owns, `claude-usage-panel-local` under the state dir
(never the public `claude-usage-panel` name: `marketplace add` repoints an
existing name silently), refuses a symlinked settings.json (under
`CLAUDE_CONFIG_DIR` when set, like every other settings edit: `CLAUDE_SETTINGS`
in `scripts/install/node.sh`), counts a footer installed from the public
marketplace as the footer (never a second copy), and
drops the status line only after the plugin is verified in `enabledPlugins`
and only on an explicit `footer` install - `update` never swaps one target
for the other; `update` of an installed footer only refreshes the
marketplace folder and its copy of `footer/` (a copy, never a link: Claude
Code refuses a plugin whose files resolve outside the marketplace), with no
claude CLI and no settings edit. A
bare install never detects `statusline` once the footer is in, and an install
naming both installs the footer alone (`tests/footer-install.test.js`).
`plugin-validate` also runs `scripts/check-footer-install.sh`: the real
pinned CLI installs the footer into a throwaway HOME and `claude plugin list
--json` must report it enabled with no load error - `validate` reads the
source folder and cannot see a fault of the installed shape.

The `deps` job (`scripts/check-deps.mjs`) also runs weekly on a schedule: a
pin is current or a NAMED hold in `.github/dependency-holds` (version-pinned,
so it expires when upstream moves; a hold that matches nothing fails), and
the same for advisories. The grace window is Dependabot's own (weekly + 7-day
cooldown = 14 days, pinned by `tests/deps.test.js`). A new pin kind or a
pin-shaped line the inventory cannot parse fails the gate. knip runs in
pre-commit; a GNOME test imports extension files by literal
`import('../claude-usage-panel@fschmutz.github.io/...')`, never a computed
path, or knip cannot see which exports it uses.

The `js` job runs a Node matrix of the `package.json` engines floor (22) and
the active LTS (26); `tests/ci-release.test.js` fails if the floor is not in
the matrix.

Workflow rules. `zizmor` in pre-commit fails the build on the first two and
on a workflow with no `permissions:` at all: actions pinned to a full commit
SHA with the version in a trailing comment (Dependabot maintains both), and
`persist-credentials: false` on every checkout. The third rule zizmor does NOT
catch (a workflow-level `contents: write` passes it), so `tests/docs.test.js`
gates it: the workflow-level `permissions:` grants no write scope (`{}`, or
read-only scopes like `ci.yml`'s `contents: read`, which every job there
inherits), and a write scope is declared only on the job that needs it
(`release.yml`, `wiki.yml`). Pre-commit hook revs are frozen to a SHA with a
`# frozen: vX` comment. The CI pre-commit version lives in
`.github/pre-commit/requirements.txt` and the bash32 image in
`tools/bash32/Dockerfile`, pinned by digest. Dependabot bumps all of them
(github-actions, pre-commit, pip, docker and npm ecosystems).

CodeQL runs via **default setup**, not a workflow file - do not create one, it
would be auto-disabled and become a dead file. Its PR check is neutral by
design and is deliberately not part of `ci-gate`.

Fork PRs need a one-time maintainer approval per new contributor
(`fork-pr-contributor-approval: first_time_contributors`) - keep that setting.
Diagnosing a `BLOCKED` PR whose checks are all green, and the rest of the
process: `wiki/CI.md`.

## Named accounts - one store, three ports

`claude-code/accounts.js` is the single implementation behind the
`claudectl account` CLI (`claude-code/account-cli.js`; `account exec`, a
command run as a saved login in a throwaway `CLAUDE_CONFIG_DIR`, is
`claude-code/account-exec.js`; `account chrome [NAME]`, an isolated Chrome profile
per account for Claude-in-Chrome (the current login by default), is
`claude-code/account-chrome.js` (a missing extension installed by
`claude-code/chrome-extension.js`, no click), and its `--check` probe (CONNECTED / NOT
CONNECTED with reasons, which saved account the extension answers) is
`claude-code/account-chrome-check.js`; `account
login`, a fresh sign-in for a dead saved login in an empty throwaway config dir
with its browser step in that Chrome, is `claude-code/account-login.js`), the MCP server's
`list_accounts` / `save_account` / `switch_account` / `rename_account` tools (`mcp/tools.js`) and
the status line's `account` segment - all static imports. Its pure half is
`lib/pure/accounts.js`, the same module the GNOME extension imports;
`openStore(io)` binds the I/O (home, platform, clock, fetch, exec -
every one overridable, read at call time) and returns the operations, so no
consumer threads paths around. The GNOME extension (that same
`lib/pure/accounts.js` + `lib/accounts.js` I/O + `lib/accountsSection.js`
controller) and the macOS app (`ClaudeUsageCore/Accounts.swift` +
`AccountStore.swift` + `Accounts.swift`) do the I/O their own way; `tests/fixtures/accounts.json` pins what they
must agree on: profile validity + names, which saved profile the live login is
(the live access token first, then the account block: uuid, then email,
within its org - one person in two orgs is two logins, pinned by `orgs`),
`tokenState` (valid / stale within 5 min of expiry /
expired once the refresh token is gone), and `autoSwitchTarget` (threshold 90,
margin 15, cooldown 5 min; among eligible candidates the weekly_all reset
soonest wins - the card's, else the kept `.weekly-resets.json` one, passed by
every caller as `resets` - an unknown reset ranks last, then most headroom,
then code-point name order),
`liveLogin`, `syncBack` (torn / pending / no account block), `sameName`,
`renameRefusal` (invalid / missing / pending switch / taken ignoring case) and
`renameKey`, `parkName`, `formatUsage`, the Keychain services and the `keychainWrite` run
(stdin line under 4096 bytes, argv beyond). The move approvals
(`lib/pure/accountMoves.js` / `AccountMoves.swift`, pinned by
`tests/fixtures/account-moves.json`): save and switch, in every port, merge
Claude Code's `approvedAccountMoves` + `knownAccounts` into `~/.claude.json`
for every directed pair of saved logins (`claudectl account approve-moves
[--dry-run|--check]` on demand), so a switch never stops a running
session's agents to ask about the move; only those two keys, existing
entries kept, the file's mode kept. `claudectl account check-moves`
(`claude-code/move-check.js`, Node-only) proves it held: transcripts since
`.last-switch.json`, failure shapes only (error tool_result, failed
task-notification, `failed: This session belongs to another account`),
never a mention.

A profile is `{version, name, savedAt, account: <oauthAccount block of
~/.claude.json>, credentials: <the .credentials.json blob>}`, one `0600` file
per name under `<state dir>/claude-usage-panel/accounts/`. Invariants every
port keeps: sync the live login back into its profile (or park an unsaved one
under its email) BEFORE overwriting anything; refresh a stale target BEFORE
installing it, so a failed refresh leaves the current login untouched; refresh
writes only to our store, never to `~/.claude`; a switch writes exactly the
credentials (file, or the macOS Keychain item) and the `oauthAccount` key;
every port reads the live login from the same path (`CLAUDE_CONFIG_DIR` when
set). The panels/MCP write `<accounts dir>/.usage-cache.json` (`{at, accounts:
{NAME: {worst, session, weekly}}}`, 30 min validity) so the credential-less
status line can hint at a freer account; both panels keep
`<accounts dir>/.weekly-resets.json` (`{NAME: epochMs}`, `keepWeeklyResets`)
so a row whose login cannot be read still shows its weekly reset; and every `switchTo` writes
`<accounts dir>/.last-switch.json` (`{at, from, to}`) - the auto-switch
cooldown is store state, so a switch made by the CLI, the MCP tool or the
other panel counts for everyone. Every `switchTo` also writes
`<accounts dir>/.switch-pending.json` (`{at, from, to}`) before touching the
live login and removes it once both halves are in. While it stands, no port
snapshots the live login (`syncBackPlan`), and re-running the switch finishes
it. Everything the credentials write needs is resolved before the mark, so a
write that cannot happen leaves the login untouched. A rename writes
`<accounts dir>/.rename-pending.json` (`{at, from, to}`) before its first file
moves and removes it last: listings hide `from` once `to` stands beside it
(`renameHides`), no sync-back writes either name (`renameBlocksSnapshot`), and
a journal older than the refresh lock's stale age is finished or undone by the
next store operation (`renameRecovery`). Profile names collide
ignoring case (APFS). On macOS the Keychain item follows Claude Code:
`Claude Code-credentials-<sha256(NFC CLAUDE_CONFIG_DIR)[0:8]>` when
`CLAUDE_CONFIG_DIR` is set (`CLAUDE_SECURESTORAGE_CONFIG_DIR` wins). Every
port writes it with `/usr/bin/security` (its ACL trusts that tool): on stdin
to `security -i` when the line fits under 4096 bytes, else in argv like Claude
Code does - the blob carries `mcpOAuth` and is often tens of KB. All read the
item back. The panels gate all of it behind
`accounts-enabled` (GSettings) / `accountsEnabled` (UserDefaults), **off by
default**; the status line segment is opt-in. The CLI + MCP tools are always on.

Refresh rules (all three ports, pinned by `accounts.json` + `notices.json`):
a name that resolves to the live login is **never** refreshed - Claude Code
holds the same single-use refresh token - so an unreadable live token is
`no_token`, not a refresh of the stored copy. Every refresh of a saved login
runs under `<accounts dir>/.refresh-<name>.lock` (O_EXCL, 0600, owner id
inside, stale after 30 s, waiters give up after 15 s), re-reads the profile
inside the lock and skips the POST if the token already moved; a 400 whose
replacement is already on disk is a success. Only a 400/401 or a 200 without an
access token is `refresh_failed`; throw/timeout is `network_error`, 429/5xx
`transient`. `accountHealth` (valid / stale / expired / refresh-failed /
unreachable) folds token dates with the last fetch's code, and a live login's
own 401 is never `refresh-failed`. `claude-code/accounts-usage.js` /
`AccountUsage.swift` hold the usage half (token, locked refresh, fetch, usage
cache); `notices.js` / `Notices.swift` the inline notices (button outcomes and
the Next rotation are GUI-only: GNOME + Swift).

## Codex vault - opt-in sibling, no path to a Claude login

`claudectl codex`, four MCP tools (`mcp/codex.js`) and a section in both panels
(`codex-enabled` / `codexEnabled`, off by default) save and switch
`$CODEX_HOME/auth.json` under names. A login is (**account id, user id**):
`account_id` is the ChatGPT workspace and every Team member shares it, so it
never identifies a login alone; email decides only when a side has no user id.
OpenAI has no plan-usage endpoint: usage is the last `rate_limits` the `codex`
CLI wrote into `sessions/**/rollout-*.jsonl` (`resets_at` epoch seconds,
`resets_in_seconds` legacy), always `provenance: "estimated"`, else
`unavailable` with a reason. No Codex token is ever refreshed here, and
`list*` never writes (sync happens on save/switch). Pinned by
`tests/fixtures/codex.json` (identity, token state) and `codex-usage.json`
(transcripts, recorded usage).

## Architecture - one contract, two languages

The load-bearing idea: **all business logic is pure, written once per
language, and kept behaviorally identical across languages by a shared test
contract.** JavaScript has ONE copy, `lib/pure/`: the GNOME extension and every
Node client (status line, MCP server, `claudectl`, `linux/usage-bar.mjs`)
import it. **The Node side never copies a pure module** - it imports
`../claude-usage-panel@fschmutz.github.io/lib/pure/<x>.js` and keeps only its
I/O and its terminal-specific labels (`claude-code/stamps.js` `resetHint`, the
MCP markdown). Swift (`ClaudeUsageCore`) is the only separate port. When you
change normalization, severity, sparkline, reset-formatting, accounts,
notices, Codex, sessions, awake or Cursor summarization, change `lib/pure/`
and the Swift twin together, and keep the fixture matching.

- **`claude-usage-panel@fschmutz.github.io/lib/pure.js`** - GNOME pure logic,
  a barrel over `lib/pure/{usage,pace,cursor,warehouse,events,poll,pings,
 sessions,accounts,accountStore,accountMoves,notices,codex,snapshots,layout,waiting,pause,pause-protocol,pause-tree,leftovers,board,awake,awake-power,json}.js` (`layout.js`, the dropdown
  geometry, is GNOME-only: the macOS popover sizes itself). No `gi`/GJS
  imports anywhere under `pure/`, so it all runs under plain `node` for tests
  and in the Node clients. This is the reference implementation: the GNOME
  code imports the `lib/pure.js` barrel, the Node code the module it needs
  (the barrel is not installed into the Node tree).
- **`macos/Sources/ClaudeUsageCore/`** - Foundation-only mirror of `pure.js`
 (`Model.swift`, `CursorModel.swift`, `Accounts.swift`, `AutoSwitch.swift`, `AccountRename.swift`, `AccountMoves.swift`, `LiveLogin.swift`, `Notices.swift`,
 `Codex.swift`, `Warehouse.swift`,
 `EventHooks.swift`, `Sessions.swift`, `SessionPing.swift`, `WindowPlanner.swift`,
 `Snapshots.swift`, `Waiting.swift`, `Pause.swift`, `SessionBoard.swift`, `ShellQuote.swift`, `DataProvenance.swift`,
 `HttpFailure.swift`, `UpdateStatus.swift`, `ReleaseTags.swift`,
 `NotifyScript.swift`, `Countdown.swift` (`ResetCountdown`, `Sparkline`),
 `PlanLabel.swift`, `Awake.swift` + `AwakePower.swift`, `PollSections.swift`,
 `ExclusiveLock.swift`, `Setting.swift`; and the small Foundation I/O the app
 shares so it is tested too: `Shell.swift` (every child process, with a
 deadline) and `PrivateFile.swift` (the one 0600 atomic write)).
  No networking/SwiftUI, so it unit-tests on Linux CI. The files say "Mirrors
  the GNOME extension's lib/pure.js" - keep it that way.
- **`claude-code/`** - the Node clients' I/O over `lib/pure/`, one concern
  per file: `pace.js` (the shared sample history + `withPace`; the clock pace
  and forecast are `lib/pure/pace.js`), `stamps.js` (the compact "3h06m"
  `resetHint`, rendered from `lib/pure/usage.js` `resetParts`), `paths.js`
  (every state/cache/config path derived from one `io`, nothing at module
  load; `nowOf(io)` is the ONE clock read - `io.nowMs` is a number for some
  callers and a function for others, and handleRequest hands one io to every
  MCP tool, so nothing reads `io.nowMs` itself), `accounts.js` (`openStore(io)`),
  `accounts-usage.js` (its usage half), `private-fs.js` (`readJSON` and
  `writeAtomic`, the ONE atomic write: O_EXCL tmp + rename, no tmp left on
  failure, `keepMode` for settings files; every store, scratch file and
  `scripts/lib/json-file.mjs` write through it), `excl-lock.js` (the ONE
  lock-file mutex: body with an owner token, released only while ours, a
  stale lock moved aside by rename and checked; the Awake hold, the refresh
  lock, the pause claim and waiter, and `scripts/awake-backstop.sh` follows
  the same rules), `procs.js` (`procStat`, `pidAlive`, the one
  `isClaudeArgv` / `isClaudeCommand` test, `processIdentity`), `registry.js`
  (`openRegistry(io)`: live sessions from Claude Code's `sessions/<pid>.json`
  registry, checked against `/proc` start time; what pause, awake and waiting
  import - never `tabs.js`), `is-main.js` (`isMain(import.meta.url)`, the run
  guard of every entry point), `codex.js` / `codex-cli.js` (the Codex
  vault),
  `login-usage.js` (which login's usage and its auth-failure label: a live
  token keeps the refresh hint, a stored one names the profile),
  `statusline.js` (renders from Claude Code's stdin, nothing else; optional `waiting` segment),
  `waiting.js` / `waiting-hook.js` / `waiting-cli.js` (live sessions waiting on you;
  the hooks are installed ONLY by the opt-in `./install.sh waiting`, and the panels
  gate the section behind `waiting-enabled` / `waitingEnabled`, off by default:
  Notification marks, Stop marks idle, UserPromptSubmit / PreToolUse / PostToolUse /
  SessionEnd clear; a marker counts only for the same pid AND session id),
  `pause.js` / `pause-hook.js` / `pause-cli.js` (`claudectl session pause |
  resume | report | pause-status | leftovers`; the same waiter delivers
  `claudectl session send` messages, `mail.js` / `mail-cli.js`, across logins:
  `peers` also reads each `account exec` config dir, and exec carries the
  waiter hooks into it; the hooks are installed ONLY by the opt-in
  `./install.sh pause`: an asyncRewake `wait` on SessionStart + Stop, one live
  waiter per session by lock, exactly-once delivery by claim, a PreToolUse
  `pretool` backstop that skips subagents; shapes, row states and whether a
  waiter's session is still its own (`waiterOwnership`) are `lib/pure/pause.js`,
  pinned by `tests/fixtures/pause.json`, the protocol texts
  `lib/pure/pause-protocol.js`; a
  reopen of a session with a pending checkpoint gets the resume protocol),
  `leftovers.js` (`claudectl session leftovers` and the pause double check:
  the process table with each process's `CLAUDE_CODE_SESSION_ID`, `/proc` on
  Linux, two `ps` runs on macOS; which process is a job is pure
  `lib/pure/leftovers.js` `pauseLeftovers`, Node-only; it never kills), `transcript-tokens.js` (a transcript's token totals and their incremental
  on-disk cache, over `lib/pure/sessions.js` `turnTokens`), `tabs.js`
  (`openTabs(io)`: the registry's operations plus the snapshot store;
  autosave; Node-only, no port to mirror), `close.js` (`claudectl session
  close`: SIGTERM claude, then SIGHUP the shell ancestors on its tty so the
  tab closes; refuses self, busy and foreign work on the tab; every pid is
  pinned to its `processIdentity` before the confirm and re-checked before
  each signal; Node-only), `terminals.js` (which terminal
  `session open` uses - the panels' own setting, never a separate one - and
  how it gets a tab per session; `TERMINALS` / `terminalArgv` /
  `pickTerminal` are `lib/pure/sessions.js`, imported), `layout.js`
  (which window and tab each session sits in, from a precedence-ordered
  `SOURCES` table; AppleScript only on an interactive `save`, never the
  autosave; Node-only), `tools.js` (tool lookup on PATH plus Homebrew/system
  dirs, for a scheduler's minimal PATH), `routines.js` / `routine-cli.js`
  (`claudectl routine list | get | update`: a saved login's claude.ai cloud
  routines over the CCR triggers API; `update` sends the live job_config
  with only the prompt swapped, and `--execute` applies only once the
  routine's name is typed at /dev/tty - no flag or io answer skips it,
  refused under a Claude Code session (env or a claude ancestor); a guard
  against an agent's accidental write, not a same-user boundary; Node-only). **One CLI, `claudectl`**:
  `claudectl.js` only dispatches `account …`, `session …`, `codex …`,
  `routine …` and
  `waiting …` to their `<group>-cli.js`; a new command group is a new
  `<group>-cli.js` exporting `main(argv, io)` + `HELP`, never a new binary.
- **`mcp/`** - the MCP server: `server.js` is transport + `get_usage` only,
  `tools.js` the tool schemas / renderers / account tool calls, `codex.js`
  the Codex tools, `waiting.js` the `waiting` tool (live sessions blocked on
  the user; the join is `lib/pure/waiting.js`),
  `sessions.js` the session index I/O (folding and ranking are
  `lib/pure/sessions.js`) + the ping, `warehouse.js` the 90-day history file
  read (parsing and the peak are `lib/pure/warehouse.js`). `server.js` carries the exported `VERSION` const, bumped by
  `scripts/bump-version.sh` and guarded by `scripts/check-versions.sh` - both
  read the site list from `scripts/version-sites.sh`, so a new version site is
  one line there.
- **Installed as one tree.** `install.sh` (`scripts/install/node.sh`
  `NODE_TREE_DIRS`) copies `mcp/`, `claude-code/` and
  `claude-usage-panel@fschmutz.github.io/lib/pure/` into
  `~/.claude/claude-usage-panel/` at the same relative paths (plus a
  `{"type":"module"}` package.json), so the relative imports resolve exactly
  as in the checkout, and drops any `*.js` there the checkout no longer has;
  the status line command, the MCP registration and the `claudectl` shim
  point into it. `tests/install-shape.test.js` starts all three from a real
  install and fails if any module loads from outside the tree. Pre-1.11
  loose `.mjs` copies are removed on update. The npx / plugin path runs the
  checkout itself (no `files` field, so `lib/pure/` ships).
- **No file in the repo is over 700 lines**, except the ones named with a
  reason in `scripts/check-file-size.sh` (`CHANGELOG.md`, `po/*.po`). The
  file-size pre-commit hook enforces it, and a stale exemption fails too. The 1k flag is the ceiling, not
  the target: when a file approaches it, split by concern (that is how
  `install.sh` became `scripts/install/*.sh`, `pure.js` a barrel, and
  `ClaudeUsagePanelApp.swift` four files).

**Parity is CI-enforced.** `tests/fixtures/normalize.json` is one shared set of
raw payloads + expected core output; `tests/parity.test.js` runs it through
`lib/pure/usage.js` and the Swift `NormalizeParityTests` runs it through `UsageNormalizer`.
Change any normalizer and update the fixture - a drifting port goes red. Labels
are intentionally per-port (compact in the terminal) and are *not* asserted.
Cursor summarization parity is pinned the same way by
`tests/fixtures/cursor.json` (`tests/cursor.test.js` + `CursorParityTests.swift`).

The normalization contract (must stay identical across ports):

- Prefer the modern `limits[]` array; fall back to legacy `five_hour`/`seven_day`
  utilization fields only when `limits[]` is absent/empty.
- Fields are read strictly by JSON type in every port: a non-number
  percent/utilization is absent, a missing kind is `"unknown"`, an unknown
  severity is normal, and a `limits[]` with a non-object entry falls back to
  legacy.
- `KIND_ORDER` / `kindOrder` defines card sort order; per-model limits get a
  `label · <model display_name>` suffix and a `kind:model` composite key.
- Every card carries `group` (from the payload's `group`, else derived from the
  kind prefix: `weekly_*` → `weekly`) and `scoped` (a per-model limit). A scoped
  limit is a **sub-cap of its group's pool, not a pool of its own** - Fable
  usage also moves `weekly_all` and shares its reset (verified live
  2026-07-26 + the Fable-5 help-center page: on Max up to 50% of the weekly
  allowance may go to Fable). Two consequences all ports implement: a scoped
  card with a null `resets_at` inherits the pooled card's reset (the API fills
  the scoped one only after that model is used in the window), and `poolNote()`
  returns the "Share of the weekly all-models limit" sub-line the UIs render
  (lower-cased mid-sentence by the MCP renderer).
- Every card carries `percentKnown`; `usageReading(card, now)` is the only way
  a figure is shown or ranked: no figure in the payload, or a window whose
  `resets_at` has passed, is `–` and an empty bar, never 0% or the stale
  percent. `panelCard(cards, mode, now)` picks the top-bar card (honest
  readings first, ties to the first in `KIND_ORDER`); `worstPercent`,
  `usageCacheEntry` and the auto-switch skip unknown readings.
  `tests/fixtures/reading.json`.
- `shownCards(cards, showModelLimits)` (Swift `ShownCards`) is the list both
  panels draw and rank for the top bar: with per-model limits off the scoped
  cards drop out. Alerts, history and the usage cache still read every card.
- Both top bars draw the logo's arc live: `panelGauge(reading, severity,
  exhaustsBeforeReset)` (Swift `PanelGauge`) gives the fill (the honest
  reading over 100, empty for none) and the tone (the severity, lifted to
  warning by a forecast that runs dry before the reset; the label shares
  it), `GAUGE_COLORS` the fill per tone. `tests/fixtures/gauge.json`. The
  drawing is `lib/panelGauge.js` (Cairo) / `MenuBarGauge.swift` (AppKit).
- `usageFailure` (`tests/fixtures/usage-endpoint.json`): 401 `auth_expired`
  (refresh hint), 403 `forbidden` (server words, no refresh hint), 408/424/425/
  429/5xx `transient` with `Retry-After` parsed; `transient` and
  `network_error` keep the last cards. The poll backs off
  `max(60 s * 2^(streak-1), Retry-After)`, capped at 900 s
  (`tests/fixtures/poll.json`).
- `clampPercent` → 0..100 int; `severity` comes straight from the API
  (normal/warning/critical) and also drives the top-bar glyph color.
- `alertThreshold` buckets to 0/90/100 for limit-crossing notifications. The
  notification latches (fire once at 90/100, re-arm below 85; pace fires at
  margin ≤ −1 h, re-arms at ≥ +2 h) are pure in `lib/pure/events.js`
  (`latchCrossings`, `latchPaceAlerts`; Swift `AlertLatch` / `PaceAlertLatch`)
  and pinned by `tests/fixtures/alerts.json`.
- `forecast(samples, resetsAt, now)` - burn-rate projection from timestamped
  [epochMs, percent] samples: weighted regression over the last 6 h, pruned at
  window resets, silent unless ≥3 samples span ≥30 min and pace ≥0.2%/h.
  Returns {pctPerHour, projectedFullAt, exhaustsBeforeReset, marginHours};
  `tests/fixtures/forecast.json` pins both copies (`lib/pure/pace.js`, which
  the status line and MCP import, and Swift `Model.swift`). `marginHours` is rounded half
  toward +infinity (`roundHalfUp` = `floor(x*k+0.5)/k`) in every port, and the
  fixture includes exact half-tenth ties on purpose. Drives the card sub-line, the predictive top-bar tint, a
  once-per-window exhaustion alert (fires at margin ≤ −1 h, re-arms at ≥ +2 h),
  the status line's "⚠full …" marker, and the MCP `pace` field. The status
  line + MCP share `claude-usage-history.json` in a per-user scratch dir
  (`paths.js` `scratchDir`: `$XDG_RUNTIME_DIR`, else `~/.claude` /
  `CLAUDE_CONFIG_DIR`; per-user `$TMPDIR` on macOS; never the shared /tmp),
  keyed `"<account>|<card key>"` when the caller passes the live account;
  entries that are not `[finite t, finite p]` pairs are dropped on read.
  GNOME/macOS persist pair-form history in GSettings/UserDefaults
  (bare-percent entries from old versions migrate as [0, p] and are ignored by
  the forecast).
- Reset countdown: whole seconds floored (`resetParts`), two most significant
  units, pinned for pure `formatResets`, `claude-code/stamps.js` `resetHint`
  (the compact label over the same `resetParts`) and Swift
  `ResetCountdown` by `tests/fixtures/resets.json`. Sparkline: newest 12
  samples, half-steps round up, pinned by `tests/fixtures/sparkline.json`
  (pure `sparkline` + Swift `Sparkline`).
- Session pings: `lastPing` is read from
  `${XDG_STATE_HOME:-~/.local/state}/claude-usage-panel/last-ping` on every
  platform, macOS included (the path `session-ping.sh` writes).

### Platform layer (thin, wraps the pure core)

- GNOME: `extension.js` (panel button, dropdown, alerts, sparkline), `prefs.js`
  (libadwaita, one builder per tab in `prefs/`), `lib/claudeUsage.js` + `lib/cursorUsage.js` + `lib/cost.js` do
  the I/O (Soup HTTP, subprocess), settings via GSettings schema in `schemas/`.
  Nothing on the Shell main thread may block: file walks and reads use the
  `_async` Gio calls (see `lib/codex.js`).
- macOS: `Sources/ClaudeUsagePanel/` (App, Usage, Cursor, Cost) is the
  networking + `MenuBarExtra` UI over `ClaudeUsageCore`.

### Data source (identical for all clients)

```text
GET https://api.anthropic.com/api/oauth/usage
    authorization: Bearer <token>
    anthropic-beta: oauth-2025-04-20
```

Token location: `~/.claude/.credentials.json` on Linux; the **login Keychain** on
macOS (read via `security find-generic-password`). Clients **never write the
token** - on expiry they tell the user to run any Claude Code command to refresh.
Cost (optional) runs an installed `ccusage` only (no `npx ccusage@latest`
fallback); Cursor (optional) calls `api.cursor.com`
with the user's Admin API key.

## Conventions

- **The GitHub wiki is generated** - its source of truth is `wiki/*.md` in this
  repo, auto-published to `<repo>.wiki.git` by `.github/workflows/wiki.yml`
  (`scripts/wiki-sync.sh`) on every push to main touching `wiki/**`. Never
  clone or edit the wiki repo directly; the sync overwrites it.

- **Public repo guards** (pre-commit + CI): `private-names` fails on any
  internal project/customer/work name in files, commit messages, authors
  (`scripts/check-private-names.sh`; the regex list lives OUTSIDE the repo at
  `~/.config/claude-usage-panel/private-names.txt`, old work addresses mapped
  away in a `mailmap` beside it - never a tracked `.mailmap`, it would spell
  the name out; the `private-names` CI job writes both from the
  `PRIVATE_NAMES` / `PRIVATE_MAILMAP` secrets, runs `--all` on full history
  and fails without a list, except on a fork PR; commits published before the
  guard ran are declared by id + kind + reason in
  `.github/private-names-history`, never a new one; findings print location only). `no-em-dash` bans U+2014 in every text file: use `-`.
- ESLint runs with `--max-warnings=0`; Swift with `swift format lint --strict`.
  Shell is shellcheck + shfmt (`-i 4 -ci`). All gated by pre-commit **and** CI.
- Bump `version` in `package.json`, `version-name` in `metadata.json`, and update
  `CHANGELOG.md` together when releasing (see `PUBLISHING.md`). `package.json` is
  the single source of truth for the macOS bundle version - `install.sh macos`
  reads it into the `Info.plist`; do not hardcode a version anywhere else.
- Any logic change needs its matching unit test in `tests/*.test.js` and/or
  `macos/Tests/ClaudeUsageCoreTests/` - the ports are only kept in sync because
  the tests assert the same behavior.
