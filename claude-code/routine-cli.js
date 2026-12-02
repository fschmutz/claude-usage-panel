// `claudectl routine`: the claude.ai cloud scheduled tasks ("routines") of a
// saved login - list them, read one, and change one's prompt. claudectl.js
// dispatches here; routines.js is the HTTP and the prompt edit.
//
// A routine runs Claude under the account that owns it, so changing what it
// is told to do is the account owner's call. `update` is a dry run unless
// --execute is given, and --execute applies only after the routine's name is
// typed at the terminal this command runs in: read from /dev/tty with stdin a
// terminal, never from argv, env, io, a pipe or a file. No flag skips it, and
// it refuses under a Claude Code session (its env, or a claude ancestor, which
// a pty wrapper and `env -u CLAUDECODE` do not hide). A guard against an
// agent's accidental write, not against a same-user process set on bypassing
// it: that process can read the saved token itself.

import {Buffer} from 'node:buffer';
import fs from 'node:fs';

import {nowOf} from './paths.js';
import {openRegistry} from './registry.js';
import {backupRoutine, openRoutines, promptCopies, promptOf, readPromptInput, unifiedDiff, withPrompt} from './routines.js';

export const HELP = `claudectl routine - cloud scheduled tasks of a saved login

  claudectl routine list NAME [--json]          the routines of saved login NAME
  claudectl routine get NAME ID [--json]        one routine: schedule, last run, prompt
  claudectl routine update NAME ID --prompt-file FILE [--execute]
                                                change its prompt (a dry run without --execute)

NAME is a saved login (claudectl account list); its own token is used, the
current login is not touched. update prints the diff, the account, the
schedule and where the old routine is backed up. --execute applies it only
once you type the routine's name at this terminal, and refuses under a
Claude Code session (env or a claude ancestor) or without a terminal. It
stops an agent's casual or accidental write; it is not a boundary against a
process of yours that sets out to bypass it (that one can read the token).`;

/** One paragraph per command, after its synopsis in `<command> --help`. */
export const DETAILS = {
  list: `Every routine of saved login NAME: id, name, enabled, cron (UTC) and
next run. Read-only.`,
  get: `One routine of saved login NAME: schedule, next and last run, and the
prompt it runs. --json prints the trigger as the API returns it. Read-only.`,
  update: `Replaces the prompt of routine ID (its first event's message) and
nothing else: the body sent is the routine's own job_config as read a moment
before, with only the prompt swapped. FILE is the new prompt as text, or a
JSON object holding a job_config (an update body, or a backup this command
wrote), whose prompt is taken; any other difference in that job_config is
reported and never sent. Without --execute nothing is written. With it, you
type the routine's name at this terminal (stdin must be a terminal, read from
/dev/tty, refused under a Claude Code session: its env or a claude
ancestor); the routine is read again and the write refused if it moved since
the diff (this narrows the race, the API has no precondition to close it);
the old routine is saved 0600 under the state dir's routines/ folder; the
answer is read back (up to 3 tries) and the command exits 0 only when every
prompt copy the routine had carries the new prompt and the rest of its
job_config is unchanged. A write that errors is still read back. Undo: the
same command with the backup as --prompt-file. Diff, names and prompts are
printed with control characters escaped.`,
};

const MAX_PROMPT_BYTES = 200 * 1024;
const READBACK_TRIES = 3;
const READBACK_GAP_MS = 1000;

/**
 * Text from the server or a prompt file as the terminal shows it: every
 * control character but the newline, and the bidi overrides, escaped. A
 * prompt file must not be able to hide or repaint the lines of the diff the
 * person approves (a carriage return, an ANSI erase, a right-to-left flip).
 */
