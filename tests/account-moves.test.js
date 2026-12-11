// Account-move approvals: the pure plan (lib/pure/accountMoves.js) against the
// shared fixture the Swift twin also runs, then the Node store and the CLI on
// a throwaway HOME - every save and switch leaves every directed pair of saved
// logins approved in ~/.claude.json, the file keeping its mode and every other
// key. Nothing here touches the real ~/.claude.json.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {main} from '../claude-code/account-cli.js';
import {moveFailure} from '../claude-code/move-check.js';
import {accountMovesPlan, loginKey} from '../claude-usage-panel@fschmutz.github.io/lib/pure/accountMoves.js';
import {creds, world} from './accounts-world.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIX = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'account-moves.json'), 'utf8'));

for (const c of FIX.cases) {
    test(`accountMovesPlan: ${c.name}`, () => {
        const before = JSON.parse(JSON.stringify(c.config));
        const plan = accountMovesPlan(c.profiles, c.config);
        assert.deepEqual(plan.missing.map((m) => [m.from, m.to]), c.expect.missing);
        assert.deepEqual(plan.known, c.expect.known);
        assert.deepEqual(plan.skipped, c.expect.skipped);
        assert.deepEqual(plan.patch ? {...c.config, ...plan.patch} : null, c.expect.config);
        assert.deepEqual(c.config, before, 'the input config is never mutated');
        if (plan.patch) assert.deepEqual(Object.keys(plan.patch).filter((k) => !['approvedAccountMoves', 'knownAccounts'].includes(k)), []);
    });
}

test('loginKey: both uuids as strings, else null', () => {
    assert.equal(loginKey({accountUuid: 'a', organizationUuid: 'o'}), 'login:a:o');
    assert.equal(loginKey({accountUuid: 'a'}), null);
    assert.equal(loginKey({accountUuid: 'a', organizationUuid: ''}), null);
    assert.equal(loginKey(null), null);
});

// The world's accounts carry no organization; these do.
const acct = (tag) => ({accountUuid: `u-${tag}`, organizationUuid: `o-${tag}`, emailAddress: `${tag}@example.com`});
const pair = (a, b) => `login:u-${a}:o-${a}>login:u-${b}:o-${b}`;

function orgWorld(mode = 0o644) {
    const w = world({extraConfig: {oauthAccount: acct('pro'), projects: {'/p': {history: [1, 2]}}}});
    const cfg = path.join(w.home, '.claude.json');
    fs.chmodSync(cfg, mode);
    return {...w, cfg, read: () => JSON.parse(fs.readFileSync(cfg, 'utf8'))};
}

test('store: save and use approve every directed pair, keep the mode and every other key', async () => {
    const {s, cfg, read} = orgWorld(0o644);
    s.saveCurrent('PRO');
    assert.equal(read().approvedAccountMoves, undefined, 'one saved login has no move to approve');
    s.writeProfile({version: 1, name: 'PERSO', account: acct('perso'), credentials: creds('perso')});
    s.writeProfile({version: 1, name: 'TEAM', account: acct('team'), credentials: creds('team')});

    const r = await s.switchTo('PERSO');
    assert.equal(r.changed, true);
    const after = read();
    assert.equal(after.oauthAccount.accountUuid, 'u-perso');
    assert.deepEqual(after.projects, {'/p': {history: [1, 2]}});
    assert.equal(after.numStartups, 3);
    assert.deepEqual(Object.keys(after.approvedAccountMoves).sort(), [
        pair('perso', 'pro'), pair('perso', 'team'), pair('pro', 'perso'),
        pair('pro', 'team'), pair('team', 'perso'), pair('team', 'pro'),
    ].sort());
    assert.deepEqual(Object.keys(after.knownAccounts).sort(), ['u-perso', 'u-pro', 'u-team']);
    assert.equal(fs.statSync(cfg).mode & 0o777, 0o644, 'the file keeps its mode');
});

test('store: an entry already there is kept as it is; approveMoves dryRun writes nothing', () => {
    const {s, cfg, read} = orgWorld(0o600);
    s.writeProfile({version: 1, name: 'PERSO', account: acct('perso'), credentials: creds('perso')});
    s.writeProfile({version: 1, name: 'PRO', account: acct('pro'), credentials: creds('pro')});
    fs.writeFileSync(cfg, JSON.stringify({...read(), approvedAccountMoves: {[pair('pro', 'perso')]: false}}));
    const bytes = fs.readFileSync(cfg, 'utf8');

    const dry = s.approveMoves({dryRun: true});
    assert.deepEqual(dry.missing.map((m) => [m.from, m.to]), [['PERSO', 'PRO']]);
    assert.equal(fs.readFileSync(cfg, 'utf8'), bytes, 'a dry run leaves the file byte-identical');

    s.approveMoves();
    assert.deepEqual(read().approvedAccountMoves, {[pair('pro', 'perso')]: false, [pair('perso', 'pro')]: true});
    assert.equal(s.approveMoves().patch, null, 'a second run has nothing to add');
});

async function run(argv, io) {
    let text = '';
    const code = await main(argv, {...io, stdout: (t) => { text += t; }});
    return {code, text};
}

