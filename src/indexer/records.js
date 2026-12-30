/**
 * Durable per-document record store for Phase 2 content indexing.
 * One JSON file per document in local-data/content/records/{type}/{locale}/.
 * File names are sanitized + hashed so any source_id is safe on Windows and POSIX.
 * Writes are atomic (tmp file + rename) so an interrupted job never leaves a
 * half-written record that could be mistaken for a completed checkpoint.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

export function recordFilename(record) {
  const safe = String(record.source_id ?? 'x')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .slice(0, 80);
  const hash = createHash('sha1').update(record.document_id).digest('hex').slice(0, 10);
  return `${safe}__${hash}.json`;
}

export class RecordStore {
  constructor(rootDir) {
    this.rootDir = path.resolve(rootDir);
  }

  pathFor(record) {
    return path.join(this.rootDir, record.source_type, record.locale, recordFilename(record));
  }

  /** Atomically write a record JSON file. */
  async write(record) {
    const target = this.pathFor(record);
    await mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
    await writeFile(tmp, JSON.stringify(record, null, 2) + '\n', 'utf8');
    await rename(tmp, target);
    return target;
  }

  /** Read one record by its document_id (scans only the matching type/locale folder when parseable). */
  async read(documentId) {
    const [sourceType, locale] = String(documentId).split(':');
    const map = await this.loadMap({ source_type: sourceType, locale });
    return map.get(documentId) ?? null;
  }

  /**
   * Load all records. Corrupt JSON files are skipped and reported.
   * @param {{source_type?: string, locale?: string, concurrency?: number}} [filter]
   * @returns {Promise<Map<string, object>>}
   */
  async loadMap(filter = {}) {
    const concurrency = Number.isInteger(filter.concurrency) && filter.concurrency > 0 ? Math.min(32, filter.concurrency) : 8;
    const map = new Map();
    const typeDirs = filter.source_type
      ? [filter.source_type]
      : await listDirectories(this.rootDir);
    const filePaths = [];
    for (const type of typeDirs) {
      const typeDir = path.join(this.rootDir, type);
      const localeDirs = filter.locale
        ? [filter.locale]
        : await listDirectories(typeDir);
      for (const locale of localeDirs) {
        const dir = path.join(typeDir, locale);
        const dirFiles = await readdir(dir).catch(() => []);
        for (const file of dirFiles.filter((f) => f.endsWith('.json'))) {
          filePaths.push(path.join(dir, file));
        }
      }
    }
    const results = new Array(filePaths.length);
    let next = 0;
    const worker = async () => {
      for (;;) {
        const i = next++;
        if (i >= filePaths.length) return;
        try {
          const rec = JSON.parse(await readFile(filePaths[i], 'utf8'));
          if (rec && typeof rec.document_id === 'string') results[i] = rec;
        } catch {
          // Corrupt/partial record is ignored; it will be treated as missing and rebuilt on the next job.
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, filePaths.length)) }, () => worker()));
    for (const rec of results) {
      if (rec) map.set(rec.document_id, rec);
    }
    return map;
  }

  async loadAll() {
    return [...(await this.loadMap()).values()];
  }

  /** Remove every record file (used only by tests / explicit resets). */
  async clear() {
    await rm(this.rootDir, { recursive: true, force: true });
  }
}

async function listDirectories(dir) {
  try {
    const ents = await readdir(dir, { withFileTypes: true });
    return ents.filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
}
