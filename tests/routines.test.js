// `claudectl routine`: routine-cli.js over routines.js, against a fake
// triggers API and a fake store. No network, no real login, no real routine.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {URL} from 'node:url';

import {main} from '../claude-code/routine-cli.js';
import {readPromptInput, unifiedDiff} from '../claude-code/routines.js';
import {routinesDir} from '../claude-code/paths.js';

const ID = 'trig_test1';
const OLD = 'line one\nline two\nPR: open one pull request.\nline four';
const NEW = 'line one\nline two\nPR: open one pull request, body from a file.\nline four';

const jobConfig = (prompt) => ({ccr: {
    environment_id: 'env_test',
    events: [{data: {message: {content: prompt, role: 'user'}, type: 'user', uuid: 'u-1'}}],
    session_context: {allowed_tools: ['Bash'], sources: [{git_repository: {url: 'https://example.com/r'}}]},
}});

const triggerWith = (prompt) => ({
    id: ID, name: 'nightly-review', enabled: true, cron_expression: '7 0 * * *',
    next_run_at: '2030-01-02T00:07:00Z', job_config: jobConfig(prompt),
    derived_state: {prompt},
    session_request: {events: [{payload: {message: {content: prompt, role: 'user'}}}]},
});

/** A fake API over one routine. `derive: false` leaves the derived copies stale. */
function server({derive = true, pages = null} = {}) {
    const state = {trigger: triggerWith(OLD), posts: [], gets: 0, requests: []};
    state.fetchImpl = async (url, init = {}) => {
        state.requests.push({url, init});
        const reply = (json, status = 200) => ({ok: status < 300, status, json: async () => json});
        const u = new URL(url);
        if (u.pathname === '/v1/code/triggers') {
            if (!pages) return reply({data: [state.trigger], has_more: false});
            const k = Number(u.searchParams.get('cursor') ?? 0);
            return reply({data: pages[k], has_more: k + 1 < pages.length, next_cursor: String(k + 1)});
        }
        if (u.pathname !== `/v1/code/triggers/${ID}`) return reply({error: {message: 'not found'}}, 404);
        if ((init.method ?? 'GET') === 'GET') {
            state.gets++;
            state.onGet?.(state);
            return reply({trigger: JSON.parse(JSON.stringify(state.trigger))});
        }
        const body = JSON.parse(init.body);
        state.posts.push(body);
        state.trigger.job_config = body.job_config;
        if (derive) {
            const p = body.job_config.ccr.events[0].data.message.content;
            state.trigger.derived_state.prompt = p;
            state.trigger.session_request.events[0].payload.message.content = p;
        }
        return reply({trigger: state.trigger});
    };
    return state;
}

function setup(t, opts) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cu-routines-'));
    t.after(() => fs.rmSync(home, {recursive: true, force: true}));
    const api = server(opts);
    const store = {
        readProfile: (name) => (name === 'WORK'
            ? {name, account: {organizationUuid: 'org-1', emailAddress: 'work@example.com'}} : null),
        accessTokenFor: async () => ({token: 'at-work', source: 'store'}),
    };
    const io = {homedir: home, platform: 'linux', env: {}, nowMs: Date.UTC(2030, 0, 1), store, fetchImpl: api.fetchImpl};
    const file = (name, text) => {
        const p = path.join(home, name);
        fs.writeFileSync(p, text);
        return p;
    };
    return {home, api, io, file};
}

async function run(io, ...argv) {
    let text = '';
    const code = await main(argv, {...io, stdout: (s) => { text += s; }});
    return {code, text};
}

test('unifiedDiff: equal texts give nothing, a changed line gives one hunk, - before +', () => {
    assert.equal(unifiedDiff(OLD, OLD), '');
    const d = unifiedDiff(OLD, NEW, {from: 'live', to: 'new'});
    assert.equal(d, '--- live\n+++ new\n@@ -1,4 +1,4 @@\n line one\n line two\n' +
        '-PR: open one pull request.\n+PR: open one pull request, body from a file.\n line four\n');
    const far = unifiedDiff('a\nb\nc\nd\ne\nf\ng\nh\ni\nj', 'A\nb\nc\nd\ne\nf\ng\nh\ni\nJ');
    assert.equal(far.match(/^@@/gm).length, 2);
    assert.match(far, /^@@ -7,4 \+7,4 @@$/m);
});

