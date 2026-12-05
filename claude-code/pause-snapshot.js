// The snapshot a pause leaves behind: `pause-<sent at>-<request id tail>`,
// what `claudectl session open` and the panels' Reopen bring back after a
// shutdown. Written when the pause is sent (every session is still in its
// window and tab, and a session that never answers cannot leave a pause
// without one), then refreshed at each end: the last `session report`, the
// end of `pause --wait`. A refresh keeps the sent-time row (window, tab) of
// a paused session that closed since, a child its opener closed. Only a
// request that has a snapshot is refreshed, so the double check's second
// ask, which names a subset, never writes one. Never fatal: the verdicts
// stand without it.

import {AUTO_KEEP, openTabs, stampLabel} from './tabs.js';

const PREFIX = 'pause-';

/** `pause-2026-12-05_140312-a1b2c3`: the clock for the reader, the id tail
 *  so two pauses sent in the same second never share one. */
export function pauseSnapshotLabel(request) {
  return `${PREFIX}${stampLabel(request.at)}-${String(request.id).split('-').pop()}`;
}

const isPause = (request) => request?.kind === 'pause' && Array.isArray(request.sessions);

/** The paused sessions as snapshot rows, the sent-time row when there is one. */
function endedRows(request, prior) {
  const before = new Map((prior?.sessions ?? []).map((r) => [r.session_id, r]));
  return request.sessions.map((s) => before.get(s.sessionId) ?? {session_id: s.sessionId, name: s.name, cwd: s.cwd});
}

function attempt(label, out, fn) {
  try {
    fn();
    out(`sessions saved in snapshot ${label}\n`);
    return label;
  } catch (e) {
    out(`could not save snapshot ${label}: ${e.message}\n`);
    return null;
  }
}

/** At send: every open session plus the paused ones; older pause
 *  snapshots beyond AUTO_KEEP are pruned. Returns the label, or null. */
export function takePauseSnapshot(io, request, out) {
  if (!isPause(request)) return null;
  const label = pauseSnapshotLabel(request);
  return attempt(label, out, () => {
    const tabs = openTabs(io);
    tabs.saveWith(label, {ended: endedRows(request, null)});
    tabs.purge(tabs.snapshots().filter((s) => s.label.startsWith(PREFIX)).slice(AUTO_KEEP));
  });
}

/**
 * At an end: rewrite the request's snapshot from what is open now, the
 * paused sessions that closed since kept as they were saved. `whenDone`
 * (the pause store) refreshes only once every row is final - a report
 * before the last one is not an end. Returns the label, or null when the
 * request has no snapshot (a second ask, a resume) or the save failed.
 */
export function refreshPauseSnapshot(io, request, out, {whenDone = null} = {}) {
  if (!isPause(request)) return null;
  const label = pauseSnapshotLabel(request);
  try {
    if (whenDone && !whenDone.status(request).summary.done) return null;
    const prior = openTabs(io).snapshots().find((s) => s.label === label);
    if (!prior) return null;
    return attempt(label, out, () => openTabs(io).saveWith(label, {ended: endedRows(request, prior)}));
  } catch (e) {
    out(`could not save snapshot ${label}: ${e.message}\n`);
    return null;
  }
}
