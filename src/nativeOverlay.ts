import type {
  FeedbackBounds,
  FeedbackCapturePayload,
  FeedbackViewport,
} from './types';
import type { StrokePoint } from './touchOverlay';

export type NativeStroke = StrokePoint[];

export type NativePlatformOS = 'ios' | 'android' | 'unknown';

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
 * when closed.
 */
export function computeNativeDockBottomOffset(
  baseBottomOffset: number,
  keyboardHeight: number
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
    return safeKeyboard + 12;
  }
  return safeBase + 20;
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
