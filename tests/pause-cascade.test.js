// The pause cascade: sessions another session opened (the opener links of
// ~/.config/claude-usage-panel/children.json) pause in the SAME request as
// their opener, nested under it, and the opener waits for their verdicts
// with `pause-status --children-of` before it closes them. Throwaway HOME,
// fake registry and /proc (pause-world.js); nothing is ever sent to a real
// session.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {pauseCascade, pauseChildRows, pauseWaitSeconds} from '../claude-usage-panel@fschmutz.github.io/lib/pure/pause-tree.js';
import {main} from '../claude-code/session-cli.js';
import {openPause} from '../claude-code/pause.js';
import {readChildrenConfig, readOpeners} from '../claude-code/children.js';
import {childrenConfigPath, pauseDir} from '../claude-code/paths.js';
import {A, B, pauseWorld} from './pause-world.js';

const fix = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'pause.json'), 'utf8'));

const C = 'cccc3333-0000-4000-8000-000000000003';
const D = 'dddd4444-0000-4000-8000-000000000004';
// MAIN opened KID, KID opened GRAND (nested), SOLO stands alone
const SESSIONS = [
    {pid: 11, name: 'MAIN', id: A}, {pid: 12, name: 'KID', id: B},
    {pid: 13, name: 'GRAND', id: C}, {pid: 14, name: 'SOLO', id: D},
];
const CLOSE = '/opt/tools/open-session --pause-children';

/** The world plus a children.json and its registry: KID by MAIN, GRAND by KID. */
function cascadeWorld(t, {config = true} = {}) {
    const io = pauseWorld(t, SESSIONS);
    io.env.XDG_CONFIG_HOME = path.join(io.home, 'config');
    const registryDir = path.join(io.home, 'children');
    fs.mkdirSync(registryDir, {recursive: true});
    const link = (file, rec) => fs.writeFileSync(path.join(registryDir, file), JSON.stringify(rec));
    link('kid.json', {name: 'KID', session_id: B, opener_session_id: A, pidfile: '/nowhere', opener_pid: '1'});
    link('grand.json', {name: 'GRAND', session_id: C, opener_session_id: B});
    link('no-session-yet.json', {name: 'NEW', opener_session_id: A});
    link('self.json', {session_id: D, opener_session_id: D});
    fs.writeFileSync(path.join(registryDir, 'notes.txt'), 'not a record');
    if (config) {
        fs.mkdirSync(path.dirname(childrenConfigPath(io)), {recursive: true});
        fs.writeFileSync(childrenConfigPath(io), JSON.stringify({registryDir, closeChildrenCommand: CLOSE}));
    }
    return io;
}

function cli(io) {
    let text = '';
    return {
        run: (...argv) => main(argv, {...io, stdout: (s) => (text += s)}),
        out: () => text,
        reset: () => (text = ''),
    };
}

const request = (io) => JSON.parse(fs.readFileSync(path.join(pauseDir(io), 'request.json'), 'utf8'));
const row = (id, pid) => ({session_id: id, pid, name: id.slice(0, 4)});
const shape = (rows) => rows.map((r) => [r.session_id.slice(0, 4), r.parent?.slice(0, 4) ?? null, r.depth]);

test('pauseCascade: descendants join their main, depth-first, grandchildren included', () => {
    const live = [row(D, 14), row(C, 13), row(B, 12), row(A, 11)];
    const openers = {[B]: A, [C]: B};
    assert.deepEqual(shape(pauseCascade([row(A, 11)], live, openers)), [['aaaa', null, 0], ['bbbb', 'aaaa', 1], ['cccc', 'bbbb', 2]]);
    // every live session: the tree in pick order, SOLO a main of its own
    assert.deepEqual(shape(pauseCascade([row(D, 14), row(A, 11), row(B, 12), row(C, 13)], live, openers)),
        [['dddd', null, 0], ['aaaa', null, 0], ['bbbb', 'aaaa', 1], ['cccc', 'bbbb', 2]]);
    // the child alone: its opener is not paused, so it is the main here
    assert.deepEqual(shape(pauseCascade([row(B, 12)], live, new Map(Object.entries(openers)))),
        [['bbbb', null, 0], ['cccc', 'bbbb', 1]]);
    // no links: exactly the picked rows
    assert.deepEqual(shape(pauseCascade([row(A, 11)], live, null)), [['aaaa', null, 0]]);
});

