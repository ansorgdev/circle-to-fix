import type {
  FeedbackBounds,
  FeedbackCapturePayload,
  FeedbackTouchTriggerPosition,
  FeedbackViewport,
} from './types';
import type { StrokePoint } from './touchOverlay';

export type NativeStroke = StrokePoint[];

export type NativePlatformOS = 'ios' | 'android' | 'unknown';

export interface NativePoint {
  x: number;
  y: number;
}

export interface NativeSize {
  width: number;
  height: number;
}

export interface RNGHGestureEventLike {
  x?: number;
  y?: number;
  absoluteX?: number;
  absoluteY?: number;
  translationX?: number;
  translationY?: number;
  canceled?: boolean;
}

export interface RNGHStateManagerLike {
  activate?: () => void;
  begin?: () => void;
  fail?: () => void;
  end?: () => void;
}

export interface RNGHBaseGestureLike<T = unknown> {
  enabled?: (enabled: boolean) => T;
  runOnJS?: (runOnJS: boolean) => T;
  shouldCancelWhenOutside?: (value: boolean) => T;
  manualActivation?: (value: boolean) => T;
  onTouchesDown?: (
    cb: (event: RNGHGestureEventLike, stateManager?: RNGHStateManagerLike) => void
  ) => T;
  onTouchesUp?: (
    cb: (event: RNGHGestureEventLike, stateManager?: RNGHStateManagerLike) => void
  ) => T;
  onBegin?: (cb: (event: RNGHGestureEventLike) => void) => T;
  onStart?: (cb: (event: RNGHGestureEventLike) => void) => T;
  onUpdate?: (cb: (event: RNGHGestureEventLike) => void) => T;
  onEnd?: (cb: (event: RNGHGestureEventLike, success: boolean) => void) => T;
  onFinalize?: (cb: (event: RNGHGestureEventLike, success: boolean) => void) => T;
}

export interface RNGHPanGestureLike extends RNGHBaseGestureLike<RNGHPanGestureLike> {
  minDistance?: (distance: number) => RNGHPanGestureLike;
}

export interface RNGHTapGestureLike extends RNGHBaseGestureLike<RNGHTapGestureLike> {
  maxDistance?: (distance: number) => RNGHTapGestureLike;
}

export interface RNGHGestureBuilderLike {
  Pan: () => RNGHPanGestureLike;
  Tap: () => RNGHTapGestureLike;
  Exclusive?: (...gestures: unknown[]) => unknown;
  Race?: (...gestures: unknown[]) => unknown;
}

export interface NativeDrawPanCallbacks {
  onBegin: (event: RNGHGestureEventLike) => void;
  onStart: (event: RNGHGestureEventLike) => void;
  onUpdate: (event: RNGHGestureEventLike) => void;
  onEnd: (event: RNGHGestureEventLike, success: boolean) => void;
  onFinalize: (event: RNGHGestureEventLike, success: boolean) => void;
}

export interface NativePillGestureCallbacks {
  onDragStart: () => void;
  onDragUpdate: (translationX: number, translationY: number) => void;
  onDragFinalize: () => void;
  onTap: () => void;
}

export const NATIVE_DRAW_PAN_CONFIG = {
  minDistance: 0,
  shouldCancelWhenOutside: false,
  runOnJS: true,
} as const;

export const PILL_EDGE_MARGIN = 16;
export const PILL_SAFE_TOP = 56;
export const PILL_DEFAULT_BOTTOM = 20;
export const PILL_HEIGHT = 44;
export const PILL_IDLE_DEFAULT_WIDTH = 96;
export const PILL_IDLE_RING_SIZE = 14;
export const PILL_IDLE_RING_CENTER_X = 19;
export const PILL_ARMED_SIZE = 44;
export const PILL_ARM_ANIM_DURATION_MS = 240;
export const PILL_DISARM_ANIM_DURATION_MS = 200;
export const PILL_DRAG_SLOP_PX = 8;
export const MAX_OVERLAY_SCREEN_RATIO = 1.5;
export const NATIVE_DOCK_KEYBOARD_GAP = 24;
export const NATIVE_DOCK_ANDROID_KEYBOARD_CUSHION = 24;
export const NATIVE_DOCK_ANIM_DURATION_MS = 220;
export const NATIVE_DOCK_REVEAL_FALLBACK_MS = 600;
export const NATIVE_DOCK_REVEAL_SLIDE_PX = 20;

export interface ViewShotModuleLike {
  captureScreen: (options?: {
    format?: 'png' | 'jpg' | 'webm' | 'raw';
    quality?: number;
    result?: 'tmpfile' | 'base64' | 'zip-base64' | 'data-uri';
  }) => Promise<string>;
}

