import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AVATAR_ASSET_PATH,
  AVATAR_BASE_CLASS,
  AVATAR_FALLBACK_PATH,
  AVATAR_STATES,
  avatarClassString,
  avatarMotionKind,
  avatarStateForErrorCode,
  avatarStateForReplyKind,
  avatarTransitionOnAnimationEnd,
  normalizeAvatarState,
  settledAvatarState,
} from '../../web/ui/avatar-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('Mini Warrior AI web asset is a 512x512 transparent PNG smaller than the preserved original', async () => {
  const webPath = path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-512.png');
  const originalPath = path.join(ROOT, 'docs', 'phases', 'artifacts', 'mini-warrior-ai-original.png');
  const web = await readFile(webPath);
  const original = await readFile(originalPath);
  assert.equal(web.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'valid PNG signature');
  assert.equal(web.readUInt32BE(16), 512);
  assert.equal(web.readUInt32BE(20), 512);
  assert.equal(web[24], 8, '8-bit depth');
  assert.equal(web[25], 6, 'RGBA color type keeps transparency');
  assert.equal(original.readUInt32BE(16), 1254);
  assert.equal(original.readUInt32BE(20), 1254);
  assert.equal(createHash('sha256').update(original).digest('hex'), '3a08004a36ff6ad849730a99a31cc6168504fd9c08db487d8d3e587ec55717ae');
  assert.ok(web.length < original.length, 'web asset is optimized');
  assert.ok(web.length <= 350 * 1024, `web asset stays lightweight (${web.length} bytes)`);
  const webStat = await stat(webPath);
  assert.ok(webStat.size > 0);
  assert.equal(AVATAR_ASSET_PATH, '/ui/brand/mini-warrior-ai-512.png');
  assert.equal(AVATAR_FALLBACK_PATH, '/ui/brand/assistant-64.png');
});

test('avatar state helpers cover all real states and transitions without synthetic stages', () => {
  assert.deepEqual([...AVATAR_STATES], ['idle', 'processing', 'ready', 'no-results', 'initializing', 'error', 'disabled']);
  assert.equal(normalizeAvatarState('anything'), 'idle');
  assert.equal(normalizeAvatarState('ready'), 'ready');
  assert.equal(avatarStateForReplyKind('ok'), 'ready');
  assert.equal(avatarStateForReplyKind('no_results'), 'no-results');
  assert.equal(avatarStateForErrorCode('service_disabled'), 'disabled');
  assert.equal(avatarStateForErrorCode('service_initializing'), 'error');
  assert.equal(avatarStateForErrorCode('server'), 'error');

  for (const state of ['ready', 'processing', 'initializing']) {
    assert.equal(settledAvatarState(state), 'idle', state);
  }
  assert.equal(settledAvatarState('no-results'), 'no-results');
  assert.equal(settledAvatarState('error'), 'error');
  assert.equal(settledAvatarState('disabled'), 'disabled');

  assert.deepEqual(avatarTransitionOnAnimationEnd('ready'), { state: 'idle', active: true });
  assert.deepEqual(avatarTransitionOnAnimationEnd('no-results'), { state: 'no-results', active: false });
  assert.equal(avatarTransitionOnAnimationEnd('processing'), null);
  assert.equal(avatarTransitionOnAnimationEnd('initializing'), null);
  assert.equal(avatarTransitionOnAnimationEnd('ready', { active: false }), null);

  assert.equal(avatarMotionKind('idle'), 'loop');
  assert.equal(avatarMotionKind('processing'), 'loop');
  assert.equal(avatarMotionKind('initializing'), 'loop');
  assert.equal(avatarMotionKind('ready'), 'once');
  assert.equal(avatarMotionKind('no-results'), 'once');
  assert.equal(avatarMotionKind('error'), 'none');
  assert.equal(avatarMotionKind('disabled'), 'none');
});