export function shown(text) {
  return String(text).replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

const flagValue = (argv, flag) => {
  const k = argv.indexOf(flag);
  return k >= 0 ? argv[k + 1] : undefined;
};

function positionals(argv) {
  const out = [];
  for (let k = 0; k < argv.length; k++) {
    if (argv[k] === '--prompt-file') k++;
    else if (!argv[k].startsWith('--')) out.push(argv[k]);
  }
  return out;
}

const orDash = (v) => (v === undefined || v === null || v === '' ? '-' : String(v));

function listTable(out, rows) {
  const w = Math.max(4, ...rows.map((r) => shown(orDash(r.name)).length));
  out(`  ${'ID'.padEnd(30)}  ${'NAME'.padEnd(w)}  ON   ${'CRON (UTC)'.padEnd(16)}  NEXT RUN\n`);
  for (const r of rows) {
    out(`  ${orDash(r.id).padEnd(30)}  ${shown(orDash(r.name)).padEnd(w)}  ${r.enabled ? 'yes' : 'no '}  ` +
      `${orDash(r.cron_expression).padEnd(16)}  ${orDash(r.next_run_at)}\n`);
  }
}

function summary(out, t) {
  out(`Routine     ${shown(t.name)} (${t.id})\n`);
  out(`Enabled     ${t.enabled ? 'yes' : 'no'}\n`);
  out(`Cron (UTC)  ${orDash(t.cron_expression)}\n`);
  out(`Next run    ${orDash(t.next_run_at)}\n`);
  if (t.last_run) out(`Last run    ${orDash(t.last_run.fired_at)} ${orDash(t.last_run.status)}\n`);
}

/**
 * What the person types at the terminal this process runs in, or null when
 * there is none to ask: stdin is not a terminal, or /dev/tty cannot be
 * opened. Read straight from /dev/tty, so nothing piped in can answer.
 */
function typedOnTerminal(question) {
  if (!process.stdin.isTTY) return null;
  let fd;
  try {
    fd = fs.openSync('/dev/tty', 'r+');
  } catch {
    return null;
  }
  try {
    fs.writeSync(fd, question);
    const chunks = [];
    const buf = Buffer.alloc(1024);
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n <= 0) break;
      chunks.push(Buffer.from(buf.subarray(0, n)));
      if (buf.subarray(0, n).includes(0x0a)) break;
    }
    // decoded once: a multibyte character split across reads stays whole
    return Buffer.concat(chunks).toString('utf8').split('\n')[0].replace(/\r$/, '');
  } finally {
    fs.closeSync(fd);
  }
}

// The production answer is the terminal; only a test swaps it, and never
// through io or argv, which every caller of main() controls.
let ask = typedOnTerminal;
/** Test seam: replace the terminal question; returns the restore function. */
export function answerForTests(fn) {
  const before = ask;
  ask = fn;
  return () => {
    ask = before;
  };
}

/**
 * True when this process runs under a Claude Code session: the env its Bash
 * tool sets, or a live claude among the ancestors (which still holds after
 * `env -u CLAUDECODE` and a pty wrapper such as script or expect).
 */
function inClaudeSession(io) {
  const env = io.env ?? process.env;
  if (env.CLAUDECODE || Number(env.CLAUDE_PID) > 0) return true;
  const registry = io.registry ?? openRegistry(io);
  return registry.selfPid(registry.liveSessions()) !== null;
}

/** The answer read back until every copy the routine had carries the prompt
 *  (the server may derive the other copies a moment after the write). */
async function readBack(client, id, prompt, had, io) {
  const sleep = io.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  let after = null;
  let stale = [];
  for (let k = 0; k < READBACK_TRIES; k++) {
    if (k) await sleep(READBACK_GAP_MS);
    after = await client.get(id);
    const copies = promptCopies(after);
    stale = had.filter((c) => copies[c] !== prompt);
    if (!stale.length) break;
  }
  return {after, stale};
}

function verdict(out, {name, id, backup, fresh, after, stale, had, prompt}) {
  const undo = `Undo        claudectl routine update ${name} ${id} --prompt-file ${backup} --execute\n`;
  if (!after) {
    out(`UNKNOWN     the routine could not be read back\n${undo}`);
    return 1;
  }
  let bad = false;
  out(`Next run    ${orDash(after.next_run_at)}\n`);
  const moved = ['enabled', 'cron_expression'].filter((k) => after[k] !== fresh[k]);
  if (moved.length) out(`Warning     changed with the write: ${moved.join(', ')}\n`);
  const rest = (t) => (promptOf(t.job_config) === null ? null : JSON.stringify(withPrompt(t.job_config, '')));
  if (rest(after) !== rest(fresh)) {
    out('DRIFTED     job_config changed beyond the prompt (repositories, environment or tools)\n');
    bad = true;
  }
  if (stale.length) {
    out(`NOT LIVE    the new prompt is missing from: ${stale.join(', ')}\n`);
    bad = true;
  } else if (promptOf(after.job_config) === prompt) {
    out(`Live        yes: ${had.join(', ')} carry the new prompt\n`);
  }
  out(undo);
  return bad ? 1 : 0;
}