/**
 * Resolves `captureScreen` from a dynamically imported `react-native-view-shot`
 * module regardless of bundler interop shape:
 * - Named export (`mod.captureScreen`) when `mod.default` is the `ViewShot` component
 * - Default-only namespace object (`mod.default.captureScreen`)
 */
export function resolveViewShotModule(mod: unknown): ViewShotModuleLike | null {
  if (!mod || (typeof mod !== 'object' && typeof mod !== 'function')) {
    return null;
  }
  const record = mod as {
    captureScreen?: unknown;
    default?: { captureScreen?: unknown } | null;
  };
  if (typeof record.captureScreen === 'function') {
    return {
      captureScreen: record.captureScreen.bind(
        record
      ) as ViewShotModuleLike['captureScreen'],
    };
  }
  const def = record.default;
  if (
    def &&
    (typeof def === 'object' || typeof def === 'function') &&
    typeof def.captureScreen === 'function'
  ) {
    return {
      captureScreen: def.captureScreen.bind(
        def
      ) as ViewShotModuleLike['captureScreen'],
    };
  }
  return null;
}

const FALLBACK_WINDOW_WIDTH = 390;
const FALLBACK_WINDOW_HEIGHT = 844;

/**
 * Returns a positive integer `{ width, height }` from window `Dimensions`,
 * falling back to safe defaults if the metrics are non-finite or non-positive.
 */
export function sanitizeWindowSize(
  screen: { width: number; height: number } | null | undefined
): NativeSize {
  const width =
    screen && Number.isFinite(screen.width) && screen.width > 0
      ? Math.max(1, Math.round(screen.width))
      : FALLBACK_WINDOW_WIDTH;
  const height =
    screen && Number.isFinite(screen.height) && screen.height > 0
      ? Math.max(1, Math.round(screen.height))
      : FALLBACK_WINDOW_HEIGHT;
  return { width, height };
}

/**
 * Resolves a safe overlay layout box from an `onLayout` measurement and the
 * window `Dimensions`. Ignores/rejects runaway measurements exceeding
 * `screen * maxRatio` (falling back to `screen`) and caps the result so it
 * never exceeds the window bounds.
 */
export function resolveSafeOverlaySize(
  measured: { width: number; height: number } | null | undefined,
  screen: { width: number; height: number } | null | undefined,
  maxRatio: number = MAX_OVERLAY_SCREEN_RATIO
): NativeSize {
  const win = sanitizeWindowSize(screen);
  if (
    !measured ||
    !Number.isFinite(measured.width) ||
    !Number.isFinite(measured.height) ||
    measured.width <= 0 ||
    measured.height <= 0
  ) {
    return win;
  }
  const safeRatio =
    Number.isFinite(maxRatio) && maxRatio >= 1
      ? maxRatio
      : MAX_OVERLAY_SCREEN_RATIO;
  if (
    measured.width > win.width * safeRatio ||
    measured.height > win.height * safeRatio
  ) {
    return win;
  }
  return {
    width: Math.max(1, Math.min(win.width, Math.round(measured.width))),
    height: Math.max(1, Math.min(win.height, Math.round(measured.height))),
  };
}

export interface NormalizedBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NativeScreenMetrics {
  width: number;
  height: number;
  scale: number;
}

export interface NativeFeedbackPayloadInput {
  imageDataUrl: string | null;
  captureError: string | null;
  note: string;
  strokes: ReadonlyArray<NativeStroke>;
  screen: NativeScreenMetrics;
  platform: string;
  appState?: Record<string, unknown> | null;
  url?: string;
}

export const DEFAULT_NATIVE_FEEDBACK_ENDPOINT = 'http://127.0.0.1:4545/feedback';

declare const process:
  | { env?: Record<string, string | undefined> }
  | undefined;

/**
 * Reads the configured feedback endpoint from bundler-inlined env vars.
 * Uses literal `process.env.*` accesses so Expo/Metro can statically inline them.
 */
export function readNativeEnvEndpoint(
  envOverride?: Record<string, string | undefined>
): string | undefined {
  if (envOverride) {
    const candidate =
      envOverride.EXPO_PUBLIC_CIRCLE_TO_FIX_ENDPOINT ||
      envOverride.REACT_APP_CIRCLE_TO_FIX_ENDPOINT ||
      envOverride.NEXT_PUBLIC_CIRCLE_TO_FIX_ENDPOINT ||
      envOverride.VITE_CIRCLE_TO_FIX_ENDPOINT;
    return typeof candidate === 'string' && candidate.trim()
      ? candidate.trim()
      : undefined;
  }
  try {
    if (typeof process !== 'undefined' && typeof process.env !== 'undefined') {
      const candidate =
        process.env.EXPO_PUBLIC_CIRCLE_TO_FIX_ENDPOINT ||
        process.env.REACT_APP_CIRCLE_TO_FIX_ENDPOINT ||
        process.env.NEXT_PUBLIC_CIRCLE_TO_FIX_ENDPOINT ||
        process.env.VITE_CIRCLE_TO_FIX_ENDPOINT;
      if (typeof candidate === 'string' && candidate.trim()) {
        return candidate.trim();
      }
    }
  } catch {
    // ignore
  }
  return undefined;
}

