// `claudectl account check-moves`: did a running agent die of an account
// switch since the last one? Claude Code ties a session to the login it
// started with; an unapproved move ends that session's subagents and workflow
// agents with "This session belongs to another account". The move approvals
// (lib/pure/accountMoves.js) exist to prevent that; this is the proof they
// did, read from the transcripts Claude Code wrote after the last switch
// (`<accounts dir>/.last-switch.json` .at). Node-only, read-only.
//
// Only a FAILURE counts, never a mention: the phrase also sits in system
// prompts, peer messages, notes and grep output after the switch. A failure
// is one of three shapes in a `user` record newer than the switch:
//   - a tool_result with is_error: true carrying the phrase (a subagent call)
//   - a <task-notification> whose <status> is failed / killed, carrying it
//   - a workflow failure line, `failed: This session belongs to another account`
// The queue-operation / attachment / api-request-blob copies of the same
// record are skipped, so one failure is reported once.

import fs from 'node:fs';
import path from 'node:path';

import {STORE_FILES} from '../claude-usage-panel@fschmutz.github.io/lib/pure/accountStore.js';
import {readJSON} from './private-fs.js';
import {accountsDir, projectsDir} from './paths.js';

const MOVE_REFUSAL = 'This session belongs to another account';
const WORKFLOW_FAILURE = `failed: ${MOVE_REFUSAL}`;
const FAILED_NOTIFICATION = /<task-notification>[\s\S]*<status>(failed|killed|error)<\/status>/;

const textOf = (item) => {
    if (typeof item?.content === 'string') return item.content;
    if (Array.isArray(item?.content)) return item.content.map((c) => (typeof c?.text === 'string' ? c.text : '')).join('\n');
    return '';
};

/** Which failure shape `text` (a user message's string content or text part) is, or null. */
function textFailure(text) {
    if (!text.includes(MOVE_REFUSAL)) return null;
    if (FAILED_NOTIFICATION.test(text)) return 'task-notification';
    if (text.includes(WORKFLOW_FAILURE)) return 'workflow';
    return null;
}

/**
 * The move failure one transcript record shows, or null: {kind, at, excerpt}.
 * `record` is one parsed JSONL line; only `user` records at or after
 * `sinceMs` count.
 */
export function moveFailure(record, sinceMs) {
    if (record?.type !== 'user') return null;
    const at = Date.parse(record.timestamp);
    if (!Number.isFinite(at) || at < sinceMs) return null;
    const content = record.message?.content;
    const hits = [];
    if (typeof content === 'string') {
        hits.push([textFailure(content), content]);
    } else if (Array.isArray(content)) {
        for (const part of content) {
            if (part?.type === 'tool_result') {
                const text = textOf(part);
                hits.push([part.is_error === true && text.includes(MOVE_REFUSAL) ? 'tool-result' : null, text]);
            } else if (part?.type === 'text' && typeof part.text === 'string') {
                hits.push([textFailure(part.text), part.text]);
            }
        }
    }
    const hit = hits.find(([kind]) => kind);
    if (!hit) return null;
    const i = hit[1].indexOf(MOVE_REFUSAL);
    return {kind: hit[0], at, excerpt: hit[1].slice(Math.max(0, i - 80), i + MOVE_REFUSAL.length).replace(/\s+/g, ' ')};
}

/**
 * Every move failure since the last switch (or `sinceMs`). Returns
 * {since, switch, files, failures: [{file, session, kind, at, excerpt}]};
 * since is null when no switch was ever recorded (nothing to check).
 */
export function checkMoves(io = {}, {sinceMs = null} = {}) {
    const last = readJSON(path.join(accountsDir(io), STORE_FILES.lastSwitch));
    const since = sinceMs ?? (Number.isFinite(last?.at) ? last.at : null);
    const out = {since, switch: last ?? null, files: 0, failures: []};
    if (since === null) return out;
    const root = projectsDir(io);
    let projects = [];
    try {
        projects = fs.readdirSync(root);
    } catch {
        return out;
    }
    for (const project of projects) {
        let names = [];
        try {
            names = fs.readdirSync(path.join(root, project)).filter((n) => n.endsWith('.jsonl'));
        } catch {
            continue;
        }
        for (const name of names) {
            const file = path.join(root, project, name);
            let text;
            try {
                if (fs.statSync(file).mtimeMs < since) continue;
                text = fs.readFileSync(file, 'utf8');
            } catch {
                continue;
            }
            out.files++;
            if (!text.includes(MOVE_REFUSAL)) continue;
            for (const line of text.split('\n')) {
                if (!line.includes(MOVE_REFUSAL)) continue;
                let record;
                try {
                    record = JSON.parse(line);
                } catch {
                    continue;
                }
                const f = moveFailure(record, since);
                if (f) out.failures.push({file, session: record.sessionId ?? name.slice(0, -'.jsonl'.length), ...f});
            }
        }
    }
    out.failures.sort((a, b) => a.at - b.at);
    return out;
}
