# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/), and the project aims to follow
semantic versioning.

## [Unreleased]

### Changed

- Auto-switch spends the week that ends first. With the same trigger (the
  active account at the threshold, a candidate 15 points under it, 5 min
  cooldown), it now picks the eligible account whose weekly limit resets
  soonest, so unused quota on a week about to restart is not lost; equal or
  unknown resets fall back to the most headroom, then the name. An account
  with no known reset ranks after those with one. The reset is the weekly
  card's, else the one the panels keep in `.weekly-resets.json`. Same rule in
  the GNOME panel, the macOS app and the status line hint.

### Added

- A pause leaves a snapshot, `pause-<sent at>-<id>`: every open session is
  saved when the pause is sent (window and tab while each is still open, so
  a session that never answers or a panel click still gets one), then
  refreshed at the last `claudectl session report` and at the end of
  `pause --wait`, a paused session closed since keeping its sent-time row.
  `claudectl session open` and Reopen bring them back after a shutdown;
  `pause --wait --json` carries the label as `snapshot`; the newest 48 are
  kept.
- Every button in the GNOME dropdown and the macOS popup and Settings says
  what it does on hover (and as its accessible name): Pause all, Resume all,
  the per-session Pause, the board's tabs and rows, Awake, account and Codex
  rows, the accounts notices' repair buttons, Resume autosave, Save, Rename,
  Remove, the update buttons.
- Pause cascade for child sessions. When the tool that opens sessions from
  other sessions keeps a registry (`~/.config/claude-usage-panel/children.json`:
  `registryDir`, `closeChildrenCommand`), a pause names every live descendant
  of its targets in ONE request, nested under the session that opened it.
  That session waits for its children's verdicts with the new
  `claudectl session pause-status --children-of ID [--wait]`, closes the ones
  that answered SAFE and keeps their resume lines; nothing is re-sent from
  inside a session, so nothing is superseded. Default waits grow by 180 s per
  level of children, and the terminal and both panels draw children indented
  under their main. No config: pause works as before.

### Fixed

- A switch no longer stops running agents. Claude Code asks "This session
  belongs to another account" after a login change and kills the session's
  subagents and workflow agents until it is answered. `claudectl account
  save` and `use`, the panel switch and the auto-switch (GNOME, macOS) now
  write Claude Code's own "don't ask again" answer, `approvedAccountMoves`
  and `knownAccounts` in `~/.claude.json`, for every directed pair of saved
  accounts. Only those two keys are merged, existing entries are kept, the
  file is re-read just before an atomic replace and keeps its mode.
  `claudectl account approve-moves [--dry-run|--check]` does it on demand;
  `--check` exits 1 when a pair is missing, and `claudectl account
  check-moves [--json]` exits 1 when a transcript written since the last
  switch shows a subagent, background task or workflow agent stopped by it.

- Waiting hooks: a clear (PreToolUse, PostToolUse, UserPromptSubmit, SessionEnd) removes the waiting marker only when the marker is older than the hook process, so a clear that runs late from an async hook no longer wipes the permission wait that opened meanwhile.
- `install.sh` no longer doubles a hook or the status line the user put
  behind a wrapper (`node-hook.sh '<script>'`): a command that runs our
  script is ours whatever launches it, an update keeps the launcher and the
  user's own keys (`async`), and drops a second copy of ours in one event.

## [3.13.0] - 2026-12-02

### Added

- Pause the session autosave until the next boot: `claudectl session autosave
  pause | resume | status`, and a pause icon in both dropdown headers. While
  paused, the scheduled runs write and prune nothing, so the newest snapshot
  stays the one Reopen brings back; Save still writes. Both panels show an
  amber "Autosave paused" strip with a Resume button and two amber bars in
  the top-bar gauge. The pause ends by itself at the next boot.
- `claudectl routine list | get | update`: the claude.ai cloud scheduled
  tasks of any saved login, read with that login's own token, and a prompt
  change without opening claude.ai. `update` is a dry run (diff, account,
  schedule, next run) unless `--execute` is given; `--execute` applies only
  after the routine's name is typed at the terminal (refused without one and
  under a Claude Code session, its env or a claude ancestor), refuses a
  routine that moved since the diff, backs the old routine up 0600 under the
  state dir's `routines/`, sends the live `job_config` with only the prompt
  swapped, and exits 0 only when every prompt copy the routine had reads
  back the new one and nothing else in its `job_config` moved. Output is
  printed with control characters escaped.
- `claudectl account login NAME` (and `--expired` for every saved login
  whose token is gone or refused): a fresh sign-in for a dead saved login
  without touching the current one. `claude auth login` runs in a throwaway
  config dir with its browser step in NAME's own Chrome (`account chrome
  --devtools`), which it drives through a loopback DevTools port: window to
  the front (claude.ai keeps Authorize disabled until its window has focus,
  which a background-opened window on GNOME Wayland never gets: why a human
  click did nothing), the Authorize click, the redirect to the CLI's
  localhost callback (or a code page's code to the CLI's stdin, never
  printed), then that Chrome closed; a failure names its step. The hCaptcha
  challenge claude.ai answers a DevTools click with, and the click in a
  Chrome already open without DevTools, are handed to the human while the
  wait goes on; the login lands in NAME's profile. A sign-in
  as another account is not saved, a profile signed out of claude.ai is
  refused up front with the sign-in step, and the page opens alone
  (`account chrome --only`); `--wait=S` and `--dry-run`. With claudectl
  installed, the panels' "Copy sign-in command" button now copies it instead
  of `claude auth login` (which replaces the current login); pinned for both
  ports by `reloginCommand` in `tests/fixtures/notices.json`.
- `claudectl account chrome [NAME] --check [--json]`: probes Claude-in-Chrome
  as NAME (`claude -p --chrome`, tabs_context_mcp, read as stream-json) and
  prints CONNECTED, NOT CONNECTED with the reasons read from the files (native
  host, manifests, extension, claude.ai sign-in, Chrome running) or
  INCONCLUSIVE, exit 0 only when connected; then probes every other saved
  account in turn to say which one the extension answers.

### Changed

- The scheduled `claudectl session autosave` (every 30 min) also writes the
  current login back into its saved profile, with no network and no refresh,
  so the tokens Claude Code rotated are kept when no panel polls (locked
  screen, no GNOME) and the login is then replaced outside claudectl.
- `claudectl account chrome` takes the current login when NAME is left out,
  and prints the profile's real state (claude.ai signed in or not, extension
  installed or missing) instead of a fixed "first launch" line. The sign-in tab
  opens only on a signed-out profile; `--dry-run` also prints the tabs it would
  open and where a missing extension would come from.
- `claudectl account chrome` installs a missing Claude extension by itself
  (Linux), before Chrome starts: copied from the main Chrome's profile that has
  it, else downloaded from the Web Store's update service, and registered in the
  profile's Preferences with the permissions its manifest declares. The Web
  Store page (`chromewebstore.google.com/detail/claude/<id>`) opens only when
  that cannot happen (macOS, the profile's Chrome running, a failed install).
  The extension's own claude.ai sign-in (it pairs with Claude Code only once
  signed in) is read from its storage key names (`tokenOrg` / `tokenScope`): until it is, each launch opens
  the extension's page on its Sign in button, and `--check` gives it as the
  reason. A `SingletonLock`
  left by a crashed Chrome no longer counts as running.

### Fixed

- macOS Settings ▸ Saved sessions no longer reads "Every 30 minutes" when the
  autosave agent is not loaded: it says paused, or not running until the next
  login.
- `claudectl account exec` no longer passes Volta's `_VOLTA_TOOL_RECURSION`
  flag to the command it runs: the same inherited marker that broke every
  node hook of a reopened session also broke those of
  `account exec NAME -- claude`.
- `account exec`: the dir's `.exec-seed` is a salted scrypt digest of the
  tokens copied in, no longer a bare sha256 of a credential (CodeQL
  js/insufficient-password-hash). A dir an older version seeded is still
  read: its copy is written back only when it expires after the profile's.
- usage-footer: `claude plugin validate --strict` passes on Claude Code
  2.1.331, which typechecks the hooks without allowJs and failed on TS7016
  for every plain-JS import. `scripts/sync-footer-pure.sh` now writes the
  `.d.ts` of `gauges.js` and each `pure/` copy with the pinned TypeScript,
  and `--check` fails on a stale one. The pinned-tool install of
  `knip.sh`, `typecheck-footer.sh` and the sync is one helper,
  `scripts/lib/pinned-npm.sh`.
- GNOME: locking the screen no longer kills a saved login. destroy() (every
  lock) aborted the panel's HTTP session with a token refresh still on it; the
  server had rotated the refresh token, the answer was dropped, and the profile
  kept the spent one ("token refresh rejected (HTTP 400)"). The exchange now
  runs on a session of its own that nothing aborts, and its tokens are stored.
- `claudectl account exec NAME` no longer writes a copy it never rotated over
  NAME's profile: when a panel refreshed NAME during the run, the dir's
  spent refresh token went back into the store. The dir now records a hash of
  the tokens it was seeded with (`.exec-seed`) and only a login the command
  rotated is written back. A run also starts with at least an hour of token
  left (refreshed first, under the lock), so a panel has no reason to refresh
  NAME under a running command.

### Security

- `claudectl account login` clicks Authorize, and reads a code page's code,
  only on claude.ai or claude.com over https. It found the page by our
  authorize request's state alone, so any page carrying that state in its
  URL under an `/oauth/authorize` path would have been clicked.

## [3.12.3] - 2026-11-19

### Fixed

- `claudectl account chrome` refuses a downloaded or copied extension whose manifest version is not a
  plain dotted number (it names the folder laid under the profile) and bounds what one zip entry may
  inflate to (64 MiB), so a hostile archive can neither leave the profile nor exhaust memory.
- The pause protocol no longer points a workflow's resume call at the script
  copy beside the checkpoint, which the Workflow tool always refuses (it sits
  outside the dirs the session can read). The checkpoint records the
  `scriptPath` the tool returned plus `resumeFromRunId`, the copy is a backup
  only, and the resume protocol requires the run id on every call so a
  relaunch keeps the finished agents' results.

- A terminal opened by `claudectl session open` (or a resume after pause)
  no longer inherits Volta's `_VOLTA_TOOL_RECURSION` flag from claudectl's
  own node. With it, every node hook and status line of the reopened Claude
  session failed with "Volta error: Node is not available". The flag is
  dropped from the spawn environment and unset at the head of every
  `bash -lc` launch (one helper, `loginShell`, for every terminal, tmux and
  the GNOME event command; the macOS app is not started by Volta).

- **The footer installed by `./install.sh footer` never loaded.** The
  installer's marketplace held a link to the checkout's `footer/`, and Claude
  Code refuses a plugin whose files resolve outside its marketplace (`claude
  plugin list`: "Path escapes plugin directory", 2.1.318 and 2.1.319). The
  marketplace now holds a copy, rewritten on every install and update; an
  update turns a 3.12.1 link into a copy, so an installed footer starts
  loading after the next daily update. CI now installs the footer with the
  pinned CLI and fails unless it loads (`scripts/check-footer-install.sh`).

### Security

- The picomatch GHSA-fc5q-39xc-vjpf hold is gone: the advisory no longer
  matches the knip tree (picomatch 4.0.7), so the stale entry failed `deps`.

## [3.12.2] - 2026-11-18

### Changed

- CI runs every Node job on the active LTS (26) beside the engines floor
  (22). Pinned tools bumped: claude-code 2.1.322, knip 6.44.2, ccusage
  20.0.48, zizmor 1.32.0, the bash 3.2 image.

### Fixed

- Installer tests put only `node` on PATH, so a real `claude` CLI installed
  next to node can no longer replace the sandbox stub. The MCP
  unwritable-store test now fails its write under root too.

### Security

- picomatch GHSA-fc5q-39xc-vjpf (ReDoS, no patched release) declared in
  `.github/dependency-holds`: it reaches only knip's dev tree, fed by the
  repo's own globs. Nothing installed by `install.sh` ships it.

## [3.12.1] - 2026-11-09

### Removed

- **`claudectl account chrome --fill-google`** (added in 3.12.0). Google
  rejects a Chrome running with DevTools enabled ("This browser or app may not
  be secure", measured live), and the fill needed DevTools. A profile signs in
  with the link claude.ai mails, opened with `--url=<link>`.

## [3.12.0] - 2026-11-09

### Added

- **An isolated Chrome per account.** `claudectl account chrome NAME` opens
  Google Chrome with a profile of its own for NAME (0700, kept in the state
  dir; the main profile untouched), so Claude-in-Chrome pairs it with
  NAME's sessions only. Sign in to claude.ai and add the extension once per
  profile; later launches open the page you name. `--fill-google` fills
  that window's Google sign-in from credentials a password manager wrapper
  injects (e.g. a `bw` wrapper): only on
  `https://accounts.google.com`, only after a typed `yes`, values never
  printed and removed from the environment before Chrome starts.
- **Messages between sessions, across logins.** `claudectl session send
  NAME -- TEXT` queues a message for a running session, `peers` lists every
  session a message can reach with the login it runs as, `inbox` what is still
  queued. The pause waiter (`./install.sh pause`) wakes the recipient with it
  exactly once, naming the sender and the reply command. Sessions started by
  `claudectl account exec` are reached too: `peers` reads their config dirs,
  and `exec` now carries the waiter hooks (and no other hook) into them.
- **Run a command as another saved login.** `claudectl account exec NAME --
  CMD` gives CMD a throwaway Claude Code config dir holding only NAME's login,
  so `claude -p ...` acts as NAME while the current login, running sessions
  and `~/.claude` stay untouched. Stale tokens are refreshed first, rotated
  ones written back to NAME, the dir removed on exit (and swept after a
  crash); the current login is refused.
- **Pause: a double check from the process table.** `claudectl session
  leftovers` lists every job a session, open or closed, left running: each
  process carrying its `CLAUDE_CODE_SESSION_ID` that is not a hook or an MCP
  server, grouped by the job that started it, orphans marked. A pause names
  what it already sees, the protocol force-stops every listed agent and
  workflow (a "completed" label included) and gates on `leftovers` finding
  nothing; `pause --wait` asks a session that answered SAFE with jobs still
  running once more, then fails (exit 3) on what survives and prints a
  `kill` line for closed sessions' orphans. The resume protocol runs it
  after reading the checkpoint. Nothing is killed by claudectl. A process
  table that cannot be read fails the check instead of reading as clean, and
  secret-looking values in command lines print as `***`.
- **macOS: Settings ▸ General ▸ Menu bar shows** picks the worst limit or
  the current session, like the GNOME **Top bar shows** (UserDefaults
  `panelMode`, default worst).
