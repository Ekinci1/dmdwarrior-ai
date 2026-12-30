import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { RecordStore } from '../../src/indexer/records.js';
import { planIndexJob, runIndexJob } from '../../src/indexer/job.js';
import { makeEntry, makeInventory, makeHtml, makeFetcher } from '../helpers/phase2.js';

const L1 = '2026-12-01T00:00:00+00:00';
const L2 = '2026-12-15T00:00:00+00:00';
const NOW = () => new Date('2026-12-30T10:00:00.000Z');

function okPage(title, body) {
  return { html: makeHtml({ title, description: `Description for ${title}`, body }) };
}

test('initial incremental run adds all pages, second run is idempotent with zero fetches', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-job-'));
  try {
    const store = new RecordStore(tmp);
    const checkpointPath = path.join(tmp, 'checkpoint.json');
    const entries = ['a', 'b', 'c'].map((s) => makeEntry({ source_id: s, url: `https://dmdwarrior.com/${s}/`, lastmod: L1 }));
    const inventory = makeInventory(entries);
    const pages = Object.fromEntries(entries.map((e) => [e.url, okPage(`Page ${e.source_id}`, `Body about exon skipping for ${e.source_id}.`)]));
    const fetcher = makeFetcher(pages);

    const r1 = await runIndexJob({ inventory, store, pageFetcher: fetcher, mode: 'incremental', checkpointPath, now: NOW, concurrency: 2 });
    assert.equal(r1.completed, true);
    assert.equal(r1.interrupted, false);
    assert.equal(r1.processed, 3);
    assert.equal(r1.counters.added, 3);
    assert.equal(r1.counters.failed, 0);
    assert.equal(fetcher.calls.length, 3);
    const cp = JSON.parse(await readFile(checkpointPath, 'utf8'));
    assert.equal(cp.completed, true);
    assert.equal(cp.processed, 3);
    assert.equal(cp.counters.added, 3);
    assert.equal((await store.loadMap()).size, 3);

    const r2 = await runIndexJob({ inventory, store, pageFetcher: fetcher, mode: 'incremental', checkpointPath, now: NOW });
    assert.equal(r2.total_actions, 0);
    assert.equal(r2.processed, 0);
    assert.equal(r2.planned.skip, 3);
    assert.equal(r2.counters.added, 0);
    assert.equal(fetcher.calls.length, 3, 'unchanged pages must not be refetched');
    assert.equal((await store.loadMap()).size, 3, 'no duplicate records');
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('dry-run reports actions without fetching or writing anything', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-job-'));
  try {
    const store = new RecordStore(tmp);
    const initial = ['a', 'b', 'c'].map((s) => makeEntry({ source_id: s, url: `https://dmdwarrior.com/${s}/`, lastmod: L1 }));
    const pages = Object.fromEntries(initial.map((e) => [e.url, okPage(`Page ${e.source_id}`, `Body ${e.source_id}.`)]));
    const setupFetcher = makeFetcher(pages);
    await runIndexJob({ inventory: makeInventory(initial), store, pageFetcher: setupFetcher, now: NOW });

    const mutated = [
      makeEntry({ source_id: 'a', url: 'https://dmdwarrior.com/a/', lastmod: L1 }),
      makeEntry({ source_id: 'b', url: 'https://dmdwarrior.com/b/', lastmod: L2 }),
      makeEntry({ source_id: 'd', url: 'https://dmdwarrior.com/d/', lastmod: L1 }),
    ];
    const dryFetcher = makeFetcher(pages);
    const checkpointPath = path.join(tmp, 'dry-checkpoint.json');
    const result = await runIndexJob({ inventory: makeInventory(mutated), store, pageFetcher: dryFetcher, dryRun: true, checkpointPath, now: NOW });
    assert.equal(result.dry_run, true);
    assert.equal(result.would_execute, 3); // refresh b, add d, verify_removed c
    assert.equal(result.samples.length, 3);
    assert.deepEqual(new Set(result.samples.map((s) => s.action)), new Set(['refresh', 'add', 'verify_removed']));
    assert.equal(dryFetcher.calls.length, 0);
    assert.equal((await store.loadMap()).size, 3);
    assert.equal((await store.read('article:en:c')).status, 'published');
    assert.equal(await store.read('article:en:d'), null);
    await assert.rejects(() => readFile(checkpointPath, 'utf8'));
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('incremental update: add, content update, unchanged content, transient/blocked protection and verified removals', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-job-'));
  try {
    const store = new RecordStore(tmp);
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];
    const urlOf = (s) => `https://dmdwarrior.com/${s}/`;
    const initial = ids.map((s) => makeEntry({ source_id: s, url: urlOf(s), lastmod: L1 }));
    const oldPages = Object.fromEntries(ids.map((s) => [urlOf(s), okPage(`Old ${s}`, `Old body ${s} about exon skipping.`)]));
    await runIndexJob({ inventory: makeInventory(initial), store, pageFetcher: makeFetcher(oldPages), now: NOW });
    const before = await store.loadMap();
    assert.equal(before.size, 9);

    // New inventory: a unchanged, b changed+lastmod changed, c same content+lastmod changed, d untestable (transient),
    // j is new; e..i are missing from the sitemap.
    const newInventory = makeInventory([
      makeEntry({ source_id: 'a', url: urlOf('a'), lastmod: L1 }),
      makeEntry({ source_id: 'b', url: urlOf('b'), lastmod: L2 }),
      makeEntry({ source_id: 'c', url: urlOf('c'), lastmod: L2 }),
      makeEntry({ source_id: 'd', url: urlOf('d'), lastmod: L2 }),
      makeEntry({ source_id: 'j', url: urlOf('j'), lastmod: L2 }),
    ]);
    const newPages = {
      [urlOf('b')]: okPage('New B title', 'Completely new content for B about gene therapy.'),
      [urlOf('c')]: oldPages[urlOf('c')],
      [urlOf('d')]: () => ({ outcome: 'transient', status: 503, error: 'HTTP 503' }),
      [urlOf('j')]: okPage('Brand new J', 'Fresh page about exon 44 deletion.'),
      [urlOf('e')]: () => ({ outcome: 'removed', status: 404 }),
      [urlOf('f')]: oldPages[urlOf('f')],
      [urlOf('g')]: () => ({ outcome: 'transient', status: 500, error: 'HTTP 500' }),
      [urlOf('h')]: () => ({ outcome: 'blocked', status: 403, error: 'HTTP 403' }),
      [urlOf('i')]: () => ({ outcome: 'redirected', status: 200, finalUrl: 'https://dmdwarrior.com/elsewhere/' }),
    };
    const fetcher = makeFetcher(newPages);
    const result = await runIndexJob({ inventory: newInventory, store, pageFetcher: fetcher, mode: 'incremental', now: NOW });

    assert.equal(result.completed, true);
    assert.equal(result.counters.unchanged, 1, 'c: lastmod changed but content identical');
    assert.equal(result.counters.updated, 1, 'b: content changed');
    assert.equal(result.counters.added, 1, 'j: new');
    assert.equal(result.counters.removed, 2, 'e: 404, i: redirected');
    assert.equal(result.counters.kept, 1, 'f: still accessible despite missing from sitemap');
    assert.equal(result.counters.failed, 3, 'd transient, g transient, h blocked');
    assert.equal(result.counters.failed_transient, 2);
    assert.equal(result.counters.failed_blocked, 1);
    assert.equal(result.counters.skipped_unchanged, 1, 'a skipped by lastmod');
    assert.equal(result.failures.length, 3);
    assert.deepEqual(result.failures.map((f) => f.document_id).sort(), ['article:en:d', 'article:en:g', 'article:en:h']);

    const after = await store.loadMap();
    assert.equal(after.size, 10);
    assert.equal(after.get('article:en:a').source_lastmod, L1);
    assert.equal(after.get('article:en:b').title, 'New B title');
    assert.equal(after.get('article:en:b').source_lastmod, L2);
    const cBefore = before.get('article:en:c');
    const cAfter = after.get('article:en:c');
    assert.equal(cAfter.content_hash, cBefore.content_hash);
    assert.equal(cAfter.source_lastmod, L2);
    assert.equal(cAfter.first_seen_at, cBefore.first_seen_at);
    // transient refresh must not replace existing published content
    const dAfter = after.get('article:en:d');
    assert.equal(dAfter.status, 'published');
    assert.equal(dAfter.title, 'Old d');
    assert.equal(dAfter.source_lastmod, L1);
    // verified removals are unavailable but kept as history
    const eAfter = after.get('article:en:e');
    assert.equal(eAfter.status, 'unavailable');
    assert.equal(eAfter.unavailable_reason, 'http_404');
    assert.deepEqual(eAfter.chunks, []);
    assert.equal(eAfter.title, 'Old e');
    const iAfter = after.get('article:en:i');
    assert.equal(iAfter.status, 'unavailable');
    assert.equal(iAfter.unavailable_reason, 'redirected');
    // kept / blocked remain published
    for (const id of ['article:en:f', 'article:en:g', 'article:en:h']) {
      assert.equal(after.get(id).status, 'published', id);
    }
    assert.equal(after.get('article:en:j').status, 'published');
    assert.equal(after.get('article:en:j').title, 'Brand new J');
    // Subsequent incremental run with the same inventory:
    //  - d is retried (lastmod still differs) and now matches the stored content -> unchanged
    //  - g and h are still missing from the sitemap and now reachable -> kept (not deleted)
    //  - e and i are already unavailable and are not fetched again
    const secondFetcher = makeFetcher({ ...newPages, [urlOf('d')]: oldPages[urlOf('d')], [urlOf('g')]: oldPages[urlOf('g')], [urlOf('h')]: oldPages[urlOf('h')] });
    const r2 = await runIndexJob({ inventory: newInventory, store, pageFetcher: secondFetcher, mode: 'incremental', now: NOW });
    assert.equal(r2.counters.updated, 0);
    assert.equal(r2.counters.unchanged, 1, 'd refetched; content identical to stored record');
    assert.equal(r2.counters.kept, 3, 'f, g and h verified reachable -> kept');
    assert.equal(r2.counters.added, 0);
    assert.equal(r2.counters.removed, 0);
    assert.equal(r2.counters.failed, 0);
    assert.equal((await store.loadMap()).size, 10, 'no duplicates after repeated runs');
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('interrupted job resumes from checkpoint without refetching completed pages', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-job-'));
  try {
    const store = new RecordStore(tmp);
    const checkpointPath = path.join(tmp, 'checkpoint.json');
    const entries = ['a', 'b', 'c', 'd', 'e'].map((s) => makeEntry({ source_id: s, url: `https://dmdwarrior.com/${s}/`, lastmod: L1 }));
    const inventory = makeInventory(entries);
    const pages = Object.fromEntries(entries.map((e) => [e.url, okPage(`Page ${e.source_id}`, `Body ${e.source_id}.`)]));
    const fetcher = makeFetcher(pages);
    const controller = new AbortController();
    const abortingFetcher = async (url) => {
      const r = await fetcher(url);
      if (fetcher.calls.length >= 2) controller.abort();
      return r;
    };

    const r1 = await runIndexJob({ inventory, store, pageFetcher: abortingFetcher, signal: controller.signal, checkpointPath, now: NOW, concurrency: 1 });
    assert.equal(r1.interrupted, true);
    assert.equal(r1.completed, false);
    assert.equal(r1.processed, 2);
    assert.equal(fetcher.calls.length, 2);
    assert.equal((await store.loadMap()).size, 2);
    const cp1 = JSON.parse(await readFile(checkpointPath, 'utf8'));
    assert.equal(cp1.completed, false);
    assert.equal(cp1.interrupted, true);
    assert.equal(cp1.processed, 2);

    const r2 = await runIndexJob({ inventory, store, pageFetcher: fetcher, checkpointPath, now: NOW, concurrency: 1 });
    assert.equal(r2.interrupted, false);
    assert.equal(r2.completed, true);
    assert.equal(r2.processed, 3);
    assert.equal(r2.counters.added, 3);
    assert.equal(fetcher.calls.length, 5, 'completed pages were not fetched again');
    assert.equal((await store.loadMap()).size, 5);
    const cp2 = JSON.parse(await readFile(checkpointPath, 'utf8'));
    assert.equal(cp2.completed, true);
    assert.equal(cp2.processed, 3);
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('limit batches work without losing or duplicating pages', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-job-'));
  try {
    const store = new RecordStore(tmp);
    const entries = ['a', 'b', 'c', 'd', 'e'].map((s) => makeEntry({ source_id: s, url: `https://dmdwarrior.com/${s}/`, lastmod: L1 }));
    const inventory = makeInventory(entries);
    const pages = Object.fromEntries(entries.map((e) => [e.url, okPage(`Page ${e.source_id}`, `Body ${e.source_id}.`)]));
    const fetcher = makeFetcher(pages);

    const r1 = await runIndexJob({ inventory, store, pageFetcher: fetcher, limit: 2, now: NOW });
    assert.equal(r1.processed, 2);
    assert.equal(r1.deferred, 3);
    const r2 = await runIndexJob({ inventory, store, pageFetcher: fetcher, limit: 2, now: NOW });
    assert.equal(r2.processed, 2);
    assert.equal(r2.deferred, 1);
    const r3 = await runIndexJob({ inventory, store, pageFetcher: fetcher, limit: 5, now: NOW });
    assert.equal(r3.processed, 1);
    assert.equal(r3.deferred, 0);
    const r4 = await runIndexJob({ inventory, store, pageFetcher: fetcher, limit: 5, now: NOW });
    assert.equal(r4.processed, 0);
    assert.equal(r4.planned.skip, 5);
    assert.equal(fetcher.calls.length, 5);
    assert.equal((await store.loadMap()).size, 5);
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('plan: trailing slash URL differences do not trigger refetch; removed pages get verify_removed', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'dmdw-job-'));
  try {
    const store = new RecordStore(tmp);
    const entry = makeEntry({ source_id: 'a', url: 'https://dmdwarrior.com/a/', lastmod: L1 });
    const pages = { [entry.url]: okPage('Page a', 'Body a.') };
    await runIndexJob({ inventory: makeInventory([entry]), store, pageFetcher: makeFetcher(pages), now: NOW });
    const records = await store.loadMap();

    const noSlash = planIndexJob({ inventory: makeInventory([{ ...entry, url: 'https://dmdwarrior.com/a', lastmod: L1 }]), records, mode: 'incremental', now: NOW() });
    assert.equal(noSlash.summary.skip, 1);
    assert.equal(noSlash.executed.length, 0);

    const removed = planIndexJob({ inventory: makeInventory([]), records, mode: 'incremental', now: NOW() });
    assert.equal(removed.summary.verify_removed, 1);
    assert.equal(removed.executed[0].action, 'verify_removed');
    assert.equal(removed.executed[0].record.document_id, 'article:en:a');
  } finally {
    await rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
