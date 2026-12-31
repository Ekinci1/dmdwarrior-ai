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
  AVATAR_FACE_ATLAS,
  AVATAR_FACE_ATLAS_PATH,
  AVATAR_FACE_FRAMES,
  AVATAR_FACE_FRAME_COUNT,
  AVATAR_FALLBACK_PATH,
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
const FRAME_NAMES = ['normal', 'halfClosed', 'closed', 'smile', 'browsRaisedSmile', 'squintSmile', 'thinking', 'gazeLeft', 'gazeRight'];
const SOURCE_BOX = { x0: 145, y0: 141, x1: 366, y1: 270 };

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

function pixelAt(png, x, y, frame = null, frameWidth = null) {
  const offsetX = frame === null ? x : frame * frameWidth + x;
  const i = (y * png.width + offsetX) * 4;
  return [png.data[i], png.data[i + 1], png.data[i + 2], png.data[i + 3]];
}

test('Mini Warrior AI base art is unchanged; unified 9-expression face atlas is a lightweight RGBA strip', async () => {
  const webPath = path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-512.png');
  const originalPath = path.join(ROOT, 'docs', 'phases', 'artifacts', 'mini-warrior-ai-original.png');
  const atlasPath = path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-face-atlas.png');
  const web = await readFile(webPath);
  const original = await readFile(originalPath);
  const atlas = await readFile(atlasPath);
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

  assert.equal(atlas.readUInt32BE(16), AVATAR_FACE_ATLAS.width, 'nine 240px face frames');
  assert.equal(atlas.readUInt32BE(20), AVATAR_FACE_ATLAS.height);
  assert.equal(atlas[24], 8);
  assert.equal(atlas[25], 6);
  assert.ok(atlas.length <= 180 * 1024, `face atlas stays lightweight (${atlas.length} bytes)`);
  assert.equal(AVATAR_FACE_ATLAS_PATH, '/ui/brand/mini-warrior-ai-face-atlas.png');
  assert.equal(AVATAR_ASSET_PATH, '/ui/brand/mini-warrior-ai-512.png');
  assert.equal(AVATAR_FALLBACK_PATH, '/ui/brand/assistant-64.png');
  assert.equal(AVATAR_FACE_FRAME_COUNT, 9);
  assert.deepEqual(FRAME_NAMES.map((name) => AVATAR_FACE_FRAMES[name]), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual({ ...AVATAR_FACE_ATLAS }, {
    width: 2160, height: 144, frameWidth: 240, frameHeight: 144, sourceX: 136, sourceY: 132, sourceSize: 512,
  });
  const atlasStat = await stat(atlasPath);
  assert.equal(atlasStat.size, atlas.length);
});

test('face atlas frames are complete opaque patches; frame 0 matches the original base crop exactly', async () => {
  const base = decodePngRgba(await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-512.png')));
  const atlas = decodePngRgba(await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-face-atlas.png')));
  assert.equal(atlas.width, 2160);
  assert.equal(atlas.height, 144);
  const { frameWidth: FW, frameHeight: FH, sourceX: OX, sourceY: OY } = AVATAR_FACE_ATLAS;
  for (let frame = 0; frame < 9; frame++) {
    for (let y = 0; y < FH; y++) {
      for (let x = 0; x < FW; x++) {
        const px = pixelAt(atlas, x, y, frame, FW);
        assert.equal(px[3], 255, `frame ${frame} must be fully opaque at ${x},${y} so no base facial feature bleeds through`);
      }
    }
  }
  for (let y = 0; y < FH; y++) {
    for (let x = 0; x < FW; x++) {
      const framePixel = pixelAt(atlas, x, y, 0, FW);
      const basePixel = pixelAt(base, OX + x, OY + y);
      assert.deepEqual(framePixel.slice(0, 3), basePixel.slice(0, 3), `normal frame preserves original RGB art at ${x},${y}`);
    }
  }
});

test('face atlas expression frames change real eye, brow and mouth pixels only inside the visor feature field', async () => {
  const base = decodePngRgba(await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-512.png')));
  const atlas = decodePngRgba(await readFile(path.join(ROOT, 'web', 'ui', 'brand', 'mini-warrior-ai-face-atlas.png')));
  const { frameWidth: FW, frameHeight: FH, sourceX: OX, sourceY: OY } = AVATAR_FACE_ATLAS;
  const regions = {
    mouth: { x0: 226, y0: 238, x1: 286, y1: 272 },
    brows: { x0: 145, y0: 140, x1: 365, y1: 182 },
    eyes: { x0: 150, y0: 175, x1: 360, y1: 260 },
  };
  const inside = (sx, sy, r) => sx >= r.x0 && sx <= r.x1 && sy >= r.y0 && sy <= r.y1;
  const results = [];
  for (let frame = 0; frame < 9; frame++) {
    let total = 0; let mouth = 0; let brows = 0; let eyes = 0;
    let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
    for (let y = 0; y < FH; y++) {
      for (let x = 0; x < FW; x++) {
        const sx = OX + x; const sy = OY + y;
        const a = pixelAt(atlas, x, y, frame, FW);
        const b = pixelAt(base, sx, sy);
        const diff = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
        if (diff <= 12) continue;
        assert.ok(sx >= SOURCE_BOX.x0 && sx <= SOURCE_BOX.x1 && sy >= SOURCE_BOX.y0 && sy <= SOURCE_BOX.y1,
          `frame ${frame} changed pixel outside the visor feature field at ${sx},${sy}`);
        total++; minX = Math.min(minX, sx); minY = Math.min(minY, sy); maxX = Math.max(maxX, sx); maxY = Math.max(maxY, sy);
        if (inside(sx, sy, regions.mouth)) mouth++;
        if (inside(sx, sy, regions.brows)) brows++;
        if (inside(sx, sy, regions.eyes)) eyes++;
      }
    }
    results.push({ frame, total, mouth, brows, eyes, bbox: total ? [minX, minY, maxX, maxY] : null });
  }
  assert.equal(results[0].total, 0, 'normal frame must not change a pixel');
  for (const frame of [1, 2, 5, 7, 8]) assert.ok(results[frame].eyes > 6000, `eye motion/expression must change eye pixels: ${JSON.stringify(results[frame])}`);
  for (const frame of [3, 4, 5]) assert.ok(results[frame].mouth > 1400, `wide smile must change mouth pixels: ${JSON.stringify(results[frame])}`);
  assert.ok(results[6].mouth > 1200, `thinking neutral mouth must change mouth pixels: ${JSON.stringify(results[6])}`);
  assert.ok(results[4].brows > 3000, `raised brows must change brow pixels: ${JSON.stringify(results[4])}`);
  assert.ok(results[6].brows > 2000, `thinking one-brow raise must change brow pixels: ${JSON.stringify(results[6])}`);
  assert.ok(results[4].total !== results[3].total && results[4].brows > results[3].brows + 2000, 'raised-brow smile adds real brow movement');
  assert.ok(results[6].total !== results[3].total && results[6].mouth !== results[3].mouth, 'thinking mouth differs from wide smile');
  const framesHash = results.slice(1).map((r) => `${r.frame}:${r.total}:${r.mouth}:${r.brows}:${r.eyes}`);
  assert.equal(new Set(framesHash).size, 8, 'every expression frame has distinct pixel data');
});

test('avatar state helpers cover all states; active/calm/static classes and transitions match behavior', () => {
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

test('avatar CSS uses one aligned face atlas layer with active/calm/ready expressions, direct-character pause and reduced motion', async () => {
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
  assert.match(css, /\.ddw-mini-avatar__face\s*\{[\s\S]*left:\s*26\.5625%[\s\S]*top:\s*25\.78125%[\s\S]*inline-size:\s*46\.875%[\s\S]*block-size:\s*28\.125%/);
  assert.match(css, /\.ddw-mini-avatar__face\s*\{[\s\S]*background-image:\s*url\("\/ui\/brand\/mini-warrior-ai-face-atlas\.png"\)[\s\S]*background-size:\s*900% 100%[\s\S]*background-repeat:\s*no-repeat/);
  for (const old of [
    'mini-warrior-ai-eyes-sprite.png', 'mini-warrior-ai-eyebrows-sprite.png', 'mini-warrior-ai-mouth-sprite.png',
    'ddw-mini-avatar__eyes', 'ddw-mini-avatar__brows', 'ddw-mini-avatar__mouth', 'ddw-mini-avatar__face-layer',
  ]) assert.equal(css.includes(old), false, `old independent layer removed: ${old}`);
  for (const keyframe of [
    'ddw-hero-float', 'ddw-hero-sway', 'ddw-hero-glow', 'ddw-hero-eye-light', 'ddw-avatar-light', 'ddw-avatar-light-calm',
    'ddw-face-active', 'ddw-face-calm', 'ddw-face-ready', 'ddw-avatar-idle', 'ddw-avatar-calm-float', 'ddw-avatar-think',
    'ddw-avatar-ready', 'ddw-avatar-ready-ring', 'ddw-avatar-no-results', 'ddw-avatar-init-glow', 'ddw-avatar-eye-pulse', 'ddw-avatar-orbit',
  ]) {
    assert.match(css, new RegExp(`@keyframes ${keyframe}\\b`), keyframe);
  }
  assert.match(css, /animation:\s*ddw-hero-float 4\.6s ease-in-out infinite/);
  assert.match(css, /@keyframes ddw-hero-float\s*\{[\s\S]*translateY\(-7px\)/);
  assert.match(css, /@keyframes ddw-hero-sway\s*\{[\s\S]*rotate\(-1\.3deg\)[\s\S]*rotate\(1\.3deg\)/);
  assert.match(css, /\.ddw-hero-avatar \.ddw-mini-avatar__face\s*\{\s*animation:\s*ddw-face-active 15s step-end infinite/);
  assert.match(css, /\.ddw-mini-avatar--idle\.ddw-mini-avatar--active \.ddw-mini-avatar__face\s*\{\s*animation:\s*ddw-face-active 15s step-end var\(--ddw-avatar-phase\) infinite/);
  assert.match(css, /\.ddw-mini-avatar--calm \.ddw-mini-avatar__face,\s*\.ddw-mini-avatar--no-results\.ddw-mini-avatar--active \.ddw-mini-avatar__face\s*\{\s*animation:\s*ddw-face-calm 21s step-end var\(--ddw-avatar-phase\) infinite/);
  assert.match(css, /\.ddw-mini-avatar--initializing\.ddw-mini-avatar--active \.ddw-mini-avatar__face\s*\{\s*animation:\s*ddw-face-calm 24s step-end var\(--ddw-avatar-phase\) infinite/);
  assert.match(css, /\.ddw-mini-avatar--processing\.ddw-mini-avatar--active \.ddw-mini-avatar__face\s*\{\s*background-position:\s*75% 0/);
  assert.match(css, /\.ddw-mini-avatar--ready\.ddw-mini-avatar--active \.ddw-mini-avatar__face\s*\{\s*animation:\s*ddw-face-ready 1500ms step-end 1 both/);
  assert.match(css, /animation:\s*ddw-avatar-ready 1500ms/);
  assert.match(css, /animation:\s*ddw-avatar-no-results 900ms/);
  assert.match(css, /\.ddw-mini-avatar--calm\s+\.ddw-mini-avatar__body/);
  assert.match(css, /\.ddw-mini-avatar\[data-avatar-phase="11"\]\s*\{\s*--ddw-avatar-phase:\s*-14\.3s/);
  const activeBlock = css.match(/@keyframes ddw-face-active\s*\{([\s\S]*?)\n\}/)?.[1] || '';
  const activePositions = [...activeBlock.matchAll(/background-position:\s*([\d.]+%)\s+0;/g)].map((m) => m[1]);
  for (const expected of ['0%', '12.5%', '25%', '37.5%', '50%', '62.5%', '87.5%', '100%']) {
    assert.ok(activePositions.includes(expected), `active cycle uses atlas frame position ${expected}`);
  }
  assert.deepEqual(activePositions.slice(0, 8), ['0%', '37.5%', '50%', '62.5%', '12.5%', '25%', '12.5%', '0%']);
  const calmBlock = css.match(/@keyframes ddw-face-calm\s*\{([\s\S]*?)\n\}/)?.[1] || '';
  assert.match(calmBlock, /background-position:\s*37\.5% 0/);
  assert.match(calmBlock, /background-position:\s*12\.5% 0/);
  assert.match(calmBlock, /background-position:\s*25% 0/);
  const readyBlock = css.match(/@keyframes ddw-face-ready\s*\{([\s\S]*?)\n\}/)?.[1] || '';
  assert.match(readyBlock, /background-position:\s*50% 0/);
  assert.match(readyBlock, /background-position:\s*62\.5% 0/);
  assert.match(css, /\.ddw-mini-avatar--static,\s*\.ddw-mini-avatar--static \*\s*\{\s*animation:\s*none\s*!important/);
  assert.match(css, /\.ddw-mini-avatar--static \.ddw-mini-avatar__face\s*\{\s*background-position:\s*0% 0/);
  assert.match(css, /\.ddw-mini-avatar--fallback \.ddw-mini-avatar__face[\s\S]*display:\s*none/);
  assert.match(css, /\.ddw-root\.ddw-motion-paused[\s\S]*--ddw-motion-play:\s*paused/);
  assert.match(css, /animation-play-state:\s*var\(--ddw-motion-play, running\) !important/);
  assert.match(css, /\[data-motion-offscreen="true"\]/);
  assert.match(css, /\.ddw-hero-avatar\s*\{[\s\S]*appearance:\s*none/);
  assert.match(css, /\.ddw-hero-avatar:focus-visible,\s*\.ddw-mini-avatar--active:focus-visible/);
  assert.doesNotMatch(css, /\.ddw-motion-toggle\b/, 'visible pause toggle styles removed');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*\.ddw-mini-avatar,\s*\.ddw-mini-avatar \*,\s*\.ddw-hero-avatar,\s*\.ddw-hero-avatar \*[\s\S]*animation:\s*none\s*!important/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*\.ddw-mini-avatar__face\s*\{[\s\S]*animation:\s*none\s*!important;[\s\S]*background-position:\s*0% 0\s*!important/);
  assert.doesNotMatch(css, /\.mini-warrior-avatar\s*\{/, 'avatar styles stay scoped with ddw prefix');
  assert.doesNotMatch(css, /@import|fonts\.googleapis|cdn\./i);
  assert.doesNotMatch(css, /\.(gif|webp|mp4|webm)\b/i, 'no GIF/video assets');
});

test('UI source uses one unified face atlas layer, direct-character pause and no visible motion toggle/timers', async () => {
  const source = await readFile(path.join(ROOT, 'web', 'ui', 'ui-app.js'), 'utf8');
  const avatar = await import('../../web/ui/avatar-core.js');
  assert.equal(avatar.AVATAR_ASSET_PATH, '/ui/brand/mini-warrior-ai-512.png');
  assert.equal(avatar.AVATAR_FACE_ATLAS_PATH, '/ui/brand/mini-warrior-ai-face-atlas.png');
  assert.equal('AVATAR_EYES_SPRITE_PATH' in avatar, false);
  assert.equal('AVATAR_EYEBROWS_SPRITE_PATH' in avatar, false);
  assert.equal('AVATAR_MOUTH_SPRITE_PATH' in avatar, false);
  assert.match(source, /from '\.\/avatar-core\.js'/);
  assert.match(source, /AVATAR_ASSET_PATH/);
  assert.match(source, /AVATAR_FALLBACK_PATH/);
  assert.match(source, /createAvatar\(docRef\)/);
  assert.match(source, /createHeroAvatar\(docRef\)/);
  assert.match(source, /createEl\(docRef, 'button', heroAvatarClassString\(\)\)/, 'hero character itself is the accessible button');
  assert.match(source, /data-avatar-phase/);
  assert.match(source, /createEl\(docRef, 'span', 'ddw-mini-avatar__face'\)/);
  assert.equal((source.match(/ddw-mini-avatar__face/g) || []).length, 1, 'exactly one face atlas layer is created');
  for (const old of ['ddw-mini-avatar__eyes', 'ddw-mini-avatar__brows', 'ddw-mini-avatar__mouth', 'ddw-mini-avatar__face-layer']) {
    assert.equal(source.includes(old), false, `old independent layer not created: ${old}`);
  }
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
