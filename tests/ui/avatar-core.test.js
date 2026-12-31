import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import {
  AVATAR_ASSET_PATH,
  AVATAR_BASE_CLASS,
  AVATAR_EYES_SPRITE_PATH,
  AVATAR_EYEBROWS_SPRITE_PATH,
  AVATAR_FALLBACK_PATH,
  AVATAR_MOUTH_SPRITE_PATH,
  AVATAR_STATES,
  HERO_AVATAR_BASE_CLASS,
  avatarClassString,
  avatarMotionKind,
  avatarStateForErrorCode,
  avatarStateForReplyKind,
  avatarTransitionOnAnimationEnd,
  heroAvatarClassString,
  normalizeAvatarState,
  settledAvatarState,
} from '../../web/ui/avatar-core.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EYES = [{ cx: 189, cy: 217 }, { cx: 321.5, cy: 217 }];
const RX = 43;
const RY = 47;

function decodePngRgba(buf) {
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'valid PNG signature');
  let pos = 8;
  let width = 0; let height = 0; let bitDepth = 0; let colorType = 0; let interlace = 0;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      bitDepth = data[8]; colorType = data[9]; interlace = data[12];
    } else if (type === 'IDAT') idat.push(data);
  }
  assert.equal(bitDepth, 8);
  assert.equal(colorType, 6);
  assert.equal(interlace, 0);
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = 4;
  const stride = width * bpp;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[y * stride + x - bpp] : 0;
      const b = y > 0 ? out[(y - 1) * stride + x] : 0;
      const c = (x >= bpp && y > 0) ? out[(y - 1) * stride + x - bpp] : 0;
      let v = row[x];
      if (filter === 1) v = (v + a) & 255;
      else if (filter === 2) v = (v + b) & 255;
      else if (filter === 3) v = (v + Math.floor((a + b) / 2)) & 255;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      } else assert.equal(filter, 0, `unsupported PNG filter ${filter}`);
      out[y * stride + x] = v;
    }
  }
  return { width, height, data: out };
}

function alphaAt(png, frame, x, y) {
  return png.data[(y * png.width + frame * 512 + x) * 4 + 3];
}
function inEyeRegion(x, y, margin = 0) {
  return EYES.some((eye) => {
    const dx = (x - eye.cx) / (RX + margin);
    const dy = (y - eye.cy) / (RY + margin);
    return dx * dx + dy * dy <= 1;
  });
}

test('Mini Warrior AI base art is unchanged; face sprites are lightweight multi-frame RGBA strips', async () => {
  const webPath = path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-512.png');
  const originalPath = path.join(ROOT, 'docs', 'phases', 'artifacts', 'mini-warrior-ai-original.png');
  const eyesPath = path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-eyes-sprite.png');
  const browsPath = path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-eyebrows-sprite.png');
  const mouthPath = path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-mouth-sprite.png');
  const web = await readFile(webPath);
  const original = await readFile(originalPath);
  const eyes = await readFile(eyesPath);
  const brows = await readFile(browsPath);
  const mouth = await readFile(mouthPath);
  assert.equal(web.readUInt32BE(16), 512);
  assert.equal(web.readUInt32BE(20), 512);
  assert.equal(web[24], 8);
  assert.equal(web[25], 6);
  assert.equal(createHash('sha256').update(web).digest('hex'), '786dc15befb6f8e372c7a6c60b12c84c1453ec5561b6419baea0e993b519379d', 'base art preserved');
  assert.equal(original.readUInt32BE(16), 1254);
  assert.equal(original.readUInt32BE(20), 1254);
  assert.equal(createHash('sha256').update(original).digest('hex'), '3a08004a36ff6ad849730a99a31cc6168504fd9c08db487d8d3e587ec55717ae');
  assert.ok(web.length < original.length, 'web asset is optimized');
  assert.ok(web.length <= 350 * 1024, `web asset stays lightweight (${web.length} bytes)`);

  assert.equal(eyes.readUInt32BE(16), 3072, 'six 512px eye frames');
  assert.equal(eyes.readUInt32BE(20), 512);
  assert.equal(eyes[25], 6);
  assert.ok(eyes.length <= 80 * 1024, `eye sprite stays lightweight (${eyes.length} bytes)`);
  assert.equal(createHash('sha256').update(eyes).digest('hex'), '25697f7d6f6f80fc0ddaac4ce90588a93a4253c8e333e9f34d84adc8a41fa60e');

  assert.equal(brows.readUInt32BE(16), 1536, 'three 512px eyebrow frames');
  assert.equal(brows.readUInt32BE(20), 512);
  assert.equal(brows[25], 6);
  assert.ok(brows.length <= 40 * 1024, `eyebrow sprite stays lightweight (${brows.length} bytes)`);
  assert.equal(createHash('sha256').update(brows).digest('hex'), '06501ec02437f5770e888865fd155a8f154eed4b3386c009fc0eb6cf74242269');

  assert.equal(mouth.readUInt32BE(16), 1536, 'three 512px mouth frames');
  assert.equal(mouth.readUInt32BE(20), 512);
  assert.equal(mouth[25], 6);
  assert.ok(mouth.length <= 40 * 1024, `mouth sprite stays lightweight (${mouth.length} bytes)`);
  assert.equal(createHash('sha256').update(mouth).digest('hex'), '76dc1c1aa6fabe0a3a3229c526f1c2bec98c04c60c72bd81c034a286bd725579');

  assert.equal(AVATAR_ASSET_PATH, '/ui/brand/mini-warrior-ai-512.png');
  assert.equal(AVATAR_EYES_SPRITE_PATH, '/ui/brand/mini-warrior-ai-eyes-sprite.png');
  assert.equal(AVATAR_EYEBROWS_SPRITE_PATH, '/ui/brand/mini-warrior-ai-eyebrows-sprite.png');
  assert.equal(AVATAR_MOUTH_SPRITE_PATH, '/ui/brand/mini-warrior-ai-mouth-sprite.png');
  assert.equal(AVATAR_FALLBACK_PATH, '/ui/brand/assistant-64.png');
  const webStat = await stat(webPath);
  assert.ok(webStat.size > 0);
});

