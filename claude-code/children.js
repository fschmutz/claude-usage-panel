// The opener links of the pause cascade: which live session opened which.
// claudectl does not open child sessions itself; the tool that does keeps a
// registry of them, and the user points claudectl at it in
// ~/.config/claude-usage-panel/children.json (paths.js childrenConfigPath):
//
//   {"registryDir": "<dir of one JSON file per child>",
//    "closeChildrenCommand": "<what a main runs to wait for and close its children>"}
//
// Each registry file names the child and its opener by SESSION ID
// (`session_id`, `opener_session_id`); a file without both is skipped, and
// pid fields are never read: a resumed session keeps its id, so the link
// survives a restart. No config, no cascade: pause behaves as before.
// Read-only; the registry belongs to the tool that writes it. Node-only.

import fs from 'node:fs';
import path from 'node:path';

import {isPauseSessionId} from '../claude-usage-panel@fschmutz.github.io/lib/pure/pause.js';
import {childrenConfigPath} from './paths.js';
import {readJSON} from './private-fs.js';

/** Registry files read at most: a runaway directory never stalls a pause. */
const REGISTRY_MAX = 512;

/** The parsed config: {registryDir, closeCommand}, each null when absent. */
export function readChildrenConfig(io = {}) {
  const raw = readJSON(childrenConfigPath(io));
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const dir = str(raw?.registryDir);
  return {
    registryDir: dir && path.isAbsolute(dir) ? dir : null,
    closeCommand: str(raw?.closeChildrenCommand),
  };
}

/** {childSessionId: openerSessionId} from the registry; {} without one,
 *  and {} without a closeChildrenCommand: a child nobody would close is
 *  never cascaded. A registry over REGISTRY_MAX files throws (named)
 *  rather than pausing some children and silently not others. */
export function readOpeners(io = {}, config = readChildrenConfig(io)) {
  const out = {};
  if (!config.registryDir || !config.closeCommand) return out;
  let names;
  try {
    names = fs.readdirSync(config.registryDir).filter((f) => f.endsWith('.json')).sort();
  } catch {
    return out;
  }
  if (names.length > REGISTRY_MAX) {
    throw new Error(`children registry ${config.registryDir} holds ${names.length} records, over ${REGISTRY_MAX}: ` +
      'prune it (or remove registryDir from children.json) before pausing');
  }
  for (const f of names) {
    const rec = readJSON(path.join(config.registryDir, f));
    const child = rec?.session_id;
    const opener = rec?.opener_session_id;
    if (isPauseSessionId(child) && isPauseSessionId(opener) && child !== opener) out[child] = opener;
  }
  return out;
}
