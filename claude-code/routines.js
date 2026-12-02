// Cloud scheduled tasks ("routines") of a saved login: read them, and change
// one routine's prompt. The claude.ai CCR triggers API, called with the
// saved account's own OAuth token (openStore(io).accessTokenFor, so a stale
// stored token is refreshed under the store's lock, and the live login's is
// never spent) and its organization from the profile's account block.
// routine-cli.js is the command; this file is the HTTP and the prompt edit.
// Node-only: neither panel writes a routine, so there is no port to mirror.
//
// One rule decides the write: the update body is the routine's own job_config
// as the server returned it a moment ago, with the first event's message
// content swapped and nothing else. Whatever else an input file carries is
// never sent, so a prompt change cannot drop the repositories, the
// environment or the tools a routine runs with.

import path from 'node:path';

import {openStore} from './accounts.js';
import {routinesDir} from './paths.js';
import {writeAtomic} from './private-fs.js';

const API = 'https://api.anthropic.com/v1/code/triggers';
const TRIGGERS_BETA = 'ccr-triggers-2026-01-30';
const FETCH_TIMEOUT_MS = 15_000;
const MAX_PAGES = 10;
// trig_ ids as the API mints them; anything else never reaches a URL path
const TRIGGER_ID = /^trig_[A-Za-z0-9]+$/;

/** The prompt a routine runs: its first event's message content, or null. */
export function promptOf(jobConfig) {
  const content = jobConfig?.ccr?.events?.[0]?.data?.message?.content;
  return typeof content === 'string' ? content : null;
}

/** `jobConfig` with only the prompt replaced (a deep copy; the input is kept). */
export function withPrompt(jobConfig, prompt) {
  if (promptOf(jobConfig) === null) throw new Error('this routine has no prompt event to change');
  const next = JSON.parse(JSON.stringify(jobConfig));
  next.ccr.events[0].data.message.content = prompt;
  return next;
}

/**
 * The three places the server keeps a routine's prompt; after a write all of
 * them must carry the new one before it counts as live.
 */
export function promptCopies(trigger) {
  return {
    job_config: promptOf(trigger?.job_config),
    derived_state: typeof trigger?.derived_state?.prompt === 'string' ? trigger.derived_state.prompt : null,
    session_request: (() => {
      const c = trigger?.session_request?.events?.[0]?.payload?.message?.content;
      return typeof c === 'string' ? c : null;
    })(),
  };
}

/**
 * The new prompt from a --prompt-file's text. A JSON object holding a
 * job_config (an update body, or one of our own backups) gives its prompt;
 * anything else is the prompt itself, verbatim. `extra` is true when that
 * job_config differs from `liveJobConfig` beyond the prompt - those
 * differences are never sent, and the CLI says so.
 */
export function readPromptInput(text, liveJobConfig) {
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    // not JSON: the file is the prompt
  }
  const jobConfig = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed.job_config : undefined;
  if (jobConfig === undefined) return {prompt: text, source: 'text', extra: false};
  const prompt = promptOf(jobConfig);
  if (prompt === null) throw new Error('the file is JSON with a job_config but no prompt at ccr.events[0].data.message.content');
  const extra = liveJobConfig !== undefined &&
    JSON.stringify(withPrompt(jobConfig, '')) !== JSON.stringify(withPrompt(liveJobConfig, ''));
  return {prompt, source: 'job_config', extra};
}

/** A unified diff of two texts, line based, 3 lines of context. '' when equal. */
export function unifiedDiff(a, b, {from = 'a', to = 'b', context = 3} = {}) {
  if (a === b) return '';
  const x = a.split('\n');
  const y = b.split('\n');
  // LCS table from the end: prompts are a few hundred lines at most
  const lcs = Array.from({length: x.length + 1}, () => new Uint32Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--)
      lcs[i][j] = x[i] === y[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) {
      ops.push({t: ' ', s: x[i++]});
      j++;
    }
    else if (i < x.length && (j === y.length || lcs[i + 1][j] >= lcs[i][j + 1])) ops.push({t: '-', s: x[i++]});
    else ops.push({t: '+', s: y[j++]});
  }
  return `--- ${from}\n+++ ${to}\n${hunks(ops, context).join('')}`;
}