test('pauseCascade: an opener loop and a dead child never repeat or invent a row', () => {
    const live = [row(A, 11), row(B, 12)];
    const loop = pauseCascade(live, live, {[A]: B, [B]: A});
    assert.deepEqual(shape(loop), [['aaaa', null, 0], ['bbbb', 'aaaa', 1]]);
    // a child that is not live is not paused (nothing to deliver to)
    assert.deepEqual(shape(pauseCascade([row(A, 11)], [row(A, 11)], {[C]: A})), [['aaaa', null, 0]]);
});

test('waitSeconds fixture: 180 s, plus 180 s per level below', () => {
    for (const c of fix.waitSeconds) assert.equal(pauseWaitSeconds(c.request, {under: c.under}), c.expected, c.name);
});

test('pauseChildRows keeps the direct children only', () => {
    const rows = [{sessionId: A, parent: null}, {sessionId: B, parent: A}, {sessionId: C, parent: B}];
    assert.deepEqual(pauseChildRows(rows, A).map((r) => r.sessionId), [B]);
    assert.deepEqual(pauseChildRows(rows, D), []);
});

test('children.js: only records with both session ids; a relative or missing dir is no cascade', (t) => {
    const io = cascadeWorld(t);
    assert.deepEqual(readOpeners(io), {[B]: A, [C]: B});
    assert.equal(readChildrenConfig(io).closeCommand, CLOSE);
    fs.writeFileSync(childrenConfigPath(io), JSON.stringify({registryDir: 'children', closeChildrenCommand: CLOSE}));
    assert.deepEqual(readOpeners(io), {});
    fs.rmSync(childrenConfigPath(io));
    assert.deepEqual(readChildrenConfig(io), {registryDir: null, closeCommand: null});
});

test('pause --all: ONE request naming the tree, children nested under their main', async (t) => {
    const io = cascadeWorld(t);
    const c = cli(io);
    assert.equal(await c.run('pause', '--all', '--no-wait'), 0);
    const req = request(io);
    assert.deepEqual(req.targets, [A, B, C, D]);
    assert.deepEqual(req.sessions.map((s) => [s.name, s.parent, s.depth]),
        [['MAIN', null, 0], ['KID', A, 1], ['GRAND', B, 2], ['SOLO', null, 0]]);
});

test('pause MAIN expands to its subtree; without a config it pauses MAIN alone', async (t) => {
    const io = cascadeWorld(t);
    assert.equal(await cli(io).run('pause', 'MAIN', '--no-wait'), 0);
    assert.deepEqual(request(io).targets, [A, B, C]);

    const bare = cascadeWorld(t, {config: false});
    assert.equal(await cli(bare).run('pause', 'MAIN', '--no-wait'), 0);
    assert.deepEqual(request(bare).targets, [A]);
});

test('delivery: a main with children gets the close step before STOP; a leaf does not', async (t) => {
    const io = cascadeWorld(t);
    await cli(io).run('pause', '--all', '--no-wait');
    const pause = openPause(io);
    const req = pause.readRequest();
    const main = pause.deliveryText(A, req, 'rewake');
    assert.match(main, /g\. Sessions you opened, paused by this same request: KID\./);
    assert.ok(main.indexOf(CLOSE) > 0 && main.indexOf(CLOSE) < main.indexOf('2. STOP'));
    assert.match(pause.deliveryText(B, req, 'rewake'), /paused by this same request: GRAND\./);
    for (const leaf of [C, D]) assert.doesNotMatch(pause.deliveryText(leaf, req, 'rewake'), /Sessions you opened/);
    fs.rmSync(childrenConfigPath(io));
    assert.doesNotMatch(pause.deliveryText(A, req, 'rewake'), /Sessions you opened/);
});

test('--children-of: SAFE children exit 0 with the agreed JSON shape; nothing new is sent', async (t) => {
    const io = cascadeWorld(t);
    const c = cli(io);
    await c.run('pause', '--all', '--no-wait');
    const pause = openPause(io);
    const req = pause.readRequest();
    let step = 0;
    io.sleep = async () => {
        io.tick(1000);
        if (step++ === 1) pause.report({sessionId: B, requestId: req.id, verdict: 'SAFE', checkpoint: pause.checkpointPath(B)});
    };
    c.reset();
    assert.equal(await c.run('pause-status', '--children-of', A, '--wait', '--json'), 0);
    const got = JSON.parse(c.out());
    assert.deepEqual(Object.keys(got), ['request', 'parent', 'rows', 'summary']);
    assert.deepEqual(got.request, {id: req.id, kind: 'pause', at: req.at});
    assert.equal(got.parent, A);
    assert.deepEqual(got.rows, [{
        sessionId: B, pid: 12, name: 'KID', cwd: req.sessions[1].cwd, depth: 1,
        state: 'safe', verdict: 'SAFE', reason: null, checkpoint: pause.checkpointPath(B),
    }]);
    assert.deepEqual(got.summary, {total: 1, safe: 1, notSafe: 0, done: true, ok: true, label: '1/1 safe'});
    // read-only: the request the main answers was never replaced (no exit 4 anywhere)
    assert.equal(pause.readRequest().id, req.id);
});

