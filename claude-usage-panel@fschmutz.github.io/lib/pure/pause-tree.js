// Pure logic - no GJS/gi imports, so it is unit-testable under plain `node`.
// Re-exported by lib/pure.js; import from there (the Node clients import
// this file directly).
//
// The pause cascade: a session that opened other sessions (its children,
// recorded by whatever tool opened them: an opener link, child session id
// -> opener session id) pauses with them. ONE request names the mains and
// every live descendant, each recorded with `parent` and `depth`; every
// session gets the protocol directly, and a main closes its children once
// they answer, before its own verdict. Nobody writes a second request, so
// nothing is superseded on the way down.
//
// pauseCascade builds that target list (Node-only: the CLI sends);
// pauseWaitSeconds how long a verdict may take, which grows with the depth
// below the session waited on (twin: ClaudeUsageCore/Pause.swift
// `waitSeconds`, pinned by tests/fixtures/pause.json `waitSeconds`).

import {isObject} from './json.js';
import {isPauseSessionId, PAUSE_DEPTH_MAX, parsePauseRequest} from './pause.js';

/** The verdict wait for a session with nothing below it. */
const PAUSE_WAIT_BASE_S = 180;

/**
 * The targets of a pause, with their nesting. `picked`: the live rows the
 * user named (or every live one); `live`: every live row, in the order to
 * list them; `openers`: {childSessionId: openerSessionId} (an object or a Map). Every live
 * descendant of a picked row joins the set. A row's `parent` is its opener
 * when that one is in the set (else null: it is a main here), `depth` its
 * distance from its main, at most PAUSE_DEPTH_MAX (a session deeper than
 * that is listed as a main of its own subtree). Order is depth-first:
 * each main followed by its subtree, children in `live` order. An opener
 * loop is broken where it is entered, so every row is listed once.
 * @returns {object[]} the rows, each with `parent` and `depth` added
 */
export function pauseCascade(picked, live, openers) {
    const links = openers instanceof Map ? openers : new Map(isObject(openers) ? Object.entries(openers) : []);
    const opener = (sid) => {
        const o = links.get(sid);
        return isPauseSessionId(o) && o !== sid ? o : null;
    };
    const liveRows = (Array.isArray(live) ? live : []).filter((r) => isPauseSessionId(r?.session_id));
    const chosen = (Array.isArray(picked) ? picked : []).filter((r) => isPauseSessionId(r?.session_id));
    const set = new Map(chosen.map((r) => [r.session_id, r]));
    for (let grew = true; grew;) {
        grew = false;
        for (const r of liveRows) {
            if (!set.has(r.session_id) && set.has(opener(r.session_id))) {
                set.set(r.session_id, r);
                grew = true;
            }
        }
    }
    const kids = new Map();
    for (const r of [...chosen, ...liveRows]) {
        const p = opener(r.session_id);
        if (!set.has(r.session_id) || !set.has(p)) continue;
        const list = kids.get(p) ?? [];
        if (!list.includes(r.session_id)) list.push(r.session_id);
        kids.set(p, list);
    }
    const out = [];
    const seen = new Set();
    const walk = (sid, parent, depth) => {
        if (seen.has(sid)) return;
        seen.add(sid);
        out.push({...set.get(sid), parent, depth});
        // never nest below the cap: a deeper session becomes a main of its
        // own (the final loop), so every recorded depth is exact
        if (depth < PAUSE_DEPTH_MAX) for (const c of kids.get(sid) ?? []) walk(c, sid, depth + 1);
    };
    const order = [...new Set([...chosen, ...liveRows].map((r) => r.session_id))].filter((sid) => set.has(sid));
    for (const sid of order) if (!set.has(opener(sid))) walk(sid, null, 0);
    // what is left sits on an opener loop or below the cap: the first one
    // met becomes a main
    for (const sid of order) walk(sid, null, 0);
    return out;
}

/**
 * How long to wait for the verdicts of `request`. The whole request (`under`
 * null): PAUSE_WAIT_BASE_S, plus as much again per level of nesting. A main
 * waiting for its children (`under` = its session id): the base per level
 * below it, at least one - always one base shorter than the wait above it,
 * so a hung child ends the main's wait in time for the main to answer
 * NOT SAFE naming it, before its own requester gives up.
 */
export function pauseWaitSeconds(request, {under = null, base = PAUSE_WAIT_BASE_S} = {}) {
    const r = parsePauseRequest(request);
    const sessions = r?.sessions ?? [];
    const parent = new Map(sessions.map((s) => [s.sessionId, s.parent]));
    const below = (sid) => {
        // depth of sid under `under`, or -1 when `under` is not its ancestor
        let d = 0;
        const seen = new Set();
        for (let p = sid; p && !seen.has(p); p = parent.get(p) ?? null, d++) {
            if (p === under) return d;
            seen.add(p);
        }
        return -1;
    };
    let levels = 0;
    for (const s of sessions) {
        const d = under === null ? s.depth : below(s.sessionId);
        if (d > levels) levels = Math.min(d, PAUSE_DEPTH_MAX);
    }
    return under === null ? base * (1 + levels) : base * Math.max(1, levels);
}

/** The rows of `rows` (pauseRows targets) whose parent is `sessionId`:
 *  what a main waits on before it closes them. */
export function pauseChildRows(rows, sessionId) {
    return (Array.isArray(rows) ? rows : []).filter((r) => r?.parent === sessionId && r.sessionId !== sessionId);
}
