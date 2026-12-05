// `claudectl session pause | resume | report | pause-status`: send the pause
// (or resume) protocol to the live Claude Code sessions and show, per
// session, whether it was delivered and what it answered. session-cli.js
// dispatches here; the store is pause.js, the shapes and texts
// lib/pure/pause.js, the reopen of a session that is no longer running
// tabs.js (the same path `claudectl session open` takes).

import fs from 'node:fs';
import os from 'node:os';

import {leftoverLines, leftoverRoots} from '../claude-usage-panel@fschmutz.github.io/lib/pure/leftovers.js';
import {cleanPauseText, isPauseSessionId, pauseExitCode, pauseSummary, PAUSE_REASON_MAX} from '../claude-usage-panel@fschmutz.github.io/lib/pure/pause.js';
import {pauseCascade, pauseChildRows, pauseWaitSeconds} from '../claude-usage-panel@fschmutz.github.io/lib/pure/pause-tree.js';
import {readOpeners} from './children.js';
import {formatClock} from '../claude-usage-panel@fschmutz.github.io/lib/pure/pings.js';
import {openPause} from './pause.js';
import {nowOf} from './paths.js';
import {describeLaunch, openTabs, resumePrompt, stampLabel} from './tabs.js';

export const PAUSE_COMMANDS = new Set(['pause', 'resume', 'report', 'pause-status', 'leftovers']);

export const PAUSE_HELP = `
  claudectl session pause [NAME...|--all] [--wait[=S]|--no-wait] [--json]
                                             send the pause protocol; wait (180 s)
                                             for each verdict; exit 0 all SAFE, 3 not,
                                             4 when a newer request replaced it
  claudectl session resume [NAME...|--all] [--wait[=S]|--no-wait] [--dry-run]
                                             every session paused and not resumed
                                             since (whichever request paused it):
                                             running: send the resume protocol;
                                             closed with a checkpoint: reopen it
  claudectl session pause-status [--json]    the last request, one row per session
  claudectl session pause-status --children-of ID [--wait[=S]] [--json]
                                             the sessions ID opened that the request
                                             pauses; exit 0 all SAFE, 3 not
  claudectl session leftovers [NAME...|--session ID] [--json]
                                             jobs each session (open or closed) left
                                             running; exit 0 none, 3 some or unread
  claudectl session report --request ID --verdict SAFE|NOT_SAFE
                         [--checkpoint P] [--reason TEXT|--reason-file F|-]
                         [--session ID]
                                             what a paused session runs to answer`;

const NEEDS_HOOKS = `Pause needs \`./install.sh pause\`: a background hook wakes an idle session
with the request, a tool call of a busy one is held back once to hand it
over.`;

/** One paragraph per command, after its synopsis in `<command> --help`. */
export const PAUSE_DETAILS = {
  pause: `${NEEDS_HOOKS} NAME is a session name, pid or session-id prefix; --all
skips the session you run it from (--include-self keeps it). Run from inside
a Claude Code session, the request says so, and each session asks you first.
Sessions another session opened (the opener links of
~/.config/claude-usage-panel/children.json) are paused with it, nested under
it; the opener closes them once they answer, and the wait grows by its
default per level of children.
Each row follows the request: delivered, then SAFE or NOT SAFE with the
session's reason. --wait takes its value only as --wait=S.
Once every session answered (or the wait ran out), the paused sessions are
saved as snapshot pause-<when it was sent>: \`claudectl session open\` and the
panels' Reopen bring them back after a shutdown. Written once per request,
from whichever end comes first: this wait, or the last session's report.`,
  resume: `${NEEDS_HOOKS} Every session paused and not resumed since, whichever
request paused it: a running one gets the resume protocol, a closed one with
a pending checkpoint is reopened in your terminal with it (--terminal=BIN
picks the terminal, --dry-run prints and runs nothing).`,
  'pause-status': `The last pause or resume request, from disk: one row per session with
where its delivery and verdict stand. --children-of ID keeps the sessions ID
opened (what a paused main runs, through its closeChildrenCommand, before it
closes them): --wait follows them until each answered (default: 180 s per
level below ID). Exit 0 only when the current pause names ID and every child
answered SAFE.`,
  leftovers: `Every process still carrying a session's CLAUDE_CODE_SESSION_ID that is not
the harness's own: Bash tool commands and what they started, and anything
orphaned. The hooks and MCP servers of an OPEN session are its harness; a
closed session has none, so all it left running is listed. Exit 3 also when
the process table cannot be read: that is never "nothing left". One line
per job no other job started, with how many run under it. A paused session
runs it as its last check; \`pause --wait\` runs it once every verdict is in.
Nothing is killed here: the pids are printed for you to stop.`,
  report: `You do not type this: a paused session runs it to answer the request.
--reason-file (a file, or - for stdin) keeps a reason with quotes away from
shell quoting.`,
};

