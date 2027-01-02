/**
 * Durable pending index state (Phase 9).
 *
 * The record store is durable. Even if snapshot build, validation or activation
 * fails, the records remain on disk while ACTIVE.json still points at the last
 * good snapshot. Pending changes are derived by comparing the record store with
 * the currently active snapshot's documents, so a later cron run can recover
 * even if the sitemap has no new change or the pending summary file was lost.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export function normalizeUrlKey(input) {
  try {
    const u = new URL(input);
    const p = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.origin}${p}`.toLowerCase();
  } catch {
    return String(input).toLowerCase();
  }
}

/**
 * Compute pending record-store changes against active snapshot documents.
 * @param {{records: Map<string, object>|object[], activeDocuments?: object[]|null}} params
 */
export function computePendingIndexChanges({ records, activeDocuments = null }) {
  const recordList = records instanceof Map ? [...records.values()] : (Array.isArray(records) ? records : []);
  const activeList = Array.isArray(activeDocuments) ? activeDocuments : [];
  const activeById = new Map(activeList.map((doc) => [doc.document_id, doc]));
  const recordIds = new Set(recordList.map((rec) => rec.document_id));
  const addIds = [];
  const updateIds = [];
  const removeIds = [];

  for (const rec of recordList) {
    if (!rec || typeof rec.document_id !== 'string') continue;
    const active = activeById.get(rec.document_id);
    if (rec.status === 'published') {
      if (!active) {
        addIds.push(rec.document_id);
      } else if (
        active.content_hash !== rec.content_hash
        || normalizeUrlKey(active.url) !== normalizeUrlKey(rec.url)
        || active.title !== rec.title
        || active.locale !== rec.locale
        || active.source_type !== rec.source_type
        || (active.chunking_version || null) !== (rec.chunking_version || null)
        || (active.chunk_manifest_hash || null) !== (rec.chunk_manifest_hash || null)
        || (active.chunk_count ?? null) !== (Array.isArray(rec.chunks) ? rec.chunks.length : (rec.chunk_count ?? null))
      ) {
        updateIds.push(rec.document_id);
      }
    } else if (active) {
      removeIds.push(rec.document_id);
    }
  }

  // Active documents with no corresponding record indicate a partial/incomplete
  // record store. They are reported separately and never silently treated as
  // verified removals by a sync job.
  const orphanActiveIds = activeList
    .filter((doc) => !recordIds.has(doc.document_id))
    .map((doc) => doc.document_id)
    .sort();

  addIds.sort();
  updateIds.sort();
  removeIds.sort();
  return {
    addIds,
    updateIds,
    removeIds,
    orphanActiveIds,
    add: addIds.length,
    update: updateIds.length,
    remove: removeIds.length,
    orphanActive: orphanActiveIds.length,
    total: addIds.length + updateIds.length + removeIds.length,
  };
}

/** Atomically write a lightweight pending summary for monitoring. */
export async function writePendingState(pendingPath, pending, { now = new Date(), activeVersion = null } = {}) {
  if (!pendingPath) return;
  await mkdir(path.dirname(pendingPath), { recursive: true });
  const previous = await readPendingState(pendingPath).catch(() => null);
  const payload = {
    schema: 1,
    generated_at: now.toISOString(),
    active_snapshot: activeVersion,
    pending: pending.total,
    add: pending.add,
    update: pending.update,
    remove: pending.remove,
    orphan_active: pending.orphanActive ?? 0,
    first_pending_at: pending.total > 0 ? (previous?.first_pending_at || now.toISOString()) : null,
    sample: {
      add: pending.addIds.slice(0, 5),
      update: pending.updateIds.slice(0, 5),
      remove: pending.removeIds.slice(0, 5),
    },
  };
  const tmp = `${pendingPath}.tmp-${process.pid}`;
  await writeFile(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  await rename(tmp, pendingPath);
  return payload;
}

export async function readPendingState(pendingPath) {
  const raw = JSON.parse(await readFile(pendingPath, 'utf8'));
  if (!raw || raw.schema !== 1) throw new Error('Invalid pending state');
  return raw;
}
