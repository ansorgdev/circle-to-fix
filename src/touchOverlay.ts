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

export interface ScrollOffset {
  x: number;
  y: number;
}

function sanitizeScrollValue(v: number): number {
  return Number.isFinite(v) ? v : 0;
}

/**
 * Converts a viewport-relative client point (`clientX`, `clientY`) into a
 * document-anchored page point so drawn circles move with page content on scroll.
 */
export function clientToPagePoint(
  client: StrokePoint,
  scroll: ScrollOffset
): StrokePoint {
  return {
    x: client.x + sanitizeScrollValue(scroll.x),
    y: client.y + sanitizeScrollValue(scroll.y),
  };
}

/**
 * Converts a document-anchored page point back into viewport-relative client
 * coordinates for a given scroll offset.
 */
export function pageToClientPoint(
  page: StrokePoint,
  scroll: ScrollOffset
): StrokePoint {
  return {
    x: page.x - sanitizeScrollValue(scroll.x),
    y: page.y - sanitizeScrollValue(scroll.y),
  };
}

/**
 * Converts an array of page-anchored strokes into viewport-relative client
 * strokes at the given scroll offset (used when capturing viewport screenshots
 * and inspecting DOM elements under the circle).
 */
export function pageStrokesToClientStrokes(
  strokes: ReadonlyArray<ReadonlyArray<StrokePoint>>,
  scroll: ScrollOffset
): StrokePoint[][] {
  const sx = sanitizeScrollValue(scroll.x);
  const sy = sanitizeScrollValue(scroll.y);
  return strokes.map((stroke) =>
    stroke.map((pt) => ({
      x: pt.x - sx,
      y: pt.y - sy,
    }))
  );
}