test('avatar classes distinguish active, static, fallback and always-static error/disabled states', () => {
  const active = avatarClassString('processing', { active: true });
  assert.ok(active.includes(AVATAR_BASE_CLASS));
  assert.ok(active.includes('ddw-mini-avatar--processing'));
  assert.ok(active.includes('ddw-mini-avatar--active'));
  assert.equal(active.includes('ddw-mini-avatar--static'), false);

  const staticIdle = avatarClassString('idle', { active: false });
  assert.ok(staticIdle.includes('ddw-mini-avatar--static'));
  assert.equal(staticIdle.includes('ddw-mini-avatar--active'), false);

  const errorActive = avatarClassString('error', { active: true });
  assert.ok(errorActive.includes('ddw-mini-avatar--static'), 'error is always static');
  assert.equal(errorActive.includes('ddw-mini-avatar--active'), false);

  const disabledActive = avatarClassString('disabled', { active: true });
  assert.ok(disabledActive.includes('ddw-mini-avatar--static'), 'disabled is always static');

  const fallback = avatarClassString('ready', { active: true, fallback: true });
  assert.ok(fallback.includes('ddw-mini-avatar--fallback'));
  assert.ok(fallback.includes('ddw-mini-avatar--ready'));
});

test('avatar CSS keeps ddw scoping, fixed sizes, contain-fit and reduced-motion static mode', async () => {
  const css = await readFile(path.join(ROOT, 'web', 'ui', 'app.css'), 'utf8');
  assert.match(css, /\.ddw-mini-avatar\s*\{/);
  assert.match(css, /--ddw-avatar-size:\s*44px/);
  assert.match(css, /--ddw-avatar-size:\s*40px/);
  assert.match(css, /--ddw-avatar-size:\s*36px/);
  assert.match(css, /\.ddw-mini-avatar__image\s*\{[\s\S]*object-fit:\s*contain/);
  assert.match(css, /@keyframes ddw-avatar-idle/);
  assert.match(css, /@keyframes ddw-avatar-think/);
  assert.match(css, /@keyframes ddw-avatar-ready/);
  assert.match(css, /@keyframes ddw-avatar-no-results/);
  assert.match(css, /@keyframes ddw-avatar-init-glow/);
  assert.match(css, /\.ddw-mini-avatar--static,\s*\.ddw-mini-avatar--static \*\s*\{\s*animation:\s*none\s*!important/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*\.ddw-mini-avatar,[\s\S]*animation:\s*none\s*!important/);
  assert.doesNotMatch(css, /\.mini-warrior-avatar\s*\{/, 'avatar styles stay scoped with ddw prefix');
  assert.doesNotMatch(css, /@import|fonts\.googleapis|cdn\./i);
});

test('UI source uses the Mini Warrior asset only for assistant avatars and has no timers or raw HTML', async () => {
  const source = await readFile(path.join(ROOT, 'web', 'ui', 'ui-app.js'), 'utf8');
  const avatar = await import('../../web/ui/avatar-core.js');
  assert.equal(avatar.AVATAR_ASSET_PATH, '/ui/brand/mini-warrior-ai-512.png');
  assert.match(source, /from '\.\/avatar-core\.js'/);
  assert.match(source, /AVATAR_ASSET_PATH/);
  assert.match(source, /AVATAR_FALLBACK_PATH/);
  assert.match(source, /createAvatar\(docRef\)/);
  assert.match(source, /data-avatar', 'mini-warrior-ai'/);
  assert.match(source, /activateAvatar\(avatar, avatarStateForReplyKind\(reply\.kind\)\)/);
  assert.match(source, /activateAvatar\(avatar, 'processing'\)/);
  assert.match(source, /avatarStateForErrorCode\(payload\?\.error\)/);
  assert.doesNotMatch(source, /setInterval\s*\(/, 'no extra interval timers');
  assert.doesNotMatch(source, /innerHTML\s*=|insertAdjacentHTML/, 'DOM APIs/textContent only');
  assert.doesNotMatch(source, /\/ui\/brand\/favicon-32\.png/, 'conversation avatar must not reuse favicon directly');
  const createAvatarStart = source.indexOf('function createAvatar');
  const createAvatarEnd = source.indexOf('function appendUserMessage', createAvatarStart);
  const createAvatarBody = source.slice(createAvatarStart, createAvatarEnd);
  assert.match(createAvatarBody, /AVATAR_ASSET_PATH/);
  assert.match(createAvatarBody, /AVATAR_FALLBACK_PATH/);
  assert.match(createAvatarBody, /addEventListener\('error'/);
  assert.doesNotMatch(createAvatarBody, /assistant-64\.png/, 'fallback path comes from avatar-core');
});