- **Claude Code footer: the line under the prompt, as a plugin.** A new
  `usage-footer` plugin (`footer/`, listed in `.claude-plugin/marketplace.json`)
  is a Claude Code mod that redraws the line under the prompt: model, project,
  git branch and Claude Code's own hints (agents, `esc to interrupt`) on the
  left; `context`, `session` (only when the plan has a 5 h window) and `week`
  gauges flush with the right edge, with the clock tick, a `▲` when the burn
  rate runs out before the reset, the reset countdown and the session cost;
  a toast at 90% and 100%. It reads only what Claude Code hands a mod - no
  credentials, no network - and drops detail as the terminal narrows.
  Its gauges follow the shared contract (`usageReading`, `panelGauge`): a
  window with no number or whose reset has passed reads `–` over an empty
  track, never 0% or a stale percent; burn-rate samples are kept per login and
  window and merged across sessions, and the toast latch survives a reload.
  Opt-in and a target of its own: `./install.sh footer` writes a directory
  marketplace of its own (`claude-usage-panel-local`, never the public name),
  installs the plugin, checks `enabledPlugins`, and only then replaces the
  status line; it refuses a symlinked `~/.claude/settings.json`, and
  `--uninstall footer` removes only the marketplace it added. `update` never
  swaps the status line for the footer. Without a clone: `/plugin marketplace add
  fschmutz/claude-usage-panel`, then `/plugin install
  usage-footer@claude-usage-panel` (the installer counts that one as the
  footer too). Settings follow `CLAUDE_CONFIG_DIR` when it is set; `update`
  of an installed footer only refreshes its folder; a bare install no
  longer adds the status line back once the footer is in, and naming both
  installs the footer alone. Details:
  [wiki/Footer](https://github.com/fschmutz/claude-usage-panel/wiki/Footer).
- `scripts/sync-footer-pure.sh` keeps the footer's copies of the `lib/pure/`
  modules it imports (a plugin may only import its own files) byte-identical
  to their source; `--check` runs in pre-commit (`footer-pure-sync`) and CI.
  The `plugin-validate` job validates `footer/` and runs `claude plugin test
  footer`, on the pinned CLI, now 2.1.318 - whose validator wants an icon,
  so both plugins ship the project's app icon. `scripts/typecheck-footer.sh`
  typechecks `footer/` with the TypeScript pinned in `.github/typescript`.

### Changed

- **Node clients: one module per process-table concern.** The live-session
  registry moved out of `tabs.js` into `claude-code/registry.js`, which pause,
  Awake and waiting read without building the snapshot store;
  `claude-code/procs.js` holds the one `/proc/<pid>/stat` parser, pid liveness
  check and "is this claude" test; `claude-code/is-main.js` is the one
  run-when-executed guard of every entry point; and the two install-time
  settings editors share `scripts/lib/json-file.mjs`.

- **One search for node and claude under a scheduler's PATH.** The session
  ping, the update's reinstall and `claudectl session` each searched their
  own list (fnm's versions vs its default alias, asdf's installs vs its
  shims, nvm's sorted versions vs `current`, a `sort -V` fallback that put
  v9 above v10). `scripts/lib.sh` now holds one list, numeric version order
  everywhere, and `claude-code/tools.js` mirrors it, pinned by
  `tests/fixtures/scheduler-path.json`.
- **`scripts/auto-update.sh`: status, check and update are functions** called
  from one `main`, instead of a 250-line top-level body at the file-size cap.
- **Install: paths and flags written into shell text stay data.** The
  `claudectl` shim, the autosave systemd unit and its cron line now quote the
  node and checkout paths for their shell (a HOME holding `"`, `$(...)` or a
  backtick ran it on every call), and the status-line command quotes its
  path. `--segments=` takes lowercase names and commas only, `--tokens=`
  `all` or `fresh`; anything else is refused before it reaches
  `settings.json`, whose command Claude Code runs through a shell on every
  prompt. Tests run a hostile HOME through the shim and the cron line.

- **Awake backstop: told where the store is, never guessing.** `./install.sh
  awake` asks `claude-code/paths.js` for the awake store and passes it as
  `--awake-dir`; the shell no longer keeps a second copy of the state-dir
  rule. Without it the backstop refuses (exit 2): run `./install.sh update`
  after pulling by hand (the daily update does it). A test installs the
  schedule and runs the cron line against a journal where the Node clients
  write it.
- **Awake internals:** the platform half (the four sudo pmset commands,
  every argv, pmset / sysfs / thermal parsing) is `lib/pure/awake-power.js`,
  twin of `AwakePower.swift`; every darwin argv is now taken from the sudoers
  command list, so the rule and the runner cannot drift, and the backstop
  and the installer's rule check are tested against that list. One reader
  for a session's and a journal's owner. The 1-hour default and the
  refused-start sentences are shared by the CLI and the MCP tool. The holder
  is split into take / lid / cycle / release around one journaled change.
- **Pause internals:** the protocol prose moved to
  `lib/pure/pause-protocol.js`; whether a waiter's session is still its own
  is pure `waiterOwnership`, pinned by `tests/fixtures/pause.json`.
- **Panel toggles:** the four installer copies are one `_panel_setting`,
  which skips GNOME when the installed schema does not have the key yet
  (`waiting` and `cost` used to fail the target against an older
  extension).

- **MCP server: one tool registry.** `tools/list` and `tools/call` read the
  same list, so a tool cannot be listed without being callable; anything a
  tool throws is a tool error with its own message.

### Fixed

- **`account exec` no longer breaks Claude-in-Chrome.** Claude Code points
  the browser extension's native-messaging manifest at its own config dir;
  run through `exec`, that dir is deleted at the end, so the extension read
  "not connected" for every session. `exec` now records the manifest before
  the run and restores it after; a manifest a crashed run left pointing into
  a dead exec dir is healed to the live login's host by the next `exec`.

- **Dependabot can open its npm and Docker PRs again.** The ccusage, knip,
  claude-cli and TypeScript pins and the swift and bash32 images moved from
  `.github/<tool>` to `tools/<tool>`:
  Dependabot's npm jobs found each bump but GitHub refused to open the pull
  request for a manifest under `.github/` (400 "invalid or unauthorized
  changes", dependabot-core#15721), so those pins never updated.

- **Awake: the MCP server no longer freezes while a session starts or
  stops.** `awake on` / `off` polled with a blocking sleep inside the
  long-lived server (up to 4 s / 6 s plus the release), stalling every other
  request; they await a timer now.
- **Awake: Low Power Mode that would not turn off again stays owed.** A
  failed `pmset -b lowpowermode 0` dropped the journal's claim anyway, so the
  backstop had nothing left to undo while the Mac stayed in Low Power Mode.
  The claim is now dropped only once the undo took.
- **Resume prompt: other sessions' names and directories are cleaned before
  they are typed.** The "you are not alone" note embeds every peer's name and
  cwd, and macOS types the prompt into the new tab, where a newline, `^C` or
  an escape in one acted on the terminal. Control characters (C0, DEL, C1)
  now become spaces, as in every pause text.
- **`claudectl session close` re-checks every pid right before signalling
  it.** The pid was checked, then you were asked to confirm, then it was
  signalled: long enough for it to exit and the number to go to another
  process. Each pid's identity (the kernel start time; on macOS `ps`'s start
  time and command line) is pinned with the plan and compared before every
  SIGTERM, SIGKILL and SIGHUP; a pid that changed is never signalled.

- **Pace history: one client's write can no longer erase every account's
  series.** The shared `claude-usage-history.json` was rewritten in place, so
  a reader catching it mid-write parsed `{}` and its own write then dropped
  every other login's samples. It is now written to a temp file and renamed.
- **Locks: never two holders, and a holder never removes a successor's lock.**
  The Awake hold removed a stale lock in place (two waiters could both remove,
  then both create) and released without checking it still held it; the
  backstop script did the same. One module (`claude-code/excl-lock.js`) now
  backs the Awake hold, the refresh lock and the pause claim and waiter lock:
  the body carries an owner token, a lock is removed only while it is still
  ours, and a stale one is moved aside by rename and checked before the retry.
  `scripts/awake-backstop.sh` follows the same rules.
- **MCP: the waiting and Awake tools work whatever clock the caller passes.**
  `io.nowMs` was read as a number in some modules and called as a function in
  others, and the server hands one `io` to every tool; every module now reads
  it through `nowOf(io)`, and a test drives every tool with a numeric one.
- **Snapshots, the token cache and the session index: a failed write leaves no
  temp file.** Six hand-written atomic writes with different guarantees are now
  one (`writeAtomic` in `claude-code/private-fs.js`), which the install-time
  settings editors use too.
- **macOS: a registry pid is a live session only when `claude` itself runs
  under it.** The check matched any command line merely ending in `/claude`.
  Linux, macOS and the process scan now share one test (`claude-code/procs.js`).

- **One copy of the account store's step order.** Sync back before
  overwrite, refresh under the lock, the pending-switch mark and the rename
  journal were written out in both JavaScript ports; they are now
  `lib/pure/accountStore.js`, run by the Node and the GNOME port, with a test
  that records both ports' steps and pins their order.
- **One `runClaudectl` for every dropdown button that acts through
  claudectl**, and the extra-usage and status rows are their own section
  controllers.

- **GNOME: the account store no longer blocks the Shell.** Each poll parsed
  ~/.claude.json six or more times and every saved profile once per other
  profile, synchronously on the main thread. A poll now reads one snapshot
  (the profiles, the live login, both journals) asynchronously and answers
  every question from it; switch, save, rename and refresh are async too.
- **GNOME: nothing on the Shell's main loop reads or writes a file
  synchronously any more.** The 90-day history loads after enable and appends
  asynchronously, the Codex store is listed once per refresh, the snapshot
  list behind Reopen is cached and re-read without blocking, the session-ping
  units and stamp are read asynchronously, and the awake config and the
  loaded-version stamp are written asynchronously. The synchronous file
  helpers are gone from lib/fs.js; every GNOME test stub throws on a
  synchronous file call.
- **Legacy credentials read alike everywhere.** The older flat
  `access_token` / `token` credential shapes were lifted by the Node clients
  and rejected by GNOME and macOS; `parseCredentials` is now one pure rule
  (JS + Swift) pinned by the accounts fixture.
- **The running-session count after a switch includes npm installs**, whose
  process is `node …/@anthropic-ai/claude-code/cli.js`
  (`countClaudeProcesses`, JS + Swift, pinned by the fixture).

- **macOS: one hung `ccusage` no longer stops polling for good.** Every
  child process now has a 60 s deadline (SIGTERM, then SIGKILL), and the
  sections after the usage fetch (cost, sessions, Cursor, accounts, Codex)
  run side by side with a 90 s deadline each, like GNOME (`PollSections`,
  pinned by `poll.json`).
- **macOS: a 401 clears the cards, as on GNOME.** The menu bar reads `?`, and
  the accounts section no longer takes the old figures for the live login's
  usage in the auto-switch or the status line's usage cache. A transient
  failure still keeps the last reading up.
- **macOS: the menu bar no longer blocks on the Keychain or the Codex
  sessions tree.** The live login is read once per poll, off the main actor
  (it was four or more `security` runs on the UI thread), and the account
  sync-back, the Codex vault and its transcript tails are read detached.
- **GNOME: today's sessions no longer stall the desktop.** The session index
  walked `~/.claude/projects` (hundreds of directories), read the index and
  every transcript with synchronous file calls on the Shell's main loop at
  each refresh; all of it is async now, and so is the terminal lookup on a
  Resume click. A lint rule fails any new synchronous file call or
  subprocess in the extension, and the calls left are each declared with
  their reason.
- **Session ping: no orphaned `sleep 120` after each ping.** Killing the
  timeout watchdog left its `sleep` running for two minutes after every
  successful ping; a TERM trap now takes it down. A test fails if a ping
  leaves any process behind.
- **Account rename: a failed file move no longer leaves the rename journal.** A
  case-only rename whose file move failed (Node CLI/MCP and GNOME) kept
  `.rename-pending.json`, refusing every rename for 30 s. The journal is now
  removed on that failure; when putting the name back after a failed write
  itself fails, every port now keeps the journal so the next store operation
  finishes or undoes the rename.
- **One person in two orgs is two saved accounts.** A personal plan and a team
  seat share one `accountUuid` and email, so the live login matched whichever
  profile held that person, and sync-back wrote the other org's login over it.
  Every port now matches a login within its `organizationUuid` (a side without
  one still matches), `save` takes the second org as a new account instead of
  a twin, and pace history and the warehouse file each org separately
  (`<uuid>/<org>`). The weekly peak still reads the rows filed under the bare
  `<uuid>` before the split, so an upgrade keeps the last two weeks.
- **Status line: one token count, one session ranking.** The `∑ tok`
  segment and the session index each folded transcripts their own way (a
  different dedupe window, a different partial-line rule), and the
  `sessions` segment ranked and named sessions with a private copy. Both now
  read through one incremental JSONL reader into the shared pure fold (which
  also counts cache reads, for the `all` figure, in every port), and the
  segment uses the panels' ranking and token format. stdin is parsed once
  per render instead of once per segment.

### Security

- **macOS: the update script runs only from one fixed link, and only when
  you own it.** `install.sh` now links `<state dir>/claude-usage-panel/auto-update.sh`
  to the checkout's script; the app runs that path alone (no longer reading a
  location out of the launchd agent, the session-ping agent or `checkout-path`),
  refuses a link, script, `scripts/` or checkout directory owned by another
  account or writable by group or others, and runs it from its own directory
  with a constant command line. Run `./install.sh update` once so the link
  exists.

- **Account switch: ~/.claude.json keeps what Claude Code wrote meanwhile,
  and a linked one stays a link.** The switch read the config, prepared the
  credentials write (a `security` spawn on macOS), then wrote its first copy
  back over the file, losing any key Claude Code had saved in between; the
  write also replaced a symlinked dotfile with a plain file. The config is now
  read again right before it is written, and the write lands on the link's
  target (Node, GNOME). Tests change the file mid-switch and link it.
- **macOS: credential files are written like the Node port writes them.**
  The account store created its tmp file with the mode applied after the
  bytes, under a predictable name, and `replaceItemAt` kept the mode of the
  file it replaced. Both stores now share one write (O_EXCL 0600 tmp under a
  random name, then rename(2)). A switch writes `~/.claude.json` through a
  symlink instead of over it, and re-reads it right before writing so it
  does not put back what Claude Code changed meanwhile.
- **macOS: a resume click types nothing unsafe.** A session whose directory
  holds a control character (U+0000-U+001F, U+007F-U+009F), or whose id is
  not a UUID, is refused instead of typed into iTerm / Terminal.
- **macOS: the Awake `.hold.lock` follows the shared lock protocol.** The
  lock carries a pid + owner-token body, a stale one is removed only under
  the `.takeover` guard and only if it is still the lock judged stale, and
  a holder releases only its own lock: two holders could hold it before.

- **Event command: API text can no longer run as shell code.** Each value
  was shell-quoted, but the documented template `notify-send "Claude %l"`
  puts `%l` inside double quotes, where a label like `$(cmd)` from the usage
  endpoint ran in your session (GNOME and macOS). Placeholders now expand to
  references to `CUP_*` environment variables, quoted for their position;
  no value is pasted into the command. A test runs a hostile label through
  bash in every quoting position.