test('readPromptInput: text is the prompt, a job_config gives its prompt and flags other drift', () => {
    assert.deepEqual(readPromptInput('just text\n', jobConfig(OLD)), {prompt: 'just text\n', source: 'text', extra: false});
    assert.deepEqual(readPromptInput(JSON.stringify({job_config: jobConfig(NEW)}), jobConfig(OLD)),
        {prompt: NEW, source: 'job_config', extra: false});
    const drifted = jobConfig(NEW);
    drifted.ccr.session_context.allowed_tools = ['Bash', 'Write'];
    assert.equal(readPromptInput(JSON.stringify({job_config: drifted}), jobConfig(OLD)).extra, true);
    assert.throws(() => readPromptInput('{"job_config": {"ccr": {}}}', jobConfig(OLD)), /no prompt/);
    // JSON without a job_config is a prompt like any other text
    assert.equal(readPromptInput('{"a": 1}', jobConfig(OLD)).source, 'text');
});

test('list: the saved login\'s token, org and the triggers beta header; follows the cursor', async (t) => {
    const {io, api} = setup(t, {pages: [[{id: 'trig_a', name: 'a', enabled: true}], [{id: 'trig_b', name: 'b', enabled: false}]]});
    const r = await run(io, 'list', 'WORK');
    assert.equal(r.code, 0);
    assert.match(r.text, /trig_a +a +yes/);
    assert.match(r.text, /trig_b +b +no/);
    assert.equal(api.requests.length, 2);
    const h = api.requests[0].init.headers;
    assert.equal(h.authorization, 'Bearer at-work');
    assert.equal(h['x-organization-uuid'], 'org-1');
    assert.equal(h['anthropic-beta'], 'ccr-triggers-2026-01-30');
    assert.deepEqual(JSON.parse((await run(io, 'list', 'WORK', '--json')).text).map((x) => x.id), ['trig_a', 'trig_b']);
    await assert.rejects(run(io, 'list', 'NOPE'), /no saved account named NOPE/);
    await assert.rejects(run(io, 'list'), /needs a saved login NAME/);
});

test('get: summary and prompt, --json the trigger; a malformed id never reaches a URL', async (t) => {
    const {io, api} = setup(t);
    const r = await run(io, 'get', 'WORK', ID);
    assert.match(r.text, /Routine +nightly-review \(trig_test1\)/);
    assert.match(r.text, /PR: open one pull request\./);
    assert.equal(JSON.parse((await run(io, 'get', 'WORK', ID, '--json')).text).id, ID);
    const before = api.requests.length;
    await assert.rejects(run(io, 'get', 'WORK', '../x'), /not a routine id/);
    assert.equal(api.requests.length, before);
});

test('update without --execute is a dry run: diff, account, schedule, nothing written', async (t) => {
    const {io, api, file} = setup(t);
    const r = await run(io, 'update', 'WORK', ID, '--prompt-file', file('p.txt', NEW));
    assert.equal(r.code, 0);
    assert.match(r.text, /Account +WORK \(work@example.com\)/);
    assert.match(r.text, /Next run +2030-01-02T00:07:00Z/);
    assert.match(r.text, /^-PR: open one pull request\.$/m);
    assert.match(r.text, /^\+PR: open one pull request, body from a file\.$/m);
    assert.match(r.text, /Reversible +yes/);
    assert.match(r.text, /Dry run: nothing written/);
    assert.equal(api.posts.length, 0);
    assert.equal(fs.existsSync(routinesDir(io)), false);
    const same = await run(io, 'update', 'WORK', ID, '--prompt-file', file('same.txt', OLD), '--execute');
    assert.match(same.text, /No change/);
    assert.equal(api.posts.length, 0);
    await assert.rejects(run(io, 'update', 'WORK', ID), /needs --prompt-file FILE/);
});

