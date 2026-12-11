// Pure logic - no GJS/gi imports, so it is unit-testable under plain `node`.
// Re-exported by lib/pure.js; import from there.

// ── Account-move approvals (tests/fixtures/account-moves.json)
// Claude Code ties a running session to the login it started with. After a
// switch it asks "This session belongs to another account" and, until that is
// answered, kills the session's subagents and workflow agents. Its "don't ask
// again" answer is two keys of ~/.claude.json:
//   approvedAccountMoves {"login:<accountUuid>:<orgUuid>>login:<...>": true}
//   knownAccounts        {accountUuid: {emailAddress, organizations: {orgUuid: label}}}
// Every port writes both for every directed pair of saved logins on save and
// on switch, so a move between two saved accounts is never asked about. This
// file decides WHAT to add; it only ever adds - an entry already there stays
// exactly as it is, whatever its value - and it touches no other key. The
// Swift twin (ClaudeUsageCore/AccountMoves.swift) is pinned by the same fixture.

import {isObject} from './json.js';

const isId = (v) => typeof v === 'string' && v.length > 0;

/** Claude Code's name for a login: `login:<accountUuid>:<orgUuid>`, or null
 *  when the account block lacks either uuid. */
export function loginKey(account) {
    if (!isObject(account) || !isId(account.accountUuid) || !isId(account.organizationUuid))
        return null;
    return `login:${account.accountUuid}:${account.organizationUuid}`;
}

/** The organization label Claude Code shows: the block's own name, else
 *  "<email>'s Organization" (what Claude Code writes itself). */
function orgLabel(account) {
    if (isId(account.organizationName))
        return account.organizationName;
    return isId(account.emailAddress) ? `${account.emailAddress}'s Organization` : account.organizationUuid;
}

/**
 * What ~/.claude.json lacks for `profiles` ([{name, account}]) to move between
 * any two of them without a question. Returns
 *   {missing: [{from, to, key}]   directed pairs with no approval entry
 *    known: [accountUuid]         knownAccounts entries added or given an org
 *    skipped: [name]              profiles with no account / org uuid
 *    patch: {approvedAccountMoves?, knownAccounts?} | null   the keys to replace}
 * Two profiles of the same login count once; a login never pairs with itself.
 */
export function accountMovesPlan(profiles, cfg) {
    const logins = [];
    const skipped = [];
    const seen = new Set();
    for (const p of profiles ?? []) {
        const key = loginKey(p?.account);
        if (!key) {
            skipped.push(p?.name ?? null);
        } else if (!seen.has(key)) {
            seen.add(key);
            logins.push({name: p.name, key, account: p.account});
        }
    }
    const config = isObject(cfg) ? cfg : {};
    const approved = isObject(config.approvedAccountMoves) ? {...config.approvedAccountMoves} : {};
    const missing = [];
    for (const from of logins) {
        for (const to of logins) {
            const key = `${from.key}>${to.key}`;
            if (from === to || Object.hasOwn(approved, key))
                continue;
            approved[key] = true;
            missing.push({from: from.name, to: to.name, key});
        }
    }
    const knownBefore = isObject(config.knownAccounts) ? config.knownAccounts : {};
    const known = {...knownBefore};
    const knownAdded = [];
    // Only a store with two logins has a move to approve.
    for (const {account} of logins.length > 1 ? logins : []) {
        const uuid = account.accountUuid;
        const entry = isObject(known[uuid]) ? {...known[uuid]} : {};
        const orgs = isObject(entry.organizations) ? {...entry.organizations} : {};
        let changed = !isObject(known[uuid]);
        if (!Object.hasOwn(entry, 'emailAddress') && isId(account.emailAddress)) {
            entry.emailAddress = account.emailAddress;
            changed = true;
        }
        if (!Object.hasOwn(orgs, account.organizationUuid)) {
            orgs[account.organizationUuid] = orgLabel(account);
            changed = true;
        }
        if (changed) {
            known[uuid] = {...entry, organizations: orgs};
            if (!knownAdded.includes(uuid))
                knownAdded.push(uuid);
        }
    }
    const patch = {};
    if (missing.length > 0)
        patch.approvedAccountMoves = approved;
    if (knownAdded.length > 0)
        patch.knownAccounts = known;
    return {missing, known: knownAdded, skipped, patch: Object.keys(patch).length > 0 ? patch : null};
}