const DEFAULT_WAIT_S = 180;
// `--wait` takes its value only as --wait=S: `pause --wait API` names API.
const VALUE_FLAGS = new Set(['request', 'verdict', 'checkpoint', 'reason', 'reason-file', 'session', 'from', 'terminal', 'children-of']);
/** Jobs per session cut after this many lines in the text output. */
const LEFTOVER_LINES_MAX = 12;
/** `--from`, internal to the panels (they pass gnome / macos); not in HELP. */
const FLAG_SOURCES = new Set(['cli', 'gnome', 'macos']);
/** Exit status of a `--wait` whose request a newer one replaced. */
const EXIT_SUPERSEDED = 4;

/** `--k=v`, `--k v` (value flags only) and bare `--k`. */
function parseArgs(argv) {
  const args = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) {
      args.push(a);
      continue;
    }
    const [k, ...v] = a.slice(2).split('=');
    if (v.length) opts[k] = v.join('=');
    else if (VALUE_FLAGS.has(k) && i + 1 < argv.length && !argv[i + 1].startsWith('--')) opts[k] = argv[++i];
    else opts[k] = true;
  }
  return {args, opts};
}

/** --wait=S, else the default: the scaled wait of `request` when known
 *  (pure pauseWaitSeconds: more per level of children), else 180 s. */
function waitSeconds(opts, request = null, under = null) {
  if (opts['no-wait']) return 0;
  if (typeof opts.wait === 'string') {
    if (!/^\d+$/.test(opts.wait)) throw new Error('--wait takes whole seconds');
    return Number(opts.wait);
  }
  return request ? pauseWaitSeconds(request, {under}) : DEFAULT_WAIT_S;
}

/** Live rows named by NAME... (name, pid or session-id prefix), or --all. */
function pick(live, names, {all, self, noun = 'running session'}) {
  if (all) return live.filter((r) => r.pid !== self);
  if (!names.length) throw new Error('name the sessions (NAME...) or pass --all');
  return names.map((key) => {
    const exact = live.filter((r) => String(r.pid) === key || r.session_id === key);
    const hits = exact.length ? exact : live.filter((r) => r.name === key || (key.length >= 4 && r.session_id.startsWith(key)));
    if (!hits.length) throw new Error(`no ${noun} named ${key}`);
    if (hits.length > 1) throw new Error(`${key} is ambiguous (${hits.map((r) => r.pid).join(', ')}) - pass the pid`);
    return hits[0];
  }).filter((r, i, list) => list.findIndex((x) => x.session_id === r.session_id) === i);
}

/**
 * Who is sending: `--from` (the panels), else cli - unless claudectl runs
 * inside a Claude Code session (its Bash tool sets CLAUDECODE / CLAUDE_PID,
 * or a claude is an ancestor). Then it is `session`, with that session's id,
 * whatever the flag says: a model must not be able to pass for a panel
 * click, and every receiving session is told to ask the user first.
 */
