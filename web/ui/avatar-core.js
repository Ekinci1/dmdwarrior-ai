/**
 * Mini Warrior AI avatar state helpers (Phase 9 visual intelligence).
 *
 * Pure, DOM-free helpers shared by the UI and tests. The real API exposes a
 * single search request (no separate analyzing/searching phases), so the
 * active query uses one honest "processing" state. No synthetic stage timers
 * are created here.
 */
export const AVATAR_STATES = Object.freeze([
  'idle',
  'processing',
  'ready',
  'no-results',
  'initializing',
  'error',
  'disabled',
]);

export const AVATAR_ASSET_PATH = '/ui/brand/mini-warrior-ai-512.png';
export const AVATAR_FACE_ATLAS_PATH = '/ui/brand/mini-warrior-ai-face-atlas.png';
export const AVATAR_FACE_FRAME_COUNT = 9;
export const AVATAR_FACE_FRAMES = Object.freeze({
  normal: 0,
  halfClosed: 1,
  closed: 2,
  smile: 3,
  browsRaisedSmile: 4,
  squintSmile: 5,
  thinking: 6,
  gazeLeft: 7,
  gazeRight: 8,
});
export const AVATAR_FACE_ATLAS = Object.freeze({
  width: 2160,
  height: 144,
  frameWidth: 240,
  frameHeight: 144,
  sourceX: 136,
  sourceY: 132,
  sourceSize: 512,
});
export const AVATAR_FALLBACK_PATH = '/ui/brand/assistant-64.png';
export const AVATAR_BASE_CLASS = 'ddw-mini-avatar';
export const HERO_AVATAR_BASE_CLASS = 'ddw-hero-avatar';

const AVATAR_STATE_SET = new Set(AVATAR_STATES);

export function normalizeAvatarState(state) {
  return AVATAR_STATE_SET.has(state) ? state : 'idle';
}

export function avatarStateForReplyKind(kind) {
  return kind === 'ok' ? 'ready' : 'no-results';
}

export function avatarStateForErrorCode(errorCode) {
  return errorCode === 'service_disabled' ? 'disabled' : 'error';
}

/** State a previous/current avatar keeps when it is no longer animated. */
export function settledAvatarState(state) {
  const normalized = normalizeAvatarState(state);
  if (normalized === 'ready' || normalized === 'processing' || normalized === 'initializing') return 'idle';
  return normalized;
}

/**
 * CSS class list for one avatar wrapper. Active current answers use --active,
 * previous answer avatars keep calm looping motion via --calm; error/disabled
 * remain always static so a technical failure never looks like live research.
 */
export function avatarClassString(state, { active = false, static: isStatic = false, fallback = false, unavailable = false } = {}) {
  const normalized = normalizeAvatarState(state);
  const classes = [AVATAR_BASE_CLASS, `${AVATAR_BASE_CLASS}--${normalized}`];
  const forceStatic = isStatic || normalized === 'error' || normalized === 'disabled';
  if (forceStatic) classes.push(`${AVATAR_BASE_CLASS}--static`);
  else if (active) classes.push(`${AVATAR_BASE_CLASS}--active`);
  else classes.push(`${AVATAR_BASE_CLASS}--calm`);
  if (fallback) classes.push(`${AVATAR_BASE_CLASS}--fallback`);
  if (unavailable) classes.push(`${AVATAR_BASE_CLASS}--unavailable`);
  return classes.join(' ');
}

/**
 * Finite animation end transition. `ready` settles into the active gentle
 * idle state (motion continues). `no-results` keeps its one-shot tilt and
 * continues calm looping motion as the current answer, so no state change is
 * needed. Loop states return null because they do not end.
 */
export function avatarTransitionOnAnimationEnd(state, { active = true } = {}) {
  if (!active) return null;
  const normalized = normalizeAvatarState(state);
  if (normalized === 'ready') return { state: 'idle', active: true };
  return null;
}

export function avatarMotionKind(state) {
  const normalized = normalizeAvatarState(state);
  if (normalized === 'idle' || normalized === 'processing' || normalized === 'initializing' || normalized === 'no-results') return 'loop';
  if (normalized === 'ready') return 'once';
  return 'none';
}

/** Class list for the homepage hero character (always alive when visible). */
export function heroAvatarClassString({ fallback = false, unavailable = false } = {}) {
  const classes = [HERO_AVATAR_BASE_CLASS, `${HERO_AVATAR_BASE_CLASS}--idle`, `${HERO_AVATAR_BASE_CLASS}--active`];
  if (fallback) classes.push(`${HERO_AVATAR_BASE_CLASS}--fallback`);
  if (unavailable) classes.push(`${HERO_AVATAR_BASE_CLASS}--unavailable`);
  return classes.join(' ');
}