- **Awake closed-lid install: the sudoers rule cannot be swapped before it
  lands.** The rule was rendered into a user-owned temp file, checked with
  `visudo`, then installed: any process of yours could rewrite it while sudo
  waited for the password, which is passwordless root. It is now written
  only into a root-owned temp beside the target, validated, compared byte
  for byte with what was rendered, and renamed into place; the checkout path
  reaches node as argv. A test rewrites the temp mid-install and asserts
  nothing is installed.
- **Auto-update: a tag counts as released only when the GitHub API has its
  Release.** The check fetched the html release page, which answers 200 for
  a bare tag too, so a tag release.yml refused could still auto-install.
- **Leftovers: wider secret redaction** (`mysql -p`, `sshpass -p`,
  `redis-cli -a`, `curl -u`, API-key headers, `sk-ant-`/`ghp_`/`AKIA`
  tokens, URL userinfo, lowercase and `PAT` variable names, query keys), and
  on macOS the session id is read from the environment tail of `ps -E` only.

- **Event command: API text can no longer run as shell code.** Each value
  was shell-quoted, but the documented template `notify-send "Claude %l"`
  puts `%l` inside double quotes, where a label like `$(cmd)` from the usage
  endpoint ran in your session (GNOME and macOS). Placeholders now expand to
  references to `CUP_*` environment variables, quoted for their position;
  no value is pasted into the command. A test runs a hostile label through
  bash in every quoting position.
- **Awake closed-lid install: the sudoers rule cannot be swapped before it
  lands.** The rule was rendered into a user-owned temp file, checked with
  `visudo`, then installed: any process of yours could rewrite it while sudo
  waited for the password, which is passwordless root. It is now written
  only into a root-owned temp beside the target, validated, compared byte
  for byte with what was rendered, and renamed into place; the checkout path
  reaches node as argv. A test rewrites the temp mid-install and asserts
  nothing is installed.
- **Auto-update: a tag counts as released only when the GitHub API has its
  Release.** The check fetched the html release page, which answers 200 for
  a bare tag too, so a tag release.yml refused could still auto-install.
- **Auto-update: a release tag is immutable, and the branch tip is never a
  fallback.** The run fetched every tag with `--force` (following any tag
  re-pointed upstream) and, when the release tag was missing, moved the
  checkout to the unreleased tip of main. It now fetches only the release
  tag, records its object id in the state dir, and refuses (exit 1, logged
  and notified) a tag that points elsewhere than the checkout's copy or the
  record; a tag it cannot fetch is a skip. The one `reset --hard` (a
  rewritten upstream) goes to that verified tag only. Optional signed tags:
  an OpenSSH allowed-signers file at
  `~/.local/state/claude-usage-panel/allowed-signers` makes every release
  tag need an SSH signature by one of its keys (see the wiki).
- **One-line installer: published releases only, and a cut download runs
  nothing.** `curl ... | bash` took the highest tag with no Release check;
  it now uses the daily update's probe (skips a tag without a published
  Release; an unreachable API installs the highest tag and says so), and
  its body runs from one `main` call on the last line, which a truncated
  download cannot complete.
- **macOS update notification: text as argv.** The fallback interpolated the
  message into AppleScript source; it now passes it as run-handler
  arguments, as the app does.
- **Hash-locked tool installs.** CI's pre-commit is installed from a
  pip-compile'd `requirements.txt` with every transitive package pinned and
  hashed (the deps gate fails an unhashed pin), and `./install.sh cost`
  installs ccusage with `npm ci` from a committed lockfile into
  `~/.local/share/claude-usage-panel/ccusage`, with a launcher in
  `~/.local/bin` (`~/.npm-global/bin` on macOS), instead of a `volta
  install` / `npm i -g` that resolved transitive packages afresh. A global
  ccusage an older install left is removed so it cannot shadow the lock.
- **Leftovers: wider secret redaction** (`mysql -p`, `sshpass -p`,
  `redis-cli -a`, `curl -u`, API-key headers, `sk-ant-`/`ghp_`/`AKIA`
  tokens, URL userinfo, lowercase and `PAT` variable names, query keys), and
  on macOS the session id is read from the environment tail of `ps -E` only.
- **MCP: tool annotations say what each tool can do.** `switch_account`,
  `rename_account` and `switch_codex_account` overwrite the live login,
  `~/.claude.json` or `auth.json` and now carry `destructiveHint: true`, so
  a client asks first; `get_usage` and `list_accounts` write profiles (and
  the latter spends stored refresh tokens), so they are no longer marked
  read-only. A test pins every tool's hints.
- **Terminal output: no control character from a session name, title or
  cwd.** The status line's `sessions` segment and every `claudectl session`
  line printed them raw, where an escape sequence in a custom title could
  retitle the terminal or write its clipboard (OSC 52). They pass through
  the same cleaner the pause rows use.
- **Documented `npx` installs are pinned to the release tag**
  (`github:fschmutz/claude-usage-panel#vX.Y.Z`) in the README, the MCP
  README, the site and the wiki, like the plugin already was; the release
  bump re-pins them and `check-versions.sh` fails on an unpinned one.

## [3.11.0] - 2026-10-24

### Added