test('eye sprite frame 0 is transparent and frames 1-5 only touch the eye socket regions', async () => {
  const png = decodePngRgba(await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-eyes-sprite.png')));
  assert.equal(png.width, 3072);
  assert.equal(png.height, 512);
  const counts = [0, 0, 0, 0, 0, 0];
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) {
      assert.equal(alphaAt(png, 0, x, y), 0, 'open frame is fully transparent so the base art is untouched');
      for (let frame = 1; frame <= 5; frame++) {
        const alpha = alphaAt(png, frame, x, y);
        if (alpha > 0) {
          counts[frame]++;
          assert.ok(inEyeRegion(x, y, 1.5), `eye frame ${frame} alpha only inside eye socket at ${x},${y}`);
        }
        if (!inEyeRegion(x, y, 1.5)) assert.equal(alpha, 0, `eye frame ${frame} leaves non-eye pixels untouched at ${x},${y}`);
      }
    }
  }
  for (let frame = 1; frame <= 5; frame++) assert.ok(counts[frame] > 3000, `eye frame ${frame} has visible content (${counts[frame]})`);
});

test('eyebrow and mouth sprites keep all alpha inside their face regions and preserve base pixels elsewhere', async () => {
  const brows = decodePngRgba(await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-eyebrows-sprite.png')));
  assert.equal(brows.width, 1536); assert.equal(brows.height, 512);
  const browCounts = [0, 0, 0];
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) {
      const insideBrowField = x >= 145 && x <= 365 && y >= 135 && y <= 185;
      for (let frame = 0; frame < 3; frame++) {
        const alpha = alphaAt(brows, frame, x, y);
        if (alpha > 0) {
          browCounts[frame]++;
          assert.ok(insideBrowField, `eyebrow frame ${frame} alpha only around brows at ${x},${y}`);
        }
        if (!insideBrowField) assert.equal(alpha, 0, `eyebrow frame ${frame} leaves other pixels untouched at ${x},${y}`);
      }
    }
  }
  assert.ok(browCounts[0] > 1000 && browCounts[1] > 1000 && browCounts[2] > 700, JSON.stringify(browCounts));

  const mouth = decodePngRgba(await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-mouth-sprite.png')));
  assert.equal(mouth.width, 1536); assert.equal(mouth.height, 512);
  const mouthCounts = [0, 0, 0];
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) {
      const insideMouthField = x >= 218 && x <= 294 && y >= 228 && y <= 278;
      for (let frame = 0; frame < 3; frame++) {
        const alpha = alphaAt(mouth, frame, x, y);
        if (alpha > 0) {
          mouthCounts[frame]++;
          assert.ok(insideMouthField, `mouth frame ${frame} alpha only around mouth at ${x},${y}`);
        }
        if (!insideMouthField) assert.equal(alpha, 0, `mouth frame ${frame} leaves other pixels untouched at ${x},${y}`);
      }
    }
  }
  assert.ok(mouthCounts[0] > 500 && mouthCounts[1] > 500 && mouthCounts[2] > 500, JSON.stringify(mouthCounts));
});