function sender(pause, opts, io, live) {
  const flag = opts.from === undefined ? 'cli' : opts.from;
  if (typeof flag !== 'string' || !FLAG_SOURCES.has(flag)) {
    throw new Error(`--from takes ${[...FLAG_SOURCES].join(', ')}, not ${JSON.stringify(flag)}`);
  }
  const env = io.env ?? process.env;
  const self = pause.registry.selfPid(live);
  const inSession = env.CLAUDECODE === '1' || Number(env.CLAUDE_PID) > 0 || self !== null;
  if (!inSession) return {from: flag, origin: null};
  if (flag !== 'cli') throw new Error(`--from=${flag} is for the panels; this runs inside a Claude Code session`);
  const origin = live.find((r) => r.pid === self)?.session_id ??
    env.CLAUDE_CODE_SESSION_ID ?? pause.registry.sessionOfPid(Number(env.CLAUDE_PID))?.session_id ?? null;
  return {from: 'session', origin};
}

function printTable(out, {request, rows, summary}) {
  if (!request) {
    out('no pause request yet\n');
    return;
  }
  out(`${request.kind} ${request.id}  sent ${formatClock(request.at)} from ${request.from}: ${summary.label}\n`);
  // a child session is indented under the session that opened it
  const shown = (r) => `${'  '.repeat(r.depth ?? 0)}${r.name}`;
  const w = Math.max(4, ...rows.map((r) => shown(r).length));
  out(`  ${'NAME'.padEnd(w)}  SESSION   STATE\n`);
  for (const r of rows) out(`  ${shown(r).padEnd(w)}  ${r.sessionId.slice(0, 8)}  ${r.label}\n`);
}

/** Poll the request until every row (of `only(rows)`, when given) is
 *  terminal or `seconds` pass (or the absolute `deadline`, epoch ms),
 *  printing each row whose state moved (text mode). A request a newer one
 *  replaced comes back marked `superseded`. */
async function follow(pause, request, seconds, io, {json, out, deadline = null, only = null}) {
  const now = () => nowOf(io);
  const sleep = io.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const until = deadline ?? now() + seconds * 1000;
  const keep = (st) => (only ? only(st.rows) : st.rows);
  const seen = new Map();
  for (;;) {
    // A newer request (a panel click, another claudectl) replaced this one:
    // its records now answer that one, so following on would only report
    // false "no waiter" rows.
    const current = pause.readRequest();
    if (current && current.id !== request.id) {
      if (!json) out(`superseded by ${current.kind} ${current.id} from ${current.from}\n`);
      return {...pause.status(request), superseded: current};
    }
    const st = pause.status(request);
    if (!json) {
      for (const r of keep(st)) {
        if (seen.get(r.sessionId) === r.label) continue;
        seen.set(r.sessionId, r.label);
        out(`  ${'  '.repeat(r.depth ?? 0)}${r.name}: ${r.label}\n`);
      }
    }
    if (keep(st).every((r) => r.terminal) || now() >= until) return st;
    await sleep(1000);
  }
}

async function sendAndFollow(pause, kind, rows, opts, io, out, who, {printJson = true} = {}) {
  const request = pause.sendRequest({kind, rows, ...who});
  const json = Boolean(opts.json);
  const seconds = waitSeconds(opts, request);
  if (!json) out(`${kind} ${request.id} sent to ${rows.map((r) => r.name).join(', ')}\n`);
  const st = seconds ? await follow(pause, request, seconds, io, {json, out}) : pause.status(request);
  if (json) {
    if (printJson) out(`${JSON.stringify(st, null, 2)}\n`);
  } else {
    printTable(out, st);
    if (seconds && !st.summary.done && !st.superseded) {
      out(`still open after ${seconds}s - \`claudectl session pause-status\` follows up\n`);
    }
  }
  return st;
}

/** A session's name: the live row, else known.json, else the id. */
function nameOf(sessionId, live, known) {
  return live.find((r) => r.session_id === sessionId)?.name || known.get(sessionId)?.name || sessionId.slice(0, 8);
}

/** Text lines for leftovers (pure pauseLeftovers rows). */
function printLeftovers(out, found, live, known) {
  for (const s of found) {
    const roots = leftoverRoots(s.jobs);
    out(`  ${nameOf(s.sessionId, live, known)} ${s.sessionId.slice(0, 8)} (${s.running ? 'open' : 'closed'}): ` +
      `${roots.length} job${roots.length === 1 ? '' : 's'}, ${s.jobs.length} process${s.jobs.length === 1 ? '' : 'es'}\n`);
    const lines = leftoverLines(s.jobs, '    ').split('\n');
    out(`${lines.slice(0, LEFTOVER_LINES_MAX).join('\n')}\n`);
    if (lines.length > LEFTOVER_LINES_MAX) out(`    ... ${lines.length - LEFTOVER_LINES_MAX} more (\`claudectl session leftovers --json\`)\n`);
  }
}