async function update(name, id, argv, io, out) {
  const file = flagValue(argv, '--prompt-file');
  if (!file || file.startsWith('--')) throw new Error('update needs --prompt-file FILE');
  const execute = argv.includes('--execute');
  const text = fs.readFileSync(file, 'utf8');
  if (Buffer.byteLength(text) > MAX_PROMPT_BYTES)
    throw new Error(`${file} is over ${MAX_PROMPT_BYTES / 1024} KB - not a routine prompt`);
  const client = openRoutines(io, name);
  const trigger = await client.get(id);
  const old = promptOf(trigger.job_config);
  if (old === null) throw new Error(`${id} has no prompt event to change`);
  const input = readPromptInput(text, trigger.job_config);

  out(`Account     ${name}${client.email ? ` (${client.email})` : ''}\n`);
  summary(out, trigger);
  out(`Prompt from ${file} (${input.source === 'text' ? 'the file is the prompt' : 'its job_config prompt'})\n`);
  if (input.extra)
    out('Note        the file\'s job_config differs from the routine beyond the prompt; only the prompt is sent\n');
  if (input.prompt === old) {
    out('\nNo change: the routine already runs this prompt.\n');
    return 0;
  }
  out(`\n${shown(unifiedDiff(old, input.prompt, {from: `${id} prompt (live)`, to: `${id} prompt (new)`}))}\n`);
  out('Reversible  yes (the old routine is backed up before the write; re-run with that backup as --prompt-file)\n');
  if (!execute) {
    out('\nDry run: nothing written. Add --execute and type the routine name to apply.\n');
    return 0;
  }

  const wanted = typeof trigger.name === 'string' ? trigger.name.trim() : '';
  if (!wanted) throw new Error(`refused: ${id} has no name to type`);
  if (inClaudeSession(io))
    throw new Error('refused: --execute runs only from your own terminal, never inside a Claude Code session');
  const typed = await ask(`\nType the routine name (${shown(wanted)}) to apply it: `);
  if (typed === null)
    throw new Error('refused: --execute needs you at a terminal (stdin is not one, or /dev/tty cannot be opened)');
  if (typed.trim() !== wanted) {
    out(`Not applied: typed "${shown(typed.trim())}", not "${shown(wanted)}".\n`);
    return 1;
  }

  const fresh = await client.get(id);
  if (JSON.stringify(fresh.job_config) !== JSON.stringify(trigger.job_config))
    throw new Error(`refused: ${id} changed since the diff was shown - run the command again`);
  const backup = backupRoutine(io, name, fresh, nowOf(io));
  out(`Backup      ${backup}\n`);
  // only the copies the routine had before are owed the new prompt
  const before = promptCopies(fresh);
  const had = Object.keys(before).filter((k) => before[k] !== null);
  let failed = null;
  try {
    await client.updateJobConfig(id, withPrompt(fresh.job_config, input.prompt));
  } catch (e) {
    // the write may have landed anyway (a timeout after commit): say what is live
    failed = e;
    out(`Write       ${e.message}\n`);
  }
  let back = {after: null, stale: had};
  try {
    back = await readBack(client, id, input.prompt, had, io);
  } catch (e) {
    out(`Read back   ${e.message}\n`);
  }
  const code = verdict(out, {name, id, backup, fresh, ...back, had, prompt: input.prompt});
  return failed ? 1 : code;
}

export async function main(argv, io = {}) {
  const out = io.stdout ?? ((s) => process.stdout.write(s));
  const [cmd, name, id] = positionals(argv);
  const json = argv.includes('--json');
  if (cmd === undefined || cmd === 'help' || argv.includes('--help')) {
    out(`${HELP}\n`);
    return 0;
  }
  if (!['list', 'get', 'update'].includes(cmd)) throw new Error(`unknown command ${cmd}\n${HELP}`);
  if (!name) throw new Error(`routine ${cmd} needs a saved login NAME (claudectl account list)`);
  if (cmd === 'list') {
    const rows = await openRoutines(io, name).list();
    if (json) out(`${JSON.stringify(rows, null, 2)}\n`);
    else if (!rows.length) out(`${name} has no routines\n`);
    else listTable(out, rows);
    return 0;
  }
  if (!id) throw new Error(`routine ${cmd} needs a routine ID (claudectl routine list ${name})`);
  if (cmd === 'get') {
    const t = await openRoutines(io, name).get(id);
    if (json) {
      out(`${JSON.stringify(t, null, 2)}\n`);
      return 0;
    }
    summary(out, t);
    out(`\n${shown(orDash(promptOf(t.job_config)))}\n`);
    return 0;
  }
  return update(name, id, argv, io, out);
}
