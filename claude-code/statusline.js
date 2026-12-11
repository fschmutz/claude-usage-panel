#!/usr/bin/env node
// Claude Code status line: a condensed, one-line view of your Claude plan usage,
// rendered just under the prompt input. It reads ONLY what Claude Code pipes on
// stdin - the context window, the account Session (5 h) / Week (7 d) rate limits,
// and the session transcript for a token total - so it needs no credentials and
// no network (the opt-in account segment reads ~/.claude.json and the saved
// profiles, never a token; the only writes are small caches under the tmp
// dir). This is deliberately the cheap terminal projection: per-model
// (e.g. Fable) weekly limits and API severity are API-only and shown only by the
// GNOME extension and the macOS app, never here. Output is left-aligned (Claude
// Code anchors the line to the left; use the settings `padding` field to indent).
//
// The contract pieces it renders - the usage reading, the burn-rate forecast
// and clock pace, the ping stamps, the account rules - come from lib/pure/, the
// one JavaScript copy the GNOME extension and the MCP server use too (the
// sample history is pace.js); the transcript token totals with their on-disk
// cache live in transcript-tokens.js; this file is only the rendering.

import fs from 'node:fs';

import {
  activeAccountName, autoSwitchTarget, usageSeverity, worstFromCache, worstPercent,
} from '../claude-usage-panel@fschmutz.github.io/lib/pure/accounts.js';
import {clockPace} from '../claude-usage-panel@fschmutz.github.io/lib/pure/pace.js';
import {formatLastPing} from '../claude-usage-panel@fschmutz.github.io/lib/pure/pings.js';
import {awakeBadge} from '../claude-usage-panel@fschmutz.github.io/lib/pure/awake.js';
import {isObject} from '../claude-usage-panel@fschmutz.github.io/lib/pure/json.js';
import {cleanPauseText} from '../claude-usage-panel@fschmutz.github.io/lib/pure/pause.js';
import {compactTokens, rankSessions} from '../claude-usage-panel@fschmutz.github.io/lib/pure/sessions.js';
import {clampPercent, usageReading} from '../claude-usage-panel@fschmutz.github.io/lib/pure/usage.js';
import {warehouseAccount} from '../claude-usage-panel@fschmutz.github.io/lib/pure/warehouse.js';
import {openStore} from './accounts.js';
import {openAwake} from './awake.js';
import {isMain} from './is-main.js';
import {forecastMap} from './pace.js';
import {lastPingPath, sessionIndexPath} from './paths.js';
import {resetHint} from './stamps.js';
import {transcriptTotals} from './transcript-tokens.js';
import {listWaiting} from './waiting.js';

// Short labels for the two rate-limit windows stdin exposes. Terse because the
// status line has little horizontal room.
const KIND_LABELS = {session: 'Session', weekly_all: 'Week'};

// ANSI palette. Each gauge is colored by severity - green healthy, yellow
// warning, red critical.
const SEV_COLOR = {
  normal: '\x1b[32m', // green
  warning: '\x1b[33m', // yellow
  critical: '\x1b[1;31m', // bold red
};
const DIM = '\x1b[2m';
const RESET = '\x1b[0m';

// Gauge glyphs: a full block, eighth-block fractions for sub-cell precision so
// even a few percent shows a sliver, and a light shade for the empty remainder.
const FULL = '█';
const FRACTIONS = ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉'];
const EMPTY = '░';
const GAUGE_WIDTH = 6;

// A compact fixed-width bar whose fill (colored by severity) tracks the
// percentage down to 1/8 of a cell, with the remainder dimmed. The percent is
// clamped to [0,100] here so no caller can overflow the width or (with a
// negative value) drive FULL.repeat() to throw - the line must never crash.
export function gauge(percent, color) {
  const p = Math.max(0, Math.min(100, Number(percent) || 0));
  const eighths = Math.round((p / 100) * GAUGE_WIDTH * 8);
  const full = Math.floor(eighths / 8);
  const rem = eighths % 8;
  const bar = FULL.repeat(full) + (rem ? FRACTIONS[rem] : '');
  const empty = EMPTY.repeat(Math.max(0, GAUGE_WIDTH - full - (rem ? 1 : 0)));
  return `${color}${bar}${DIM}${empty}${RESET}`;
}

