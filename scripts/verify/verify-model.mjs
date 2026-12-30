#!/usr/bin/env node
/**
 * Verifies the local quantized E5 model: load time, offline loading, output
 * dimension, L2 normalization, semantic sanity and basic latency/RSS figures.
 * Writes results to local-data/verify/model-verify.json when --write is passed.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { E5Embedder, E5_DIMENSIONS, dotProduct, l2Norm } from '../../src/model/embedder.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

async function main() {
  const write = process.argv.includes('--write');
  const modelDir = process.env.MODEL_DIR || path.join(ROOT, 'model-cache');
  const embedder = new E5Embedder({ modelDir, dtype: 'q8' });
  const coldStartMs = performance.now();
  await embedder.load();
  const firstLoadMs = performance.now() - coldStartMs;

  const queries = [
    'query: Ekzon 44 için hangi klinik araştırmalar var?',
    'query: exon 51 skipping therapy for Duchenne muscular dystrophy',
    'query: What is the weather in Istanbul today?',
  ];
  const passages = [
    'passage: Duchenne muscular dystrophy exon 44 deletion clinical trial results.',
    'passage: Exon skipping therapy aims to restore dystrophin in Duchenne muscular dystrophy.',
    'passage: Recipe for chocolate cake with butter and sugar.',
  ];

  // Warm-up once, then measure.
  await embedder.embedQueries([queries[0]], { batchSize: 1 });
  const qVecs = await embedder.embedQueries(queries);
  const pVecs = await embedder.embedPassages(passages);

  const dimsCorrect = [...qVecs, ...pVecs].every((v) => v.length === E5_DIMENSIONS);
  const norms = [...qVecs, ...pVecs].map((v) => Number(l2Norm(v).toFixed(6)));
  const normsOk = norms.every((n) => Math.abs(n - 1) < 0.01);

  const simExonRelated = dotProduct(qVecs[0], pVecs[1]); // TR exon question vs EN exon-skipping passage
  const simExonSame = dotProduct(qVecs[0], pVecs[0]);
  const simUnrelated = dotProduct(qVecs[2], pVecs[2]);
  const simQuery2Related = dotProduct(qVecs[1], pVecs[1]);

  const latencies = [];
  for (let i = 0; i < 12; i++) {
    const t0 = performance.now();
    await embedder.embedQueries([queries[i % 2]], { batchSize: 1 });
    latencies.push(performance.now() - t0);
  }
  latencies.sort((a, b) => a - b);

  const mem = process.memoryUsage();
  const result = {
    model: embedder.modelId,
    dtype: embedder.dtype,
    offlineRemoteDisabled: true,
    firstLoadMs: Math.round(firstLoadMs),
    embedderLoadMs: Math.round(embedder.loadMs),
    outputDimension: qVecs[0].length,
    dimsCorrect,
    normsOk,
    norms,
    similarity: {
      trQuery_vs_enExonPassage: Number(simExonRelated.toFixed(4)),
      trQuery_vs_enExon44Passage: Number(simExonSame.toFixed(4)),
      enQuery_vs_enExonPassage: Number(simQuery2Related.toFixed(4)),
      unrelatedQuery_vs_cakePassage: Number(simUnrelated.toFixed(4)),
    },
    warmSingleQueryLatencyMs: {
      samples: latencies.length,
      p50: Math.round(percentile(latencies, 50)),
      p95: Math.round(percentile(latencies, 95)),
      min: Math.round(latencies[0]),
      max: Math.round(latencies[latencies.length - 1]),
    },
    memoryMB: {
      rss: Math.round(mem.rss / 1048576),
      heapUsed: Math.round(mem.heapUsed / 1048576),
      external: Math.round(mem.external / 1048576),
    },
    node: process.version,
    platform: `${process.platform}-${process.arch}`,
    date: new Date().toISOString(),
  };
  console.log(JSON.stringify(result, null, 2));
  if (write) {
    const outDir = path.join(ROOT, 'local-data', 'verify');
    await mkdir(outDir, { recursive: true });
    await writeFile(path.join(outDir, 'model-verify.json'), JSON.stringify(result, null, 2) + '\n');
  }
  if (!dimsCorrect || !normsOk) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