/** Kill command for the root jobs of sessions that are no longer open:
 *  nobody is left to ask, so the user decides. */
function closedKillHint(out, found) {
  const pids = found.filter((s) => !s.running).flatMap((s) => leftoverRoots(s.jobs).map((j) => j.pid));
  if (pids.length) out(`  closed sessions left these running; stop them with: kill ${pids.join(' ')}\n`);
}

/**
 * The double check after every verdict is in: the process table, not the
 * sessions' word. A session that answered SAFE but still has jobs is asked
 * once more (a pause naming them); jobs that outlive that are printed and
 * fail the run. Jobs of closed sessions are printed with a kill command.
 */
async function recheck(pause, rows, st, opts, io, out, who) {
  const live = pause.registry.liveSessions();
  const known = pause.readKnown();
  const json = Boolean(opts.json);
  const safeIds = new Set(st.rows.filter((r) => r.state === 'safe').map((r) => r.sessionId));
  let scan = pause.leftovers();
  if (!scan.ok) {
    if (!json) out(`double check: could not read the process table (${scan.error}): not proven clean\n`);
    return {again: null, found: [], error: scan.error, ok: false};
  }
  let found = scan.found;
  const dirty = rows.filter((r) => safeIds.has(r.session_id) && found.some((s) => s.sessionId === r.session_id && s.running));
  let again = null;
  if (dirty.length) {
    if (!json) {
      out('double check: SAFE, yet still running:\n');
      printLeftovers(out, found.filter((s) => dirty.some((r) => r.session_id === s.sessionId)), live, known);
      out('asking those sessions again\n');
    }
    again = await sendAndFollow(pause, 'pause', dirty, opts, io, out, who, {printJson: false});
    scan = pause.leftovers();
    if (!scan.ok) {
      if (!json) out(`double check: could not read the process table (${scan.error}): not proven clean\n`);
      return {again, found: [], error: scan.error, ok: false};
    }
    found = scan.found;
  }
  const pausedIds = new Set(rows.map((r) => r.session_id));
  const left = found.filter((s) => pausedIds.has(s.sessionId) || !s.running);
  if (!json) {
    if (left.length) {
      out('double check: still running after the pause:\n');
      printLeftovers(out, left, live, known);
      closedKillHint(out, left);
    } else {
      out('double check: no session left a job running\n');
    }
  }
  return {again, found: left, error: null, ok: !left.some((s) => pausedIds.has(s.sessionId))};
}

/** The snapshot a pause request ends in: `pause-<when it was sent>`. */
export const pauseSnapshotLabel = (request) => `pause-${stampLabel(request.at)}`;

/**
 * Save the sessions a pause named as its snapshot, once per request: the
 * first end (the last report, or the requester's wait) wins, so a later one
 * never trades a session's window and tab for its bare cwd. A failure is
 * printed, never fatal: the verdicts stand without it. Returns the label
 * written, or null.
 */
function savePauseSnapshot(tabs, request, out) {
  if (request?.kind !== 'pause' || !request.sessions.length) return null;
  const label = pauseSnapshotLabel(request);
  try {
    if (tabs.snapshots().some((s) => s.label === label)) return null;
    tabs.saveRows(label, request.sessions.map((s) => ({session_id: s.sessionId, name: s.name, cwd: s.cwd})));
    out(`sessions saved in snapshot ${label}\n`);
    return label;
  } catch (e) {
    out(`could not save snapshot ${label}: ${e.message}\n`);
    return null;
  }
}