export interface AnchorRectLike {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface StrokeAnchorSnapshot {
  /** Anchor element's `getBoundingClientRect()` at the time the stroke was drawn. */
  rect: AnchorRectLike;
  /** Stroke points stored as `(x - rect.left, y - rect.top)` offsets at draw time. */
  localPoints: ReadonlyArray<StrokePoint>;
}

function isValidAnchorRect(
  rect: AnchorRectLike | null | undefined
): rect is AnchorRectLike {
  return Boolean(
    rect &&
      Number.isFinite(rect.left) &&
      Number.isFinite(rect.top) &&
      Number.isFinite(rect.width) &&
      Number.isFinite(rect.height) &&
      rect.width >= 8 &&
      rect.height >= 8
  );
}

export interface AnchorCandidateLike<T = unknown> {
  element: T;
  rect: AnchorRectLike;
  isInteractiveOrTagged?: boolean;
}

/**
 * Selects the DOM element that best matches a drawn stroke's bounding box so
 * circles stay glued to the actual circled element (e.g. a button or input)
 * rather than a huge ancestor grid/page wrapper that distorts on zoom/reflow.
 */
export function selectBestAnchorCandidate<T>(
  candidates: ReadonlyArray<AnchorCandidateLike<T>>,
  strokeBounds: AnchorRectLike,
  viewport: { width: number; height: number }
): AnchorCandidateLike<T> | null {
  if (!candidates.length || !isValidAnchorRect(strokeBounds)) {
    return null;
  }
  const strokeArea = strokeBounds.width * strokeBounds.height;
  const strokeRight = strokeBounds.left + strokeBounds.width;
  const strokeBottom = strokeBounds.top + strokeBounds.height;
  const vpArea =
    Number.isFinite(viewport.width) &&
    Number.isFinite(viewport.height) &&
    viewport.width > 0 &&
    viewport.height > 0
      ? viewport.width * viewport.height
      : 0;

  let best: AnchorCandidateLike<T> | null = null;
  let bestScore = 0;

  for (const cand of candidates) {
    const r = cand.rect;
    if (!isValidAnchorRect(r)) continue;
    const elArea = r.width * r.height;

    // Skip huge page/viewport wrappers when the user circled a smaller region
    if (
      vpArea > 0 &&
      elArea > vpArea * 0.65 &&
      strokeArea < vpArea * 0.35
    ) {
      continue;
    }

    const interLeft = Math.max(strokeBounds.left, r.left);
    const interTop = Math.max(strokeBounds.top, r.top);
    const interRight = Math.min(strokeRight, r.left + r.width);
    const interBottom = Math.min(strokeBottom, r.top + r.height);
    const interW = Math.max(0, interRight - interLeft);
    const interH = Math.max(0, interBottom - interTop);
    const interArea = interW * interH;
    if (interArea <= 0) continue;

    const unionArea = strokeArea + elArea - interArea;
    if (unionArea <= 0) continue;

    const iou = interArea / unionArea;
    const coverage = interArea / Math.min(strokeArea, elArea);
    // Reject tiny overlaps with huge unrelated ancestors
    if (iou < 0.05 && !(cand.isInteractiveOrTagged && coverage >= 0.6)) {
      continue;
    }

    let score = iou;
    if (cand.isInteractiveOrTagged && coverage >= 0.5) {
      score += 0.25;
    }

    if (score > bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return best;
}

/**
 * Computes the SVG `transform` attribute string for a committed stroke group so
 * DOM updates can be applied synchronously inside `ResizeObserver` / `resize` /
 * `scroll` callbacks before paint (zero rAF / React re-render ghost frame).
 *
 * Matches `resolveAnchoredStrokeClientPoints` identically:
 * - Anchored strokes render their draw-time `localPoints` and transform via
 *   `translate(currentRect.left, currentRect.top) scale(scaleX, scaleY)`.
 * - Unanchored strokes render their `pagePoints` and transform via
 *   `translate(-scroll.x, -scroll.y)`.
 */
export function computeAnchoredStrokeSvgTransform(input: {
  scroll: ScrollOffset;
  anchorRect?: AnchorRectLike | null;
  currentAnchorRect?: AnchorRectLike | null;
}): string {
  const { scroll, anchorRect, currentAnchorRect } = input;
  if (isValidAnchorRect(anchorRect) && isValidAnchorRect(currentAnchorRect)) {
    const rawScaleX = currentAnchorRect.width / anchorRect.width;
    const rawScaleY = currentAnchorRect.height / anchorRect.height;
    const scaleX = Math.max(0.25, Math.min(4, rawScaleX));
    const scaleY = Math.max(0.25, Math.min(4, rawScaleY));
    return `translate(${currentAnchorRect.left}, ${currentAnchorRect.top}) scale(${scaleX}, ${scaleY})`;
  }
  const sx = sanitizeScrollValue(scroll.x);
  const sy = sanitizeScrollValue(scroll.y);
  return `translate(${-sx}, ${-sy})`;
}

/**
 * Resolves a committed stroke's current viewport-relative client points so
 * drawn circles stay locked to their target element across page scroll,
 * inner container scroll, browser zoom (Ctrl+/-), and window resize.
 *
 * When a valid live anchor rect is available, maps each draw-time local offset
 * onto the anchor's current rect (scaling proportionally if the element resized
 * under zoom/reflow). Otherwise falls back cleanly to page-coordinate anchoring.
 */
export function resolveAnchoredStrokeClientPoints(input: {
  pagePoints: ReadonlyArray<StrokePoint>;
  scroll: ScrollOffset;
  anchor?: StrokeAnchorSnapshot | null;
  currentAnchorRect?: AnchorRectLike | null;
}): StrokePoint[] {
  const { pagePoints, scroll, anchor, currentAnchorRect } = input;
  if (
    anchor &&
    anchor.localPoints.length > 0 &&
    isValidAnchorRect(anchor.rect) &&
    isValidAnchorRect(currentAnchorRect)
  ) {
    const rawScaleX = currentAnchorRect.width / anchor.rect.width;
    const rawScaleY = currentAnchorRect.height / anchor.rect.height;
    const scaleX = Math.max(0.25, Math.min(4, rawScaleX));
    const scaleY = Math.max(0.25, Math.min(4, rawScaleY));
    return anchor.localPoints.map((pt) => ({
      x: currentAnchorRect.left + pt.x * scaleX,
      y: currentAnchorRect.top + pt.y * scaleY,
    }));
  }

  const sx = sanitizeScrollValue(scroll.x);
  const sy = sanitizeScrollValue(scroll.y);
  return pagePoints.map((pt) => ({
    x: pt.x - sx,
    y: pt.y - sy,
  }));
}

export const WEB_TOAST_DOCK_GAP_PX = 16;

/**
 * Computes the CSS `bottom` offset (px) for web confirmation/error toasts so
 * they sit cleanly above the note dock card (never crowding or overlapping the
 * input, even when multiline), or rest cleanly near the bottom when no dock is open.
 */
export function computeWebToastBottomPx(input: {
  hasBottomDock: boolean;
  dockBottomPx: number;
  dockHeightPx?: number;
  bottomOffset?: number;
  isCompact?: boolean;
}): number {
  const safeBottomOffset =
    typeof input.bottomOffset === 'number' &&
    Number.isFinite(input.bottomOffset) &&
    input.bottomOffset > 0
      ? Math.round(input.bottomOffset)
      : 0;
  if (!input.hasBottomDock) {
    return safeBottomOffset + 26;
  }
  const safeDockBottom =
    Number.isFinite(input.dockBottomPx) && input.dockBottomPx >= 0
      ? Math.round(input.dockBottomPx)
      : safeBottomOffset + (input.isCompact ? 16 : 22);
  const minDockHeight = input.isCompact ? 116 : 108;
  const measuredHeight =
    typeof input.dockHeightPx === 'number' &&
    Number.isFinite(input.dockHeightPx) &&
    input.dockHeightPx > 0
      ? Math.ceil(input.dockHeightPx)
      : minDockHeight;
  return safeDockBottom + Math.max(measuredHeight, minDockHeight) + WEB_TOAST_DOCK_GAP_PX;
}