/**
 * Reads the configured feedback token from bundler-inlined env vars.
 * Uses literal `process.env.*` accesses so Expo/Metro can statically inline them.
 */
export function readNativeEnvToken(
  envOverride?: Record<string, string | undefined>
): string | undefined {
  if (envOverride) {
    const candidate =
      envOverride.EXPO_PUBLIC_CIRCLE_TO_FIX_TOKEN ||
      envOverride.REACT_APP_CIRCLE_TO_FIX_TOKEN ||
      envOverride.NEXT_PUBLIC_CIRCLE_TO_FIX_TOKEN ||
      envOverride.VITE_CIRCLE_TO_FIX_TOKEN;
    return typeof candidate === 'string' && candidate.trim()
      ? candidate.trim()
      : undefined;
  }
  try {
    if (typeof process !== 'undefined' && typeof process.env !== 'undefined') {
      const candidate =
        process.env.EXPO_PUBLIC_CIRCLE_TO_FIX_TOKEN ||
        process.env.REACT_APP_CIRCLE_TO_FIX_TOKEN ||
        process.env.NEXT_PUBLIC_CIRCLE_TO_FIX_TOKEN ||
        process.env.VITE_CIRCLE_TO_FIX_TOKEN;
      if (typeof candidate === 'string' && candidate.trim()) {
        return candidate.trim();
      }
    }
  } catch {
    // ignore
  }
  return undefined;
}

/**
 * Converts a sequence of touch points into a smooth quadratic-bezier SVG path.
 */
export function strokeToSvgPath(stroke: ReadonlyArray<StrokePoint>): string {
  if (stroke.length === 0) return '';
  if (stroke.length === 1) {
    const p = stroke[0];
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return '';
    return `M ${p.x.toFixed(1)} ${p.y.toFixed(1)} L ${(p.x + 0.1).toFixed(1)} ${(p.y + 0.1).toFixed(1)}`;
  }

  const valid = stroke.filter(
    (p) => Number.isFinite(p.x) && Number.isFinite(p.y)
  );
  if (valid.length === 0) return '';
  if (valid.length === 1) {
    const p = valid[0];
    return `M ${p.x.toFixed(1)} ${p.y.toFixed(1)} L ${(p.x + 0.1).toFixed(1)} ${(p.y + 0.1).toFixed(1)}`;
  }

  let d = `M ${valid[0].x.toFixed(1)} ${valid[0].y.toFixed(1)}`;
  for (let i = 1; i < valid.length; i++) {
    const prev = valid[i - 1];
    const curr = valid[i];
    const mx = ((prev.x + curr.x) / 2).toFixed(1);
    const my = ((prev.y + curr.y) / 2).toFixed(1);
    d += ` Q ${prev.x.toFixed(1)} ${prev.y.toFixed(1)} ${mx} ${my}`;
  }
  const last = valid[valid.length - 1];
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

/**
 * Computes the bounding rectangle (in screen points) covering all strokes.
 */
export function computeStrokeBounds(
  strokes: ReadonlyArray<NativeStroke>
): FeedbackBounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const stroke of strokes) {
    for (const p of stroke) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }

  if (!Number.isFinite(minX)) return null;
  return {
    x: Math.round(minX),
    y: Math.round(minY),
    width: Math.round(Math.max(1, maxX - minX)),
    height: Math.round(Math.max(1, maxY - minY)),
  };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * Normalizes screen-point bounds into `[0, 1]` viewport-relative coordinates.
 */
export function computeNormalizedBounds(
  bounds: FeedbackBounds | null,
  screen: { width: number; height: number }
): NormalizedBounds | null {
  if (!bounds) return null;
  if (
    !Number.isFinite(screen.width) ||
    !Number.isFinite(screen.height) ||
    screen.width <= 0 ||
    screen.height <= 0
  ) {
    return null;
  }

  const x = clamp01(bounds.x / screen.width);
  const y = clamp01(bounds.y / screen.height);
  const right = clamp01((bounds.x + bounds.width) / screen.width);
  const bottom = clamp01((bounds.y + bounds.height) / screen.height);

  return {
    x: round4(x),
    y: round4(y),
    width: round4(Math.max(0, right - x)),
    height: round4(Math.max(0, bottom - y)),
  };
}

