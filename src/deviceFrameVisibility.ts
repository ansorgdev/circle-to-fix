import type { DeviceFrameSwitcherVisibility } from './types';

export const SWITCHER_HIDE_SCROLL_Y_PX = 48;
export const SWITCHER_REVEAL_EDGE_PX = 36;
export const SWITCHER_KEEP_OPEN_EDGE_PX = 84;
export const SWITCHER_REVEAL_HALF_WIDTH_PX = 180;
export const SWITCHER_KEEP_OPEN_HALF_WIDTH_PX = 220;
export const SWITCHER_INTERACTION_HOLD_MS = 1600;
export const SWITCHER_SCROLL_CLEAR_DELTA_PX = 12;
export const MOBILE_VIEWPORT_MAX_WIDTH_PX = 640;
export const MOBILE_TOUCH_VIEWPORT_MAX_WIDTH_PX = 1024;

/**
 * Returns true when the current viewport is already a mobile/touch screen where
 * rendering a desktop `Full / Phone / Tablet` device-frame switcher is redundant.
 */
export function isMobileViewportForDeviceFrame(params: {
  viewportWidth: number;
  isCoarsePointer: boolean;
}): boolean {
  const { viewportWidth, isCoarsePointer } = params;
  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) return false;
  if (viewportWidth < MOBILE_VIEWPORT_MAX_WIDTH_PX) return true;
  if (isCoarsePointer && viewportWidth <= MOBILE_TOUCH_VIEWPORT_MAX_WIDTH_PX) {
    return true;
  }
  return false;
}

export interface SwitcherVisibilityInput {
  /** Configured visibility mode (`'auto'` by default). */
  mode: DeviceFrameSwitcherVisibility;
  /** Whether a framed device preset (`phone` / `tablet`) or stage transition is active. */
  isFramedOrStageVisible: boolean;
  /** Current vertical scroll offset of the window in CSS pixels. */
  scrollY: number;
  /** Whether keyboard focus is currently inside the switcher bar. */
  focused: boolean;
  /** Whether the pointer is hovering the bar or within the bottom-center reveal zone. */
  pointerNear: boolean;
  /** Whether the user recently interacted with a preset or rotate button. */
  recentlyInteracted: boolean;
}

/**
 * Pure decision function for whether the floating bottom-center device switcher
 * bar should be visible.
 *
 * - In `'always'` mode, always visible.
 * - While a framed preset (`Phone` / `Tablet`) or stage transition is active,
 *   always visible so the user can always rotate or return to `Full`.
 * - In `Full` mode with `'auto'` visibility:
 *   - Visible at/near the top of the page (`scrollY <= SWITCHER_HIDE_SCROLL_Y_PX`),
 *     preserving default behavior on short apps (like the playground).
 *   - Hidden while scrolled down a long page so it never sits on top of page text
 *     as the user reads.
 *   - Re-shown immediately on keyboard focus, pointer proximity at bottom-center,
 *     or recent chip interaction.
 */
export function computeSwitcherVisible(
  input: SwitcherVisibilityInput
): boolean {
  if (input.mode === 'always') return true;
  if (input.isFramedOrStageVisible) return true;
  if (input.focused || input.pointerNear || input.recentlyInteracted) {
    return true;
  }
  const scrollY = Number.isFinite(input.scrollY)
    ? Math.max(0, input.scrollY)
    : 0;
  return scrollY <= SWITCHER_HIDE_SCROLL_Y_PX;
}

export interface PointerProximityInput {
  clientX: number;
  clientY: number;
  viewportWidth: number;
  viewportHeight: number;
  /** Whether the switcher bar is currently revealed (enables hysteresis). */
  currentlyRevealed: boolean;
}

/**
 * Determines whether a pointer coordinate should reveal (or keep revealed) the
 * bottom-center switcher bar when scrolled in Full mode.
 *
 * Uses a narrow bottom-center edge trigger (`SWITCHER_REVEAL_EDGE_PX`) to reveal
 * so moving over page controls near the bottom does not cause accidental pop-ups,
 * and a wider keep-open zone (`SWITCHER_KEEP_OPEN_EDGE_PX`) once revealed so
 * moving onto the buttons feels stable.
 */
export function isPointerNearSwitcherZone(
  input: PointerProximityInput
): boolean {
  const { clientX, clientY, viewportWidth, viewportHeight, currentlyRevealed } =
    input;
  if (
    !Number.isFinite(clientX) ||
    !Number.isFinite(clientY) ||
    !Number.isFinite(viewportWidth) ||
    !Number.isFinite(viewportHeight) ||
    viewportWidth <= 0 ||
    viewportHeight <= 0
  ) {
    return false;
  }

  const edgePx = currentlyRevealed
    ? SWITCHER_KEEP_OPEN_EDGE_PX
    : SWITCHER_REVEAL_EDGE_PX;
  const halfWidthPx = Math.min(
    viewportWidth / 2,
    currentlyRevealed
      ? SWITCHER_KEEP_OPEN_HALF_WIDTH_PX
      : SWITCHER_REVEAL_HALF_WIDTH_PX
  );

  const withinBottom =
    clientY >= viewportHeight - edgePx && clientY <= viewportHeight;
  const withinCenter = Math.abs(clientX - viewportWidth / 2) <= halfWidthPx;
  return withinBottom && withinCenter;
}

export interface SwitcherPresentationStyle {
  opacity: number;
  transform: string;
  pointerEvents: 'auto' | 'none';
  transition: string;
}

/**
 * Computes compositor-only presentation styles for the switcher container.
 * Uses zero layout-affecting properties and omits slide/fade animation when
 * `reducedMotion` is true.
 */
export function computeSwitcherPresentation(params: {
  visible: boolean;
  reducedMotion: boolean;
}): SwitcherPresentationStyle {
  const { visible, reducedMotion } = params;
  const translateY = !visible && !reducedMotion ? 16 : 0;
  return {
    opacity: visible ? 1 : 0,
    transform: `translate3d(-50%, ${translateY}px, 0)`,
    pointerEvents: visible ? 'auto' : 'none',
    transition: reducedMotion
      ? 'none'
      : 'opacity 180ms cubic-bezier(0.22, 1, 0.36, 1), transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
  };
}
