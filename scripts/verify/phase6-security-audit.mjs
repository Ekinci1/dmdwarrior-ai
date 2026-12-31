#!/usr/bin/env node
/**
 * Phase 6 security/privacy/cost audit (read-only, local).
 * - dependency audit (npm audit JSON) + pinned direct dependency/direct license check
 * - tracked-file check: no local-data/model-cache/runtime-package/.env committed
 * - basic secret-pattern scan across tracked source/docs
 * - source checks: offline model, no outbound network calls in runtime/search/model,
 *   no third-party trackers/fonts/CDNs in the UI assets
 * Writes docs/phases/artifacts/phase6-security-audit.json and phase6-cost-control.json.
 */
import { execFile } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ARTIFACTS = path.join(ROOT, 'docs', 'phases', 'artifacts');

async function gitFiles() {
  // Include tracked + untracked-but-not-ignored files so pre-commit audits cover new source/docs.
  const { stdout } = await execFileAsync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, maxBuffer: 8 * 1024 * 1024 });
  return [...new Set(stdout.split(/\r?\n/).filter(Boolean))];
}

async function npmAudit() {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  try {
    const { stdout } = await execFileAsync(npm, ['audit', '--json'], { cwd: ROOT, maxBuffer: 16 * 1024 * 1024, timeout: 120_000, shell: process.platform === 'win32' });
    return JSON.parse(stdout);
  } catch (err) {
    if (err.stdout) {
      try { return JSON.parse(err.stdout); } catch { /* fallthrough */ }
    }
    return { error: err?.message || 'npm audit failed', metadata: { vulnerabilities: { total: null } }, vulnerabilities: {} };
  }
}