async function pauseCmd(pause, args, opts, io, out) {
  const live = pause.registry.liveSessions();
  const self = opts['include-self'] ? null : pause.registry.selfPid(live);
  const who = sender(pause, opts, io, live);
  const others = live.filter((r) => r.pid !== self);
  const rows = pauseCascade(pick(live, args, {all: Boolean(opts.all), self}), others, readOpeners(io));
  if (!rows.length) throw new Error('no running Claude Code session to pause');
  // only whether it follows: the wait itself is scaled once the request exists
  const following = waitSeconds(opts) > 0;
  const st = await sendAndFollow(pause, 'pause', rows, opts, io, out, who, {printJson: !following});
  if (!following) return 0;
  if (st.superseded) {
    if (opts.json) out(`${JSON.stringify(st, null, 2)}\n`);
    return EXIT_SUPERSEDED;
  }
  const check = await recheck(pause, rows, st, opts, io, out, who);
  // the original request names every paused session; the double check's
  // second ask (check.again) only the ones that still had jobs
  const current = pause.readRequest()?.id;
  const ours = current === st.request.id || (check.again && current === check.again.request?.id);
  const snapshot = check.again?.superseded || !ours ? null
    : savePauseSnapshot(openTabs(io), st.request, opts.json ? () => {} : out);
  if (opts.json) {
    out(`${JSON.stringify({...st, recheck: check.again, leftovers: check.found, leftoversError: check.error, snapshot}, null, 2)}\n`);
  }
  if (check.again?.superseded) return EXIT_SUPERSEDED;
  const answered = check.again ? pauseExitCode(check.again.summary) : 0;
  return pauseExitCode(st.summary) || answered || (check.ok ? 0 : 3);
}

function leftoversCmd(pause, args, opts, out) {
  const live = pause.registry.liveSessions();
  const known = pause.readKnown();
  const scan = pause.leftovers();
  if (!scan.ok) {
    if (opts.json) out(`${JSON.stringify({error: scan.error}, null, 2)}\n`);
    else out(`could not read the process table (${scan.error}): not proven clean\n`);
    return 3;
  }
  let found = scan.found;
  const keys = typeof opts.session === 'string' ? [opts.session, ...args] : args;
  if (keys.length) {
    found = found.filter((s) => keys.some((k) => s.sessionId === k ||
      (k.length >= 4 && s.sessionId.startsWith(k)) || nameOf(s.sessionId, live, known) === k));
  }
  if (opts.json) out(`${JSON.stringify(found.map((s) => ({...s, name: nameOf(s.sessionId, live, known)})), null, 2)}\n`);
  else if (!found.length) out('no leftover jobs\n');
  else {
    printLeftovers(out, found, live, known);
    closedKillHint(out, found);
  }
  return found.length ? 3 : 0;
}

/** A closed session to reopen: the name and cwd known.json kept from the
 *  request that paused it, else the newest snapshot holding the id. */
function closedRow(tabs, sessionId, known) {
  const k = known.get(sessionId);
  if (k?.cwd) return {name: k.name || sessionId.slice(0, 8), cwd: k.cwd, session_id: sessionId};
  for (const snap of tabs.snapshots()) {
    const row = snap.sessions.find((r) => r.session_id === sessionId);
    if (row) return {name: row.name, cwd: row.cwd, session_id: sessionId};
  }
  return null;
}