/**
 * Normalizes a raw base64 string or data URI from `react-native-view-shot`
 * into a `data:image/png;base64,...` data URL accepted by the receiver.
 */
export function normalizeImageDataUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^data:image\/(png|jpeg|webp);base64,/i.test(trimmed)) {
    return trimmed;
  }
  const compact = trimmed.replace(/\s+/g, '');
  if (!compact) return null;
  return `data:image/png;base64,${compact}`;
}

export function normalizePlatform(platform: string | null | undefined): NativePlatformOS {
  if (typeof platform !== 'string') return 'unknown';
  const lower = platform.trim().toLowerCase();
  if (lower === 'ios' || lower === 'android') return lower;
  return 'unknown';
}

/**
 * Computes the vertical bottom offset for the native note dock so it sits
 * cleanly above the software keyboard when open, or respects `bottomOffset`
 * when closed. On Android edge-to-edge, `Keyboard` `endCoordinates.height`
 * is relative to the window and can omit the system navigation-bar inset, so
 * an extra cushion is added to keep the dock clear of the keyboard top.
 */
export function computeNativeDockBottomOffset(
  baseBottomOffset: number,
  keyboardHeight: number,
  platform: string = 'unknown'
): number {
  const safeBase =
    Number.isFinite(baseBottomOffset) && baseBottomOffset > 0
      ? Math.round(baseBottomOffset)
      : 0;
  const safeKeyboard =
    Number.isFinite(keyboardHeight) && keyboardHeight > 0
      ? Math.round(keyboardHeight)
      : 0;
  if (safeKeyboard > 0) {
    const androidCushion =
      normalizePlatform(platform) === 'android'
        ? NATIVE_DOCK_ANDROID_KEYBOARD_CUSHION
        : 0;
    return safeKeyboard + NATIVE_DOCK_KEYBOARD_GAP + androidCushion;
  }
  return safeBase + 20;
}

export interface NativeDockLiftMetrics {
  baseBottom: number;
  targetBottom: number;
  lift: number;
  translateY: number;
}

/**
 * Computes the resting `bottom` offset and native-driver `translateY` lift for
 * the note dock so it glides smoothly above the keyboard without layout jumps
 * while preserving the exact clearance of `computeNativeDockBottomOffset`.
 */
export function computeNativeDockLift(
  baseBottomOffset: number,
  keyboardHeight: number,
  platform: string = 'unknown'
): NativeDockLiftMetrics {
  const baseBottom = computeNativeDockBottomOffset(baseBottomOffset, 0, platform);
  const targetBottom = computeNativeDockBottomOffset(
    baseBottomOffset,
    keyboardHeight,
    platform
  );
  const lift = Math.max(0, targetBottom - baseBottom);
  return {
    baseBottom,
    targetBottom,
    lift,
    translateY: lift === 0 ? 0 : -lift,
  };
}

/**
 * Deduplicates redundant keyboard / layout events that target the same dock
 * lift within `thresholdPx`, while always allowing a settle back to `0`.
 */
export function shouldUpdateDockLift(
  currentLift: number,
  nextLift: number,
  thresholdPx: number = 2
): boolean {
  if (!Number.isFinite(nextLift) || nextLift < 0) return false;
  if (!Number.isFinite(currentLift)) return true;
  if (nextLift === 0 && currentLift !== 0) return true;
  const safeThreshold =
    Number.isFinite(thresholdPx) && thresholdPx > 0 ? thresholdPx : 1;
  return Math.abs(nextLift - currentLift) >= safeThreshold;
}

/**
 * Resolves the timing duration (ms) for dock keyboard transitions, clamping
 * platform keyboard durations into a crisp 180–260 ms window and honoring
 * reduced motion.
 */
export function resolveDockAnimationDuration(
  eventDurationMs?: number | null,
  reduceMotion: boolean = false
): number {
  if (reduceMotion) return 0;
  if (
    typeof eventDurationMs === 'number' &&
    Number.isFinite(eventDurationMs) &&
    eventDurationMs > 0
  ) {
    return Math.round(Math.min(260, Math.max(180, eventDurationMs)));
  }
  return NATIVE_DOCK_ANIM_DURATION_MS;
}

/**
 * Estimates the initial software keyboard height before the first
 * `keyboardDidShow` / `keyboardWillShow` event so the note dock can be
 * pre-positioned above the keyboard in layout coordinates before `TextInput`
 * focuses — preventing Android `adjustPan` from shifting the app content or
 * double-lifting the dock. Uses a slightly conservative 40% estimate on cold
 * start (clamped to 300–400pt) so tall Android keyboards never overlap the
 * input on first open, and reuses `lastKnownKeyboardHeight` once observed.
 */
