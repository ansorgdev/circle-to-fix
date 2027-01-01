import type { FeedbackTouchTriggerMode } from './types';

export const TOUCH_MIN_STROKE_DISTANCE_PX = 8;

export interface VisualViewportMetricsInput {
  innerHeight: number;
  /**
   * Optional height of the layout viewport / fixed-position containing block
   * (e.g. a `position: fixed; inset: 0` container's `clientHeight` or
   * `document.documentElement.clientHeight`). When provided and positive,
   * occlusion is measured against this height so `position: fixed; bottom`
   * never over-lifts if `window.innerHeight` differs from the fixed containing block.
   */
  layoutViewportHeight?: number | null;
  visualViewportHeight?: number | null;
  visualViewportOffsetTop?: number | null;
}

export interface VisualViewportMetrics {
  /** Height in CSS px occluded at the bottom by a virtual keyboard (or 0). */
  keyboardInset: number;
  /** Top offset in CSS px of the visual viewport within the layout viewport. */
  topOffset: number;
}

export interface StrokePoint {
  x: number;
  y: number;
}

/**
 * Pure decision function for whether the floating touch trigger button should
 * be shown.
 *
 * - Hidden in `'never'` mode.
 * - Hidden while circle mode is already armed or while strokes are active.
 * - Shown in `'always'` mode when idle.
 * - In `'auto'` mode, shown only on coarse-pointer (touch) devices so desktop
 *   users see zero extra chrome.
 */
export function shouldShowTouchTrigger(
  mode: FeedbackTouchTriggerMode,
  isCoarsePointer: boolean,
  isArmed: boolean,
  hasStrokes: boolean
): boolean {
  if (mode === 'never') return false;
  if (isArmed || hasStrokes) return false;
  if (mode === 'always') return true;
  return Boolean(isCoarsePointer);
}

/**
 * Computes bottom keyboard inset and top visual-viewport offset from
 * the layout viewport (`layoutViewportHeight` / `window.innerHeight`) and
 * `window.visualViewport` measurements.
 */
export function computeVisualViewportMetrics(
  input: VisualViewportMetricsInput
): VisualViewportMetrics {
  const innerHeight =
    Number.isFinite(input.innerHeight) && input.innerHeight > 0
      ? input.innerHeight
      : 0;
  const layoutHeight =
    typeof input.layoutViewportHeight === 'number' &&
    Number.isFinite(input.layoutViewportHeight) &&
    input.layoutViewportHeight > 0
      ? input.layoutViewportHeight
      : innerHeight;
  if (layoutHeight <= 0) {
    return { keyboardInset: 0, topOffset: 0 };
  }

  const visualHeight =
    typeof input.visualViewportHeight === 'number' &&
    Number.isFinite(input.visualViewportHeight) &&
    input.visualViewportHeight > 0
      ? input.visualViewportHeight
      : layoutHeight;
  const offsetTop =
    typeof input.visualViewportOffsetTop === 'number' &&
    Number.isFinite(input.visualViewportOffsetTop) &&
    input.visualViewportOffsetTop > 0
      ? input.visualViewportOffsetTop
      : 0;

  // Measure the visual viewport bottom edge relative to the layout viewport
  // (`position: fixed` containing block):
  // - `resizes-visual`: layoutHeight stays fixed while visualHeight shrinks -> real gap.
  // - `resizes-content`: both shrink together -> gap is ~0 (fixed bottom already clears the keyboard).
  // - Ignore <= 1px fractional-DPR rounding noise (e.g. 2.625x/3.5x Android displays).
  const visualViewportBottom = offsetTop + visualHeight;
  const rawKeyboardInset = layoutHeight - visualViewportBottom;
  const keyboardInset =
    rawKeyboardInset > 1 ? Math.round(rawKeyboardInset) : 0;

  return {
    keyboardInset,
    topOffset: Math.max(0, Math.round(offsetTop)),
  };
}

/**
 * Returns whether a freehand stroke has enough total path length to count as an
 * intentional stroke (used to filter accidental touch micro-taps when strokes
 * already exist).
 */
export function isSignificantStroke(
  points: ReadonlyArray<StrokePoint>,
  minDistancePx: number = TOUCH_MIN_STROKE_DISTANCE_PX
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
 * Builds a safe-area-aware CSS `bottom` value for fixed bottom UI.
 *
 * When the virtual keyboard is open (`keyboardInsetPx > 0`), anchors directly
 * above the keyboard top (`basePx + keyboardInsetPx`) without adding
 * `env(safe-area-inset-bottom)` because the keyboard already overlaps the
 * bottom safe area.
 */
export function computeSafeAreaBottomCss(
  basePx: number,
  keyboardInsetPx: number = 0
): string {
  const safeBase = Number.isFinite(basePx) ? Math.max(0, Math.round(basePx)) : 0;
  const safeKeyboard =
    Number.isFinite(keyboardInsetPx) && keyboardInsetPx > 0
      ? Math.round(keyboardInsetPx)
      : 0;
  if (safeKeyboard > 0) {
    return `${safeBase + safeKeyboard}px`;
  }
  return `calc(${safeBase}px + env(safe-area-inset-bottom, 0px))`;
}

/**
 * Builds a safe-area-aware CSS `top` value, adding any visual viewport top
 * offset (e.g. when iOS Safari shifts the visual viewport while zoomed/keyboard open).
 */
export function computeSafeAreaTopCss(
  basePx: number,
  topOffsetPx: number = 0
): string {
  const safeBase = Number.isFinite(basePx) ? Math.max(0, Math.round(basePx)) : 0;
  const safeOffset =
    Number.isFinite(topOffsetPx) && topOffsetPx > 0
      ? Math.round(topOffsetPx)
      : 0;
  return `calc(${safeBase + safeOffset}px + env(safe-area-inset-top, 0px))`;
}

/**
 * Computes the maximum height for the auto-growing note textarea given the
 * available visual viewport height and whether the virtual keyboard is open.
 */
export function computeNoteTextareaMaxHeight(
  viewportHeight: number,
  keyboardOpen: boolean = false
): number {
  const safeHeight =
    Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 800;
  if (keyboardOpen) {
    return Math.min(220, Math.max(72, Math.round(safeHeight * 0.32)));
  }
  return Math.min(320, Math.max(120, Math.round(safeHeight * 0.4)));
}