test('--execute never writes without the routine name typed at a terminal', async (t) => {
    const {io, api, file} = setup(t);
    const p = file('p.txt', NEW);
    // inside a Claude Code session: refused before anything is asked
    let asked = 0;
    await assert.rejects(run({...io, env: {CLAUDECODE: '1'}, typed: async () => { asked++; return 'nightly-review'; }},
        'update', 'WORK', ID, '--prompt-file', p, '--execute'), /never inside a Claude Code session/);
    assert.equal(asked, 0);
    // no terminal to ask in
    await assert.rejects(run({...io, typed: async () => null}, 'update', 'WORK', ID, '--prompt-file', p, '--execute'),
        /needs you at a terminal/);
    // the wrong name
    const wrong = await run({...io, typed: async () => 'yes'}, 'update', 'WORK', ID, '--prompt-file', p, '--execute');
    assert.equal(wrong.code, 1);
    assert.match(wrong.text, /Not applied: typed "yes"/);
    assert.equal(api.posts.length, 0);
    assert.equal(fs.existsSync(routinesDir(io)), false);
    // without io.typed the default asks /dev/tty, which a test (no TTY stdin) does not have
    if (!process.stdin.isTTY) {
        await assert.rejects(run(io, 'update', 'WORK', ID, '--prompt-file', p, '--execute'), /needs you at a terminal/);
        assert.equal(api.posts.length, 0);
    }
});

test('--execute with the name typed: backup first, only the prompt sent, read back live; the backup undoes it', async (t) => {
    const {io, api, file} = setup(t);
    const drifted = jobConfig(NEW);
    drifted.ccr.session_context.allowed_tools = ['Bash', 'Write'];
    const p = file('body.json', JSON.stringify({job_config: drifted}));
    const typed = async () => ' nightly-review ';
    const r = await run({...io, typed}, 'update', 'WORK', ID, '--prompt-file', p, '--execute');
    assert.equal(r.code, 0, r.text);
    assert.match(r.text, /only the prompt is sent/);
    assert.match(r.text, /Live +yes/);
    assert.equal(api.posts.length, 1);
    // the live job_config with the prompt swapped: the file's extra tool is not sent
    assert.deepEqual(api.posts[0], {job_config: jobConfig(NEW)});

    const [backup] = fs.readdirSync(routinesDir(io));
    assert.match(backup, /^trig_test1-2030-01-01T00-00-00-000Z\.json$/);
    const backupPath = path.join(routinesDir(io), backup);
    assert.equal(fs.statSync(backupPath).mode & 0o777, 0o600);
    assert.equal(JSON.parse(fs.readFileSync(backupPath, 'utf8')).job_config.ccr.events[0].data.message.content, OLD);
    assert.match(r.text, new RegExp(`Undo +claudectl routine update WORK ${ID} --prompt-file ${backupPath} --execute`));

    const undo = await run({...io, typed}, 'update', 'WORK', ID, '--prompt-file', backupPath, '--execute');
    assert.equal(undo.code, 0, undo.text);
    assert.equal(api.trigger.job_config.ccr.events[0].data.message.content, OLD);
});

test('--execute refuses a routine that moved since the diff', async (t) => {
    const {io, api, file} = setup(t);
    api.onGet = (s) => {
        if (s.gets === 2) s.trigger.job_config.ccr.events[0].data.message.content = 'edited elsewhere';
    };
    await assert.rejects(run({...io, typed: async () => 'nightly-review'}, 'update', 'WORK', ID,
        '--prompt-file', file('p.txt', NEW), '--execute'), /changed since the diff/);
    assert.equal(api.posts.length, 0);
});

test('--execute reports NOT LIVE (exit 1) when a server copy still holds the old prompt', async (t) => {
    const {io, api, file} = setup(t, {derive: false});
    const r = await run({...io, typed: async () => 'nightly-review'}, 'update', 'WORK', ID,
        '--prompt-file', file('p.txt', NEW), '--execute');
    assert.equal(r.code, 1);
    assert.equal(api.posts.length, 1);
    assert.match(r.text, /NOT LIVE +the new prompt is missing from: derived_state, session_request/);
    assert.match(r.text, /Undo +claudectl routine update WORK/);
});

test('an HTTP refusal names the status and the server\'s words', async (t) => {
    const {io, api} = setup(t);
    api.fetchImpl = async () => ({ok: false, status: 403, json: async () => ({error: {message: 'not allowed'}})});
    await assert.rejects(run({...io, fetchImpl: api.fetchImpl}, 'get', 'WORK', ID), /HTTP 403 - not allowed/);
});