test('--children-of: a child with no verdict exits 3 once the wait runs out, named', async (t) => {
    const io = cascadeWorld(t);
    const c = cli(io);
    await c.run('pause', '--all', '--no-wait');
    let slept = 0;
    io.sleep = async () => {
        slept++;
        io.tick(1000);
    };
    c.reset();
    assert.equal(await c.run('pause-status', '--children-of', B, '--wait=5'), 3);
    assert.ok(slept >= 5 && slept <= 6);
    assert.match(c.out(), /GRAND +cccc3333 +no waiter yet/);
    // the default wait under KID is its one level: 180 s from the SEND,
    // one base under the whole pause's
    c.reset();
    assert.equal(await c.run('pause-status', '--children-of', B, '--wait', '--json'), 3);
    const sentAt = openPause(io).readRequest().at;
    assert.ok(io.nowMs() - sentAt >= 180_000 && io.nowMs() - sentAt <= 181_000, `${io.nowMs() - sentAt} ms`);
    assert.equal(JSON.parse(c.out()).rows[0].state, 'unarmed');
    // without --wait: one read, no sleep
    slept = 0;
    assert.equal(await c.run('pause-status', '--children-of', B), 3);
    assert.equal(slept, 0);
    // a leaf of the request has no children: exit 0, rows []
    c.reset();
    assert.equal(await c.run('pause-status', '--children-of', C, '--json'), 0);
    assert.deepEqual(JSON.parse(c.out()).rows, []);
    await assert.rejects(c.run('pause-status', '--children-of', '../x'), /takes a session id/);
});

test('pause --all --wait: grandchild, child, then main answer in ONE request; exit 0, never 4', async (t) => {
    const io = cascadeWorld(t);
    const pause = openPause(io);
    const order = [C, B, A, D];
    const ids = new Set();
    io.sleep = async () => {
        io.tick(1000);
        const req = pause.readRequest();
        ids.add(req.id);
        const next = order.shift();
        if (next) pause.report({sessionId: next, requestId: req.id, verdict: 'SAFE', checkpoint: pause.checkpointPath(next)});
    };
    const c = cli(io);
    assert.equal(await c.run('pause', '--all'), 0);
    assert.equal(ids.size, 1, 'one request from first to last verdict');
    assert.match(c.out(), /4\/4 safe/);
});

test('pause --all with children waits 180 s per level by default', async (t) => {
    const io = cascadeWorld(t);
    let slept = 0;
    io.sleep = async () => {
        slept++;
        io.tick(1000);
    };
    const c = cli(io);
    assert.equal(await c.run('pause', '--all'), 3);
    assert.match(c.out(), /still open after 540s/);
    assert.ok(slept >= 540 && slept <= 541, `slept ${slept}`);
});

test('a restored child (same session id, new pid) is still cascaded: the link is keyed by id', async (t) => {
    const io = cascadeWorld(t);
    const reopened = pauseWorld(t, SESSIONS.map((s) => ({...s, pid: s.pid + 100})));
    reopened.env.XDG_CONFIG_HOME = io.env.XDG_CONFIG_HOME;
    assert.equal(await cli(reopened).run('pause', 'MAIN', '--no-wait'), 0);
    assert.deepEqual(request(reopened).sessions.map((s) => [s.name, s.parent, s.depth, s.pid]),
        [['MAIN', null, 0, 111], ['KID', A, 1, 112], ['GRAND', B, 2, 113]]);
});

test('--children-of fails closed: no request, a resume, or a pause that does not name ID is exit 3', async (t) => {
    const io = cascadeWorld(t);
    const c = cli(io);
    assert.equal(await c.run('pause-status', '--children-of', A, '--json'), 3, 'no request yet');
    assert.equal(JSON.parse(c.out()).request, null);
    // a panel click for SOLO alone replaced the tree's request: MAIN's children are not proven
    await c.run('pause', 'SOLO', '--no-wait');
    c.reset();
    assert.equal(await c.run('pause-status', '--children-of', A), 3);
    assert.match(c.out(), /does not pause aaaa1111: children not proven paused/);
    await c.run('resume', 'SOLO', '--no-wait');
    assert.equal(await c.run('pause-status', '--children-of', D), 3, 'a resume proves nothing');
});

