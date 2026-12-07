#!/usr/bin/env node
// Merge or drop this project's Claude Code hooks in settings.json without
// touching anyone else's. install.sh calls:
//
//   hooks-edit.mjs add    FILE COMMAND [SET]
//   hooks-edit.mjs remove FILE COMMAND [SET]
//
// SET is `waiting` (default: the waiting-hook.js command on every event of
// WAITING_HOOK_EVENTS) or `pause` (pause-hook.js: `COMMAND wait` on
// SessionStart / Stop as asyncRewake, `COMMAND pretool` on PreToolUse, from
// lib/pure/pause.js pauseHookEntries). A hook is ours when it runs COMMAND's
// script with COMMAND's arguments, whatever launches it: `node "<script>"`
// and a wrapper the user put in front (`node-hook.sh '<script>'`) are one
// hook. add replaces ours in place, keeping the user's launcher and keys our
// sets never write (`async`), so a changed timeout reaches an update and a
// wrapped hook is never doubled by a bare one; a second copy of ours in one
// event goes. It drops ours from events the set no longer uses and never
// injects into a group the user wrote; remove drops ours from every event.
//
//   hooks-edit.mjs launcher FILE COMMAND
//
// prints the statusLine command to install: COMMAND, with the launcher of
// the one in FILE when that one runs COMMAND's script.

import {JsonFileError, loadObject, saveObject} from '../lib/json-file.mjs';

// The one list of events each set uses (lib/pure, pinned by the fixtures):
// a second copy here drifted the day it grew.
import {WAITING_HOOK_EVENTS} from '../../claude-usage-panel@fschmutz.github.io/lib/pure/waiting.js';
import {pauseHookEntries} from '../../claude-usage-panel@fschmutz.github.io/lib/pure/pause.js';

const [op, file, command, set = 'waiting'] = process.argv.slice(2);

function fail(msg) {
  process.stderr.write(`hooks-edit: ${msg}\n`);
  process.exit(1);
}

if (!['add', 'remove', 'launcher'].includes(op) || !file || !command || !['waiting', 'pause'].includes(set))
  fail('usage: hooks-edit.mjs add|remove FILE COMMAND [waiting|pause] | launcher FILE COMMAND');

const ENTRIES = set === 'pause' ? pauseHookEntries(command)
  : WAITING_HOOK_EVENTS.map((event) => ({event, hook: {type: 'command', command}}));

// load / save over scripts/lib/json-file.mjs, shared with json-edit.mjs.
function load() {
  try {
    return loadObject(file);
  } catch (e) {
    if (e instanceof JsonFileError) fail(e.message);
    throw e;
  }
}

function save(obj) {
  try {
    saveObject(file, obj);
  } catch (e) {
    if (e instanceof JsonFileError) fail(e.message);
    throw e;
  }
}

/** `<launcher> <script> <rest>`: the first word as written, the second
 *  unquoted ('...' or "..."), and what follows it. Null under two words. */
function parts(cmd) {
  const word = /\s*(?:'([^']*)'|"([^"]*)"|(\S+))/y;
  const first = word.exec(cmd);
  if (!first) return null;
  const second = word.exec(cmd);
  if (!second) return null;
  return {launcher: first[0].trim(), script: second[1] ?? second[2] ?? second[3], rest: cmd.slice(word.lastIndex).trim()};
}

const OURS = parts(command);

/** Runs COMMAND's script with COMMAND's arguments, then maybe more; with
 *  `anyArgs`, the script alone decides (the status line's flags change). */
function sameScript(cmd, {anyArgs = false} = {}) {
  if (cmd === command || cmd.startsWith(`${command} `)) return true;
  const p = parts(cmd);
  if (!p || !OURS || p.script !== OURS.script) return false;
  return anyArgs || !OURS.rest || p.rest === OURS.rest || p.rest.startsWith(`${OURS.rest} `);
}

/** `cmd` (one of ours, COMMAND or COMMAND + args) behind `existing`'s launcher. */
function keepLauncher(existing, cmd) {
  const was = parts(existing);
  const now = parts(cmd);
  if (!was || !now || was.launcher === now.launcher) return cmd;
  // a function, never a string: a replacement string reads `$&`, `$$`...
  return cmd.replace(now.launcher, () => was.launcher);
}

function ours(entry) {
  return entry?.type === 'command' && sameScript(String(entry?.command ?? ''));
}

// Keys a set writes: an update sets them as the set says, dropping one it no
// longer uses. Any other key on our hook is the user's (`async`) and stays.
const SET_KEYS = ['type', 'command', 'timeout', 'asyncRewake'];

const isGroup = (g) => g && typeof g === 'object' && Array.isArray(g.hooks);

// Drop ours from every event `keep` does not name; a group left empty that
// held nothing but hooks (and a matcher) goes too.
function strip(hooks, keep = () => false) {
  for (const event of Object.keys(hooks)) {
    if (keep(event) || !Array.isArray(hooks[event])) continue;
    const kept = [];
    for (const g of hooks[event]) {
      if (!isGroup(g)) {
        kept.push(g);
        continue;
      }
      const inner = g.hooks.filter((h) => !ours(h));
      if (inner.length === 0 && Object.keys(g).every((k) => k === 'hooks' || k === 'matcher')) continue;
      kept.push({...g, hooks: inner});
    }
    if (kept.length) hooks[event] = kept;
    else delete hooks[event];
  }
}

function add(obj) {
  if (!obj.hooks || typeof obj.hooks !== 'object' || Array.isArray(obj.hooks))
    obj.hooks = {};
  const events = new Set(ENTRIES.map((e) => e.event));
  strip(obj.hooks, (event) => events.has(event));
  for (const {event, matcher, hook} of ENTRIES) {
    const groups = Array.isArray(obj.hooks[event]) ? obj.hooks[event] : [];
    let has = false;
    for (const g of groups) {
      if (!isGroup(g)) continue;
      g.hooks = g.hooks.flatMap((h) => {
        // one entry of the set per event: the first of ours becomes it, a
        // second copy (a bare one beside a wrapped one) goes
        if (!ours(h)) return [h];
        if (has) return [];
        has = true;
        const mine = Object.fromEntries(Object.entries(h).filter(([k]) => !SET_KEYS.includes(k)));
        return [{...mine, ...hook, command: keepLauncher(String(h.command), hook.command)}];
      });
    }
    if (!has)
      groups.push(matcher === undefined ? {hooks: [{...hook}]} : {matcher, hooks: [{...hook}]});
    obj.hooks[event] = groups;
  }
}

function remove(obj) {
  const hooks = obj.hooks;
  if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks))
    return;
  strip(hooks);
  if (!Object.keys(hooks).length)
    delete obj.hooks;
}

const obj = load();
if (op === 'launcher') {
  const current = obj.statusLine?.command;
  process.stdout.write(`${typeof current === 'string' && sameScript(current, {anyArgs: true}) ? keepLauncher(current, command) : command}\n`);
} else {
  if (op === 'add')
    add(obj);
  else
    remove(obj);
  save(obj);
}