function hunks(ops, context) {
  const changed = ops.map((o, k) => (o.t === ' ' ? -1 : k)).filter((k) => k >= 0);
  const out = [];
  let k = 0;
  while (k < changed.length) {
    const start = Math.max(0, changed[k] - context);
    let end = changed[k];
    while (k + 1 < changed.length && changed[k + 1] - end <= 2 * context) end = changed[++k];
    k++;
    const stop = Math.min(ops.length, end + context + 1);
    const slice = ops.slice(start, stop);
    // line numbers: count what came before the hunk on each side
    const before = ops.slice(0, start);
    const aStart = before.filter((o) => o.t !== '+').length + 1;
    const bStart = before.filter((o) => o.t !== '-').length + 1;
    const aLen = slice.filter((o) => o.t !== '+').length;
    const bLen = slice.filter((o) => o.t !== '-').length;
    out.push(`@@ -${aStart},${aLen} +${bStart},${bLen} @@\n`, ...slice.map((o) => `${o.t}${o.s}\n`));
  }
  return out;
}

/** The API client for one saved login: list, get and update its routines. */
export function openRoutines(io, name) {
  const store = io.store ?? openStore(io);
  const fetchImpl = io.fetchImpl ?? globalThis.fetch;
  const profile = store.readProfile(name);
  if (!profile) throw new Error(`no saved account named ${name}`);
  const org = profile.account?.organizationUuid;
  if (typeof org !== 'string' || !org) throw new Error(`${name} has no organization in its saved account block - save it again`);

  async function call(method, url, body) {
    const {token} = await store.accessTokenFor(name);
    let response;
    try {
      response = await fetchImpl(url, {
        method,
        headers: {
          authorization: `Bearer ${token}`, 'anthropic-version': '2023-06-01',
          'anthropic-beta': TRIGGERS_BETA, 'x-organization-uuid': org,
          ...(body === undefined ? {} : {'content-type': 'application/json'}),
        },
        ...(body === undefined ? {} : {body: JSON.stringify(body)}),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
    } catch (e) {
      throw new Error(`${method} ${url}: ${e.message}`);
    }
    let json = null;
    try {
      json = await response.json();
    } catch {
      // the status alone is the message
    }
    if (!response.ok) {
      const said = json?.error?.message ?? json?.message;
      throw new Error(`${method} ${url}: HTTP ${response.status}${typeof said === 'string' ? ` - ${said}` : ''}`);
    }
    return json;
  }

  const checked = (id) => {
    if (!TRIGGER_ID.test(id ?? '')) throw new Error(`not a routine id: ${id} (trig_...)`);
    return id;
  };

  /** Every routine of the login, following the cursor. */
  async function list() {
    const all = [];
    let cursor = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const json = await call('GET', `${API}?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      all.push(...(Array.isArray(json?.data) ? json.data : []));
      cursor = json?.has_more && typeof json.next_cursor === 'string' ? json.next_cursor : null;
      if (!cursor) return all;
    }
    throw new Error(`more than ${MAX_PAGES * 100} routines: the list stops here rather than show part of it`);
  }

  /** One routine (the API wraps it as {trigger}). */
  async function get(id) {
    const json = await call('GET', `${API}/${checked(id)}`);
    const trigger = json?.trigger ?? json;
    if (!trigger || trigger.id !== id) throw new Error(`GET ${id}: the answer is not that routine`);
    return trigger;
  }

  /** Partial update: only job_config is sent. */
  const updateJobConfig = (id, jobConfig) => call('POST', `${API}/${checked(id)}`, {job_config: jobConfig});

  return {name, org, email: profile.account?.emailAddress ?? null, list, get, updateJobConfig};
}

/**
 * Save the routine as it stands before a write, 0600, and return the path.
 * The file is itself a valid --prompt-file: feeding it back restores the
 * old prompt.
 */
export function backupRoutine(io, account, trigger, nowMs) {
  const stamp = new Date(nowMs).toISOString().replace(/[:.]/g, '-');
  const file = path.join(routinesDir(io), `${trigger.id}-${stamp}.json`);
  writeAtomic(file, `${JSON.stringify({
    savedAt: new Date(nowMs).toISOString(), account, trigger_id: trigger.id, name: trigger.name,
    job_config: trigger.job_config, trigger,
  }, null, 2)}\n`);
  return file;
}