test('CLI: approve-moves --check fails on a missing pair, the write fixes it, --dry-run never writes', async () => {
    const {s, io, cfg} = orgWorld();
    s.writeProfile({version: 1, name: 'PERSO', account: acct('perso'), credentials: creds('perso')});
    s.writeProfile({version: 1, name: 'PRO', account: acct('pro'), credentials: creds('pro')});
    s.writeProfile({version: 1, name: 'OLD', account: {accountUuid: 'u-old'}, credentials: creds('old')});
    const bytes = fs.readFileSync(cfg, 'utf8');

    const check = await run(['approve-moves', '--check'], io);
    assert.equal(check.code, 1);
    assert.match(check.text, /^missing: PERSO -> PRO$/m);
    assert.match(check.text, /^skipped OLD: no account or organization id/m);
    assert.equal((await run(['approve-moves', '--dry-run'], io)).code, 0);
    assert.equal(fs.readFileSync(cfg, 'utf8'), bytes);

    const write = await run(['approve-moves'], io);
    assert.equal(write.code, 0);
    assert.match(write.text, /^approved: PRO -> PERSO$/m);
    const again = await run(['approve-moves', '--check', '--json'], io);
    assert.equal(again.code, 0);
    assert.deepEqual(JSON.parse(again.text).missing, []);
});

// ── check-moves: the proof the approvals held (claude-code/move-check.js)

const SWITCH_AT = Date.parse('2026-12-11T12:00:00Z');
const REFUSAL = 'This session belongs to another account';
const rec = (iso, content, type = 'user') => ({type, timestamp: iso, sessionId: 's1', message: {role: 'user', content}});
const after = '2026-12-11T12:05:00Z';

test('moveFailure: the three failure shapes after the switch count', () => {
    const tool = rec(after, [{type: 'tool_result', is_error: true, content: [{type: 'text', text: `Error: ${REFUSAL}`}]}]);
    assert.equal(moveFailure(tool, SWITCH_AT).kind, 'tool-result');
    const note = rec(after, `<task-notification>\n<task-id>a1</task-id>\n<status>failed</status>\n<result>${REFUSAL}</result>`);
    assert.equal(moveFailure(note, SWITCH_AT).kind, 'task-notification');
    const wf = rec(after, `<failures>[verify:x] failed: ${REFUSAL}, so nothing was sent.</failures>`);
    assert.equal(moveFailure(wf, SWITCH_AT).kind, 'workflow');
    assert.match(moveFailure(wf, SWITCH_AT).excerpt, /\[verify:x\] failed: This session/);
});

test('moveFailure: a mention, an older line or a copy record never counts', () => {
    const wf = `[verify:x] failed: ${REFUSAL}`;
    assert.equal(moveFailure(rec('2026-12-11T11:59:59Z', wf), SWITCH_AT), null, 'before the switch');
    for (const type of ['queue-operation', 'attachment', 'api-request-blob', 'assistant'])
        assert.equal(moveFailure(rec(after, wf, type), SWITCH_AT), null, type);
    assert.equal(moveFailure(rec(after, `Workflow agents failed ("${REFUSAL}").`), SWITCH_AT), null, 'prose');
    assert.equal(moveFailure(rec(after, [{type: 'tool_result', content: `grep: ${REFUSAL}`}]), SWITCH_AT), null, 'grep output');
    const done = `<task-notification><status>completed</status><result>quoted: ${REFUSAL}</result>`;
    assert.equal(moveFailure(rec(after, done), SWITCH_AT), null, 'a completed task quoting it');
    assert.equal(moveFailure(rec('not a date', wf), SWITCH_AT), null);
});

test('CLI: check-moves reads transcripts since .last-switch.json and fails on an injected failure', async () => {
    const {s, io, home} = orgWorld();
    const proj = path.join(home, '.claude', 'projects', '-p');
    fs.mkdirSync(proj, {recursive: true});
    const file = path.join(proj, 's1.jsonl');
    assert.match((await run(['check-moves'], io)).text, /no account switch recorded/);

    s.writeLastSwitch({from: 'PRO', to: 'PERSO'});
    const at = JSON.parse(fs.readFileSync(path.join(s.dir, '.last-switch.json'), 'utf8')).at;
    const iso = (ms) => new Date(ms).toISOString();
    fs.writeFileSync(file, [
        JSON.stringify(rec(iso(at - 60_000), `[old] failed: ${REFUSAL}`)),
        JSON.stringify(rec(iso(at + 60_000), `a peer message quoting "${REFUSAL}"`)),
        '{not json',
    ].join('\n'));
    const clean = await run(['check-moves'], io);
    assert.equal(clean.code, 0);
    assert.match(clean.text, /no agent stopped by an account move .*\(1 transcript read\)/);

    fs.appendFileSync(file, `\n${JSON.stringify(rec(iso(at + 120_000), `<failures>[review:q] failed: ${REFUSAL}</failures>`))}\n`);
    const bad = await run(['check-moves', '--json'], io);
    assert.equal(bad.code, 1);
    const r = JSON.parse(bad.text);
    assert.deepEqual(r.failures.map((f) => [f.session, f.kind]), [['s1', 'workflow']]);
});
