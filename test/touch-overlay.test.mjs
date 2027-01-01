import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  TOUCH_MIN_STROKE_DISTANCE_PX,
  computeNoteTextareaMaxHeight,
  computeSafeAreaBottomCss,
  computeSafeAreaTopCss,
  computeVisualViewportMetrics,
  isSignificantStroke,
  shouldShowTouchTrigger,
} from '../src/touchOverlay.ts';

describe('shouldShowTouchTrigger', () => {
  it('shows in auto mode only on coarse-pointer devices when idle', () => {
    assert.equal(shouldShowTouchTrigger('auto', true, false, false), true);
    assert.equal(shouldShowTouchTrigger('auto', false, false, false), false);
  });

  it('hides while armed or while strokes exist in all modes', () => {
    assert.equal(shouldShowTouchTrigger('auto', true, true, false), false);
    assert.equal(shouldShowTouchTrigger('auto', true, false, true), false);
    assert.equal(shouldShowTouchTrigger('auto', true, true, true), false);
    assert.equal(shouldShowTouchTrigger('always', false, true, false), false);
    assert.equal(shouldShowTouchTrigger('always', false, false, true), false);
  });

  it('respects always and never modes', () => {
    assert.equal(shouldShowTouchTrigger('always', false, false, false), true);
    assert.equal(shouldShowTouchTrigger('always', true, false, false), true);
    assert.equal(shouldShowTouchTrigger('never', true, false, false), false);
    assert.equal(shouldShowTouchTrigger('never', false, false, false), false);
  });
});

describe('computeVisualViewportMetrics', () => {
  it('returns zero insets when keyboard is closed or visualViewport is absent', () => {
    assert.deepEqual(
      computeVisualViewportMetrics({
        innerHeight: 844,
        visualViewportHeight: 844,
        visualViewportOffsetTop: 0,
      }),
      { keyboardInset: 0, topOffset: 0 }
    );
    assert.deepEqual(
      computeVisualViewportMetrics({
        innerHeight: 844,
      }),
      { keyboardInset: 0, topOffset: 0 }
    );
  });

  it('computes keyboardInset in visual-resize mode (innerHeight fixed, vv shrinks, offsetTop 0)', () => {
    assert.deepEqual(
      computeVisualViewportMetrics({
        innerHeight: 844,
        visualViewportHeight: 508,
        visualViewportOffsetTop: 0,
      }),
      { keyboardInset: 336, topOffset: 0 }
    );
    assert.deepEqual(
      computeVisualViewportMetrics({
        innerHeight: 844,
        layoutViewportHeight: 844,
        visualViewportHeight: 508,
        visualViewportOffsetTop: 0,
      }),
      { keyboardInset: 336, topOffset: 0 }
    );
  });

  it('returns zero lift in content-resize mode (both innerHeight and vv shrink by the same amount)', () => {
    // Chrome Android / WebView resizes-content: layout viewport and visualViewport both shrink
    // by the keyboard height (844 -> 508), so fixed bottom already sits above the keyboard.
    assert.deepEqual(
      computeVisualViewportMetrics({
        innerHeight: 508,
        visualViewportHeight: 508,
        visualViewportOffsetTop: 0,
      }),
      { keyboardInset: 0, topOffset: 0 }
    );
    assert.deepEqual(
      computeVisualViewportMetrics({
        innerHeight: 508,
        layoutViewportHeight: 508,
        visualViewportHeight: 508,
        visualViewportOffsetTop: 0,
      }),
      { keyboardInset: 0, topOffset: 0 }
    );
    // Fractional-DPR subpixel delta (e.g. Pixel 7 Pro 2.625x/3.5x) should not false-trigger lift.
    assert.deepEqual(
      computeVisualViewportMetrics({
        innerHeight: 508,
        layoutViewportHeight: 508,
        visualViewportHeight: 507.24,
        visualViewportOffsetTop: 0,
      }),
      { keyboardInset: 0, topOffset: 0 }
    );
  });

  it('anchors occlusion to layoutViewportHeight so Chrome Android never double-lifts or overshoots', () => {
    // Content-mode where fixed containing block already shrank to 508 while innerHeight lags at 844.
    assert.deepEqual(
      computeVisualViewportMetrics({
        innerHeight: 844,
        layoutViewportHeight: 508,
        visualViewportHeight: 508,
        visualViewportOffsetTop: 0,
      }),
      { keyboardInset: 0, topOffset: 0 }
    );
    // Visual-mode where dynamic browser chrome makes fixed containing block (788) smaller than innerHeight (844).
    assert.deepEqual(
      computeVisualViewportMetrics({
        innerHeight: 844,
        layoutViewportHeight: 788,
        visualViewportHeight: 452,
        visualViewportOffsetTop: 0,
      }),
      { keyboardInset: 336, topOffset: 0 }
    );
  });

  it('positions accurately during iOS-style visualViewport panning (offsetTop > 0)', () => {
    assert.deepEqual(
      computeVisualViewportMetrics({
        innerHeight: 844,
        visualViewportHeight: 500,
        visualViewportOffsetTop: 44,
      }),
      { keyboardInset: 300, topOffset: 44 }
    );
    // Fully panned to bottom of layout viewport -> no extra bottom lift needed.
    assert.deepEqual(
      computeVisualViewportMetrics({
        innerHeight: 844,
        visualViewportHeight: 500,
        visualViewportOffsetTop: 344,
      }),
      { keyboardInset: 0, topOffset: 344 }
    );
  });

  it('safely handles transient overshoots, zero, negative, and NaN/Infinity metrics', () => {
    assert.deepEqual(
      computeVisualViewportMetrics({
        innerHeight: 844,
        visualViewportHeight: 900,
        visualViewportOffsetTop: -12,
      }),
      { keyboardInset: 0, topOffset: 0 }
    );
    assert.deepEqual(
      computeVisualViewportMetrics({
        innerHeight: Number.NaN,
        visualViewportHeight: Number.NaN,
        visualViewportOffsetTop: Number.NaN,
      }),
      { keyboardInset: 0, topOffset: 0 }
    );
    assert.deepEqual(
      computeVisualViewportMetrics({
        innerHeight: 0,
        layoutViewportHeight: Number.NaN,
        visualViewportHeight: 500,
        visualViewportOffsetTop: 44,
      }),
      { keyboardInset: 0, topOffset: 0 }
    );
    assert.deepEqual(
      computeVisualViewportMetrics({
        innerHeight: Number.POSITIVE_INFINITY,
        layoutViewportHeight: -100,
        visualViewportHeight: Number.NEGATIVE_INFINITY,
        visualViewportOffsetTop: Number.POSITIVE_INFINITY,
      }),
      { keyboardInset: 0, topOffset: 0 }
    );
  });
});

