# Architecture

Five clients (GNOME extension, macOS app, status line, Claude Code footer, MCP
server) over one
shared normalization contract (the API's `limits[]`). The business logic
(kinds, order, percent clamping, severity, resets) lives in **two copies, one
per language**: JavaScript `lib/pure/` and Swift `ClaudeUsageCore`. The GNOME
extension and every Node client (the status line, the MCP server, `claudectl`,
`linux/usage-bar.mjs`) import `lib/pure/` directly - `claude-code/` and `mcp/`
hold only their I/O and terminal labels, never a copy of a pure module. The
two copies are kept behaviorally identical by a shared test fixture
(`tests/fixtures/normalize.json`) - `tests/parity.test.js` asserts the JS
copy, and the Swift `NormalizeParityTests` asserts the same file.

The **Claude Code footer** (`footer/`, the `usage-footer` plugin) is a mod: a
hooks module Claude Code loads, which draws the line under the prompt
(`PromptHint`, left: model, project, branch, the engine's own hints) and the
right-hand slot (`SessionMode`, flush right: context, each plan window, cost).
It reads only what the mod API hands it (`$.session.usage()` and the
`session.measure` event) - no credentials, no network. A plugin may only import
files inside its own folder, so `footer/hooks/pure/` holds generated,
byte-identical copies of the `lib/pure/` modules it uses
(`scripts/sync-footer-pure.sh`; `--check` in pre-commit and CI) - the one
generated-copy exception to "never a copy of a pure module". Its gauges go
through `footer/hooks/gauges.js` (usageReading, panelGauge, samples keyed by
login and window), held to the shared fixtures by `tests/footer-gauges.test.js`.
It is opt-in and sits beside the Node status line, which stays its own target.

The **burn-rate forecast** is part of the same contract: `forecast(samples,
resetsAt, now)` regresses the last 6 h of timestamped percent samples (pruned
at window resets, silent unless ≥3 samples span ≥30 min at ≥0.2%/h) into
`{pctPerHour, projectedFullAt, exhaustsBeforeReset, marginHours}`. The JS
copy (`lib/pure/pace.js`, imported by `claude-code/pace.js`) and the Swift
one (`Model.swift`) are pinned by `tests/fixtures/forecast.json`. The
status line and MCP server share one sample file
(`claude-usage-history.json` in a per-user scratch dir: `$XDG_RUNTIME_DIR`,
else `~/.claude`; the per-user `$TMPDIR` on macOS; never the shared `/tmp`),
keyed by account so a switch does not blend two logins' samples; GNOME and macOS persist their own
pair-form history in GSettings / UserDefaults.

**Usage against the clock** is the same idea without any history:
`clockPace(card, now)` turns a reset time into how much of the window has gone
(5 h for a session, 7 d for a weekly - the payload never says when a window
opened) and calls a card more than 5 points over that "ahead". Pinned across
the same two copies by `tests/fixtures/pace.json`.

The **durable warehouse** is the long half of the history: one JSONL line per
poll that moved, under `XDG_STATE_HOME` (Application Support on macOS), pruned
to 90 days, written by the two panels and read by everything -
`tests/fixtures/warehouse.json`. **Event hooks** (`tests/fixtures/events.json`)
detect the crossings and resets between two polls and expand the user's command
template: each placeholder becomes a reference to a `CUP_*` environment variable,
quoted for its position, so no value is ever command text.

**Waiting on you** (`tests/fixtures/waiting.json`, asserted by
`tests/waiting.test.js` and the Swift `WaitingParityTests`) is the live-session
half of that: Claude Code hooks write `<pid>.waiting.json` next to the
registry, `Stop` marks idle (the prompt is waiting; it does not clear), and
the list joins markers to live pids only, oldest wait first.

**Pause and resume** (`tests/fixtures/pause.json`, asserted by
`tests/pause.test.js` and the Swift `Pause.swift` twin) is its write half: `lib/pure/pause.js` holds the
request, delivery and verdict shapes, `shouldDeliver` (TTL, targets, once per
request) and `pauseBindingOk` (the process it was sent to), the row state
machine, `pauseRows` (the one row join the CLI and GNOME run, and the macOS
app reads through `pause-status --json`), the summary, and the protocol texts.
The Swift twin covers only what the app reads (request, row states, summary,
row names, text cleaning, the status JSON); the delivery side is Node-only;
`claude-code/pause.js` does the 0600 file I/O under
`<state dir>/claude-usage-panel/pause/`, `pause-hook.js` delivers it (an
asyncRewake waiter + a PreToolUse backstop, claimed exactly once). Sessions
another session opened (the opener links of
`~/.config/claude-usage-panel/children.json`, `claude-code/children.js`) join
the same request with `parent` and `depth` (`lib/pure/pause-tree.js`
`pauseCascade`); the opener closes them after `pause-status --children-of`
reports their verdicts, and every wait grows by 180 s per level
(`pauseWaitSeconds`, Swift `Pause.waitSeconds`). See [[Pause]].

**Session pings and today's sessions** are the third piece of the contract
(`tests/fixtures/sessions.json`, asserted by `tests/sessions.test.js` and the
Swift `SessionsParityTests`): the ping-stamp parser and its "last 05:30 /
yesterday 05:30" formatting, the fold of one transcript line into per-day token
totals, the ranking of today's sessions, and the `claude --resume` command
built from a session's cwd + id. The transcripts are append-only and reach
hundreds of megabytes a day, so every client folds each file **once** and
thereafter only from the byte offset it stopped at, through one shared
incremental index at `~/.cache/claude-usage-panel/sessions.json`
(`~/Library/Caches/…` on macOS): whichever client runs keeps it warm for the
others, and the status line only ever reads it.

```text
claude-usage-panel@fschmutz.github.io/   # GNOME Shell extension (GJS / ESM)
├── extension.js        # panel button, dropdown, alerts, sparkline
├── prefs.js            # libadwaita preferences: builds one page per tab
├── prefs/              # one builder per preferences tab
│   ├── general.js      # General tab: top bar, polling, alerts, event command
│   ├── updates.js      # General tab: the update group
│   ├── accounts.js     # Accounts tab: saved logins and auto-switch
│   ├── sessions.js     # Sessions tab: today's sessions, saved snapshots
│   ├── pings.js        # Sessions tab: scheduled session pings
│   └── integrations.js # Integrations tab: cost, Cursor, Waiting, Pause, Awake, OpenAI Codex
├── stylesheet.css
├── schemas/            # GSettings schema
├── po/                 # translation catalogs (compiled to locale/ at pack time)
└── lib/
    ├── pure.js         # barrel over pure/ - the one import path for the pure logic
    ├── pure/           # THE JS contract, no gi imports: GNOME and every Node client import it
    │   ├── usage.js    # normalization, severity, resets, alert thresholds, HTTP failures
    │   ├── pace.js     # clock pace + burn-rate forecast
    │   ├── cursor.js   # Cursor team-spend summary
    │   ├── warehouse.js# the 90-day history rules
    │   ├── events.js   # event-hook detection + command expansion
    │   ├── poll.js     # adaptive polling + section refresh orchestration
    │   ├── pings.js    # session-window planner
    │   ├── sessions.js # ping stamps, transcript fold, ranking, resume command, terminals
    │   ├── accounts.js # named-account rules, Keychain item names, the auto-switch
    │   ├── accountStore.js # the store's step ORDER (sync back, refresh lock, pending mark, rename journal), run by both JS ports
    │   ├── accountMoves.js # Claude Code's move approvals for every pair of saved logins (approvedAccountMoves, knownAccounts)
    │   ├── notices.js  # account health, inline notices, button outcomes, switch rotation
    │   ├── codex.js    # named OpenAI Codex logins
    │   ├── snapshots.js# the claudectl snapshot summary the preferences show
    │   ├── layout.js   # dropdown geometry (GNOME-only: no Swift mirror)
    │   ├── waiting.js  # waiting-on-you list: hook events, markers, age, focus plan
    │   ├── pause.js    # pause / resume: request, delivery and verdict shapes, row state, waiter ownership
    │   ├── pause-protocol.js # the PAUSE / RESUME protocol texts a session receives (Node-only prose)
    │   ├── pause-tree.js # the pause cascade: child sessions nested under their opener, the scaled wait
    │   ├── leftovers.js# what a session left running: job vs harness, redaction, grouping (Node-only)
    │   ├── board.js    # the session board: waiting + pause + today's sessions joined per session id
    │   ├── awake.js    # keep-awake: session math, the battery/thermal floors, the recovery journal
    │   ├── awake-power.js # keep-awake platform half: the four sudo commands, every argv, pmset/sysfs/thermal parsing
    │   └── json.js     # strict JSON-type reads (num, isObject) every pure module shares
    ├── claudeFiles.js  # the live credentials + oauthAccount, read one way
    ├── claudeUsage.js  # /oauth/usage fetch (live or saved token)
    ├── accounts.js     # the account store's GJS port (Gio async) for pure/accountStore.js
    ├── accountsSection.js # the dropdown's Accounts rows
    ├── noticeRow.js    # one inline notice row: severity dot, sentence, one repair button
    ├── panelGauge.js   # the top bar's live gauge (Cairo over pure panelGauge)
    ├── codex.js        # the Codex store's GJS I/O (auth.json + recorded rate limits)
    ├── codexSection.js # the dropdown's optional OpenAI Codex section
    ├── cost.js         # optional ccusage cost (subprocess)
    ├── cursorUsage.js  # optional Cursor Admin API spend
    ├── cursorSection.js# the dropdown's Cursor section
    ├── secretStore.js  # the Cursor key in the system keyring
    ├── sessionIndex.js # incremental fold of ~/.claude/projects → today's sessions
    ├── sessionsSection.js # the dropdown's today's-sessions rows + terminal launch
    ├── waiting.js      # live-session registry + waiting markers (GJS I/O)
    ├── waitingSection.js # the dropdown's waiting-on-you rows + focus
    ├── boardSection.js # the merged / tabbed Sessions section: draws what the session group hands it
    ├── sessionGroup.js # waiting + pause + today's sessions + the board: read each, draw once per layout
    ├── pause.js        # pause / resume rows from the claudectl store (async reads; the panel never writes)
    ├── pauseSection.js # the dropdown's Pause all / Resume all, per-session Pause + state, via claudectl
    ├── awake.js        # the awake session + journal (async reads) and the claudectl argv
    ├── awakeSection.js # the dropdown's Awake controls, countdown badge and recovery warning
    ├── samples.js      # the per-limit sample history, the forecasts and the alert latches
    ├── sessionPing.js  # reads/writes the systemd units + the last-ping stamp
    ├── sessionPingUnit.js # the unit text itself (pure, shared with install.sh)
    ├── snapshots.js    # reads the claudectl snapshot store (async), for Reopen and the preferences
    ├── claudectl.js    # runClaudectl: find the CLI, run it, notify a refusal in its own words
    ├── statusSection.js # the extra-usage row and the status block (cost, Updated, session pings)
    ├── savedSessions.js # the header's Reopen, Save and autosave-pause buttons over claudectl session
    ├── autosaveBanner.js # the amber "Autosave paused" strip under the header
    ├── warehouse.js    # the 90-day history file I/O
    ├── usageCard.js    # one limit row of the dropdown
    ├── bar.js          # progress bar + clock caret, sized from their allocation
    ├── headerBar.js    # the dropdown's top row and its icon buttons
    ├── tooltip.js      # hover titles for those buttons
    ├── widgets.js      # small St helpers shared by the sections
    ├── http.js         # one promise around Soup
    ├── proc.js         # one promise around Gio.Subprocess
    ├── wakeWatch.js    # resume-from-suspend + network-back signals that trigger a poll
    ├── focusService.js # RaiseWindow on D-Bus: claudectl session focus raises a gnome-terminal window
    ├── fs.js           # read + atomic write
    └── paths.js        # every on-disk path the extension uses

macos/                  # native SwiftUI MenuBarExtra app (SwiftPM)
└── Sources/
    ├── ClaudeUsageCore/          # Foundation-only mirror of pure.js (tests on Linux)
    │   ├── Model.swift               # normalization, pace, forecast
    │   ├── CursorModel.swift         # Cursor spend math
    │   ├── Accounts.swift            # named-account rules
    │   ├── AutoSwitch.swift          # auto-switch rule (autoSwitchTarget)
    │   ├── AccountRename.swift       # rename rules (renameRefusal, renameKey)
    │   ├── AccountMoves.swift        # move approvals (accountMovesPlan, loginKey)
    │   ├── LiveLogin.swift           # parseCredentials + countClaudeProcesses
    │   ├── Notices.swift             # account health, inline notices, button outcomes, rotation
    │   ├── Codex.swift               # named OpenAI Codex logins (twin of pure/codex.js)
    │   ├── Warehouse.swift           # the 90-day history rules
    │   ├── EventHooks.swift          # event-hook detection + expansion
    │   ├── Sessions.swift            # ping stamps, transcript fold, ranking, resume
    │   ├── SessionPing.swift         # the launchd plist text (twin of sessionPingUnit.js)
    │   ├── WindowPlanner.swift       # session-window planner (twin of pure/pings.js)
    │   ├── Snapshots.swift           # the claudectl snapshot summary
    │   ├── Waiting.swift             # waiting-on-you list (twin of pure/waiting.js)
    │   ├── SessionBoard.swift        # the session board join (twin of pure/board.js)
    │   ├── Pause.swift               # pause / resume shapes, row state, summary (twin of pure/pause.js)
    │   ├── HttpFailure.swift         # usage-endpoint error bodies, transient statuses
    │   ├── ShellQuote.swift          # POSIX single-quoting
    │   ├── DataProvenance.swift      # official vs estimated figures
    │   ├── UpdateStatus.swift        # parsed `auto-update.sh --status --json`
    │   ├── ReleaseTags.swift         # newest released tag from the smart-HTTP ref list
    │   ├── NotifyScript.swift        # the osascript argv for one notification
    │   ├── Countdown.swift           # the "Resets in 3h 05m" countdown + sparkline
    │   ├── PlanLabel.swift           # header plan label from the credentials (twin of pure/usage.js planLabel, pinned by tests/fixtures/plan-label.json)
    │   ├── Awake.swift               # keep-awake session math, state and recovery journal (twin of pure/awake.js)
    │   ├── AwakePower.swift          # the floors' platform half and every awake command (twin of pure/awake-power.js)
    │   ├── PollSections.swift        # the sections after each poll: sectionCards + the deadline (twin of pure/poll.js)
    │   ├── ExclusiveLock.swift       # the shared lock-file protocol's decisions (twin of claude-code/excl-lock.js)
    │   ├── Setting.swift             # @Setting: one preference straight through UserDefaults
    │   ├── Shell.swift               # the one way the app runs a child process, with a deadline
    │   └── PrivateFile.swift         # the one 0600 atomic write both credential stores use
    └── ClaudeUsagePanel/
        ├── ClaudeUsagePanelApp.swift # the App + MenuBarExtra scene, palette
        ├── UsageModel.swift          # the view model
        ├── MenuBarGauge.swift        # the menu bar's live gauge (AppKit over PanelGauge)
        ├── PopupView.swift           # the popup's views
        ├── SettingsView.swift        # the Settings window
        ├── Usage.swift               # the UsageEndpoint protocol + the ephemeral-session fetch
        ├── Cost.swift                # ccusage via Process
        ├── Cursor.swift              # Cursor Admin API
        ├── KeychainStore.swift       # the Cursor key in the login Keychain
        ├── Accounts.swift            # accounts in the model, manual + auto switch
        ├── AccountStore.swift        # the account store's I/O (file + Keychain)
        ├── AccountUsage.swift        # a saved login's usage: token, locked refresh, fetch
        ├── AccountsView.swift        # accounts in the popup and Settings
        ├── NoticeRow.swift           # one inline notice row + the button-local outcome
        ├── Codex.swift               # the Codex vault in the model
        ├── CodexStore.swift          # the Codex store's I/O (auth.json, recorded limits)
        ├── CodexView.swift           # the optional Codex section in the popup and Settings
        ├── Sessions.swift            # the same index + the terminal launch (osascript)
        ├── Waiting.swift             # live-session registry + waiting markers + focus
        ├── PauseState.swift          # pause / resume through claudectl, followed until terminal
        ├── PauseView.swift           # the opt-in Pause section in the popup and Settings
        ├── AwakeState.swift          # the awake session: the caffeinate child, the journal, the floors
        ├── AwakeStore.swift          # the awake files, the shared lock and the pmset calls
        ├── AwakeView.swift           # the opt-in Awake section in the popup and Settings
        ├── SessionBoardView.swift    # the merged / tabbed Sessions section in the popup
        ├── SavedSessions.swift       # the claudectl snapshot store and the autosave pause
        ├── AutosavePauseBanner.swift # the amber "Autosave paused" strip in the popup
        ├── SessionPing.swift         # the launchd agent (twin of the systemd units)
        ├── SessionPingSettings.swift # session pings as the UI sees them
        ├── LaunchAgent.swift         # what the two launchd agents share
        ├── LoginItem.swift           # start at login (SMAppService)
        ├── Updates.swift             # update status for Settings
        └── UpdateState.swift         # when to re-check it

claude-code/            # the Node clients' I/O over lib/pure/ (installed with it under ~/.claude/claude-usage-panel/)
├── statusline.js       # status line: renders from Claude Code's stdin - no network
├── transcript-tokens.js# a transcript's token totals (the pure session fold) + their incremental on-disk cache
├── jsonl-tail.js       # the one incremental JSONL reader: transcript totals and the MCP session index
├── pace.js             # the shared sample history + withPace (the math is pure/pace.js)
├── stamps.js           # the compact "3h06m" reset countdown (over pure/usage.js resetParts)
├── paths.js            # every state/cache/config path, derived from one `io`
├── accounts.js         # openStore(io): the account store - list, save, switch
├── accounts-usage.js   # a saved login's usage: token, locked refresh, fetch, usage cache
├── private-fs.js       # readJSON + writeAtomic: the one atomic write (stores, scratch files, settings edits)
├── excl-lock.js        # the one lock-file mutex: owner token, stale takeover by rename (awake, refresh, pause)
├── procs.js            # /proc/<pid>/stat, pid liveness, the one "is this claude" test, pid identity
├── registry.js         # openRegistry(io): live sessions from Claude Code's registry, checked against procs
├── is-main.js          # isMain(import.meta.url): the run-when-executed guard of every entry point
├── codex.js            # openCodexStore(io): saved Codex logins + what the CLI recorded
├── login-usage.js      # which login's usage, and how its auth failure is labelled
├── tabs.js             # openTabs(io): the registry plus snapshots, autosave, the launch
├── close.js            # claudectl session close: SIGTERM claude, SIGHUP its tab's shells, pids re-checked before each signal
├── terminals.js        # the panels' terminal setting + how each terminal gets a tab per session
├── layout.js           # which window and tab each session sits in (tmux, kitty, WezTerm, iTerm, Terminal.app)
├── gnome-terminal.js   # the windows and tab order `session open` created there; focus selects the tab
├── cli-help.js         # --help at every depth of claudectl, answered before any command runs
├── tools.js            # finding and querying tmux / ps / osascript from a scheduler's minimal PATH
├── account-cli.js      # `claudectl account`: the CLI over the account store
├── account-exec.js     # `account exec`: a command run as a saved login in a throwaway config dir
├── account-chrome.js   # `account chrome`: an isolated Chrome profile per saved account, for Claude-in-Chrome
├── chrome-extension.js # installs the Claude extension into that profile (main Chrome copy or CRX)
├── cdp.js              # the minimal DevTools client (port file, page targets, one WebSocket)
├── account-chrome-check.js # `account chrome --check`: probe Claude-in-Chrome per account, reasons
├── account-login.js    # `account login`: a fresh sign-in for a dead saved login, in its own Chrome
├── authorize-click.js  # `account login`'s Authorize click through DevTools: focus, click, redirect, named steps
├── codex-cli.js        # `claudectl codex`: the CLI over the Codex store
├── session-cli.js      # `claudectl session`: the CLI over tabs.js
├── waiting.js          # live registry + waiting markers; focus via layout.js
├── waiting-hook.js     # Claude Code hook: mark / clear `<pid>.waiting.json`
├── waiting-cli.js      # `claudectl waiting`: list and focus
├── pause.js            # openPause(io): the pause request, deliveries, verdicts, waiter locks, checkpoints
├── pause-hook.js       # Claude Code hook: asyncRewake waiter (SessionStart / Stop) + PreToolUse backstop
├── pause-cli.js        # `claudectl session pause | resume | report | pause-status | leftovers`
├── pause-snapshot.js   # the snapshot a pause leaves: taken at send, refreshed at each end
├── children.js         # the opener links (children.json): which live session opened which
├── mail.js             # openMail(io): messages between sessions of every login, taken once by the pause waiter
├── mail-cli.js         # `claudectl session send | inbox | peers`
├── leftovers.js        # what each session left running: the process table + CLAUDE_CODE_SESSION_ID
├── move-check.js       # `account check-moves`: agents a switch stopped, from the transcripts since it (Node-only)
├── awake.js            # openAwake(io): the awake session, the recovery journal, the lock, the readings
├── awake-worker.js     # the detached holder: owns the inhibitor child and the floors for one session
├── awake-cli.js        # `claudectl awake`: status, on, off, extend, recover
├── routines.js         # openRoutines(io, NAME): a saved login's cloud routines (CCR triggers API), the prompt edit
├── routine-cli.js      # `claudectl routine`: list, get, update (dry run; --execute needs the name typed)
└── claudectl.js        # the claudectl entry point: dispatches to the groups

mcp/                    # MCP server (Claude Code, Cursor…)
├── server.js           # stdio JSON-RPC transport + get_usage; also the npx bin
├── tools.js            # tool schemas, renderers, the account tool calls
├── sessions.js         # today's sessions + session-ping index
├── waiting.js          # the `waiting` tool (sessions blocked on the user)
├── awake.js            # the `awake` tool (status + start/stop; never closed-lid mode)
├── codex.js            # the OpenAI Codex tools (vault + the recorded rate limits)
└── warehouse.js        # the 90-day usage history reader

linux/usage-bar.mjs     # one-line usage for any bar (waybar, polybar, i3blocks…)
Casks/                  # the Homebrew cask, pinned to each release
plugin/                 # Claude Code plugin wrapping the MCP server
footer/                 # usage-footer plugin: the line under the Claude Code prompt (a mod)
├── hooks/register.tsx  # the events: usage, session env, permission mode; the two render hooks
├── hooks/footer.tsx    # what is drawn: identity + engine hints left, meters flush right
├── hooks/gauges.js     # card -> reading -> tone over lib/pure; samples + toast latch
├── hooks/pure/         # generated copies of the lib/pure modules it imports
└── tests/              # `claude plugin test footer`
docs/                   # GitHub Pages site + the /install bootstrap
install.sh              # installer entrypoint: argument loop + dispatch
scripts/install/        # one file per target, sourced by install.sh
├── ui.sh               # info/ok/skip/act and the --dry-run wrapper
├── scheduler.sh        # the systemd-timer / launchd-agent / cron triple, once
└── gnome.sh macos.sh node.sh footer.sh cli.sh autoupdate.sh sessionping.sh cost.sh waiting.sh pause.sh awake.sh targets.sh
scripts/auto-update.sh  # daily: newest released tag → ff-only → install.sh update
scripts/session-ping.sh # scheduled: 1-turn haiku ping so the 5h window opens on time
scripts/awake-backstop.sh # every minute: undo an awake session's machine changes from the journal alone
scripts/lib.sh          # log/say/die/lock, shared by the two standalone workers
scripts/pack-gnome.sh   # assemble the extension dir (install.sh gnome + the release zip)
scripts/json-edit.mjs   # the one JSON reader/writer install.sh drives
scripts/install/hooks-edit.mjs # merge/drop the waiting hooks in settings.json
scripts/lib/json-file.mjs # load / follow symlinks / atomic mode-keeping save, shared by both editors
scripts/version-sites.sh# every place the version is written, read by bump + check
scripts/sync-footer-pure.sh # copy (or --check) the lib/pure modules the footer imports
```

## Staying current

`scripts/auto-update.sh` is the daily worker; the `autoupdate` install target only
schedules it (systemd user timer · launchd agent · cron). It compares the highest
released `vX.Y.Z` tag on `origin` against the **deployed** version (the
`installed-version` stamp every successful `install.sh` writes, never the
checkout's `package.json`), and on a newer one does `merge --ff-only` **to that
tag** + `install.sh update` - which reinstalls only the targets already
installed. Every other situation (dirty worktree, diverged or detached branch, no
remote, offline, lock held) is a logged skip, never a modification. So **a release
reaches users when its tag is pushed**, not when `main` moves.

Three state files under `<state dir>/claude-usage-panel` carry that decision
between runs, and all three are written by `install.sh`, not only by the daily
job: `installed-version` (what the clients run), `checkout-path` (where the
checkout is, so the extension's copy of the worker can find it without a
scheduled job) and `update-pending` (a reinstall that was owed and
did not finish - retried until it does). `install.sh` also links
`auto-update.sh` there to the checkout's script: the one fixed path the macOS
app runs, after checking that the link, the script and the directories above
it belong to the user and nobody else can write them, so no path it runs is
read out of a file. The GNOME extension adds
`loaded-version` at enable(), which is how `--status` can say "installed 2.2.0,
running 2.1.0 - log out and back in" instead of "up to date".

## Data source

`GET https://api.anthropic.com/api/oauth/usage` with the local OAuth token and the
`anthropic-beta: oauth-2025-04-20` header. The response's `limits[]` array (kind / percent /
severity / resets_at / scope.model) drives one card per limit. Everything is read-only with
respect to the credentials. The status line and the footer are the exceptions: they render only
from what Claude Code pipes on stdin / hands a mod - no credentials, no network.

## Quality

`pre-commit` runs locally and in CI on every push (the `lint` job). The hook list lives in
[`.pre-commit-config.yaml`](https://github.com/fschmutz/claude-usage-panel/blob/main/.pre-commit-config.yaml);
beyond the file-hygiene set it runs `gitleaks`, `private-names` + `private-names-message`,
`eslint`, `shellcheck`, `shfmt`, `markdownlint`, `actionlint`, `zizmor`, `no-em-dash`,
`swift-format`, `footer-pure-sync` (the footer's lib/pure copies), `check-versions`, `file-size`
(the 700-line ceiling), `i18n-catalogs` and `knip`
(unused files, exports and dependencies; `knip.jsonc`).
The attribution guard is not a hook - it needs the pull request - but it belongs to the same
set: `scripts/attribution-guard.sh` fails a commit author, committer or `Co-authored-by:`
trailer that [`.github/attribution-allow.txt`](https://github.com/fschmutz/claude-usage-panel/blob/main/.github/attribution-allow.txt)
does not name, and an assistant footer in a commit message or in the pull request body. It is
copied byte for byte from the shared template repository, with
`scripts/tests/attribution-guard-test.sh` + `scripts/tests/fixtures/` as its suite; fix a rule
there and copy it again rather than forking it here. `npm test` + `swift test` cover the
pure logic and the cross-port parity contract; the rest of CI is on [[CI]].