export function estimateInitialKeyboardHeight(
  screenHeight: number,
  lastKnownKeyboardHeight: number = 0
): number {
  if (
    Number.isFinite(lastKnownKeyboardHeight) &&
    lastKnownKeyboardHeight > 0
  ) {
    return Math.round(lastKnownKeyboardHeight);
  }
  const safeHeight =
    Number.isFinite(screenHeight) && screenHeight > 0 ? screenHeight : 844;
  return Math.round(Math.min(400, Math.max(300, safeHeight * 0.4)));
}

/**
 * Builds the JSON payload POSTed to `/feedback` (or passed to `onCapture`) from
 * a native React Native / Expo capture. Matches `FeedbackCapturePayload` so the
 * local receiver, `.feedback/` files, and `--t3-thread` forwarding work unchanged.
 */
export function buildNativeFeedbackPayload(
  input: NativeFeedbackPayloadInput
): FeedbackCapturePayload {
  const platform = normalizePlatform(input.platform);
  const width =
    Number.isFinite(input.screen.width) && input.screen.width > 0
      ? Math.round(input.screen.width)
      : 0;
  const height =
    Number.isFinite(input.screen.height) && input.screen.height > 0
      ? Math.round(input.screen.height)
      : 0;
  const scale =
    Number.isFinite(input.screen.scale) && input.screen.scale > 0
      ? input.screen.scale
      : 1;

  const viewport: FeedbackViewport = {
    width,
    height,
    devicePixelRatio: scale,
  };

  const bounds = computeStrokeBounds(input.strokes);
  const normalizedBounds = computeNormalizedBounds(bounds, { width, height });
  const strokeCount = input.strokes.length;

  const userAppState =
    input.appState &&
    typeof input.appState === 'object' &&
    !Array.isArray(input.appState)
      ? input.appState
      : null;

  const nativeMeta: Record<string, unknown> = {
    platform,
    screen: {
      width,
      height,
      scale,
    },
    strokeCount,
    ...(normalizedBounds ? { normalizedBounds } : {}),
  };

  const appState: Record<string, unknown> = {
    ...(userAppState ?? {}),
    ...(userAppState && 'platform' in userAppState ? {} : { platform }),
    native: nativeMeta,
  };

  return {
    imageDataUrl: normalizeImageDataUrl(input.imageDataUrl),
    captureError:
      typeof input.captureError === 'string' && input.captureError.trim()
        ? input.captureError.trim()
        : null,
    note: typeof input.note === 'string' ? input.note.trim() : '',
    bounds,
    strokeCount,
    elementsUnderCircle: [],
    designContext: null,
    viewport,
    url:
      typeof input.url === 'string' && input.url.trim()
        ? input.url.trim()
        : `native://${platform}`,
    appState,
  };
}

/**
 * Extracts a finite `{ x, y }` point from an RNGH gesture event, preferring
 * view-local `x`/`y` and falling back to `absoluteX`/`absoluteY`.
 */
export function extractGesturePoint(
  event: RNGHGestureEventLike | null | undefined
): NativePoint | null {
  if (!event) return null;
  const x = typeof event.x === 'number' ? event.x : event.absoluteX;
  const y = typeof event.y === 'number' ? event.y : event.absoluteY;
  if (typeof x !== 'number' || typeof y !== 'number') return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

/**
 * Appends a point to an active stroke, skipping exact duplicate consecutive
 * points (e.g. when RNGH fires `onBegin` and `onStart` at the same location).
 */
export function appendStrokePoint(
  stroke: NativeStroke | null,
  point: NativePoint
): NativeStroke {
  if (!stroke || stroke.length === 0) return [point];
  const last = stroke[stroke.length - 1];
  if (last.x === point.x && last.y === point.y) {
    return stroke;
  }
  return [...stroke, point];
}

function isSignificantNativeStroke(
  points: ReadonlyArray<StrokePoint>,
  minDistancePx: number
): boolean {
  if (!Array.isArray(points) || points.length === 0) return false;
  const threshold =
    Number.isFinite(minDistancePx) && minDistancePx > 0 ? minDistancePx : 0;
  if (threshold === 0) return true;
  if (points.length < 2) return false;

  let totalDistance = 0;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    if (
      !Number.isFinite(prev.x) ||
      !Number.isFinite(prev.y) ||
      !Number.isFinite(curr.x) ||
      !Number.isFinite(curr.y)
    ) {
      continue;
    }
    totalDistance += Math.hypot(curr.x - prev.x, curr.y - prev.y);
    if (totalDistance >= threshold) return true;
  }
  return false;
}

/**
 * Commits a finished or terminated active stroke onto `existingStrokes` when
 * non-empty and significant (first stroke is always kept if non-empty;
 * subsequent strokes must meet `minDistancePx` so micro-taps are ignored).
 */
