// `claudectl routine`: the claude.ai cloud scheduled tasks ("routines") of a
// saved login - list them, read one, and change one's prompt. claudectl.js
// dispatches here; routines.js is the HTTP and the prompt edit.
//
// A routine runs Claude under the account that owns it, so changing what it
// is told to do is the account owner's call. `update` is a dry run unless
// --execute is given, and --execute applies only after the routine's name is
// typed at the terminal this command runs in: read from /dev/tty with stdin a
// terminal, never from argv, env, a pipe or a file. There is no flag that
// skips it, and it refuses to run inside a Claude Code session.

import {Buffer} from 'node:buffer';
import fs from 'node:fs';

import {nowOf} from './paths.js';
import {backupRoutine, openRoutines, promptCopies, promptOf, readPromptInput, unifiedDiff, withPrompt} from './routines.js';

export const HELP = `claudectl routine - cloud scheduled tasks of a saved login

  claudectl routine list NAME [--json]          the routines of saved login NAME
  claudectl routine get NAME ID [--json]        one routine: schedule, last run, prompt
  claudectl routine update NAME ID --prompt-file FILE [--execute]
                                                change its prompt (a dry run without --execute)

NAME is a saved login (claudectl account list); its own token is used, the
current login is not touched. update prints the diff, the account, the
schedule and where the old routine is backed up. --execute applies it only
once you type the routine's name at this terminal; there is no way around
that prompt, so no script or agent can change a routine for you.`;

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
/dev/tty, refused inside a Claude Code session); the routine is read again
and the write refused if it moved since the diff; the old routine is saved
0600 under the state dir's routines/ folder; the answer is read back and the
command exits 0 only when all three copies the server keeps carry the new
prompt. Undo: the same command with the backup as --prompt-file.`,
};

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
  const w = Math.max(4, ...rows.map((r) => orDash(r.name).length));
  out(`  ${'ID'.padEnd(30)}  ${'NAME'.padEnd(w)}  ON   ${'CRON (UTC)'.padEnd(16)}  NEXT RUN\n`);
  for (const r of rows) {
    out(`  ${orDash(r.id).padEnd(30)}  ${orDash(r.name).padEnd(w)}  ${r.enabled ? 'yes' : 'no '}  ` +
      `${orDash(r.cron_expression).padEnd(16)}  ${orDash(r.next_run_at)}\n`);
  }
}

function summary(out, t) {
  out(`Routine     ${t.name} (${t.id})\n`);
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
    const buf = Buffer.alloc(1024);
    let line = '';
    while (!line.includes('\n')) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n <= 0) break;
      line += buf.toString('utf8', 0, n);
    }
    return line.split('\n')[0].replace(/\r$/, '');
  } finally {
    fs.closeSync(fd);
  }
}

async function update(name, id, argv, io, out) {
  const file = flagValue(argv, '--prompt-file');
  if (!file || file.startsWith('--')) throw new Error('update needs --prompt-file FILE');
  const env = io.env ?? process.env;
  const execute = argv.includes('--execute');
  const client = openRoutines(io, name);
  const trigger = await client.get(id);
  const old = promptOf(trigger.job_config);
  if (old === null) throw new Error(`${id} has no prompt event to change`);
  const input = readPromptInput(fs.readFileSync(file, 'utf8'), trigger.job_config);

  out(`Account     ${name}${client.email ? ` (${client.email})` : ''}\n`);
  summary(out, trigger);
  out(`Prompt from ${file} (${input.source === 'text' ? 'the file is the prompt' : 'its job_config prompt'})\n`);
  if (input.extra)
    out('Note        the file\'s job_config differs from the routine beyond the prompt; only the prompt is sent\n');
  if (input.prompt === old) {
    out('\nNo change: the routine already runs this prompt.\n');
    return 0;
  }
  out(`\n${unifiedDiff(old, input.prompt, {from: `${id} prompt (live)`, to: `${id} prompt (new)`})}\n`);
  out('Reversible  yes (the old routine is backed up before the write; re-run with that backup as --prompt-file)\n');
  if (!execute) {
    out('\nDry run: nothing written. Add --execute and type the routine name to apply.\n');
    return 0;
  }

  if (env.CLAUDECODE)
    throw new Error('refused: --execute runs only from your own terminal, never inside a Claude Code session');
  const typed = await (io.typed ?? typedOnTerminal)(`\nType the routine name (${trigger.name}) to apply it: `);
  if (typed === null)
    throw new Error('refused: --execute needs you at a terminal (stdin is not one, or /dev/tty cannot be opened)');
  if (typed.trim() !== trigger.name) {
    out(`Not applied: typed "${typed.trim()}", not "${trigger.name}".\n`);
    return 1;
  }

  const fresh = await client.get(id);
  if (JSON.stringify(fresh.job_config) !== JSON.stringify(trigger.job_config))
    throw new Error(`refused: ${id} changed since the diff was shown - run the command again`);
  const backup = backupRoutine(io, name, fresh, nowOf(io));
  out(`Backup      ${backup}\n`);
  await client.updateJobConfig(id, withPrompt(fresh.job_config, input.prompt));

  const after = await client.get(id);
  const copies = promptCopies(after);
  const stale = Object.entries(copies).filter(([, v]) => v !== input.prompt).map(([k]) => k);
  const moved = ['enabled', 'cron_expression'].filter((k) => after[k] !== fresh[k]);
  out(`Next run    ${orDash(after.next_run_at)}\n`);
  if (moved.length) out(`Warning     changed with the write: ${moved.join(', ')}\n`);
  if (stale.length) {
    out(`NOT LIVE    the new prompt is missing from: ${stale.join(', ')}\n`);
    out(`Undo        claudectl routine update ${name} ${id} --prompt-file ${backup} --execute\n`);
    return 1;
  }
  out('Live        yes: job_config, derived_state and session_request all carry the new prompt\n');
  out(`Undo        claudectl routine update ${name} ${id} --prompt-file ${backup} --execute\n`);
  return 0;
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
    out(`\n${orDash(promptOf(t.job_config))}\n`);
    return 0;
  }
  return update(name, id, argv, io, out);
}