async function resumeCmd(pause, args, opts, io, out) {
  const tabs = openTabs(io);
  const live = pause.registry.liveSessions();
  const who = sender(pause, opts, io, live);
  const liveIds = new Map(live.map((r) => [r.session_id, r]));
  const known = pause.readKnown();
  // Store state, not the last request: a per-session Pause or a resume sent
  // since must not hide a session an earlier "Pause all" stopped.
  const paused = pause.pausedSessions();
  let ids;
  if (opts.all) {
    ids = paused;
  } else {
    if (!args.length) throw new Error('name the sessions (NAME...) or pass --all');
    const candidates = [...live, ...paused.filter((sid) => !liveIds.has(sid))
      .map((sid) => ({name: known.get(sid)?.name || sid.slice(0, 8), session_id: sid, pid: null}))];
    ids = pick(candidates, args, {all: false, noun: 'running or paused session'}).map((r) => r.session_id);
  }
  const running = ids.filter((id) => liveIds.has(id)).map((id) => liveIds.get(id));
  const closed = [];
  for (const id of ids.filter((x) => !liveIds.has(x))) {
    const row = pause.pendingCheckpoint(id, known.get(id)?.cwd ?? null) ? closedRow(tabs, id, known) : null;
    if (row) closed.push(row);
    else out(`skip ${id.slice(0, 8)}: not running and no pending checkpoint (\`claudectl session open\` reopens it)\n`);
  }
  if (!running.length && !closed.length) throw new Error('nothing to resume');
  const dryRun = Boolean(opts['dry-run']);
  let code = 0;
  if (closed.length) {
    const {open, skipped} = tabs.plan({sessions: closed});
    for (const {row, why} of skipped) out(`skip ${row.name}: ${why}\n`);
    if (open.length) {
      const nowMs = nowOf(io);
      const peers = [...open, ...live];
      // "paused at" is this session's own pause, not the last request's time
      const prompt = (row) => resumePrompt({
        label: null, savedAt: pause.pausedAt(row.session_id) ?? nowMs, nowMs, peers,
        homedir: io.homedir ?? os.homedir(), checkpoint: pause.pendingCheckpoint(row.session_id, row.cwd),
        leftovers: pause.leftoversCommand(row.session_id),
      });
      const r = tabs.launch(open, {terminal: typeof opts.terminal === 'string' ? opts.terminal : undefined, prompt, dryRun});
      if (!dryRun) for (const row of open) pause.markResumed(row.session_id);
      for (const row of open) out(`reopen ${row.name} ${row.session_id.slice(0, 8)} with its checkpoint\n`);
      if (dryRun) for (const st of r.steps) out(`${st.cmd} ${st.args.map((x) => JSON.stringify(x)).join(' ')}\n`);
      out(`${describeLaunch(r, open.length)}\n`);
    }
    if (skipped.length) code = 3;
  }
  if (running.length && dryRun) {
    for (const r of running) out(`would send resume to ${r.name} ${r.session_id.slice(0, 8)}\n`);
  } else if (running.length) {
    const st = await sendAndFollow(pause, 'resume', running, opts, io, out, who);
    if (st.superseded) code = EXIT_SUPERSEDED;
    else if (waitSeconds(opts) && !st.summary.ok) code = 3;
  }
  return code;
}

function sessionFromEnv(pause, io) {
  const env = io.env ?? process.env;
  if (env.CLAUDE_CODE_SESSION_ID) return env.CLAUDE_CODE_SESSION_ID;
  return pause.registry.sessionOfPid(Number(env.CLAUDE_PID))?.session_id ?? null;
}

/** --reason TEXT, or --reason-file PATH / - (stdin): a reason holding
 *  quotes never goes through shell quoting. Cut like the stored record. */
function reasonOf(opts, io) {
  if (typeof opts['reason-file'] === 'string') {
    const f = opts['reason-file'];
    const text = f === '-' ? (io.readStdin ?? (() => fs.readFileSync(0, 'utf8')))() : fs.readFileSync(f, 'utf8');
    return cleanPauseText(text.trim(), PAUSE_REASON_MAX);
  }
  return typeof opts.reason === 'string' ? opts.reason : null;
}

function reportCmd(pause, opts, io, out) {
  const sessionId = typeof opts.session === 'string' ? opts.session : sessionFromEnv(pause, io);
  if (!sessionId) throw new Error('report: no session id (--session ID, or run it from the Claude Code session)');
  if (typeof opts.request !== 'string') throw new Error('report needs --request ID');
  const verdict = String(opts.verdict ?? '').toUpperCase().replace(/[\s-]+/g, '_');
  const checkpoint = typeof opts.checkpoint === 'string' ? opts.checkpoint : null;
  const reason = reasonOf(opts, io);
  const rec = pause.report({sessionId, requestId: opts.request, verdict, reason, checkpoint});
  const current = pause.readRequest();
  out(`recorded ${rec.verdict} for ${sessionId.slice(0, 8)} on request ${rec.requestId}\n`);
  if (current && current.id !== rec.requestId) out(`note: the current request is ${current.id}; this verdict answers an older one\n`);
  // the last answer ends the pause: save its sessions while they are open
  else if (current?.kind === 'pause' && pause.status(current).summary.done) savePauseSnapshot(openTabs(io), current, out);
  return 0;
}