export function finalizeNativeStroke(
  existingStrokes: ReadonlyArray<NativeStroke>,
  activeStroke: NativeStroke | null,
  minDistancePx: number = 8
): NativeStroke[] {
  if (!activeStroke || activeStroke.length === 0) {
    return [...existingStrokes];
  }
  const shouldKeep =
    existingStrokes.length === 0 ||
    isSignificantNativeStroke(activeStroke, minDistancePx);
  if (!shouldKeep) {
    return [...existingStrokes];
  }
  return [...existingStrokes, activeStroke];
}

/**
 * Configures an RNGH `Gesture.Pan()` for the full-screen drawing layer so it
 * activates immediately (`minDistance(0)`), stays active near screen edges
 * (`shouldCancelWhenOutside(false)`), and dispatches callbacks on the JS
 * thread (`runOnJS(true)`) without requiring Reanimated worklets.
 */
export function buildNativeDrawPanGesture(
  gestureBuilder: Pick<RNGHGestureBuilderLike, 'Pan'>,
  callbacks: NativeDrawPanCallbacks,
  enabled: boolean
): RNGHPanGestureLike {
  let pan = gestureBuilder.Pan();
  if (typeof pan.enabled === 'function') {
    pan = pan.enabled(enabled);
  }
  if (typeof pan.minDistance === 'function') {
    pan = pan.minDistance(NATIVE_DRAW_PAN_CONFIG.minDistance);
  }
  if (typeof pan.shouldCancelWhenOutside === 'function') {
    pan = pan.shouldCancelWhenOutside(
      NATIVE_DRAW_PAN_CONFIG.shouldCancelWhenOutside
    );
  }
  if (typeof pan.runOnJS === 'function') {
    pan = pan.runOnJS(NATIVE_DRAW_PAN_CONFIG.runOnJS);
  }
  // Do NOT set manualActivation(true): in RNGH v3 with runOnJS(true),
  // stateManager is omitted from touch callbacks and manualActivation would
  // permanently deadlock activation. Native minDistance(0) activates
  // synchronously on the UI thread; onTouchesDown still nudges stateManager
  // when available (RNGH v2).
  if (typeof pan.onTouchesDown === 'function') {
    pan = pan.onTouchesDown((_event, stateManager) => {
      try {
        stateManager?.activate?.();
      } catch {
        // Safe fallback: native minDistance(0) activates automatically
      }
    });
  }
  if (typeof pan.onBegin === 'function') {
    pan = pan.onBegin(callbacks.onBegin);
  }
  if (typeof pan.onStart === 'function') {
    pan = pan.onStart(callbacks.onStart);
  }
  if (typeof pan.onUpdate === 'function') {
    pan = pan.onUpdate(callbacks.onUpdate);
  }
  if (typeof pan.onEnd === 'function') {
    pan = pan.onEnd(callbacks.onEnd);
  }
  if (typeof pan.onFinalize === 'function') {
    pan = pan.onFinalize(callbacks.onFinalize);
  }
  return pan;
}

/**
 * Configures an RNGH composite gesture (`Exclusive(Pan, Tap)` with fallback to
 * `Race`) for the draggable Circle / Cancel pill so dragging moves the pill
 * while a quick tap arms or cancels without triggering a drag.
 */
export function buildNativePillGesture(
  gestureBuilder: RNGHGestureBuilderLike,
  callbacks: NativePillGestureCallbacks
): unknown {
  const readTranslation = (
    e: { translationX?: number; translationY?: number } | undefined
  ) => {
    const tx =
      e && typeof e.translationX === 'number' && Number.isFinite(e.translationX)
        ? e.translationX
        : 0;
    const ty =
      e && typeof e.translationY === 'number' && Number.isFinite(e.translationY)
        ? e.translationY
        : 0;
    return { tx, ty };
  };

  let pan = gestureBuilder.Pan();
  if (typeof pan.minDistance === 'function') {
    pan = pan.minDistance(PILL_DRAG_SLOP_PX);
  }
  if (typeof pan.shouldCancelWhenOutside === 'function') {
    pan = pan.shouldCancelWhenOutside(false);
  }
  if (typeof pan.runOnJS === 'function') {
    pan = pan.runOnJS(true);
  }
  if (typeof pan.onStart === 'function') {
    pan = pan.onStart(() => {
      callbacks.onDragStart();
    });
  }
  if (typeof pan.onUpdate === 'function') {
    pan = pan.onUpdate((e) => {
      const { tx, ty } = readTranslation(e);
      callbacks.onDragUpdate(tx, ty);
    });
  }
  if (typeof pan.onEnd === 'function') {
    pan = pan.onEnd((e) => {
      const { tx, ty } = readTranslation(e);
      callbacks.onDragUpdate(tx, ty);
    });
  }
  if (typeof pan.onFinalize === 'function') {
    pan = pan.onFinalize(() => {
      callbacks.onDragFinalize();
    });
  }

  let tap = gestureBuilder.Tap();
  if (typeof tap.maxDistance === 'function') {
    tap = tap.maxDistance(PILL_DRAG_SLOP_PX);
  }
  if (typeof tap.runOnJS === 'function') {
    tap = tap.runOnJS(true);
  }
  if (typeof tap.onEnd === 'function') {
    tap = tap.onEnd((e, success) => {
      // RNGH v2 passes boolean `success` as 2nd arg; RNGH v3 sets `e.canceled`.
      const succeeded =
        typeof success === 'boolean' ? success : !e?.canceled;
      if (succeeded) {
        callbacks.onTap();
      }
    });
  }

  if (typeof gestureBuilder.Exclusive === 'function') {
    return gestureBuilder.Exclusive(pan, tap);
  }
  if (typeof gestureBuilder.Race === 'function') {
    return gestureBuilder.Race(pan, tap);
  }
  return pan;
}