// What Claude Code pipes on stdin, parsed ONCE per render (renderLine) and
// handed to every segment. Anything that is not a JSON object - empty stdin,
// a torn write, an array - reads as {}, so each segment just finds its field
// missing and stays blank.
export function parseInput(stdinText) {
  try {
    const o = JSON.parse(stdinText);
    return isObject(o) ? o : {};
  } catch {
    return {};
  }
}

// A "Context" card for the context-window usage Claude Code passes on stdin,
// rendered in the same gauge format as the plan limits. Returns '' when the
// field is absent (older Claude Code) or stdin isn't valid JSON.
export function contextSegment(input) {
  const pct = input?.context_window?.used_percentage;
  // Strictly a JSON number: Number(null) / Number('') / Number(false) are 0,
  // which would print a "0%" nobody measured.
  if (typeof pct !== 'number' || !Number.isFinite(pct)) return '';
  const p = clampPercent(pct);
  const color = SEV_COLOR[usageSeverity(p)];
  return `Context ${gauge(p, color)} ${color}${p}%${RESET}`;
}

// The Session (five_hour) and Week (seven_day) rate limits Claude Code passes on
// stdin, as cards keyed like every other port's (`key` = kind: no per-model
// card exists here). No API severity, so colors use the local thresholds;
// resets_at is epoch seconds and converted to ISO.
export function cardsFromStdin(input) {
  const rl = input?.rate_limits;
  const cards = [];
  const add = (win, kind, label) => {
    // Read by JSON type, like every normalizer: Number(null), Number('') and
    // Number(false) are all 0, and a "0%" card nobody measured reads as a
    // full tank. No number, no card.
    const pct = win?.used_percentage;
    if (typeof pct !== 'number' || !Number.isFinite(pct)) return;
    const p = clampPercent(pct);
    const secs = typeof win.resets_at === 'number' ? win.resets_at : NaN;
    cards.push({
      key: kind,
      kind,
      label,
      group: kind === 'session' ? 'session' : 'weekly',
      percent: p,
      // stdin only carries a window it has a number for, so a card built here
      // always has a reading - but its window can still have rolled over
      // between the turn and this render (see usageReading in render()).
      percentKnown: true,
      severity: usageSeverity(p),
      resetsAt: Number.isFinite(secs) ? new Date(secs * 1000).toISOString() : null,
      active: true,
    });
  };
  add(rl?.five_hour, 'session', KIND_LABELS.session);
  add(rl?.seven_day, 'weekly_all', KIND_LABELS.weekly_all);
  return cards;
}

// "⚠full Sun03:40" appended to the gauge of every limit projected to run out
// before its reset. Silent in the good case - the line stays short.
export function exhaustionMarker(fc) {
  if (!fc?.exhaustsBeforeReset) return '';
  const d = new Date(fc.projectedFullAt);
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return ` ${SEV_COLOR.warning}⚠full ${day}${hm}${RESET}`;
}

// "↑18" after a gauge: 18 points more of the quota is gone than of the window
// it lives in. Silent unless the card is actually ahead - the line stays short.
export function paceMarker(pace) {
  if (pace?.state !== 'ahead') return '';
  return ` ${SEV_COLOR.warning}↑${pace.deltaPoints}${RESET}`;
}

export function render(cards, {forecasts = new Map(), nowMs = Date.now()} = {}) {
  const active = cards.filter((c) => c.active || c.percent > 0);
  const shown = active.length ? active : cards;
  if (!shown.length) return '';

  // A reset countdown is shown once, after the LAST limit that displays the same
  // value - so a weekly reset shared by several cards isn't repeated.
  const hints = shown.map((c) => resetHint(c.resetsAt, nowMs));
  const lastWithHint = new Map();
  hints.forEach((h, i) => {
    if (h) lastWithHint.set(h, i);
  });

  return shown
    .map((c, i) => {
      // Once a window's reset instant has passed, the percentage stdin carried
      // belongs to a window that is gone: draw the gauge empty and print `–`
      // rather than a figure this line cannot stand behind. The projections
      // go quiet with it - there is nothing to project from.
      const reading = usageReading(c, nowMs);
      const color = reading.known ? (SEV_COLOR[c.severity] ?? SEV_COLOR.normal) : DIM;
      const reset = lastWithHint.get(hints[i]) === i ? ` ${DIM}${hints[i]}${RESET}` : '';
      const marker = reading.known ? exhaustionMarker(forecasts.get(c.key)) : '';
      const clock = reading.known ? paceMarker(clockPace(c, nowMs)) : '';
      return `${c.label} ${gauge(reading.fill, color)} ${color}${reading.text}${RESET}${reset}${clock}${marker}`;
    })
    .join('  ');
}