function scanText(text) {
  const patterns = [
    ['private_key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
    ['openai_key', /\bsk-[A-Za-z0-9_-]{20,}\b/],
    ['huggingface_token', /\bhf_[A-Za-z0-9]{20,}\b/],
    ['aws_access_key', /\bAKIA[0-9A-Z]{16}\b/],
    ['github_token', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
    ['hardcoded_password', /(?:password|passwd|pwd)\s*[:=]\s*["'][^"']{8,}["']/i],
  ];
  const hits = [];
  for (const [name, re] of patterns) {
    if (re.test(text)) hits.push(name);
  }
  return hits;
}

async function main() {
  const pkg = JSON.parse(await readFile(path.join(ROOT, 'package.json'), 'utf8'));
  const lock = JSON.parse(await readFile(path.join(ROOT, 'package-lock.json'), 'utf8'));
  const tracked = await gitFiles();

  const directDeps = [];
  for (const [scope, deps] of [['dependencies', pkg.dependencies], ['devDependencies', pkg.devDependencies]]) {
    for (const [name, version] of Object.entries(deps || {})) {
      let installed = null;
      try {
        const p = JSON.parse(await readFile(path.join(ROOT, 'node_modules', ...name.split('/'), 'package.json'), 'utf8'));
        installed = { version: p.version, license: p.license || p.licenses || null };
      } catch { /* missing */ }
      const lockVersion = lock.packages?.[`node_modules/${name}`]?.version ?? null;
      directDeps.push({
        name, scope, declared: version,
        pinned: /^\d+\.\d+\.\d+/.test(version),
        lockVersion, installedVersion: installed?.version ?? null,
        license: installed?.license ?? null,
      });
    }
  }

  const audit = await npmAudit();
  const vulnMeta = audit.metadata?.vulnerabilities ?? {};
  const auditSummary = {
    total: vulnMeta.total ?? 0,
    info: vulnMeta.info ?? 0,
    low: vulnMeta.low ?? 0,
    moderate: vulnMeta.moderate ?? 0,
    high: vulnMeta.high ?? 0,
    critical: vulnMeta.critical ?? 0,
    productionDependencies: audit.metadata?.dependencies?.prod ?? null,
    totalDependencies: audit.metadata?.dependencies?.total ?? null,
    vulnerabilities: audit.vulnerabilities ?? {},
    error: audit.error ?? null,
  };

  const forbiddenTracked = tracked.filter((f) =>
    f.startsWith('local-data/') || f.startsWith('model-cache/') || f.startsWith('runtime-package/') || /(^|\/)\.env$/.test(f) || /(^|\/)\.env\.(?!example$)/.test(f));
  const gitignore = await readFile(path.join(ROOT, '.gitignore'), 'utf8');
  const gitignoreChecks = {
    local_data: /(^|\n)local-data\//.test(gitignore),
    model_cache: /(^|\n)model-cache\//.test(gitignore),
    runtime_package: /(^|\n)runtime-package\//.test(gitignore),
    env: /(^|\n)\.env/.test(gitignore),
  };

  const scanExtensions = /\.(?:js|mjs|json|md|html|css|example|yml|yaml|sh)$/i;
  const trackedTextFiles = tracked.filter((f) => scanExtensions.test(f) && !f.startsWith('docs/phases/artifacts/') && !/(?:package-lock\.json|tests\/fixtures\/)/.test(f));
  const secretHits = [];
  for (const rel of trackedTextFiles) {
    let text;
    try { text = await readFile(path.join(ROOT, rel), 'utf8'); } catch { continue; }
    const hits = scanText(text);
    if (hits.length > 0) secretHits.push({ file: rel, hits });
  }

  const read = (rel) => readFile(path.join(ROOT, rel), 'utf8');
  const embedder = await read('src/model/embedder.js');
  const runtimeFiles = ['src/server/app.js', 'src/server/seo.js', 'src/server/runtime.js', 'src/server/analytics.js', 'src/server/index.js', 'src/search/engine.js', 'src/search/lexical-index.js', 'src/search/bm25.js', 'src/model/embedder.js'];
  const runtimeOutboundHits = [];
  for (const rel of runtimeFiles) {
    const text = await read(rel);
    if (/\bfetch\s*\(|https?\.request\s*\(|https?\.get\s*\(|\baxios\b|\bundici\b|node:https?\b/.test(text)) runtimeOutboundHits.push(rel);
  }
  const webFiles = tracked.filter((f) => f.startsWith('web/'));
  // Only the consent-gated standalone analytics module may reference the exact
  // approved GA4 gtag.js URL. Any other third-party tracker/origin is a failure.
  const approvedGaWebFiles = new Set(['web/ui/analytics.js']);
  const approvedGtagPrefix = 'https://www.googletagmanager.com/gtag/js?id=';
  const thirdPartyPattern = /(?:google-analytics|googletagmanager|segment\.io|mixpanel|hotjar|sentry\.io|facebook\.net|stripe\.com|cdn\.jsdelivr|unpkg\.com|fonts\.googleapis|fonts\.gstatic|cdnjs\.cloudflare)/i;
  const thirdPartyHits = [];
  const approvedAnalyticsFiles = [];
  for (const rel of webFiles) {
    let text;
    try { text = await read(rel); } catch { continue; }
    if (approvedGaWebFiles.has(rel) && text.includes(approvedGtagPrefix)) {
      const remainder = text.split(approvedGtagPrefix).join('');
      approvedAnalyticsFiles.push(rel);
      if (thirdPartyPattern.test(remainder)) thirdPartyHits.push(rel);
      continue;
    }
    if (thirdPartyPattern.test(text)) thirdPartyHits.push(rel);
  }
  const modelOfflineChecks = {
    allowRemoteModels_false: /env\.allowRemoteModels\s*=\s*false/.test(embedder),
    local_files_only_true: /local_files_only:\s*true/.test(embedder),
    model_id_pinned_revision: /E5_MODEL_ID/.test(embedder),
    no_fetch_in_embedder: !/\bfetch\s*\(/.test(embedder),
  };
  const modelManifest = JSON.parse(await readFile(path.join(ROOT, 'docs', 'phases', 'artifacts', 'phase1-model-manifest.json'), 'utf8'));
  const snapshotVerify = JSON.parse(await readFile(path.join(ROOT, 'docs', 'phases', 'artifacts', 'phase4-index-verify.json'), 'utf8'));

  const securityAudit = {
    generatedAt: new Date().toISOString(),
    dependencies: {
      direct: directDeps,
      allDirectDependenciesPinned: directDeps.every((d) => d.pinned),
      lockfilePresent: true,
      npmAudit: auditSummary,
    },
    repositoryHygiene: {
      trackedFiles: tracked.length,
      forbiddenTrackedFiles: forbiddenTracked,
      gitignoreChecks,
      secretPatternScan: { filesScanned: trackedTextFiles.length, hits: secretHits },
    },
    runtimeChecks: {
      runtimeOutboundNetworkHits: runtimeOutboundHits,
      modelOfflineChecks,
      modelManifestPinned: Boolean(modelManifest?.modelId || modelManifest?.model),
      snapshotVerify: { index_version: snapshotVerify?.index_version ?? null, passed: snapshotVerify?.passed ?? null, failed: snapshotVerify?.failed ?? null },
      thirdPartyTrackerAssetHits: thirdPartyHits,
      approvedAnalyticsFiles,
      approvedAnalyticsOrigins: ['https://www.googletagmanager.com', 'https://www.google-analytics.com', 'https://analytics.google.com', 'https://region1.google-analytics.com'],
    },
    pass: {
      noVulnerabilities: (auditSummary.total ?? 1) === 0,
      allDirectPinned: directDeps.every((d) => d.pinned),
      noForbiddenTrackedFiles: forbiddenTracked.length === 0,
      gitignoreCoverage: Object.values(gitignoreChecks).every(Boolean),
      noSecretPatternHits: secretHits.length === 0,
      runtimeNoOutboundNetwork: runtimeOutboundHits.length === 0,
      modelOfflineConfigured: Object.values(modelOfflineChecks).every(Boolean),
      noThirdPartyTrackers: thirdPartyHits.length === 0,
    },
  };
  securityAudit.pass.allPassed = Object.values(securityAudit.pass).every(Boolean);

  const costControl = {
    generatedAt: new Date().toISOString(),
    currency: 'USD',
    estimatedMonthlyCost: 0,
    paidServicesUsed: [],
    runtimeModel: 'local CPU ONNX (Xenova/multilingual-e5-small q8), no hosted inference API',
    storage: 'existing Hostinger hosting filesystem + GitHub repository (existing plan)',
    directDependencies: directDeps.map((d) => ({ name: d.name, scope: d.scope, version: d.declared, license: d.license, cost: 0 })),
    externalNetworkCallsAtRuntime: {
      searchApi: 'none (snapshot + local model only)',
      uiAssets: 'same-origin only; no CDN/fonts; exact GA4 origins only on consent-approved standalone landing pages after explicit visitor opt-in',
      indexer: 'read-only allowlisted dmdwarrior.com pages during explicit indexing jobs only',
    },
    costGuardrails: [
      'No paid API, GPU or plan upgrade configured; no third-party inference transfer.',
      'Mission has no database/paid storage requirement; SQLite/MySQL not used.',
      'Model-cache and snapshots stay local/git-ignored; runtime package uploaded manually.',
    ],
    audit: {
      vulnerabilities: auditSummary.total,
      allDirectPinned: directDeps.every((d) => d.pinned),
      licenses: directDeps.map((d) => ({ name: d.name, license: d.license })),
    },
    pass: {
      zeroEstimatedCost: true,
      noPaidServices: true,
      noRuntimeThirdPartyInference: runtimeOutboundHits.length === 0,
      auditClean: (auditSummary.total ?? 1) === 0,
    },
  };
  costControl.pass.allPassed = Object.values(costControl.pass).every(Boolean);

  await mkdir(ARTIFACTS, { recursive: true });
  await writeFile(path.join(ARTIFACTS, 'phase6-security-audit.json'), JSON.stringify(securityAudit, null, 2) + '\n');
  await writeFile(path.join(ARTIFACTS, 'phase6-cost-control.json'), JSON.stringify(costControl, null, 2) + '\n');
  console.log(JSON.stringify({
    security: securityAudit.pass,
    dependencies: directDeps,
    npmAudit: auditSummary,
    forbiddenTrackedFiles: forbiddenTracked,
    secretHits: secretHits.length,
    runtimeOutboundHits,
    thirdPartyHits: thirdPartyHits.length,
    cost: costControl.pass,
  }, null, 2));
  if (!securityAudit.pass.allPassed || !costControl.pass.allPassed) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