- **Awake: keep the machine up while Claude Code works.** A new opt-in target,
  `./install.sh awake`, holds the machine awake while any Claude Code session
  is running or waiting on you, and/or for a timer, and releases it the moment
  that stops being true. The hold is a **child process** (`caffeinate -i -w`
  on macOS, `systemd-inhibit --what=idle:sleep` on Linux), so the kernel gives
  the assertion back whatever happens to the holder - SIGKILL included.
  Surfaces: an `Awake` section with a countdown badge in the GNOME dropdown
  and the macOS menu bar, `claudectl awake [status|on|off|extend|recover]`, an
  MCP `awake` tool, and an opt-in `awake` status-line segment. The shared
  contract is `lib/pure/awake.js` + `ClaudeUsageCore/{Awake,AwakePower}.swift`,
  pinned by `tests/fixtures/awake.json`. Details:
  [wiki/Awake](https://github.com/fschmutz/claude-usage-panel/wiki/Awake).
- **Closed-lid mode (experimental, opt-in, a separate install step).**
  `./install.sh awakelid` lets an Awake session keep running with the lid shut:
  on macOS through `pmset -a disablesleep`, granted by a narrow sudoers rule
  for exactly four `pmset` commands (validated with `visudo -c`, then proven
  with `sudo -n -l`, and every call `sudo -n` so it never prompts); on Linux
  through a `systemd-logind` `handle-lid-switch` inhibitor, which needs no root
  and changes no system file. **A machine that cannot sleep with the lid shut
  must stay on a hard, well-ventilated surface, never in a closed bag.**
- **Awake safety: a recovery journal, a backstop, floors and a ceiling.** Every
  persistent change is journaled before it is made and its flag cleared only
  after the undo succeeded; `scripts/awake-backstop.sh` runs every minute and
  repairs the machine from that file alone, with no node, no Swift and no panel
  (it takes the holder's own lock and refuses to cut a live session short); a
  disable is read back after a settle, because `pmset` can exit 0 while
  something else puts the bit straight back; the battery floors (low power
  below 40%, end below 10%, both configurable, plus a battery that is present
  but unreadable twice in a row) and the thermal rules end a session rather
  than warn about it; and every session is capped at 12 hours, measured from
  now on every extension. The safety design is adapted from
  [Insomnia](https://github.com/krishhgg/Insomnia) (MIT).
- **Attribution guard: the author of record is the human who owns the change.**
  `scripts/attribution-guard.sh` fails a pull request whose commits are
  authored or committed by an address `.github/attribution-allow.txt` does not
  name, carry a `Co-authored-by:` trailer naming anyone else, or end in an
  assistant footer, and checks the pull request title and body for the same
  (the agent body markers, a link to an agent run, an "Open in …" footer, a
  "Generated with …" line). The **name** beside the address is its own check:
  "Cursor Agent" or "Claude" fails whatever address it carries, and a real
  person whose name collides is exempted by a `name:` line. It is narrow about
  prose on purpose - only footer shapes, trailer keys and URLs count, and the
  bare agent phrases only at the head of a line - so a commit about a database
  cursor, or one naming three assistants mid-sentence, passes. Deleting the
  allow file warns and falls back to the built-in address rather than failing
  open. It runs as the `attribution guard` job behind `ci-gate`, preceded by
  `scripts/tests/attribution-guard-test.sh` (32 cases over
  `scripts/tests/fixtures/`), and as
  `attribution guard (edited title or body)` from its own workflow on the one
  event `ci.yml` does not see. The script, its suite and its fixtures are
  copied byte for byte from a shared template repository; only the allow list
  is this repo's.

- **Rename a saved account without removing it.** `claudectl account rename
  NAME NEW`, the `rename_account` MCP tool, a pencil per login in the GNOME
  preferences and a **Rename** button in macOS Settings. The login, its cached
  usage and its kept weekly reset move with it; `~/.claude` is not touched.
  NEW must be free ignoring case (changing only the case is fine), and a
  rename is refused while a switch is unfinished. It runs under the login's
  refresh lock so a concurrent refresh cannot write the old file back. The
  rule is `renameRefusal` / `renameKey`, pinned in every port by
  `tests/fixtures/accounts.json`. A rename is journaled in
  `.rename-pending.json`: one killed half-way is finished or undone by the
  next store operation instead of leaving two names on one single-use refresh
  token, and no sync-back can bring the old name back while it runs.

### Changed

- The GNOME extension's sample history, forecasts and alert latches moved from
  `extension.js` into `lib/samples.js`. No behaviour change; `extension.js` was
  at the 700-line ceiling.

### Fixed

- `claudectl <group> <cmd> --help` no longer compiles the group word from argv
  as a regular expression: `claudectl 'session(' open --help` crashed with
  "Invalid regular expression" (CodeQL js/regex-injection).
- `check-deps` reported a live `track:` hold as "matches no pin" whenever only
  the image digest had moved upstream, failing the weekly `deps` job.
- The private-names guard now runs in CI: a `private-names` job checks the
  tree and the full history (`--all`) from the `PRIVATE_NAMES` secret and
  fails without it (a fork PR, which gets no secrets, is checked on main
  after the merge). It reads identities through a private mailmap kept
  outside the repo (`PRIVATE_MAILMAP`), so an old work address is mapped away
  without being written into the public tree. Commits released before the
  guard ran are declared by id in `.github/private-names-history`.
- **macOS: account rows no longer end in "…".** The popup's 340 pt row put
  the name, the email and the usage side by side, so all three were cut and
  the weekly reset was lost. The name and the full usage now share the first
  line and the email sits under the name. A new Settings toggle, "Show each
  account's email in the menu" (`showAccountEmailInMenu`, on by default),
  hides that line; the email stays in the row's tooltip.

## [3.10.1] - 2026-10-13

### Fixed

- **`claude -p` no longer hangs with the pause hooks installed.** The
  `pause-hook.js wait` waiter armed on a headless SessionStart too, and print
  mode waits for it, so the run ended in "No messages returned from query".
  It now exits 0 at once when Claude Code marks the session unattended
  (`CLAUDE_CODE_SESSION_ATTENDED=0` or an `sdk-*` entrypoint).

## [3.10.0] - 2026-10-12

### Added

- **Per-model limits are optional.** A setting in both panels (GNOME
  `show-model-limits`, macOS `showModelLimits`, on by default) hides the weekly
  Fable card from the dropdown and from the top-bar ranking. Its usage still
  counts in the all-models weekly card, and alerts still fire. `shownCards`
  (Swift `ShownCards`) is the one filter, pinned by
  `tests/fixtures/reading.json`.
- **Compact cards.** A setting in both panels (`compact-cards` /
  `compactCards`, off by default) draws each limit card as its name,
  percentage, bar and reset countdown only.

### Fixed

- **A paused workflow resumes from its run id instead of starting over.** The
  pause protocol now copies each workflow script next to the checkpoint (the
  stored one sits under the project dir of the cwd it was launched from, which
  a reopened session may not be allowed to read) and records the stage it was
  cut in. Work in `/tmp` or the scratch dir is moved to a durable directory and
  every path is re-pointed, so a resumed session never re-creates `/tmp`
  symlinks. The resume protocol passes the saved script inline with the same
  run id when `scriptPath` is refused, and starts a fresh run only when the
  resume itself fails.

## [3.9.0] - 2026-10-12

### Fixed

- **`install.sh macos` now replaces the running app.** It quit the app by its
  display name, which matches no process, so the old code kept running under
  the replaced bundle until the next login - while the update check, reading
  the stamp, called it up to date. It quits by bundle id, with `pkill` as the
  fallback, on the daily auto-update too: the menu bar blinks once, and what
  runs is what the stamp says.

### Added

- **A logo.** The gauge mark lives in `logo/` (SVG + PNG, light/dark and
  mono variants, see `logo/README.md`) and reaches every surface: the GNOME
  top bar and the macOS menu bar (see below), the macOS app icon
  (`AppIcon.icns`, so Finder, Login Items and the Settings window stop
  showing the generic one), the README, the site's favicon + touch icon,
  and the OpenGraph card.
- **A live gauge in both top bars.** The logo's arc is drawn with the real
  percentage of the panel card and colored by its tone: green at normal,
  amber from the API's warning or a forecast that runs dry before the reset,
  red at critical; an empty track when there is no honest reading, a full
  amber arc when the poll failed. It replaces the `✳` glyph on GNOME and the
  emoji dot in the macOS menu-bar title. On purpose, normal is green here
  while the dropdown cards keep the Claude orange accent: the top bar is a
  traffic light, the cards are the brand. Pinned across both ports by
  `tests/fixtures/gauge.json`.

## [3.8.0] - 2026-10-12

### Added

- **One Sessions section, or tabs.** "Waiting on you", "Pause / resume" and
  "Today's sessions" now show as one *Sessions* list in both panels, one row
  per session: waiting first, then running, then the ones that ended today
  (folded). Each row shows how long it has waited, its pause state and
  today's tokens, with Pause on the row. A new setting (GNOME
  `sessions-layout`, macOS `sessionsLayout`, under Sessions) picks **One
  merged list** (default), **Tabs** (Waiting / Live / Today) or **Separate
  sections** (the old layout). Each section's own switch still decides what
  is read.

## [3.7.0] - 2026-10-09

### Added

- **The macOS app installs without admin rights.** When `/Applications`
  is not writable it goes to `~/Applications` (`--appdir=DIR` picks
  another), and `--prebuilt` - automatic without a Swift toolchain -
  installs the release's zip, checked against the sha256 the release's cask
  pins, so neither Xcode nor an admin is needed. `update`, `--list`,
  `--uninstall` and the update check find the app in either place.
- **`claudectl session close`** ends running sessions and closes their
  terminal tabs (the window too when it was the last tab), for any terminal:
  SIGTERM to claude, then SIGHUP to the shells that started it on its tty.
  It saves an `auto-closed-<time>` snapshot first, so `session open` undoes
  it, and refuses your own session, a busy one or a tab running other work
  unless `--force` (which also SIGKILLs a claude that outlives the 10 s
  grace).

## [3.6.0] - 2026-10-09

### Changed

- **Releases only ever tag a commit CI passed.** `scripts/release.sh` is the
  one release path: it checks `ci-gate` is green on `main`, takes the version
  from the conventional commits since the last tag (breaking major, feat
  minor, else patch; a lower one is refused), commits and pushes the bump,
  waits for `ci-gate` on that commit and only then tags it. A red release
  commit stays untagged and is resumed by running it again.
- **`release.yml` refuses a tag whose commit is not `ci-gate` green**, and
  **auto-update installs a tag only once its GitHub Release exists**: a tag
  pushed by hand on a red commit reaches nobody.

## [3.5.0] - 2026-10-09

### Added

- **`--help` at every depth of claudectl.** `claudectl <group> <command>
  --help` (or `-h`, or `claudectl help <group> <command>`) prints that
  command's synopsis and a paragraph on what it does, and runs nothing.
  A test fails the build when a listed command has no help paragraph.

### Fixed

- **`claudectl session open --help` no longer opens a snapshot**, and no other
  `<command> --help` runs its command: the flag used to be dropped.
- **`claudectl session focus` raises the gnome-terminal window** instead of
  only flashing "is ready": the extension's `RaiseWindow` now activates it with
  a server timestamp, which Mutter requires before it lets a window take focus.

## [3.4.0] - 2026-10-09

### Added

- **`claudectl session focus` works in gnome-terminal** for the tabs
  `claudectl session open` opened: `open` records which new window holds
  which sessions in tab order, `focus` selects the tab and the GNOME
  extension raises the window (a new `RaiseWindow` D-Bus method on the
  Shell's connection). The panel's waiting-focus button gets it too. Tabs
  dragged elsewhere, sessions opened by hand and a restarted gnome-terminal
  are refused rather than guessed.

## [3.3.0] - 2026-10-09

### Added

- **`claudectl session focus [#|NAME|PID|ID]`** raises a running session's tab:
  tmux, kitty, WezTerm, iTerm and Terminal.app (gnome-terminal has no way to
  be asked for one tab, and the error says so). With no argument at a
  terminal it prints the list and asks which. `claudectl waiting focus` shares
  the same name / pid / id matching.
- **`claudectl session open` asks which snapshot** when typed at a terminal
  with no SNAP: the 10 newest, Enter for the newest. Without a terminal (the
  panels' Reopen, a script) it still takes the newest.

## [3.2.2] - 2026-10-09

### Fixed

- **The pause waiter no longer dies on an early SIGTERM.** Claude Code ends a
  session's hooks with SIGTERM; one landing right after the waiter took its
  lock killed it outright, leaving the lock on disk. The handler is now armed
  before the lock is taken.

## [3.2.1] - 2026-10-09

### Fixed

- **Quit lasts for this login only.** The cross in the dropdown's header used
  to run `gnome-extensions disable`, which persists across logins: a Quit
  clicked to reload the panel after an update left it off for good, with
  nothing on screen saying why. It now hides the panel until the next login
  (a screen lock does not bring it back; toggling it in the Extensions app
  does).

## [3.2.0] - 2026-10-09

### Added

- **Pause and resume every session.** `claudectl session pause [NAME...|--all]`
  sends the pause protocol to every live Claude Code session, idle ones
  included, and follows each one: delivered (woken or on its next tool call),
  then `SAFE` or `NOT SAFE: <why>`; exit 0 only when all are safe.
  `claudectl session resume` hands running sessions the resume protocol and
  reopens closed ones with their checkpoint; `pause-status` shows the last
  request; `report` is what a session runs to answer. A reopen through
  `claudectl session open` of a session with a pending checkpoint carries the
  resume protocol and its path. **Opt-in:** `./install.sh pause` installs the
  hooks: an asyncRewake waiter on SessionStart and Stop (one per session, by
  lock) and a PreToolUse backstop that skips subagents; each (session,
  request) is delivered exactly once. State is 0600 files under
  `<state dir>/claude-usage-panel/pause/`. Shared contract:
  `tests/fixtures/pause.json`. `--all` is frozen to the sessions live when the
  request is sent and skips the calling one (`--include-self` keeps it); a
  request is never delivered after one hour. Both panels get the section,
  off by default (GSettings `pause-enabled`, UserDefaults `pauseEnabled`;
  `./install.sh pause` turns it on): Pause all, per-session Pause, Resume
  all, the summary and one row per session, the same `pauseRows` join the CLI
  prints. `resume --all` resumes every session still paused, whichever
  request paused it; a request is bound to each target's pid and start time,
  so a session reopened later never pauses itself on it; a checkpoint the
  session worked past (or older than 14 days) is never replayed; `pause
  --wait` stops with exit 4 when a newer request replaces it. A request sent
  from inside a Claude Code session is marked so and each session asks the
  user first; reasons go through `--reason-file`, and names and reasons have
  control characters blanked. Docs: wiki Pause (commands, panels, delivery
  diagram, row states, limits) and a Troubleshooting entry.

## [3.1.0] - 2026-10-08

### Added

- **Waiting on you.** Live Claude Code sessions that are blocked on a
  permission prompt, a question, or idle after Stop show up as a badge on the
  GNOME top bar and the macOS menu bar, a list in both dropdowns (oldest wait
  first, click to focus the terminal), an optional status-line `waiting`
  segment, a `waiting` MCP tool, and `claudectl waiting`. **Opt-in:**
  `./install.sh waiting` installs the Claude Code hooks (they run node on
  every tool call) and turns the section on; the panels keep it off by
  default (`waiting-enabled` / `waitingEnabled`). The hooks write `<pid>.waiting.json` next to the
  live-session registry: `Notification` marks the reason, `Stop` marks idle
  (the turn ended; the prompt is waiting - it does not clear), and
  `UserPromptSubmit` / `PreToolUse` / `PostToolUse` / `SessionEnd` clear.
  Dead and reused pids are ignored. Shared contract: `tests/fixtures/waiting.json`.
- **Dependency freshness and advisory gate** (`node scripts/check-deps.mjs`,
  the CI `deps` job, also weekly on a schedule). Every pinned version
  (actions, pre-commit hook revs, the npm/pip tool pins under `.github/`, the
  Docker images and their digests, the Node lines) is checked against its
  upstream, and every pin and tool tree against OSV / `npm audit`. A pin is
  current or declared in `.github/dependency-holds` with a reason; a release
  inside Dependabot's window (weekly + 7-day cooldown) or with its Dependabot
  PR open is in flight. An upstream that does not answer fails.
- **knip** in pre-commit (`scripts/knip.sh`, pinned in `.github/knip`,
  config `knip.jsonc`): unused files, exports and dependencies fail the
  commit. The first run removed 80 dead exports and the never-wired GNOME
  `saveCurrentCodex` / `removeCodexProfile`; the GNOME tests now import the
  extension files by literal path so knip sees what they use.

### Fixed

- **Waiting on you, hardened.** The GNOME scan is async end to end (it ran
  sync Gio reads on the Shell's main loop every poll) and the macOS one runs
  off the main actor. A marker counts only for the same pid and session id,
  so a pid reused after a crash no longer shows "idle 3d". `PostToolUse`
  clears an approved permission prompt while the tool runs; a re-mark for
  the same session and reason keeps its start, so the age no longer jumps
  back to 0s a minute into an idle wait. Focus goes by pid (two clones of
  one repo share a name; `claudectl waiting focus NAME` refuses an
  ambiguous one), WezTerm focuses the pane (`activate-pane --pane-id`; it
  was given a window id), `claudectl waiting --help` prints the help.
- **Switching accounts on macOS works with MCP servers logged in.** Claude
  Code's Keychain item also holds every MCP server's OAuth tokens
  (`mcpOAuth`), often tens of KB, and `security -i` reads one command of under
  4096 bytes, so every client refused the switch ("the credentials are too
  large for `security -i`"). The write now goes in argv when the stdin line
  cannot carry it, as Claude Code itself does (`keychainWrite`, pinned by
  `tests/fixtures/accounts.json`).

### Changed

- **The Homebrew tap is written with a GitHub App, not a personal token.**
  release.yml mints an installation token per run with
  `actions/create-github-app-token`: `contents: write` on
  `fschmutz/homebrew-tap` only, about an hour long, revoked when the job ends.
  `scripts/setup-tap-app.sh` creates the App from a manifest, stores
  `TAP_APP_CLIENT_ID` / `TAP_APP_PRIVATE_KEY`, opens the install page, then
  runs the new `tap-check` workflow, which mints a token with the stored
  credentials as the release does. Re-running it reuses a stored App.

## [3.0.0] - 2026-10-07

### Added

- **`./install.sh cost`**: installs the `ccusage` release pinned in
  `.github/ccusage/package.json` (Volta when present, else `npm install -g`)
  and turns the session-cost line on in the installed panel(s). Dependabot
  bumps the pin and `update` reinstalls it, keeping the user's cost toggle.
  A ccusage the panels cannot reach (an nvm global) is refused.
- **The wiki explains a limit card**: the bar, the clock caret ▲ under it, the
  reset line, the forecast and the sparkline (Home ▸ Reading a limit card).

- **Each account row says when its week restarts, and keeps saying it.**
  `S 42% · W 12% ↻4d2h` in the GNOME dropdown and the macOS popup. Both
  panels keep every account's last weekly reset in
  `<accounts dir>/.weekly-resets.json` until it passes, so a login that is
  expired, refused or unreachable still shows `(refresh failed) · W ↻4d2h`.
  `keepWeeklyResets` and the reset in `formatUsage` are pinned by
  `tests/fixtures/accounts.json`; the compact countdown moved into
  `lib/pure/usage.js` (`compactResets`) and Swift `ResetCountdown.compact`,
  both held to the `compact` column of `tests/fixtures/resets.json`.

- **Save the open sessions from the header.** A new icon next to Reopen, in
  the GNOME dropdown and the macOS popup, runs
  `claudectl session autosave --force`: the sessions open right now become
  the newest snapshot, none included, instead of waiting for the next
  30-minute tick. Threads closed before a lid shut no longer come back on
  Reopen. A forced save of nothing open hides Reopen until a session starts.

- **A bar never shows a number it cannot stand behind.** A limit the payload
  carried no figure for, and a window whose reset instant has passed (the
  endpoint keeps returning the old window's percentage for a few minutes after
  it rolls over), now draw `–` and an empty bar in the GNOME dropdown, the
  macOS popup, both top bars and the status line. The menu-bar and top-bar
  worst-limit pick ranks on honest readings, so a just-reset window cannot park
  a stale 96% up there, and a limit nobody has enabled no longer counts as
  headroom when the auto-switch decides where to go.
  `tests/fixtures/reading.json` pins all three ports.
- **Inline notices in the accounts list, each with the one thing that fixes
  it**: finish an interrupted switch, repair a torn login, save a login that
  was never named (under the name a switch would have parked it as), or copy
  the sign-in command for one that has lapsed. The answer to pressing one -
  and to a switch, a save or a remove - appears beside the control that caused
  it and clears itself. Both panels draw them from one contract
  (`tests/fixtures/notices.json`).
- **A "Next" control** that walks the saved logins in order and wraps, with one
  quiet line saying so; shown only once there are two to walk between.
- **Named OpenAI Codex logins** (`claudectl codex`, four MCP tools, and an
  opt-in section in both panels). A sibling of the Claude vault: off by
  default, its own store directory, and no path from it to a Claude login.
  OpenAI publishes no plan-usage endpoint, so the only usage shown is what the
  `codex` CLI itself recorded when the API last returned it - marked
  `estimated`, stamped with when, and replaced by an explicit "unavailable"
  with a reason when there is no usable record. See wiki/Codex.
- **`docs/switch-story.svg`**, generated by the same drift-gated renderer as
  the other screenshots: the hit-the-limit → switch → room-left beat a still
  cannot tell.

- **`claudectl session open` puts sessions back where they were.** A snapshot
  now records which window and which tab each session was in (tmux panes,
  kitty, WezTerm, iTerm and Terminal.app by AppleScript, else
  `$ITERM_SESSION_ID`), and `open` recreates the
  same windows with the same tabs in the same order: native tabs in iTerm,
  gnome-terminal and the newly supported xfce4-terminal, one tmux session per
  window elsewhere, reusing the saved tmux session name when it is free.
  Snapshots without placement reopen in one window, as before. The scheduled
  autosave never runs AppleScript (no surprise Automation prompt), and tmux,
  kitty and WezTerm are found in the Homebrew and system bin directories when
  the scheduler's PATH lacks them.
- **GNOME Shell 51** is supported (45-51).
- **A Homebrew tap.** The release workflow publishes the cask pinned to each
  release to `fschmutz/homebrew-tap`:
  `brew install --cask fschmutz/tap/claude-usage-panel`, then
  `brew upgrade --cask claude-usage-panel`.

### Changed

- **The Claude Code plugin is now `usage-panel`.** Claude Code 2.1.291 reserves
  plugin names starting with `claude-`, so `claude-usage` no longer validates.
  Existing installs: `/plugin uninstall claude-usage@claude-usage-panel`, then
  `/plugin install usage-panel@claude-usage-panel`. The MCP server keeps its
  `claude-usage` name, so `claude mcp` and Cursor registrations are unchanged.

- **The Node clients import the GNOME extension's pure modules instead of
  carrying copies of them.** `claude-code/normalize.js`,
  `accounts-contract.js`, `notices.js` and `codex-contract.js` are gone, and
  `pace.js`, `stamps.js`, `terminals.js`, `transcript-tokens.js`,
  `mcp/sessions.js` and `mcp/warehouse.js` keep only their I/O and terminal
  labels: the status line, the MCP server, `claudectl` and
  `linux/usage-bar.mjs` import `lib/pure/` directly, so JavaScript has one
  copy of the contract and Swift the other. The installed Node tree carries
  `lib/pure/` at the same relative path, and a test starts all three
  installed clients and fails if any module loads from outside the tree.
  `elapsedPercent` now clamps a non-finite clock to 0 like the rest of the
  contract did (the GNOME copy returned `NaN` there).
- The account store rules (save refusal, refresh merge, torn login, switch
  plan) live in the shared contract of all three ports, pinned by
  `tests/fixtures/accounts.json`; the plan label is pure and pinned by
  `tests/fixtures/plan-label.json`; transcript token counting has one Node
  implementation (`claude-code/transcript-tokens.js`).
- The macOS package is on Swift tools-version 6.0 in Swift 6 language mode
  (concurrency violations are errors), and the Linux CI gate runs Swift 6.4
  from the official image pinned by digest (`.github/swift/Dockerfile`,
  bumped by Dependabot).
- CI validates both plugin manifests with a pinned Claude Code CLI
  (`claude plugin validate`), and a weekly job fails when GNOME ships a
  Shell major newer than `metadata.json` lists.
- The macOS pace-alert latch moved into `ClaudeUsageCore` and is pinned
  with the GNOME one by `tests/fixtures/alerts.json`.
- **Node 22 is now the minimum** (18 and 20 are end of life); CI tests 22 and
  24.
- The MCP server supports protocol revision `2025-11-25` (and still accepts
  `2025-06-18`, `2025-03-26`, `2024-11-05`).
- The plugin marketplace manifest carries its own description, and
  `claude plugin validate .` is warning-free.
- All CI and pre-commit tools are pinned by SHA or digest and kept current by
  Dependabot; a new file-size gate holds every file to 700 lines, with named
  exemptions.
- GNOME: usage and Cursor errors are translated, and session and member
  counts use plural forms.
- **An account row says why it has no numbers, and stops showing the old
  ones.** A stored login's own dates called a refused token "valid"; each row
  now folds the dates together with what the last fetch actually said, giving
  `valid` / `stale` / `expired` / `refresh-failed` / `unreachable`, and the
  store's failures carry a code (`refresh_failed`, `login_expired`,
  `no_account`) so every client classifies them identically.
- **macOS: the usage fetch is behind a `UsageEndpoint` protocol** over an
  ephemeral URLSession (the response carries a bearer token and a full account
  picture; neither belongs in the shared on-disk cache), with the whole
  status-to-meaning mapping moved into `ClaudeUsageCore` where it unit-tests on
  Linux without a network. The OAuth refresh exchange moved off
  `URLSession.shared` for the same reason.

### Fixed

- **The GNOME progress bars follow the poll again.** A poll that landed with
  the dropdown closed sized the fill against the track's preferred width (the
  old fill itself) instead of its allocation, and reopening the menu never
  repainted it: the percentage was right, the bar was not, until a refresh
  with the menu open. The bar and the clock caret now read the allocation box.
- **A poll can no longer spend the refresh token Claude Code is running on.**
  A saved name that resolves to the live login is never refreshed, even when
  its credentials cannot be read at that moment (a locked Keychain, a
  `.credentials.json` mid-rewrite): the answer is `no_token`, try again.
- **Concurrent refreshes of one saved login no longer race.** The panels, every
  MCP server and the CLI take `<accounts dir>/.refresh-<name>.lock` (O_EXCL,
  0600, stale after 30 s), re-read the profile inside it and skip the exchange
  when another process already rotated the token; a 400 whose replacement is
  already on disk counts as success.
- **Only a refused grant reads as a dead login.** A network failure, a 429 or a
  5xx from the token endpoint leaves the row `unreachable`, not
  "sign in again", and so does a 401 on the live login's own idle token.
- **HTTP 403 is its own failure** (`forbidden`, with the server's words), not
  "run any Claude Code command to refresh it", which never fixes a scope error.
- **Transient failures back off.** A 429, 5xx or dropped connection keeps the
  last cards up in both panels, honours `Retry-After`, and doubles the retry
  per consecutive failure up to 15 min (`tests/fixtures/poll.json`).
- **One top-bar pick** (`panelCard`) in all three ports: honest readings first,
  ties to the first card in kind order. The status line, `linux/usage-bar.mjs`,
  MCP `get_usage` (now with `percentKnown`), `claudectl account list` and the
  auto-switch all read limits the same honest way.
- **Codex logins are told apart per person, not per workspace**: two members of
  one ChatGPT Team workspace share `account_id`, which used to make a switch
  overwrite one saved login with the other. Resets come from the `resets_at`
  the current `codex` CLI writes, and `list_codex_accounts` is truly read-only.
- **Codex**: GNOME scans the session transcripts asynchronously (it walked
  them on the Shell's main thread every poll), and all ports walk newest day
  first, at most 4 levels deep, 8 files. A token the `codex` CLI rotates in the
  middle of a switch is synced into its profile before `auth.json` is written.
  Private files are created 0600 with O_EXCL rather than chmod'ed after.
- A stale refresh lock is taken over by an atomic rename, so two waiters can no
  longer both take it and spend one refresh token twice; `save_account` and
  `save_codex_account` are annotated destructive (`force` overwrites).
- Every port reads payload numbers strictly: a JSON boolean, string or null is
  no reading (Swift used to read `true` as 1%), extra-usage money included.
- The GNOME outcome line no longer turns a "Save as NAME" button into
  "Save as " after 6 s, and its timer is removed when the extension disables.

- A parked account's stale token is refreshed before its usage is read, and
  every port now proves the live login is untouched by it: the live branch
  returns Claude Code's own token before any exchange can happen, and a refresh
  writes exactly one profile file - never `~/.claude/.credentials.json`, never
  the Keychain item - not even when the account being polled is the live login.

- Accounts: a token refresh whose `expires_in` is null, a string, zero or
  negative keeps the old expiry in every port (JS stamped "now" for null,
  forcing a refresh on every use); the syncBack no-op check ignores key order.
- `claudectl account list --usage` and `list_accounts` keep the "run any
  Claude Code command" hint when the live login's token is refused.
- **Accounts: a switch interrupted between its two writes can no longer copy
  one account's tokens into another's profile** - in the GNOME and macOS
  panels (the live access token now decides which profile is live, before the
  account block), or in any port once Claude Code rotates the old token (a
  `.switch-pending.json` marker stops every snapshot until the switch is
  finished). `claudectl account list` shows an unfinished switch and
  re-running `claudectl account use NAME` completes it.
- Accounts: syncBack no longer erases a saved profile's identity when
  `~/.claude.json` has no `oauthAccount`, which also let one account be saved
  under two names.
- Accounts: a name that differs from a saved one only by case is refused
  instead of overwriting it on case-insensitive macOS volumes, and an unsaved
  login whose email starts with `_` can be switched away from.
- Accounts: with `CLAUDE_CONFIG_DIR` set on macOS, the CLI, the MCP server and
  the app read and write that config dir's own Keychain item instead of the
  default login's.
- macOS account rows omit a missing session/weekly figure like the GNOME panel
  instead of printing `S - · W -`, and Swift rejects profile names with a
  trailing newline.
- `claudectl account refresh` refreshes every account even when one fails,
  and exits 1; its help shows the accounts directory actually in use.
- **The forecast reads the same in every port.** Margin rounding is identical
  on macOS and GNOME at half-tenth ties (the exhaustion alert no longer
  differs by port); the lead time never prints `1d24h` or `0h before reset`;
  the status line / MCP reset countdown floors like the panels; malformed
  usage payloads read the same in every port.
- A malformed shared history file no longer kills the status line, and the
  forecast history no longer spans an account switch.
- **Status line:** the token total is cached per transcript and read
  incrementally, so parallel sessions no longer evict each other and a long
  transcript is not re-parsed on every refresh.
- Status line: the account segment no longer reads the OAuth token (no
  Keychain fork per refresh on macOS).
- macOS: the MCP server and the status line now see the last session ping
  (they looked in Application Support; the ping script writes
  `~/.local/state`).
- Next-ping, "yesterday" labels and the session index's day pruning no longer
  skip or repeat a day across a DST change, in every port (GNOME, status
  line, MCP, macOS); a Europe/Paris fixture pins both 2026 transitions.
- The status line and MCP file pace history under the live login, so a
  switch to another account never forecasts from the other pool. One
  segment that fails no longer blanks the whole status line.
- The session-ping unit the GNOME preferences write quotes a checkout path
  with spaces, quotes, `%` or `&`, and reads the quoted form back.
- A resumed session saved under a minute ago says "moments ago", not
  "0m ago".
- An inverted or empty work day (e.g. 18:00-09:00) now plans against
  09:00-18:00 on both GNOME and macOS, instead of a bogus 04:00 ping (GNOME)
  or a crash (macOS planner); macOS parses work-day times as strictly as
  GNOME (`9:5`, `+9:00`, `009:00` rejected).
- The session index follows `CLAUDE_CONFIG_DIR` in the GNOME extension and
  the macOS app, like the Node ports.
- The shared session index is no longer rewritten by each client after the
  other (mtime stored at whole seconds in every port), is written atomically
  by the MCP server, and the macOS app no longer discards an index the MCP
  server wrote.
- A renamed session shows its latest title, and a transcript line over 1 MiB
  no longer stalls the MCP session index.
- macOS no longer crashes on a transcript timestamp with an offset past
  ±18 h.
- `claudectl session`: reopened tabs no longer inherit `GIT_EDITOR=true` /
  `AI_AGENT` from a Claude shell; `--resume=ID`, a flag after `-r` and an
  npm-installed `claude` are parsed correctly; `--exclude-self` and the `list`
  `*` marker work on macOS (`CLAUDE_PID`); an all-digit label resolves to
  itself before an index.
- MCP server: a `null` JSON line on stdin no longer makes it exit, and a
  non-object request gets a `-32600 Invalid Request` reply.
- MCP `get_usage` answers with usage even when the account store is not
  writable, any internal failure is a tool error instead of a JSON-RPC
  `-32603`, and on a saved live login a 401 keeps the "Run any Claude Code
  command to refresh it" hint.
- GNOME: a failed usage poll (expired or missing login) still refreshes the
  accounts, sessions, Cursor and cost sections, so the account switcher is
  reachable when it is the fix.
- GNOME: child processes are killed after 60 s and every dropdown section has
  a deadline, so one hung child no longer stops polling.
- GNOME and macOS: the header plan label shows the live login's plan (e.g.
  Max 20x); the usage endpoint never sent one.
- GNOME: no keyring lookup while the Cursor section is disabled (no journal
  warning per poll without a Secret Service).
- macOS: the release check for cask and release-zip installs reads GitHub's
  ref advertisement over HTTPS instead of running `/usr/bin/git`, so Macs
  without the Command Line Tools no longer get the "install developer tools"
  dialog every hour.
- macOS: Cursor cycle spend, Today and top spender keep fractional cents
  (Cursor Admin API since 2026-06-04) instead of truncating each row, matching
  GNOME; `tests/fixtures/cursor.json` now pins the Cursor contract.
- The Homebrew cask declares macOS 13+, quits the app and unloads its
  session-ping launchd agent on uninstall, and zaps the agent plist and the
  ping state files.
- **The curl | bash one-liner installs the newest released `vX.Y.Z` tag**
  instead of the tip of main, and a re-run fast-forwards to a newer tag.
- A failed `swift build` now fails `install.sh macos` (including
  `--build-only` in the release workflow) instead of reporting "built" for a
  bundle with no binary.
- Reinstalling the GNOME extension packs into a staging dir and swaps it in,
  so a failed pack (e.g. no `cpio`) no longer leaves an empty extension
  directory.
- One target failing hard no longer aborts `install.sh`: the remaining
  targets still run, and the run exits 1 naming every failed target.
- A bare `install.sh --uninstall` removes what is installed (sessionping
  included), not what is detected.
- Uninstalling the status line or the MCP server without node on PATH reports
  the manual step instead of crashing or claiming success.
- The autoupdate and sessionping systemd units and cron lines quote a
  checkout path that contains spaces, `&`, quotes or `%`.
- `auto-update.sh --status` and `session-ping.sh --status` no longer create
  the state directory.
- `install.sh statusline` / `mcp` edit a symlinked `~/.claude/settings.json`
  or `~/.cursor/mcp.json` through the link and keep the file's mode (new files
  are `0600`), instead of replacing the link with a umask-mode regular file.
- **Releases:** re-running the release workflow for an existing tag builds
  that tag, not main; a release tag that does not match `package.json` is
  refused; the Claude Code plugin runs the release it names instead of main's
  tip.
- `scripts/token-attribution.mjs` counts each assistant message once per
  `message.id` (it overcounted about 1.6x), matches project dirs whose path
  contains `.` or other non-alphanumerics, and follows `CLAUDE_CONFIG_DIR`.
- `linux/usage-bar` labels a per-model weekly cap with its model (`W·Fable`)
  instead of printing a second bare `W`.
- Docs match the code: README, PUBLISHING, SECURITY, CONTRIBUTING,
  `docs/GNOME.md` and the wiki (GNOME zip rebuilt via `scripts/pack-gnome.sh`,
  the i18n gate in the CI diagram, the GNOME-only translations, the shipped
  Homebrew cask, the terminal autodetect order, the real normalizer copies),
  and `tests/docs.test.js` pins each of these claims against the tree. The
  `claude-code/README.md` manual install now uses the whole `claude-code/`
  tree (a lone `statusline.mjs` copy failed with `ERR_MODULE_NOT_FOUND`).
- The test helper resolves `bash` / `git` from a constant list of system
  directories instead of letting the child's `PATH` decide what runs.

### Security

- `claudectl session open` escapes `#` in the tmux window name and start
  directory: tmux reads both as formats, so a directory named `#(cmd)` ran
  that command on reopen.
- A saved session whose name or directory holds a control character is never
  reopened: iTerm and Terminal.app type the command into the tab, where ^C or
  a newline acts before the shell sees any quoting.
- macOS notifications pass a fixed first argument to osascript, so a body
  starting with `-` cannot be read as an osascript option.
- **Cost runs only an installed `ccusage`.** The `npx ccusage@latest`
  fallback is removed: it fetched and ran the newest unpinned npm release on
  every poll, inside the session that holds the Claude OAuth token.
- Accounts: switching on macOS no longer passes the OAuth credentials
  (refresh token included) on the `/usr/bin/security` command line. The app
  writes the Keychain item through the Security framework; the CLI and MCP
  server send it hex-encoded on stdin and refuse, before touching the live
  login, a blob too large for one `security -i` line. Every write is verified
  by reading the item back.
- macOS: notification text is passed to `osascript` as run-handler arguments,
  never spliced into AppleScript source (a backslash in a model name or
  account email could end the string literal and run script).
- xterm / x-terminal-emulator resume quotes the working directory (spaces
  broke resume, shell metacharacters ran).
- The status line's forecast history and token cache moved out of the shared
  `/tmp` to a per-user directory.

## [2.2.0] - 2026-09-24

### Fixed

- **The update never actually updated anything.** Every decision compared the
  checkout's `package.json` with the newest release tag, so a manual `git
  pull`, a reinstall that died halfway, or an installer that dropped a target
  all left the clients behind while the run reported "up to date" forever, and
  never retried. The run now compares what the clients are **running**:
  `install.sh` records `installed-version` and `checkout-path` on every
  successful run (not only the daily job), an owed reinstall is recorded in
  `update-pending` and retried until it lands, and the fast-forward goes to the
  release **tag** rather than to the branch tip, which was installing
  unreleased commits under a release's version number.

- **A partial update no longer reports success.** A scheduler hands its job a
  minimal PATH with no node on it: the status line, the MCP server and
  `claudectl` were not even detected as installed, were dropped from the
  update, and the new version was recorded anyway. Those targets are now
  detected without node, the worker puts a volta/nvm/fnm/asdf node back on
  PATH, and a target that could not be reinstalled fails `install.sh update`.
  Same for macOS: `install_macos` used to return 0 when the build failed or
  `/Applications` could not be written.

- **macOS: the daily agent killed its own update.** Reinstalling the
  `autoupdate` target from inside the launchd job ran `launchctl bootout` on
  that job, so launchd SIGTERMed it: no bootstrap, no remaining targets, no
  version stamp, and the agent stayed unloaded until the next login. It also
  now runs at load, so a Mac that is asleep at 11:17 still gets its daily
  check, bounded by a 20-hour freshness window.

- **The panels said "Up to date" over three states that were not.** A shell
  still running the code it loaded at login is reported ("Installed X, running
  Y - log out and back in"); a failed remote lookup carries git's own message
  instead of "offline?" (an auth, DNS or URL problem never fixes itself by
  waiting), and a timer firing before the network is up retries inside the run;
  an update that failed shows its last line instead of being discarded.
  Closing the GNOME preferences mid-update no longer kills the script between
  the fast-forward and the reinstall.

- **An update stopped resetting the status line's `--segments` / `--tokens`**
  to the defaults. Flags the run did not set are inherited from the installed
  command.

- The checkout pointer the macOS app reads is validated before it reaches a
  command line, and the test helper spawns a fixed tool rather than a path
  built from `$TMPDIR` (two CodeQL findings).

### Added

- **Reopen in the dropdown header**, GNOME and macOS: the newest `claudectl
  session` snapshot, one tab per session, without opening Settings first.
  Shown only when there is a snapshot to reopen.

- **A Homebrew cask**, attached to every release with its `sha256` pinned to
  that build, so the macOS app installs with no checkout and no tap:
  `brew install --cask https://github.com/fschmutz/claude-usage-panel/releases/latest/download/claude-usage-panel.rb`.
  A cask install is detected and pointed at `brew upgrade`; a zip install is
  offered the new release instead of never hearing about it.

- `tests/install-shape.test.js`: the installer running in the shape an update
  actually runs in (real `install.sh`, throwaway HOME, stub schedulers,
  scheduler PATH). The old suite stubbed `install.sh`, so none of the failures
  above could go red.

## [2.1.2] - 2026-09-24

### Fixed

- **Autosave skipped sessions that never registered.** It read only
  `~/.claude/sessions`, so sessions running as another session's child (or
  still at a startup prompt) were invisible: it reported "unchanged" with
  eight of them open. `list` and `autosave` now also take live
  `claude --resume <id>` processes with a terminal (status
  `unregistered`), and a terminal `claude` that cannot be identified at all
  makes autosave exit 1 with `NOT SAVED: …`, so the scheduled run shows
  failed instead of passing. Tests no longer read the machine's own
  `/proc`.

## [2.1.1] - 2026-09-24

### Fixed

- **Auto-update follows a rewritten upstream history.** A force-push (to
  purge data from the history) re-points the release tags: `git fetch
  --tags` refused them and every run died on "git fetch failed", leaving
  installs stranded on the old history. Tags are now fetched with
  `--force`, and when `main` itself was rewritten, a checkout that holds
  nothing of its own (clean tree, no commit that was not already on the
  upstream it had fetched) follows it; one with local commits is still
  left alone.

- **Sessions reopened from a Claude shell were invisible to each other.**
  gnome-terminal hands its caller's environment to the new tabs, so
  `claudectl session open` run inside a Claude Code session passed that
  session's `CLAUDE_CODE_CHILD_SESSION`, `CLAUDE_PID`, session id and
  messaging socket to every resumed session: each one took itself for the
  caller's child, never registered in `~/.claude/sessions` (no peer could
  list or message it, nor could `claudectl session list`) and routed its
  messages to the caller. `open` now launches the terminal, tmux and
  osascript without the calling session's variables (`sessionFreeEnv()`);
  user configuration such as `CLAUDE_CONFIG_DIR` is kept.
- **`session open` could resume a session twice.** "Already running" came
  from the registry alone, so a session that never registered (like the
  ones above, or one still at a startup prompt) looked closed and a second
  `open` would resume it again. A live `claude --resume <id>` process now
  counts as running too.

### Added

- **A guard against private names in this public repo.**
  `scripts/check-private-names.sh` (pre-commit hook, commit-msg hook) fails
  when a file or a commit message contains a name from a list kept
  OUTSIDE the repository - the list is private itself - and reports where,
  never what. No list: skipped.

## [2.1.0] - 2026-09-23

### Added

- **A restored session knows it was restarted.** `claudectl session open`
  resumes each session with a first message: the snapshot it came from and
  how long ago, that background shells, Monitors, `/loop` and scheduled
  wakeups and any watch on a push or CI died with the old process, and to
  re-read where it stopped, re-check git / CI / the awaited job, report
  done / interrupted / next, re-arm its watchers and carry on - approvals
  still asked for, as before. `--prompt=TEXT` replaces it, `--no-prompt`
  sends none. The Reopen buttons in both panels get it too.
- **...and knows who else is up.** The same message names the sessions
  reopened with it and those already running, reachable by name through
  peer messaging, says coordinating with them directly is fine, and names
  the sessions sharing one working tree so none commits, stashes or
  rebases under another's feet.

## [2.0.0] - 2026-09-23

### Removed

- **The `claude-account` command.** Use `claudectl account` (same
  subcommands and flags). `./install.sh update` and the daily auto-update
  remove the old `~/.local/bin/claude-account` shim (only one this project
  wrote) and install `claudectl`. The `accounts` install target is now
  `cli`; `accounts` (and `tabs`) are still accepted as aliases. That
  update also schedules the 30-minute session autosave below, which is part
  of the `cli` target.

### Added

- **`claudectl`: one CLI for accounts and sessions.** `claudectl account …`
  is the former `claude-account` (same commands: list, current, save, use,
  remove, refresh). `claudectl session …` is new: `list` reads Claude Code's
  own session registry (`~/.claude/sessions/<pid>.json`, the current session
  id after a `/clear`), checked against the process start time so a stale
  file or a reused pid is never taken for a session; `save` / `store` /
  `show` / `purge` manage snapshots; `open` reopens one in the terminal the
  panels are set to use (GNOME `terminal-command`, `$TERMINAL`, the first
  installed; macOS Terminal/iTerm choice): native tabs in one window on
  gnome-terminal and iTerm, one window on a tmux session elsewhere
  (`--windows` for a window each), each tab in its session's directory
  running `claude --resume`, skipping sessions still running or
  whose directory or transcript is gone. `./install.sh cli` installs it and
  schedules `claudectl session autosave` every 30 minutes (systemd timer /
  launchd / cron), which writes only when the set changed and keeps one day.
  Wiki page Tabs.

### Changed

- **GNOME: the dropdown's controls moved into its header, as icon buttons.**
  Auto-switch, refresh and settings were three full-width rows at the foot of
  the panel - the part you had to scroll past the data to reach. They are now
  small buttons on the title row: auto-switch (shown only when there is more
  than one saved login, lit when it is armed), refresh, settings. Each carries
  a hover title, which is also its accessible name, since the auto-switch
  button has no other way to say which state it is in and at what threshold.
  **Quit** is the cross at the right end of that row; the menu item at the
  bottom is gone.
- **GNOME: the preferences are four tabs instead of one long page.**
  General, Accounts, Sessions, Integrations. The Sessions tab gains a
  *Saved sessions* group: whether the `claudectl session` autosave is
  scheduled, the newest snapshot, and a **Reopen** button.
- **macOS: the same header, tabs and saved sessions as GNOME.** Refresh,
  Settings and Quit leave the footer for icons in the dropdown's header
  (Quit is the cross), next to an auto-switch icon that replaces the
  checkbox under the accounts. Settings is four tabs - General, Accounts,
  Sessions, Integrations - and Sessions has the *Saved sessions* group
  (`ClaudeUsageCore/Snapshots.swift`, pinned to the GNOME reader by
  `tests/fixtures/snapshots.json`).
- **The `claudectl` shim runs without `node` on PATH.** It falls back to the
  node found at install time, so a GUI app (the macOS Reopen button, the
  GNOME preferences) or a scheduler can call it.

### Fixed

- **A session click opened Ghostty on a GNOME Terminal desktop.** With no
  terminal set in the preferences, autodetection took the first emulator
  of its list that happened to be installed, so installing Ghostty (or
  kitty…) silently took over from the desktop's default. It now asks the
  desktop first: `$TERMINAL`, then the Default Terminal spec
  (`xdg-terminal-exec --print-id`), then Debian's `x-terminal-emulator`,
  and falls back to the list only when none answers. Same order in the
  panel and `claudectl session open` (`pickTerminal()`, parity-tested).

- **The GNOME dropdown sized itself from its longest line, so the bars lied.**
  The track was a fixed 300 px while the popup grew to fit whatever the
  widest reset line happened to be, so on a laptop a card could be far wider
  than the bar it was supposed to read against, and a percentage no longer
  matched its own card. The popup is now sized from the monitor it is on
  (`popupWidth()`: 22% of the logical width, floored at 300 and capped at
  420 CSS px, re-measured on open, on `monitors-changed` and on a scale-factor
  change), every prose line wraps instead of stretching it, names and emails
  clip, and the bar plus the clock caret fill from the width they were
  actually allocated (`lib/bar.js`) - so the fill is a true percentage at any
  size. `tests/layout.test.js` pins the geometry.

## [1.13.0] - 2026-09-18

### Fixed

- **The notarize script could die silently on a release runner.**
  `security list-keychains -d user` can come back empty, and expanding
  `"${arr[@]}"` on an empty array aborts under `set -u` in bash 3.2 - the
  version macOS ships as `/bin/bash`. In 3.2 that abort runs the `EXIT` trap
  and then exits **0**, so the step would have gone green having signed
  nothing and the release would have shipped an ad-hoc bundle billed as
  notarized. Guarded, and `scripts/bash32-smoke.sh` now runs the script under
  stubs for the macOS tools - empty and populated keychain list - asserting on
  the line it prints only when it reaches the end, never on the exit code.

- **`--force` let one account occupy two names.** `claude auth login` re-uses
  the browser session, so it can land back on the account already signed in
  there; saving that under the other name with `--force` left two profiles
  carrying one identity. `activeAccountName()` then picks whichever comes
  first, and an auto-switch between the two moves nothing. The twin check is
  no longer force-able in any port - `force` overrules a name that holds a
  *different* account, which is what it was for - and the message names the
  email it refused and the profile to remove for a rename.

- **A saved login's refresh token rotted while it was the live one.** The
  profile was written back only on a switch, so an account that stayed live
  for days kept the tokens from the day it was saved while Claude Code
  rotated - and revoked - them underneath. Switching back then failed with
  `token refresh rejected (HTTP 400)`, which is exactly what both saved
  accounts here did, three days apart. Every port now syncs the live login
  into its own profile on each poll (`syncBack()`, a compare that writes only
  when the blob moved), so the stored copy is never older than the tokens in
  use.

- **The week-over-week peak mixed accounts.** The 90-day history is one file
  per machine and carried no account identity, so after a login switch the
  week one account spent at 100% showed as the peak of the account that
  replaced it (seen live: Fable at 0% under "peak 100% this week"). Every
  entry is now filed under the login it was polled as (`a` on the line, the
  `oauthAccount` uuid), and `weekOverWeek()` / `Warehouse.weekOverWeek` read
  only that login's rows. Rows written before this version carry no owner and
  no longer count once a login is known, so the first week after updating
  starts honest rather than borrowed. Same contract in GNOME, macOS and the
  MCP server, pinned by `tests/fixtures/warehouse.json`.
- **A "not now" answer blanked the panel.** A 424 / 429 / 5xx from the usage
  endpoint replaced every card with `HTTP 424` until the next interval, up to
  15 minutes later, and said nothing about what the server had answered. Such
  a status is now `transient`: the last good cards stay up with the reason
  under them, the server's `error.type` / `error.message` are quoted (`HTTP
  424 failed_dependency: …`), and the next poll comes after one minute
  (`POLL_RETRY_SECONDS`, in the shared poll contract). An account row shows
  the message without repeating its own name.

### Added

- **Releases notarize themselves once the secrets exist.**
  `scripts/notarize-macos.sh` signs the built `.app` with a Developer ID,
  notarizes it with `notarytool` and staples the ticket, from a throwaway
  keychain; the `macos-asset` job calls it between build and upload. With none
  of the six `MACOS_*` / `APPLE_*` secrets set it is a no-op that says so, so a
  checkout with no Apple account releases exactly as before. `PUBLISHING.md`
  carries the secret table. Contributed by @LoubnaGhachyP (#25), addressing the
  notarization half of #2.

- **Preference: show the auto-switch toggle in the dropdown.** The
  "Auto-switch at N%" switch under the account rows can be hidden from the
  menu (`accounts-menu-toggle` in GSettings, "Show the auto-switch toggle in
  the menu" on macOS); the option itself stays in the preferences.

### Changed

- **Swift warnings fail the build.** Both Swift jobs run with
  `-Xswiftc -warnings-as-errors`, after every green run had been printing the
  same two compiler warnings unread for weeks; those two are fixed. The
  `macos-asset` job also carries a `timeout-minutes`, and the notarization wait
  a `--timeout`, so a stuck Apple submission fails instead of holding a Mac
  runner.

## [1.12.1] - 2026-09-15

### Fixed

- **The top-bar readout could grow without limit.** The account prefix added in
  1.10 pushed the button to whatever `NAME · Label 100%` happened to measure,
  taking the width from every other indicator on the bar. The readout now has a
  hard character budget shared by both panels (`panelText()` /
  `PanelReadout.text()`, pinned by `tests/fixtures/panel.json`): the percentage
  is never cut, the limit label is cut second, and the account name is
  all-or-nothing - it is dropped rather than shown as `PR…`. The prefix is also
  limited to the case it was for: more than one saved login.

## [1.12.0] - 2026-09-14

### Fixed

- **A failed switch could destroy a saved login's refresh token.** Every port
  wrote the credentials before the `oauthAccount` block of `~/.claude.json`;
  a throw in between left the two disagreeing, and the next sync wrote the new
  account's tokens into the *old* account's profile. The config is now read and
  validated before anything is written, the account block goes first, and an
  interrupted switch is detected and finished rather than half-applied.
- **Two readers of the live login per client.** The usage fetch and the account
  store each had their own credential reader with different Keychain service
  names and token shapes, so on some Macs `get_usage` worked while
  `save_account` reported no login. One reader per port now, service names and
  legacy shapes listed once.
- **The panels refreshed on every keystroke.** Typing a Cursor API key in the
  macOS settings ran a Keychain write and a full refresh (usage API, `ccusage`,
  Cursor API, every saved account) per character, and concurrent refreshes
  could fire a limit-crossing hook twice. Settings changes are debounced and
  scoped to what they affect, refreshes never overlap, and the key is committed
  on Enter / Save. Same treatment in the GNOME preferences.
- **The macOS dropdown ran a network call on every open.** The update check
  (`git ls-remote`, up to 90 s) fired from two `onAppear` handlers; it now polls
  hourly in the background like everything else.
- **Closing the GNOME preferences mid-check no longer logs disposed-object
  errors:** the keyring, schedule and update-check continuations are cancelled
  with the window.
- **Crash-safe writes.** The session index, the 90-day history and the
  scheduler units were rewritten in place, so a crash mid-write truncated them.
  Every write in every port is now tmp-file-then-rename.
- **The status line's `account` segment never throws**, and an error anywhere
  else in the line surfaces again instead of rendering an empty line forever.
- `claude-account refresh` no longer throws when the token endpoint omits an
  expiry; the token-attribution report survives an unreadable session directory.

### Changed

- **No file in the repo is over 700 lines** (four were over 1000). `install.sh`
  1117 → 170 plus `scripts/install/<target>.sh`; `mcp/server.js` 1295 → 175 with
  `tools.js` / `sessions.js` / `warehouse.js` beside it; the GNOME `lib/pure.js`
  is a barrel over nine `lib/pure/*.js`; `extension.js` 1004 → 575 with the
  cursor, sessions, accounts and card widgets in `lib/`;
  `ClaudeUsagePanelApp.swift` 1152 → 49 plus `UsageModel` / `PopupView` /
  `SettingsView`.
- **The duplication inside each port is gone**, roughly 500 lines of it: one
  forecast/clock implementation for the Node clients (the two copies had already
  drifted on the history key), one timestamp module, one path module (nothing is
  computed from `process.env` at import time any more), one file-I/O helper per
  port, one HTTP and one subprocess wrapper on GNOME, one `Process` runner on
  macOS (four of the nine hand-rolled ones could deadlock on an undrained
  stderr), one scheduler implementation for the systemd/launchd/cron triple, one
  JSON editor for the installer, one list of the places the version is written.
- **Swift strict concurrency is on** (`StrictConcurrency` on every target) with
  the value types marked `Sendable`, so the next tools-version bump cannot
  regress it. Swift formatting is now checked in CI, not only locally, and
  `.mjs` files are linted like the rest.
- On macOS the Node session index moves to `~/Library/Caches/claude-usage-panel`,
  the path the Swift app already used and the wiki already documented, so both
  read one file.

## [1.11.0] - 2026-09-13

### Changed

- **The Node clients install as one tree.** `install.sh` now copies `mcp/`
  and `claude-code/` into `~/.claude/claude-usage-panel/` (with a
  `{"type":"module"}` package.json) instead of loose `.mjs` copies next to
  `settings.json`, so the status line, the MCP server and the `claude-account`
  CLI import each other by plain relative path - no runtime module probing.
  `update` migrates an existing install and removes the old copies.
- **Structure, no behavior change:** `mcp/server.js` (1295 lines) is now the
  transport + `get_usage` over `mcp/tools.js` (schemas, renderers, account
  tools) and `mcp/sessions.js`; the Node normalizer lives once in
  `claude-code/normalize.js`; `claude-code/accounts.js` exposes `openStore(io)`
  instead of threading paths through every call, and the CLI is its own file
  (`claude-code/claude-account.js`). GNOME: `lib/pure.js` is a barrel over
  `lib/pure/{accounts,sessions,pings}.js`, the accounts and sessions
  orchestration moved out of `extension.js` (1004 → 784 lines) into
  controllers, one `lib/paths.js` owns the state / config paths. macOS:
  `ClaudeUsagePanelApp.swift` (1152 lines) split into `UsageModel.swift`,
  `PopupView.swift` and `SettingsView.swift`.

### Fixed

- **The auto-switch cooldown is shared.** Every `switchTo` now writes
  `<accounts dir>/.last-switch.json`, and every auto-switch caller (both
  panels, the status line hint) reads it, so a switch made from the CLI, the
  MCP tool or the other panel counts. Before, each process kept its own stamp
  and the GNOME and macOS panels disagreed on which switches counted.
- **`CLAUDE_CONFIG_DIR` is honored everywhere.** The usage fetch in every
  client read `~/.claude/.credentials.json` unconditionally while the account
  store followed `CLAUDE_CONFIG_DIR`; with it set, `get_usage` could report
  one login while `switch_account` swapped another.
- **A broken status line no longer renders an empty line forever.** Errors
  outside the account segment surface again; the segment itself never throws.
- **One normalizer per port.** The account store's usage summaries were a
  fifth, unpinned normalizer that had already drifted from `normalizeUsage`
  (it accepted `utilization` and required a truthy `kind`); the same payload
  was normalized twice per `list_accounts`. Deleted, along with the unused
  `headroom` contract entry and the unused cache readers in GNOME / macOS.

## [1.10.0] - 2026-09-13

### Added

- **Named accounts.** Save each Claude Code login under a name
  (`claude-account save PRO`, sign in to the other one, `save PERSO`) and
  switch between them without a logout or a browser: the CLI, the GNOME
  dropdown, the macOS menu and the MCP tool (`list_accounts`, `save_account`,
  `switch_account`) all switch in place, the panels show every saved
  account's limits side by side, and the status line tags the session with
  its account (`[PRO]`, or `[PRO ⇢ PERSO]` when the one you are on is at the
  threshold and another has room). A switch swaps exactly two things - the
  credentials and the `oauthAccount` block of `~/.claude.json` - after writing
  the login you are leaving back to its own profile (Claude Code rotates its
  tokens), so nothing else in `~/.claude` moves and running sessions simply
  keep their old login until restarted. An idle account's access token is
  refreshed with its refresh token when it is needed, into the panel's own
  `0600` store only. Optional **auto-switch** (off by default, a toggle right
  in the dropdown / menu, threshold 50-100) moves to the account with the most
  headroom when the active one crosses 90%, with a 15-point margin and a
  5-minute cooldown so two busy accounts never ping-pong. The whole thing is
  **off by default** in the panels (one *Enable named accounts* switch in the
  GNOME preferences / macOS Settings) and opt-in in the status line
  (`--segments=…,account`); the CLI and the MCP tools work regardless. One
  shared fixture, `tests/fixtures/accounts.json`, pins the rule across the
  three ports.
- **Usage against the clock.** Every card now shows how much of its *window*
  has gone - a caret under the bar on GNOME, a tick on the bar on macOS,
  `↑18` in the status line, a `vsClock` field in the MCP tool - and turns amber
  when the quota is running more than 5 points ahead of it. The burn rate says
  how fast; this says whether that is fast *for how much of the window is
  left*, which a flat pace at 80% of a spent window cannot.
- **Prepaid extra usage** is rendered when the account has it enabled:
  "$12.40 of $50.00 (24% of the cap)" in both panels, `extraUsage` in the MCP
  tool. It has no window and no reset, so it is a row of its own, not a card.
- **Limit kinds we do not know yet get a readable label** (`weekly_cowork` →
  "Weekly · cowork") instead of the raw key. The endpoint already ships
  placeholders for kinds nobody has switched on.
- **Adaptive polling.** Three polls with nothing moving back the rate off to at
  most 15 minutes, a poll is always pulled forward to just after the nearest
  reset, and nothing ever polls faster than the configured interval. Both
  panels also refresh on wake from suspend and when the network returns.
- **Run your own command on a crossing or a reset.** One setting in each panel:
  a shell command with the event, label, percent, threshold and key
  substituted - shell-quoted, because the label is API text.
- **90 days of usage history.** Each poll that moved appends a line to
  `~/.local/state/claude-usage-panel/history.jsonl` (Application Support on
  macOS), so a card can say "peak 71% this week · 84% last" and the MCP tool
  gains a `trend` field. Claude's own transcripts are cleaned up after 30 days.
- **Six more locales** - German, Spanish, Italian, Portuguese, Japanese and
  Simplified Chinese - plus `scripts/update-po.sh` and an `i18n` CI job that
  fails on a stale template, a stale catalog, or a catalog that no longer
  compiles.

### Fixed

- **The progress fill still sat centered in its track after 1.9.1.** The fix
  released there moved `x_align: START` onto the fill actor, which changes
  nothing: `St.Bin` centers its child and offers no way to say otherwise. Its
  only own property is `child`, and the `x_align` it inherits from
  `ClutterActor` places the Bin inside its parent, not the child inside the Bin
  (verified by introspecting `StBin` on Shell 46), so both that fix and
  `db2b318` before it were unreachable by construction. The track is now a
  horizontal `St.BoxLayout`, which packs from the start edge, on both gauges
  (the limit cards and the Cursor spend bar).

## [1.9.1] - 2026-09-01

### Fixed

- **Scheduled session pings never ran when `claude` came from a node version
  manager.** `resolve_claude` probed `~/.local/bin`, `~/.claude/local`,
  `/opt/homebrew/bin` and `/usr/local/bin` only, but `npm i -g
  @anthropic-ai/claude-code` under nvm installs into
  `~/.nvm/versions/node/<version>/bin`, which no scheduler has on PATH. The
  install-time check passed (an interactive shell has nvm loaded) and then
  every timer firing logged `skip: claude CLI not found on PATH`. The probe now
  also covers nvm, fnm, asdf and volta, newest node version first.
- **The GNOME progress fill sat centered in its track.** `db2b318` set
  `x_align: START` on the `St.Bin` track, but that only places the track inside
  the card; what decides whether the fill grows from the left edge or floats
  centered on its CSS width is the fill actor's own `x_align`. A 5% limit
  rendered as a short bar in the middle of the track. Fixed on both gauges (the
  limit cards and the Cursor spend bar). Reproduced and verified on GNOME Shell
  46 / Wayland.
- **An install path containing `&`, `<` or `>` produced a launchd agent macOS
  refused to load.** Both writers of the plist - `install.sh`'s heredoc and the
  macOS app's `SessionPingAgent.plistXML` - interpolated the worker path into
  XML raw, so a checkout under a `Dev & Ops` folder was enough to break
  `sessionping` and `autoupdate` scheduling, with no symptom beyond "launchctl
  could not load the agent". Both sides now escape through one mirrored helper
  (`_au_xml_escape` / `SessionPingAgent.xmlEscape`); nothing has to unescape,
  since the readers match integers or parse through
  `PropertyListSerialization`.
- **macOS: `launchctl` ran with pipes nobody read.** An undrained pipe
  deadlocks `waitUntilExit()` if the child ever fills the buffer.
  `FileHandle.nullDevice` on both streams removes the hazard, matching what
  `Updates.run()` already does.
- **macOS: editing a ping time reloaded the launchd agent on every spinner
  tick.** A `DatePicker` fires its binding once per increment and each one was
  a full `bootout` + `bootstrap`, so dragging the minute field tore the agent
  down and rebuilt it repeatedly. Edits are now coalesced into a single
  rewrite once they settle.

## [1.9.0] - 2026-09-01

### Added

- **Resume today's session from the panel.** The GNOME dropdown and the macOS
  menu now list today's five biggest token spenders - session title (or project
  directory), estimated tokens, last-turn time - and clicking one opens your
  terminal in that project running `claude --resume <that session>`. The
  terminal is autodetected on Linux (`$TERMINAL`, then ghostty, kitty, wezterm,
  alacritty, foot, gnome-terminal, konsole, tilix, xfce4-terminal, xterm) or
  named in the settings; macOS offers Automatic / Terminal / iTerm. The list is
  a setting in both clients. The MCP `get_usage` tool returns the same sessions
  with a ready-to-run `resumeCommand`, and the status line can render the day's
  biggest spender with `--segments=…,sessions`.
  Tokens are **estimated**, folded out of the local transcripts (cache reads
  excluded) and labelled `est.` like the cost line. Those transcripts run to
  hundreds of megabytes a day, so all clients share one incremental index at
  `~/.cache/claude-usage-panel/sessions.json` and only ever read the bytes each
  file has grown by: measured on a 160 MB day, a cold pass is ~720 ms of wall
  time spread across async chunk reads and a warm refresh is ~3 ms.

- **Session pings are configurable on Linux too, and every client says when one
  last fired.** The schedule was editable from the macOS app but only from the
  CLI on Linux; the GNOME preferences now carry the same *Session pings*
  section (on/off, times, weekdays, **Suggest times** for your working day, and
  the coverage it reaches), writing the very same systemd user units
  `./install.sh sessionping` writes - `tests/sessionping.test.js` asserts the
  installer reads back what the preferences write. Both dropdowns show
  `Session pings: last 05:30 · next 10:35`, macOS Settings gained a *Last ping*
  row, the status line renders `ping 05:30` (a default segment that stays
  silent until pings are scheduled), and `get_usage` reports `lastPing`.

### Fixed

- **The GNOME extension shipped without the scripts it drives.** `install.sh
  gnome` copied only the extension directory, so the preferences' Updates row
  could never find `auto-update.sh` and always reported "cannot self-update" on
  an installed (non-checkout) copy. Both worker scripts now travel with the
  extension, the way `install.sh macos` already copied `session-ping.sh` into
  the app bundle.

- **Turning the cost line off also silenced everything under it** in the macOS
  app: `refresh()` returned early when `showCost` was false, skipping the
  Cursor section (and now the sessions and ping lines) entirely.

- **"Up to date" could be a lie.** auto-update compared the *checkout* version
  to the latest tag. A manual `git pull` moves the checkout forward while the
  installed GNOME extension, status line and MCP server stay on the old release
  - the daily run then saw checkout == latest, did nothing, and reported "up to
  date" indefinitely while the panel ran a version behind. Verified on a real
  install: checkout 1.8.0, extension still 1.7.0, timer logging "up to date".
  The comparison is now against what is actually **deployed**, stamped after
  each successful reinstall (falling back to the GNOME extension's own
  `version-name` before the first stamp). `--status` reports both versions and
  a `clientsStale` flag, and both Settings UIs surface it with the fix to run.

## [1.8.0] - 2026-08-27

### Fixed

- **`./install.sh` with no target crashed on stock macOS** with
  `mapfile: command not found` (exit 127) - the bash 4 builtin on the exact path
  the `curl … | bash` one-liner takes. Replaced with the bash 3.2 read loop the
  rest of the script already uses. The `bash32` gate only ever exercised *named*
  targets, so it never ran this path; it now covers the bare and `update` forms
  too, and was verified to catch the regression.

### Added

- **Token attribution: where the tokens actually went.** `node
  scripts/token-attribution.mjs` splits your spend across exploration,
  implementation, verification, **rework** (editing a file this session already
  edited) and **correction** (the turn after a tool call errored). Totals tell
  you that you spent a lot; they never tell you on what, which is the only
  version that changes behaviour. Clearly marked estimated - it is reconstructed
  from local session logs, not reported by Anthropic.
- **Linux status bars.** `linux/usage-bar.mjs` prints one usage line for waybar
  (`--format waybar`, with `class` and `percentage` taken from the worst limit),
  tmux (`--format tmux`, per-severity colour tags), polybar and i3blocks. It
  reuses `mcp/server.js` wholesale, so there is no second copy of the
  normalization contract. A network error, expired token or HTTP 429 prints `--`
  and exits 0 - a status bar that prints a stack trace is worse than one that
  prints nothing.
- **Session-window planner.** `sessionping` made you guess ping times; this
  computes them. A 5-hour window is anchored to your first message, not the
  clock, so a 09:00 start covers only 56% of a 09:00-18:00 day - pinging at
  08:00 and 13:00 covers 100%. `./install.sh plan` prints a coverage bar and
  the exact `sessionping` command; `--compare 09:00` scores the schedule you
  already have. macOS Settings gains a **Suggest times** button and a live
  coverage line. Overlapping windows are unioned rather than summed, so a
  redundant schedule can never outrank a spread one.
- **Every number now says where it came from.** Limit percentages are read from
  the account's usage endpoint (`official`); session cost and burn-rate
  projections are derived locally from logs and a price table (`est.`). Those
  fail in different ways - an official figure can be stale, an estimated one can
  be quietly wrong - and rendering them identically is what makes a dashboard
  untrustworthy. `Provenance` / `Sourced` in the shared core, surfaced in both
  the macOS dropdown and the GNOME panel.
- **Updates section in Settings (macOS) and Preferences (GNOME).** Shows
  installed vs latest, when the daily check last ran, and a Check now / Update
  now button. Crucially it shows **why auto-update is not acting**: the
  scheduler deliberately refuses a dirty, diverged or detached checkout and
  only wrote the reason to its log, so a paused install was indistinguishable
  from a current one. Both UIs read `scripts/auto-update.sh --status --json`,
  the same script the timer runs, so they cannot disagree with it.
- **`scripts/auto-update.sh --status --json`** - machine-readable status
  (`updateAvailable`, `blocked`, `blockedReason`, `lastCheck`). The plain
  `--status` output now also prints `update:` and, when relevant, `blocked:`.
- **New `sessionping` install target**: schedules tiny `claude` pings (haiku,
  one turn) at fixed local times so the 5-hour session window opens on your
  schedule instead of at your first message of the day -
  `./install.sh sessionping 05:30 10:35 --days=mon-fri`. Opt-in only, times and
  days are changed by re-running the command, and `update` preserves them.
  Wired through the same systemd timer / launchd agent / cron mechanisms as
  `autoupdate`; the worker is `scripts/session-ping.sh` (`--status`, `--force`).
- **macOS: session pings are configurable from the app's Settings** (times,
  weekdays, on/off) - the app reads and writes the same launchd agent as the
  installer, so either side can edit what the other configured, and the
  dropdown shows the active schedule. The worker script ships in the app
  bundle's Resources, so the schedule survives without a git checkout.

### Changed

- **CI is one workflow with one required check.** `test.yml` and
  `pre-commit.yml` merged into `ci.yml`, where a `ci-gate` job fans in every
  other job and is the only context branch protection requires - so adding or
  renaming a job no longer needs a branch-protection change. This fixes pull
  requests sitting at `BLOCKED` with every check green: the ruleset required
  `analyze` from `codeql.yml`, a workflow GitHub had auto-disabled when CodeQL
  default setup was enabled, so the context could never report again.
- **`codeql.yml` deleted.** CodeQL default setup supersedes it and covers more
  languages (`actions`, `javascript-typescript`, `swift` vs `javascript`).
- Runs are now cancelled per pull request on a force-push, and every job has a
  `timeout-minutes`.
- **New `bash32` CI gate.** `scripts/bash32-smoke.sh` runs in a `bash:3.2`
  container - the version macOS ships as `/bin/bash` - parsing every shell
  script and dry-running every target `install.sh` advertises. The rest of the
  shell suite runs on ubuntu's bash 5, which silently passes real 3.2 traps
  such as expanding `"${arr[@]}"` on an empty array under `set -u`.

### Security

- **Workflow actions pinned to commit SHAs** instead of mutable tags, with
  `persist-credentials: false` on every checkout and `permissions:` moved from
  the workflow level to the jobs that actually write.
- **`zizmor` added to pre-commit** to audit workflows for unpinned actions,
  over-broad permissions, credential persistence and template injection -
  alongside `actionlint`, which only checks validity.
- **Dependabot now waits 7 days before proposing a new release** (`cooldown`),
  so a compromised upstream has time to be yanked before it reaches a PR.
- **macOS: the Cursor Admin API key moved from UserDefaults to the login
  Keychain** (CodeQL high: cleartext storage in a preference store). A key
  stored by earlier versions migrates on first launch and is scrubbed from the
  plist.
- **GNOME: the same key moved from dconf to the system keyring** (libsecret /
  gnome-keyring) - the sibling of the macOS fix, same cleartext exposure,
  just not flagged because CodeQL doesn't scan GJS. A dconf value from earlier
  versions migrates into the keyring on first use and the dconf slot is
  scrubbed; on a system without a running Secret Service everything fails soft
  to the old dconf path, so the panel never breaks over a missing keyring
  daemon.
- **CI workflows now run least-privilege**: `test.yml` and `pre-commit.yml`
  declare `permissions: contents: read` instead of inheriting the default
  write-capable token (closes the five CodeQL workflow-permissions alerts).

## [1.7.0] - 2026-08-01

### Added

- **Burn-rate forecast on every limit.** From the timestamped usage history each
  client already keeps, a weighted regression over the last 6 h projects when a
  limit hits 100% and whether that lands **before its reset** - surfaced as a
  sub-line on the GNOME/macOS cards ("↗ 4%/h - full ~Sat 21:24, 3d7h before
  reset", amber when alarming), a predictive top-bar/menu-bar tint (trouble
  visible at 50%, not at 90%), a one-shot desktop notification with hysteresis
  when a limit first goes on pace to run dry ≥1 h early, a compact
  "⚠full Sat21:24" marker in the status line, and a `pace` object per limit in
  the MCP `get_usage` output - so you can ask "will I make it to the reset?".
  The projection is deliberately honest: it needs ≥3 samples spanning ≥30 min,
  ignores samples older than 6 h or from before a window reset, and stays
  silent when idle. One implementation contract across all four ports, pinned
  by `tests/fixtures/forecast.json` (JS ×3 + Swift parity suites).
  The status line and MCP server share one local sample file
  (`$TMPDIR/claude-usage-history.json`) so each densifies the other's history -
  still no credentials, no network.
- **Screenshots are now generated, and CI fails on drift.**
  `scripts/screenshots/render.mjs` renders `docs/screenshot.svg` + `docs/og.svg`
  (and rasterizes `og.png` when a rasterizer is present) from
  `scripts/screenshots/data.json`, driving the real shared logic - normalize,
  forecast, pool notes, sparklines - under a fixed clock, so the pictures
  cannot drift from what the code renders. A `screenshots` CI job runs
  `render.mjs --check`; forgetting to regenerate after a UI-visible change goes
  red. README and the landing page now embed the SVG.

## [1.6.0] - 2026-08-01

### Added

- **Daily auto-update** - `scripts/auto-update.sh` checks the newest released
  tag on `origin` once a day, fast-forwards the checkout when it's newer, and
  runs `install.sh update` so every client you already have moves to the new
  version by itself. Scheduled by the new `./install.sh autoupdate` target: a
  systemd user timer on Linux, a launchd agent on macOS, a cron line as
  fallback, all with matching `--uninstall`, `--list` detection and `--dry-run`.
  It's part of the default detected set on a git checkout - turn it off with
  `./install.sh --uninstall autoupdate`.
  The script only ever `merge --ff-only`s, and skips (with a logged reason,
  never a modification) when the worktree is dirty, the branch is diverged or
  detached, the remote is missing, or another run holds the lock. Run it by hand
  with `--check` (report only, exit 10 when an update is waiting), `--status`,
  or `--force`; a rolling log lives in
  `~/.local/state/claude-usage-panel/auto-update.log`.

### Changed

- **Per-model limits are now shown as what they are: a share of the weekly
  pool.** Fable usage draws from the weekly all-models limit (on Max, up to 50%
  of the weekly allowance may go to Fable) rather than from a pool of its own -
  confirmed against the live endpoint on 2026-07-26 and Anthropic's Fable 5
  help-center page. Every port's card now carries `group` (`session` / `weekly`)
  and `scoped`, the GNOME / macOS cards and the MCP tool output carry a "share
  of the weekly all-models limit" note, and the MCP `get_usage` output schema
  exposes both new fields.

### Fixed

- **A per-model card no longer loses its reset countdown.** The API leaves the
  scoped `resets_at` null until that model is used in the window, so a scoped
  card now inherits the reset of the pooled limit it draws from - the Fable card
  showed a percent with no countdown for any week Fable hadn't been touched yet.

## [1.5.0] - 2026-07-19

### Added

- **MCP server** (`mcp/server.js`) - a zero-dependency stdio server exposing a
  `get_usage` tool, so Claude Code and Cursor can answer "how much of my plan
  have I used?" in-conversation. Fourth port of the shared normalization
  contract, parity-tested with the others; `tests/mcp.test.js` covers the
  JSON-RPC plumbing end-to-end. Runs from anywhere via
  `npx -y github:fschmutz/claude-usage-panel` (new `bin` entry).
- **`install.sh mcp` target** - copies the server to
  `~/.claude/claude-usage-mcp.mjs` and registers it in Claude Code
  (`claude mcp add`, user scope) and Cursor (`~/.cursor/mcp.json` merge),
  with matching `--uninstall`, detection, and `--dry-run`.
- **Claude Code plugin + marketplace** (`.claude-plugin/marketplace.json`,
  `plugin/`) - `/plugin marketplace add fschmutz/claude-usage-panel` then
  `/plugin install claude-usage@claude-usage-panel` installs the usage tool
  without cloning anything.
- **One-line installer** - `curl -fsSL
  https://fschmutz.github.io/claude-usage-panel/install | bash` clones or
  updates `~/.local/share/claude-usage-panel` and forwards to `install.sh`
  (targets and flags pass through with `bash -s -- …`).
- Landing page: per-target install tabs with **copy buttons**, a one-click
  **Add to Cursor** deep-link button, and an MCP feature card.
- Releases now also carry the **macOS `.app`** (built on a macOS runner, ad-hoc
  signed, zipped) alongside the GNOME extension zip.
- The status-line installer **backs up an existing (foreign) status line** and
  `--uninstall statusline` **restores it**, instead of silently clobbering it.
- **Version-drift guard** (`scripts/check-versions.sh`, run in pre-commit + CI):
  fails if `metadata.json` / the cask / `install.sh` disagree with `package.json`.
- **actionlint** in pre-commit, so workflow bugs are caught before they ship.
- `install.sh macos --build-only` builds the bundle without installing it (CI).
- **Automated GitHub Releases**: pushing a `v*` tag now runs
  `.github/workflows/release.yml`, which builds the GNOME `.shell-extension.zip`,
  pulls the version's notes from `CHANGELOG.md`, and publishes the Release with
  the zip attached (re-runnable from the Actions tab for an existing tag).
- `install.sh update [target…]` upgrades an existing install in place -
  reinstalling only the targets already present (detected), with `--pull` to
  `git pull --ff-only` first. macOS quits the running app and relaunches the new
  build so the upgrade actually takes effect; `--list` now shows detected vs
  installed targets.
- Status line: a **Σ per-session token counter** - the cumulative tokens the
  window has consumed, summed from the transcript Claude Code points to, with
  `all` (includes cache reads = true throughput) and `fresh` modes. The token
  sums are cached on disk keyed by the transcript's size+mtime, so a multi-MB
  transcript isn't re-read on every refresh. Based on @Giovannibthx's #8.
- Status line: choose the segments and token mode with `install.sh statusline
  --segments=context,limits,tokens --tokens=all|fresh` (baked into the installed
  command; non-interactive and pipe-safe).

### Changed

- The Claude Code status line now **renders only from Claude Code's stdin**
  (Context + Session/Week + the transcript for the token total), fixing the
  cold-start "unavailable" message and always showing every limit even at 0 %.
  It needs no credentials, no network, and no OAuth cache. **Per-model (Fable)
  limits are now desktop-only by design** - stdin never exposes them, so the
  terminal line drops them while the GNOME extension and macOS app keep them via
  the OAuth endpoint. The now-unused `normalizeUsage` and OAuth cache helpers
  were removed from the status line, and it is no longer part of the cross-port
  normalization parity test (which now binds `lib/pure.js` ↔ the Swift core, the
  two ports that still fetch and normalize). Based on @Giovannibthx's #8.
- **README restructured** around one canonical home per topic: a one-line
  install + target table up top, deep detail moved to per-target docs (new
  `docs/GNOME.md`; existing `macos/`, `claude-code/`, new `mcp/` READMEs), the
  repo tree into `CONTRIBUTING.md`. No content dropped - everything moved.
- `scripts/bump-version.sh` + `scripts/check-versions.sh` now cover the new
  version sites (MCP server const, plugin manifest, marketplace entry).

## [1.4.0] - 2026-07-13

### Added

- Claude Code **terminal status line** (`claude-code/`): a condensed one-line
  usage view under the prompt, with cache + rate-limit backoff and a stdin
  `rate_limits` fallback. Contributed by @Giovannibthx (#7).
- Unit tests: JS (`node --test`) for the extension's pure logic and Swift
  (`swift test`) for the `ClaudeUsageCore` library, wired into CI.
- Sparkline history now persists across restarts (dconf on GNOME,
  `UserDefaults` on macOS).
- GNOME: light-theme support for the dropdown.
- Internationalization scaffolding (gettext `.pot` + a French translation).
- **Cross-port parity test**: one shared `tests/fixtures/normalize.json` asserts
  the GNOME, status-line, and macOS normalizers all agree on the semantic core -
  drift between the three hand-written copies now reddens CI.
- **macOS CI job** (`macos-latest`) compiles the real SwiftUI app, not just the
  Foundation-only core, so app-layer type errors are caught in CI.
- `scripts/bump-version.sh <ver>` bumps the version in every file at once
  (`package.json`, `metadata.json`, the Homebrew cask, and `CHANGELOG.md`).
- `install.sh --dry-run` prints every action without touching the filesystem,
  `settings.json`, or dconf.
- Unit tests for the status line's disk cache, TTL boundary, and rate-limit
  backoff (`readCache` / `writeCache` / `touchCache` made injectable).
- macOS: **Start at login** via `SMAppService` (macOS 13+), on by default on
  first launch (matching the GNOME auto-enable) and toggleable in Settings.
  `install.sh macos` now ad-hoc signs the bundle, installs it to `/Applications`,
  and launches it; `--uninstall macos` removes it.

### Changed

- **One unified `install.sh`** replaces the three separate scripts: it takes
  `gnome` / `statusline` / `macos` targets (auto-detecting the OS with no
  argument), adds `--uninstall`, `--list`, and `-h`, and each target guards its
  own dependencies and skips cleanly instead of failing the run. Removed
  `claude-code/install.sh` and `macos/build-app.sh`.
- The macOS bundle version is now read from `package.json` (single source of
  truth), fixing a drift where `build-app.sh` hardcoded a different version.
- Refactored the pure logic into a testable `lib/pure.js` (GNOME) and a
  Foundation-only `ClaudeUsageCore` Swift library (macOS), separated from the
  GJS / SwiftUI / networking layers.

### Fixed

- macOS: correct legacy-usage fallback ids (`session` / `weekly_all`).

## [1.2.2] - 2026-07-07

### Added

- Cursor spend **gauge**: a colored `%` bar when the team has a monthly spend
  limit set (falls back to spend text otherwise), on GNOME and macOS.

## [1.2.1] - 2026-07-07

### Fixed

- GNOME: clicking **Refresh now** no longer closes the popup.

## [1.2.0] - 2026-07-07

### Added

- Limit-crossing alerts (90% / 100%), usage sparkline, severity-colored top-bar glyph.
- macOS: native Settings window + Cursor support; token read from the login Keychain.
- Optional Cursor team-spend section (Cursor Admin API).

## [1.0.0] - 2026-07-03

### Added

- Initial release: GNOME Shell extension + native SwiftUI macOS menu-bar app
  showing Claude Code session / weekly / per-model plan limits from the official
  usage API, with a designed dropdown and optional `ccusage` cost.