/**
 * `pause-status --children-of ID`: the rows of the current request whose
 * parent is ID, followed until each is terminal (or --wait runs out). JSON:
 * {request: {id, kind, at} | null, parent, rows: [{sessionId, pid, name, cwd,
 * depth, state, verdict, reason, checkpoint}], summary}. Exit 0 when the
 * current pause names ID and every row is SAFE (none = 0), else 3. Reads only: it never sends a request, so
 * the main it runs in cannot supersede the pause it is answering.
 */
async function childrenCmd(pause, opts, io, out) {
  const parent = opts['children-of'];
  if (!isPauseSessionId(parent)) throw new Error('--children-of takes a session id');
  const request = pause.readRequest();
  const children = (rows) => pauseChildRows(rows, parent);
  let st = request ? pause.status(request) : null;
  if (request && request.kind === 'pause' && children(st.rows).length && opts.wait !== undefined) {
    // --wait=S: S seconds from now. Bare --wait: the scaled wait below ID,
    // counted from when the request was SENT (as the requester's own wait
    // is), so a main reached late still keeps one base for its own answer.
    const deadline = typeof opts.wait === 'string' ? null : request.at + waitSeconds(opts, request, parent) * 1000;
    st = await follow(pause, request, waitSeconds(opts, request, parent), io, {json: true, out, deadline, only: children});
  }
  const rows = request?.kind === 'pause' && st ? children(st.rows) : [];
  const summary = pauseSummary(rows, 'pause');
  // fail closed: "no children" is proven only by a pause that names ID; no
  // request, a resume, or one that replaced it (a click meanwhile) is exit 3
  // re-read after the wait: a resume or a click that replaced the pause
  // meanwhile means these children must not be closed
  const named = request?.kind === 'pause' && !st?.superseded && pause.readRequest()?.id === request.id &&
    (request.targets === 'all' || request.targets.includes(parent));
  const ok = named && rows.every((r) => r.state === 'safe');
  if (opts.json) {
    out(`${JSON.stringify({
      request: request ? {id: request.id, kind: request.kind, at: request.at} : null, parent,
      rows: rows.map((r) => ({
        sessionId: r.sessionId, pid: r.pid, name: r.name, cwd: r.cwd, depth: r.depth,
        state: r.state, verdict: r.verdict, reason: r.reason, checkpoint: r.checkpoint,
      })),
      summary: {total: summary.total, safe: summary.safe, notSafe: summary.notSafe, done: summary.done, ok, label: summary.label},
    }, null, 2)}\n`);
  } else if (!named) {
    out(`the current request does not pause ${parent.slice(0, 8)}: children not proven paused\n`);
  } else if (!rows.length) {
    out(`no session opened by ${parent.slice(0, 8)} in the current pause\n`);
  } else {
    for (const r of rows) out(`  ${r.name}  ${r.sessionId.slice(0, 8)}  ${r.label}\n`);
  }
  return ok ? 0 : 3;
}

/** Run one of PAUSE_COMMANDS; `argv` is everything after it. */
export async function runPause(cmd, argv, io = {}) {
  const out = io.stdout ?? ((s) => process.stdout.write(s));
  const pause = openPause(io);
  const {args, opts} = parseArgs(argv);
  switch (cmd) {
    case 'pause':
      return pauseCmd(pause, args, opts, io, out);
    case 'resume':
      return resumeCmd(pause, args, opts, io, out);
    case 'report':
      return reportCmd(pause, opts, io, out);
    case 'leftovers':
      return leftoversCmd(pause, args, opts, out);
    default: {
      if (opts['children-of'] !== undefined) return childrenCmd(pause, opts, io, out);
      const st = pause.status();
      if (opts.json) out(`${JSON.stringify(st, null, 2)}\n`);
      else printTable(out, st);
      return 0;
    }
  }
}