test('avatar state helpers cover all states; active/calm/static classes and transitions match v3 behavior', () => {
  assert.deepEqual([...AVATAR_STATES], ['idle', 'processing', 'ready', 'no-results', 'initializing', 'error', 'disabled']);
  assert.equal(normalizeAvatarState('anything'), 'idle');
  assert.equal(avatarStateForReplyKind('ok'), 'ready');
  assert.equal(avatarStateForReplyKind('no_results'), 'no-results');
  assert.equal(avatarStateForErrorCode('service_disabled'), 'disabled');
  assert.equal(avatarStateForErrorCode('server'), 'error');

  for (const state of ['ready', 'processing', 'initializing']) assert.equal(settledAvatarState(state), 'idle', state);
  assert.equal(settledAvatarState('no-results'), 'no-results');
  assert.equal(settledAvatarState('error'), 'error');
  assert.equal(settledAvatarState('disabled'), 'disabled');

  assert.deepEqual(avatarTransitionOnAnimationEnd('ready'), { state: 'idle', active: true });
  assert.equal(avatarTransitionOnAnimationEnd('no-results'), null, 'no-results keeps calm continuous motion');
  assert.equal(avatarTransitionOnAnimationEnd('processing'), null);
  assert.equal(avatarTransitionOnAnimationEnd('initializing'), null);
  assert.equal(avatarTransitionOnAnimationEnd('ready', { active: false }), null);

  assert.equal(avatarMotionKind('idle'), 'loop');
  assert.equal(avatarMotionKind('processing'), 'loop');
  assert.equal(avatarMotionKind('initializing'), 'loop');
  assert.equal(avatarMotionKind('no-results'), 'loop');
  assert.equal(avatarMotionKind('ready'), 'once');
  assert.equal(avatarMotionKind('error'), 'none');
  assert.equal(avatarMotionKind('disabled'), 'none');
});

test('avatar classes distinguish active, calm history, static error/disabled, fallback and hero fallback', () => {
  const active = avatarClassString('processing', { active: true });
  assert.ok(active.includes(AVATAR_BASE_CLASS));
  assert.ok(active.includes('ddw-mini-avatar--processing'));
  assert.ok(active.includes('ddw-mini-avatar--active'));
  assert.equal(active.includes('ddw-mini-avatar--static'), false);
  assert.equal(active.includes('ddw-mini-avatar--calm'), false);

  const calmIdle = avatarClassString('idle', { active: false });
  assert.ok(calmIdle.includes('ddw-mini-avatar--calm'), 'history avatars keep calm continuous motion');
  assert.equal(calmIdle.includes('ddw-mini-avatar--static'), false);
  assert.equal(calmIdle.includes('ddw-mini-avatar--active'), false);

  const calmNoResults = avatarClassString('no-results', { active: false });
  assert.ok(calmNoResults.includes('ddw-mini-avatar--calm'));

  const errorActive = avatarClassString('error', { active: true });
  assert.ok(errorActive.includes('ddw-mini-avatar--static'), 'error is always static');
  assert.equal(errorActive.includes('ddw-mini-avatar--active'), false);
  assert.equal(errorActive.includes('ddw-mini-avatar--calm'), false);

  const disabledActive = avatarClassString('disabled', { active: true });
  assert.ok(disabledActive.includes('ddw-mini-avatar--static'), 'disabled is always static');

  const fallback = avatarClassString('ready', { active: true, fallback: true });
  assert.ok(fallback.includes('ddw-mini-avatar--fallback'));
  assert.ok(fallback.includes('ddw-mini-avatar--ready'));
  assert.ok(fallback.includes('ddw-mini-avatar--active'));

  const hero = heroAvatarClassString();
  assert.ok(hero.includes(HERO_AVATAR_BASE_CLASS));
  assert.ok(hero.includes('ddw-hero-avatar--idle'));
  assert.ok(hero.includes('ddw-hero-avatar--active'));
  assert.equal(hero.includes('ddw-hero-avatar--fallback'), false);
  assert.ok(heroAvatarClassString({ fallback: true, unavailable: true }).includes('ddw-hero-avatar--fallback'));
  assert.ok(heroAvatarClassString({ fallback: true, unavailable: true }).includes('ddw-hero-avatar--unavailable'));
});