// The "∑ N tok" card: cumulative tokens this window has consumed, from the
// transcript Claude Code points to on stdin (transcript_path). Returns '' when
// the path is absent (before the first turn) or unreadable.
export function tokensSegment(input, {
  includeCacheRead = true,
  statFile,
  readFrom,
  cachePath,
} = {}) {
  const p = input?.transcript_path;
  if (typeof p !== 'string' || !p) return '';
  const totals = transcriptTotals(p, {statFile, readFrom, cachePath});
  if (!totals) return '';
  const total = includeCacheRead ? totals.all : totals.fresh;
  if (!total) return '';
  return `${DIM}∑ ${compactTokens(total)} tok${RESET}`;
}

// "ping 05:30": the last time a scheduled ping opened a session window. Silent
// for anyone who has not scheduled pings, which is why it can sit in the
// default segment list.
export function pingSegment({
  nowMs = Date.now(),
  readFile = (f) => fs.readFileSync(f, 'utf8'),
  pingPath = lastPingPath(),
} = {}) {
  let raw;
  try {
    raw = readFile(pingPath);
  } catch {
    return '';
  }
  const label = formatLastPing(raw, nowMs);
  return label ? `${DIM}ping ${label}${RESET}` : '';
}

// "▸ my-app 412k": today's biggest token spender among the local sessions,
// read from the shared index (the MCP server / panels build it; the status
// line must stay a sub-100ms command, so it never folds a transcript itself).
// Opt-in (--segments=…,sessions) because the line has little horizontal room.
// Ranking and naming are lib/pure/sessions.js, the panels' own; the name is
// cleaned of control characters (a custom title or a cwd comes out of a log
// file, and an ESC there would retitle the terminal or write its clipboard).
export function sessionsSegment({
  nowMs = Date.now(),
  readFile = (f) => fs.readFileSync(f, 'utf8'),
  indexPath = sessionIndexPath(),
} = {}) {
  let index;
  try {
    index = JSON.parse(readFile(indexPath));
  } catch {
    return '';
  }
  const [top] = rankSessions(Object.values(index?.files ?? {}), {nowMs, limit: 1});
  if (!top?.tokens) return '';
  return `${DIM}▸ ${cleanPauseText(top.label)} ${compactTokens(top.tokens)}${RESET}`;
}

// "wait 2": live sessions blocked on the user. Silent at zero - the line
// stays short - and opt-in (--segments=…,waiting) like sessions / account.
export function waitingSegment({io = {}} = {}) {
  const n = listWaiting(io).length;
  return n ? `${SEV_COLOR.warning}wait ${n}${RESET}` : '';
}

// "awake 1:04:12": this machine is being held awake for Claude Code, and for
// how much longer ("awake ∞" while it is held by the sessions alone). Silent
// when nothing holds it - and loud, in the warning colour, when a session
// ended without giving a setting back. Opt-in (--segments=…,awake).
export function awakeSegment({io = {}} = {}) {
  const state = openAwake(io).status();
  if (state.recovery)
    return `${SEV_COLOR.critical}awake? ${state.recovery.codes.join(',')}${RESET}`;
  const badge = awakeBadge(state);
  return badge ? `${DIM}awake ${badge}${RESET}` : '';
}

// "[PRO]": which saved account this session runs on - and, when the panels'
// last snapshot says another saved account has room while this one is at the
// auto-switch threshold, "[PRO ⇢ PERSO]" in yellow. No network and no token
// here: the name comes from ~/.claude.json against the saved profiles, the
// other accounts' usage from the cache the panels / MCP server keep, and this
// session's own usage from the stdin rate limits. Deliberately NOT
// store.liveAccountName(): that reads the live access token first, which on
// macOS forks `security` against the Keychain on every refresh and pulls the
// bearer token into this process. The account block alone names the login; it
// can only lag during a switch torn between its two writes, which the next
// switch or sync repairs. Never throws: a status line must render whatever the
// store looks like.
export function accountSegment(input, {nowMs = Date.now(), io = {}} = {}) {
  try {
    const store = openStore({...io, nowMs});
    const active = activeAccountName(store.listProfiles(), store.readLiveAccount());
    if (!active) return '';
    const worst = worstFromCache(store.readUsageCache());
    // This session's own numbers are fresher than any cache entry.
    const own = worstPercent(cardsFromStdin(input), nowMs);
    if (own !== null) worst[active] = own;
    const target = autoSwitchTarget({
      active, worst, resets: store.readWeeklyResets(), nowMs, lastSwitchMs: store.readLastSwitchMs(),
    });
    if (target) return `${SEV_COLOR.warning}[${active} ⇢ ${target.to}]${RESET}`;
    return `${DIM}[${active}]${RESET}`;
  } catch {
    return '';
  }
}