function getSafePillBounds(
  pillSize: NativeSize,
  screen: { width: number; height: number },
  bottomOffset: number,
  safeTop: number = PILL_SAFE_TOP
): { minX: number; maxX: number; minY: number; maxY: number } {
  const safeW = Number.isFinite(screen.width) && screen.width > 0 ? screen.width : 390;
  const safeH = Number.isFinite(screen.height) && screen.height > 0 ? screen.height : 844;
  const pw = Number.isFinite(pillSize.width) && pillSize.width > 0 ? pillSize.width : PILL_ARMED_SIZE;
  const ph = Number.isFinite(pillSize.height) && pillSize.height > 0 ? pillSize.height : PILL_HEIGHT;
  const safeBottomOffset =
    Number.isFinite(bottomOffset) && bottomOffset > 0 ? Math.round(bottomOffset) : 0;
  const resolvedTop =
    Number.isFinite(safeTop) && safeTop >= 0 ? Math.round(safeTop) : PILL_SAFE_TOP;

  const minX = PILL_EDGE_MARGIN;
  const maxX = Math.max(minX, safeW - PILL_EDGE_MARGIN - pw);
  const minY = resolvedTop;
  const maxY = Math.max(minY, safeH - (safeBottomOffset + PILL_DEFAULT_BOTTOM) - ph);
  return { minX, maxX, minY, maxY };
}

/**
 * Clamps a pill's top-left `{ x, y }` position inside the screen safe bounds.
 */
export function clampPillPosition(
  pos: NativePoint,
  pillSize: NativeSize,
  screen: { width: number; height: number },
  bottomOffset: number = 0,
  safeTop: number = PILL_SAFE_TOP
): NativePoint {
  const { minX, maxX, minY, maxY } = getSafePillBounds(
    pillSize,
    screen,
    bottomOffset,
    safeTop
  );
  const x = Number.isFinite(pos.x) ? pos.x : maxX;
  const y = Number.isFinite(pos.y) ? pos.y : maxY;
  return {
    x: Math.round(Math.min(maxX, Math.max(minX, x))),
    y: Math.round(Math.min(maxY, Math.max(minY, y))),
  };
}

/**
 * Computes the default resting corner position for the floating pill before
 * the user drags it.
 */
export function computeDefaultPillPosition(
  screen: { width: number; height: number },
  pillSize: NativeSize,
  position: FeedbackTouchTriggerPosition = 'bottom-right',
  bottomOffset: number = 0,
  safeTop: number = PILL_SAFE_TOP
): NativePoint {
  const { minX, maxX, maxY } = getSafePillBounds(
    pillSize,
    screen,
    bottomOffset,
    safeTop
  );
  return {
    x: Math.round(position === 'bottom-left' ? minX : maxX),
    y: Math.round(maxY),
  };
}

/**
 * Resolves the pill's starting top-left `{ x, y }` position when a drag begins.
 * Uses the stored dragged `pillPosition` when already dragged; otherwise
 * computes the resting anchor position from `computeDefaultPillPosition` using
 * the measured overlay box, pill size, corner, `bottomOffset`, and `safeTop`
 * (never relying on a potentially stale `onLayout` `y` coordinate).
 */
export function resolvePillDragStartPosition(
  pillPosition: NativePoint | null,
  layoutBox: { width: number; height: number },
  pillSize: NativeSize,
  position: FeedbackTouchTriggerPosition = 'bottom-right',
  bottomOffset: number = 0,
  safeTop: number = PILL_SAFE_TOP
): NativePoint {
  if (
    pillPosition &&
    Number.isFinite(pillPosition.x) &&
    Number.isFinite(pillPosition.y)
  ) {
    return { x: pillPosition.x, y: pillPosition.y };
  }
  return computeDefaultPillPosition(
    layoutBox,
    pillSize,
    position,
    bottomOffset,
    safeTop
  );
}