test('avatar CSS keeps ddw scoping, sizes, independent face layers, expressions, calm history, direct-character pause and reduced motion', async () => {
  const css = await readFile(path.join(ROOT, 'web', 'ui', 'app.css'), 'utf8');
  assert.match(css, /\.ddw-mini-avatar\s*\{/);
  assert.match(css, /--ddw-avatar-size:\s*48px/);
  assert.match(css, /--ddw-avatar-size:\s*44px/);
  assert.match(css, /--ddw-avatar-size:\s*40px/);
  assert.match(css, /\.ddw-hero-avatar\s*\{/);
  assert.match(css, /--ddw-avatar-size:\s*96px/);
  assert.match(css, /--ddw-avatar-size:\s*84px/);
  assert.match(css, /--ddw-avatar-size:\s*72px/);
  assert.match(css, /\.ddw-mini-avatar__image\s*\{[\s\S]*object-fit:\s*contain/);
  assert.match(css, /background-image:\s*url\("\/ui\/brand\/mini-warrior-ai-eyes-sprite\.png"\)[\s\S]*background-size:\s*600% 100%/);
  assert.match(css, /background-image:\s*url\("\/ui\/brand\/mini-warrior-ai-eyebrows-sprite\.png"\)/);
  assert.match(css, /background-image:\s*url\("\/ui\/brand\/mini-warrior-ai-mouth-sprite\.png"\)/);
  for (const layer of [
    'ddw-mini-avatar__eyes', 'ddw-mini-avatar__eyes-gaze-left', 'ddw-mini-avatar__eyes-gaze-right', 'ddw-mini-avatar__eyes-squint',
    'ddw-mini-avatar__brows', 'ddw-mini-avatar__brows-both', 'ddw-mini-avatar__brows-one',
    'ddw-mini-avatar__mouth', 'ddw-mini-avatar__mouth-wide', 'ddw-mini-avatar__mouth-thinking', 'ddw-mini-avatar__face-layer',
  ]) {
    assert.match(css, new RegExp(`\\.${layer}\\b`), layer);
  }
  for (const keyframe of [
    'ddw-hero-float', 'ddw-hero-sway', 'ddw-hero-glow', 'ddw-hero-eye-light', 'ddw-avatar-light', 'ddw-avatar-light-calm',
    'ddw-avatar-blink', 'ddw-avatar-blink-calm', 'ddw-avatar-gaze-left', 'ddw-avatar-gaze-right',
    'ddw-avatar-gaze-left-calm', 'ddw-avatar-gaze-right-calm', 'ddw-gaze-think-left', 'ddw-gaze-think-right',
    'ddw-face-smile-wide', 'ddw-face-brows-both', 'ddw-face-squint', 'ddw-face-smile-wide-calm', 'ddw-face-brows-both-calm',
    'ddw-face-squint-calm', 'ddw-face-enter', 'ddw-face-ready-wide', 'ddw-face-ready-brows', 'ddw-face-ready-squint',
    'ddw-avatar-idle', 'ddw-avatar-calm-float', 'ddw-avatar-think', 'ddw-avatar-ready', 'ddw-avatar-ready-ring',
    'ddw-avatar-no-results', 'ddw-avatar-init-glow', 'ddw-avatar-eye-pulse', 'ddw-avatar-orbit',
  ]) {
    assert.match(css, new RegExp(`@keyframes ${keyframe}\\b`), keyframe);
  }
  assert.match(css, /animation:\s*ddw-hero-float 4\.6s ease-in-out infinite/);
  assert.match(css, /@keyframes ddw-hero-float\s*\{[\s\S]*translateY\(-7px\)/);
  assert.match(css, /@keyframes ddw-hero-sway\s*\{[\s\S]*rotate\(-1\.3deg\)[\s\S]*rotate\(1\.3deg\)/);
  assert.match(css, /animation:\s*ddw-avatar-blink 15s step-end var\(--ddw-avatar-phase\) infinite/);
  assert.match(css, /animation:\s*ddw-avatar-blink-calm 17s step-end var\(--ddw-avatar-phase\) infinite/);
  assert.match(css, /animation:\s*ddw-avatar-ready 1500ms/);
  assert.match(css, /animation:\s*ddw-avatar-no-results 900ms/);
  assert.match(css, /\.ddw-mini-avatar--calm\s+\.ddw-mini-avatar__body/);
  assert.match(css, /\.ddw-mini-avatar\[data-avatar-phase="11"\]\s*\{\s*--ddw-avatar-phase:\s*-14\.3s/);
  const blinkBlock = css.match(/@keyframes ddw-avatar-blink\s*\{([\s\S]*?)\n\}/)?.[1] || '';
  const positions = [...blinkBlock.matchAll(/background-position:\s*(\d+%)\s+0;/g)].map((m) => m[1]);
  assert.deepEqual(positions, ['0%', '20%', '40%', '20%', '0%', '20%', '40%', '20%', '0%', '20%', '40%', '20%', '0%']);
  assert.match(blinkBlock, /15\.34%, 15\.86% \{ background-position: 40% 0; \}/);
  assert.match(css, /\.ddw-mini-avatar--static,\s*\.ddw-mini-avatar--static \*\s*\{\s*animation:\s*none\s*!important/);
  assert.match(css, /\.ddw-root\.ddw-motion-paused[\s\S]*--ddw-motion-play:\s*paused/);
  assert.match(css, /animation-play-state:\s*var\(--ddw-motion-play, running\) !important/);
  assert.match(css, /\[data-motion-offscreen="true"\]/);
  assert.match(css, /\.ddw-hero-avatar\s*\{[\s\S]*appearance:\s*none/);
  assert.match(css, /\.ddw-hero-avatar:focus-visible,\s*\.ddw-mini-avatar--active:focus-visible/);
  assert.doesNotMatch(css, /\.ddw-motion-toggle\b/, 'visible pause toggle styles removed');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*\.ddw-mini-avatar,\s*\.ddw-mini-avatar \*,\s*\.ddw-hero-avatar,\s*\.ddw-hero-avatar \*[\s\S]*animation:\s*none\s*!important/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*\.ddw-mini-avatar__eyes-gaze-left,[\s\S]*opacity:\s*0\s*!important/);
  assert.doesNotMatch(css, /\.mini-warrior-avatar\s*\{/, 'avatar styles stay scoped with ddw prefix');
  assert.doesNotMatch(css, /@import|fonts\.googleapis|cdn\./i);
  assert.doesNotMatch(css, /\.(gif|webp|mp4|webm)\b/i, 'no GIF/video assets');
});

test('UI source keeps Mini Warrior assets only for character layers, adds independent expressions/direct-character pause and no visible motion toggle/timers', async () => {
  const source = await readFile(path.join(ROOT, 'web', 'ui', 'ui-app.js'), 'utf8');
  const avatar = await import('../../web/ui/avatar-core.js');
  assert.equal(avatar.AVATAR_ASSET_PATH, '/ui/brand/mini-warrior-ai-512.png');
  assert.equal(avatar.AVATAR_EYES_SPRITE_PATH, '/ui/brand/mini-warrior-ai-eyes-sprite.png');
  assert.equal(avatar.AVATAR_EYEBROWS_SPRITE_PATH, '/ui/brand/mini-warrior-ai-eyebrows-sprite.png');
  assert.equal(avatar.AVATAR_MOUTH_SPRITE_PATH, '/ui/brand/mini-warrior-ai-mouth-sprite.png');
  assert.match(source, /from '\.\/avatar-core\.js'/);
  assert.match(source, /AVATAR_ASSET_PATH/);
  assert.match(source, /AVATAR_FALLBACK_PATH/);
  assert.match(source, /createAvatar\(docRef\)/);
  assert.match(source, /createHeroAvatar\(docRef\)/);
  assert.match(source, /createEl\(docRef, 'button', heroAvatarClassString\(\)\)/, 'hero character itself is the accessible button');
  assert.match(source, /data-avatar-phase/);
  assert.match(source, /ddw-mini-avatar__eyes-gaze-left/);
  assert.match(source, /ddw-mini-avatar__brows-both/);
  assert.match(source, /ddw-mini-avatar__mouth-wide/);
  assert.match(source, /setAttribute\('role', 'button'\)/);
  assert.match(source, /setAttribute\('tabindex', '0'\)/);
  assert.match(source, /aria-pressed/);
  assert.match(source, /setMotionPaused\(!motionPaused\)/);
  assert.match(source, /motionPause/);
  assert.match(source, /motionResume/);
  assert.match(source, /IntersectionObserver/);
  assert.match(source, /visibilitychange/);
  assert.match(source, /data-motion-offscreen/);
  assert.doesNotMatch(source, /createMotionToggle|motionToggles|ddw-motion-toggle/, 'visible pause toggle removed');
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
  assert.match(createAvatarBody, /addEventListener\('keydown'/);
  assert.doesNotMatch(createAvatarBody, /assistant-64\.png/, 'fallback path comes from avatar-core');
  assert.match(source, /if \(mode === 'page'\)[\s\S]*createHeroAvatar\(doc\)/, 'homepage hero only renders on the standalone page');
  assert.doesNotMatch(source, /\.gif\b|GIF|Lottie|lottie|three\.js|WebGL/, 'no external animation libraries or GIF/Lottie/WebGL');
});