test('pause-status text indents each child under the session that opened it', async (t) => {
    const io = cascadeWorld(t);
    const c = cli(io);
    await c.run('pause', '--all', '--no-wait');
    c.reset();
    await c.run('pause-status');
    assert.match(c.out(), /\n {2}MAIN {7}aaaa1111/);
    assert.match(c.out(), /\n {4}KID {6}bbbb2222/);
    assert.match(c.out(), /\n {6}GRAND {2}cccc3333/);
});

test('the close step tells the main to run it in the background and never cut it short', async (t) => {
    const io = cascadeWorld(t);
    await cli(io).run('pause', '--all', '--no-wait');
    const pause = openPause(io);
    assert.match(pause.deliveryText(A, pause.readRequest(), 'rewake'),
        /start it in the background and wait for its exit, never\s+cut it short/);
});

test('--children-of: a resume that replaces the pause mid-wait is exit 3, even with every child SAFE', async (t) => {
    const io = cascadeWorld(t);
    const c = cli(io);
    await c.run('pause', '--all', '--no-wait');
    const pause = openPause(io);
    const req = pause.readRequest();
    let step = 0;
    io.sleep = async () => {
        io.tick(1000);
        if (step++ === 0) {
            pause.report({sessionId: B, requestId: req.id, verdict: 'SAFE'});
            // the user clicks Resume all while the main is waiting
            pause.sendRequest({kind: 'resume', rows: pause.registry.liveSessions(), from: 'gnome'});
        }
    };
    c.reset();
    assert.equal(await c.run('pause-status', '--children-of', A, '--wait', '--json'), 3);
    assert.equal(JSON.parse(c.out()).summary.ok, false);
});

test('--children-of: a main reached late keeps its deadline from the send, not from now', async (t) => {
    const io = cascadeWorld(t);
    const c = cli(io);
    await c.run('pause', '--all', '--no-wait');
    const sentAt = openPause(io).readRequest().at;
    io.tick(300_000); // the main was mid-tool-call for 5 minutes
    let slept = 0;
    io.sleep = async () => {
        slept++;
        io.tick(1000);
    };
    assert.equal(await c.run('pause-status', '--children-of', A, '--wait'), 3);
    // two levels below MAIN: 360 s from the send, so 60 s left, and one
    // base (180 s) before the pause's own 540 s for MAIN to answer
    assert.ok(slept >= 60 && slept <= 61, `slept ${slept}`);
    assert.ok(io.nowMs() - sentAt < 540_000 - 180_000 + 1000);
});

test('no closeChildrenCommand: nothing cascades (a child nobody closes is never nested)', async (t) => {
    const io = cascadeWorld(t);
    const cfg = JSON.parse(fs.readFileSync(childrenConfigPath(io), 'utf8'));
    fs.writeFileSync(childrenConfigPath(io), JSON.stringify({registryDir: cfg.registryDir}));
    assert.deepEqual(readOpeners(io), {});
    assert.equal(await cli(io).run('pause', 'MAIN', '--no-wait'), 0);
    assert.deepEqual(request(io).targets, [A]);
});

test('a registry over 512 records stops the pause with a named error, never a partial cascade', async (t) => {
    const io = cascadeWorld(t);
    const {registryDir} = readChildrenConfig(io);
    for (let i = 0; i < 512; i++) fs.writeFileSync(path.join(registryDir, `x${i}.json`), '{}');
    assert.throws(() => readOpeners(io), /holds 516 records, over 512/);
    await assert.rejects(cli(io).run('pause', 'MAIN', '--no-wait'), /over 512/);
    assert.equal(fs.existsSync(path.join(pauseDir(io), 'request.json')), false, 'nothing was sent');
});

test('pauseCascade never nests below the depth cap: a deeper session becomes a main', () => {
    const ids = Array.from({length: 11}, (_, i) => `ee${String(i).padStart(2, '0')}0000-0000-4000-8000-000000000000`);
    const live = ids.map((id, i) => row(id, 100 + i));
    const openers = Object.fromEntries(ids.slice(1).map((id, i) => [id, ids[i]]));
    const out = pauseCascade([live[0]], live, openers);
    assert.equal(out.length, 11);
    assert.deepEqual(out.map((r) => r.depth), [0, 1, 2, 3, 4, 5, 6, 7, 8, 0, 1]);
    assert.equal(out[9].parent, null);
    assert.ok(out.every((r) => r.depth <= 8));
});