/**
 * Adjusts a user-dragged pill position when the pill transitions between its
 * wider idle state and compact 44pt armed chip, preserving its center point
 * and clamping inside the safe screen bounds.
 */
export function repositionPillForSizeChange(
  pos: NativePoint,
  fromSize: NativeSize,
  toSize: NativeSize,
  screen: { width: number; height: number },
  bottomOffset: number = 0,
  safeTop: number = PILL_SAFE_TOP
): NativePoint {
  const centerX = pos.x + fromSize.width / 2;
  const centerY = pos.y + fromSize.height / 2;
  return clampPillPosition(
    {
      x: centerX - toSize.width / 2,
      y: centerY - toSize.height / 2,
    },
    toSize,
    screen,
    bottomOffset,
    safeTop
  );
}

/**
 * Computes the initial horizontal translation offset (in px) so the armed
 * 44pt chip appears to morph directly out of the red ring icon in the idle
 * pill before settling at `0` (centered inside its touch target).
 */
export function computePillMorphOriginOffset(
  prevIdlePos: NativePoint | null | undefined,
  nextArmedPos: NativePoint | null | undefined
): number {
  if (
    !prevIdlePos ||
    !nextArmedPos ||
    !Number.isFinite(prevIdlePos.x) ||
    !Number.isFinite(nextArmedPos.x)
  ) {
    return 0;
  }
  const idleRingCenterX = prevIdlePos.x + PILL_IDLE_RING_CENTER_X;
  const armedCenterX = nextArmedPos.x + PILL_ARMED_SIZE / 2;
  const delta = Math.round(idleRingCenterX - armedCenterX);
  return Math.max(-64, Math.min(64, delta));
}

export interface NativeDockMorphStartTransform {
  translateX: number;
  translateY: number;
  scaleX: number;
  scaleY: number;
}

export const NATIVE_DOCK_MORPH_DURATION_MS = 240;
export const NATIVE_DOCK_ESTIMATED_HEIGHT = 112;

/**
 * Computes the initial transform (`translateX`, `translateY`, `scaleX`, `scaleY`)
 * so the red-bordered note dock card morphs smoothly out of the armed 44pt ✕
 * circle into its resting dock position using transform/opacity only.
 */
export function computeDockMorphStartTransform(input: {
  armedPos: NativePoint | null | undefined;
  layoutBox: NativeSize;
  dockBottom: number;
  dockAtTop: boolean;
  estimatedDockHeight?: number;
}): NativeDockMorphStartTransform {
  const { armedPos, layoutBox, dockBottom, dockAtTop } = input;
  const safeW =
    Number.isFinite(layoutBox.width) && layoutBox.width > 0
      ? layoutBox.width
      : 390;
  const safeH =
    Number.isFinite(layoutBox.height) && layoutBox.height > 0
      ? layoutBox.height
      : 844;
  const cardWidth = Math.max(PILL_ARMED_SIZE, safeW - 32);
  const cardHeight =
    typeof input.estimatedDockHeight === 'number' &&
    Number.isFinite(input.estimatedDockHeight) &&
    input.estimatedDockHeight > 0
      ? input.estimatedDockHeight
      : NATIVE_DOCK_ESTIMATED_HEIGHT;

  if (
    !armedPos ||
    !Number.isFinite(armedPos.x) ||
    !Number.isFinite(armedPos.y)
  ) {
    return {
      translateX: 0,
      translateY: dockAtTop ? -12 : 12,
      scaleX: 0.92,
      scaleY: 0.92,
    };
  }

  const armedCenterX = armedPos.x + PILL_ARMED_SIZE / 2;
  const armedCenterY = armedPos.y + PILL_ARMED_SIZE / 2;
  const dockCenterX = safeW / 2;
  const dockCenterY = dockAtTop
    ? 48 + cardHeight / 2
    : safeH - dockBottom - cardHeight / 2;

  const translateX = Math.round(
    Math.max(-safeW, Math.min(safeW, armedCenterX - dockCenterX))
  );
  const translateY = Math.round(
    Math.max(-safeH, Math.min(safeH, armedCenterY - dockCenterY))
  );
  const scaleX = Math.max(
    0.12,
    Math.min(1, Math.round((PILL_ARMED_SIZE / cardWidth) * 1000) / 1000)
  );
  const scaleY = Math.max(
    0.25,
    Math.min(1, Math.round((PILL_ARMED_SIZE / cardHeight) * 1000) / 1000)
  );

  return { translateX, translateY, scaleX, scaleY };
}