// The limits segment: record this refresh's samples and project each limit's
// burn rate; the render appends a "⚠full …" marker only when one is on pace
// to run out before its reset, so the line stays short in the good case.
//
// The samples are filed under the live login (warehouseAccount: its uuid or
// email, plus its org - the MCP server files under the same key): two logins
// are two quota pools, and one series across a switch reads a 10 % -> 60 %
// jump as a burn.
// Like accountSegment this reads only the account block, never a token.
export function limitsSegment(input, {nowMs = Date.now(), historyPath, io = {}} = {}) {
  const cards = cardsFromStdin(input);
  const forecasts = forecastMap(cards, {
    nowMs, account: liveAccountKey(io), ...(historyPath ? {historyPath} : {}),
  });
  return render(cards, {forecasts, nowMs});
}

/** The live login's history key (warehouseAccount), or null without one. */
export function liveAccountKey(io = {}) {
  try {
    return warehouseAccount(openStore(io).readLiveAccount());
  } catch {
    return null;
  }
}

// The segments the line can show, keyed by the name used in --segments. Each
// takes the parsed stdin (parseInput) and the parsed config and returns its
// rendered string.
const SEGMENTS = {
  account: (input) => accountSegment(input),
  context: (input) => contextSegment(input),
  limits: (input) => limitsSegment(input),
  tokens: (input, cfg) => tokensSegment(input, {includeCacheRead: cfg.includeCacheRead}),
  ping: () => pingSegment(),
  sessions: () => sessionsSegment(),
  waiting: () => waitingSegment(),
  awake: () => awakeSegment(),
};
// `ping` is in the default list but renders nothing until session pings are
// scheduled, so it costs an unconfigured user no width. `account`,
// `sessions`, `waiting` and `awake` are opt-in (--segments=account,…).
const DEFAULT_SEGMENTS = ['context', 'limits', 'tokens', 'ping'];

// Configure the line from the command's argv (install.sh bakes these into the
// settings.json command): `--segments=a,b,c` picks which segments to show and in
// what order; `--tokens=fresh` sums only new tokens (excludes cache reads).
// Unknown segment names are dropped; an empty/missing list falls back to
// DEFAULT_SEGMENTS (so `account` and `sessions` stay opt-in).
export function parseConfig(argv) {
  const cfg = {segments: DEFAULT_SEGMENTS, includeCacheRead: true};
  for (const arg of argv) {
    const seg = /^--segments=(.*)$/.exec(arg);
    if (seg) {
      const list = seg[1].split(',').map((s) => s.trim()).filter((s) => SEGMENTS[s]);
      if (list.length) cfg.segments = list;
    } else if (arg === '--tokens=fresh') {
      cfg.includeCacheRead = false;
    } else if (arg === '--tokens=all') {
      cfg.includeCacheRead = true;
    }
  }
  return cfg;
}

function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8'); // fd 0; Claude Code always pipes JSON here
  } catch {
    return '';
  }
}

// The whole line: the chosen segments in order, left-aligned (Claude Code
// left-anchors the status line; indent via the settings `padding` field).
// stdin is parsed once here and the same object goes to every segment. Each
// segment is rendered on its own: one that throws - a corrupt file, an
// unexpected stdin shape - drops only itself, never the rest of the line.
export function renderLine(stdin, cfg, segments = SEGMENTS) {
  const input = parseInput(stdin);
  const parts = [];
  for (const key of cfg.segments) {
    try {
      const text = segments[key]?.(input, cfg);
      if (text) parts.push(text);
    } catch {
      // this segment stays blank; the others still render
    }
  }
  return parts.join('  ');
}

function main() {
  const cfg = parseConfig(process.argv.slice(2));
  process.stdout.write(renderLine(readStdin(), cfg));
}

// Only render when run directly; importing (e.g. from tests) is side-effect free.
if (isMain(import.meta.url)) {
  // A status line must never crash if the reader closes the pipe early.
  process.stdout.on('error', (e) => {
    if (e.code === 'EPIPE') process.exit(0);
    throw e;
  });
  main();
}