describe('isSignificantStroke', () => {
  it('filters empty strokes, single-point taps, and micro-drags below threshold', () => {
    assert.equal(isSignificantStroke([], TOUCH_MIN_STROKE_DISTANCE_PX), false);
    assert.equal(
      isSignificantStroke([{ x: 100, y: 100 }], TOUCH_MIN_STROKE_DISTANCE_PX),
      false
    );
    assert.equal(
      isSignificantStroke(
        [
          { x: 100, y: 100 },
          { x: 104, y: 103 },
        ],
        8
      ),
      false
    );
  });

  it('accepts strokes whose cumulative path length meets or exceeds threshold', () => {
    assert.equal(
      isSignificantStroke(
        [
          { x: 100, y: 100 },
          { x: 108, y: 100 },
        ],
        8
      ),
      true
    );
    // Multi-segment small loop whose total length exceeds 8px even though end == start
    assert.equal(
      isSignificantStroke(
        [
          { x: 10, y: 10 },
          { x: 14, y: 10 },
          { x: 14, y: 14 },
          { x: 10, y: 14 },
          { x: 10, y: 10 },
        ],
        8
      ),
      true
    );
  });

  it('allows zero threshold for non-empty strokes and ignores non-finite points', () => {
    assert.equal(isSignificantStroke([{ x: 1, y: 1 }], 0), true);
    assert.equal(
      isSignificantStroke(
        [
          { x: Number.NaN, y: 0 },
          { x: 10, y: 10 },
          { x: 25, y: 10 },
        ],
        8
      ),
      true
    );
  });
});

describe('safe-area and textarea height helpers', () => {
  it('uses safe-area-inset-bottom only when keyboard is closed and never adds it on top of a keyboard inset', () => {
    assert.equal(
      computeSafeAreaBottomCss(16),
      'calc(16px + env(safe-area-inset-bottom, 0px))'
    );
    assert.equal(
      computeSafeAreaBottomCss(16, 0),
      'calc(16px + env(safe-area-inset-bottom, 0px))'
    );
    assert.equal(computeSafeAreaBottomCss(16, 320), '336px');
    assert.equal(computeSafeAreaBottomCss(22, 280), '302px');
    // Small keyboard inset should not fall back to a larger safe-area-inset-bottom.
    assert.equal(computeSafeAreaBottomCss(16, 12), '28px');
    assert.equal(
      computeSafeAreaBottomCss(16, 320).includes('safe-area-inset-bottom'),
      false
    );
    assert.equal(
      computeSafeAreaBottomCss(-10, -5),
      'calc(0px + env(safe-area-inset-bottom, 0px))'
    );
    assert.equal(
      computeSafeAreaBottomCss(16, Number.NaN),
      'calc(16px + env(safe-area-inset-bottom, 0px))'
    );
  });

  it('formats top CSS with safe-area-inset-top and visualViewport offsetTop', () => {
    assert.equal(
      computeSafeAreaTopCss(16),
      'calc(16px + env(safe-area-inset-top, 0px))'
    );
    assert.equal(
      computeSafeAreaTopCss(16, 42),
      'calc(58px + env(safe-area-inset-top, 0px))'
    );
  });

  it('caps textarea maxHeight appropriately when keyboard is closed vs open', () => {
    assert.equal(computeNoteTextareaMaxHeight(1000, false), 320);
    assert.equal(computeNoteTextareaMaxHeight(500, false), 200);
    assert.equal(computeNoteTextareaMaxHeight(200, false), 120);
    assert.equal(computeNoteTextareaMaxHeight(350, true), 112);
    assert.equal(computeNoteTextareaMaxHeight(150, true), 72);
    assert.equal(computeNoteTextareaMaxHeight(900, true), 220);
  });
});
