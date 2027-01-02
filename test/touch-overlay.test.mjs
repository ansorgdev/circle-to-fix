import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  TOUCH_MIN_STROKE_DISTANCE_PX,
  WEB_TOAST_DOCK_GAP_PX,
  clientToPagePoint,
  computeAnchoredStrokeSvgTransform,
  computeNoteTextareaMaxHeight,
  computeSafeAreaBottomCss,
  computeSafeAreaTopCss,
  computeVisualViewportMetrics,
  computeWebToastBottomPx,
  isSignificantStroke,
  pageStrokesToClientStrokes,
  pageToClientPoint,
  resolveAnchoredStrokeClientPoints,
  selectBestAnchorCandidate,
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

describe('page-anchored stroke coordinate math', () => {
  it('converts client points to page coordinates and back across scroll offsets', () => {
    // Drawn at client (120, 240) when scrolled to (0, 300) -> page (120, 540)
    const pagePt = clientToPagePoint({ x: 120, y: 240 }, { x: 0, y: 300 });
    assert.deepEqual(pagePt, { x: 120, y: 540 });

    // User scrolls down another 150px (to y=450) -> element & stroke appear 150px higher in viewport
    const shiftedClient = pageToClientPoint(pagePt, { x: 0, y: 450 });
    assert.deepEqual(shiftedClient, { x: 120, y: 90 });

    // Scrolling back to original scroll restores exact original client coords
    assert.deepEqual(pageToClientPoint(pagePt, { x: 0, y: 300 }), {
      x: 120,
      y: 240,
    });
  });

  it('keeps multi-stroke points consistent when scrolling during or after drawing', () => {
    // Stroke started at scrollY=100, extended after scrolling to scrollY=160
    const p1 = clientToPagePoint({ x: 50, y: 200 }, { x: 10, y: 100 });
    const p2 = clientToPagePoint({ x: 80, y: 140 }, { x: 10, y: 160 });
    assert.deepEqual(p1, { x: 60, y: 300 });
    assert.deepEqual(p2, { x: 90, y: 300 }); // Same horizontal line in document space!

    // Convert to viewport client coordinates at capture time (scrollX=10, scrollY=220)
    const viewportStrokes = pageStrokesToClientStrokes([[p1, p2]], {
      x: 10,
      y: 220,
    });
    assert.deepEqual(viewportStrokes, [
      [
        { x: 50, y: 80 },
        { x: 80, y: 80 },
      ],
    ]);

    // Gracefully handles non-finite scroll values
    assert.deepEqual(
      clientToPagePoint({ x: 10, y: 20 }, { x: Number.NaN, y: Number.POSITIVE_INFINITY }),
      { x: 10, y: 20 }
    );
  });

  it('tracks element position and scale across scroll, browser zoom (80%/125%/150%), and window resize', () => {
    // At 100% zoom, button rect is (200, 300, 160x44); user circles around it
    const anchor = {
      rect: { left: 200, top: 300, width: 160, height: 44 },
      localPoints: [
        { x: -10, y: -6 },
        { x: 170, y: 50 },
      ],
    };
    const pagePoints = [
      { x: 190, y: 294 },
      { x: 370, y: 350 },
    ];

    // 1. Scroll down 120px: element moves up 120px, same size
    assert.deepEqual(
      resolveAnchoredStrokeClientPoints({
        pagePoints,
        scroll: { x: 0, y: 120 },
        anchor,
        currentAnchorRect: { left: 200, top: 180, width: 160, height: 44 },
      }),
      [
        { x: 190, y: 174 },
        { x: 370, y: 230 },
      ]
    );

    // 2. Window resize / 80% zoom: centered card shifts right (+100px) and scales 1.25x wider
    assert.deepEqual(
      resolveAnchoredStrokeClientPoints({
        pagePoints,
        scroll: { x: 0, y: 0 },
        anchor,
        currentAnchorRect: { left: 300, top: 280, width: 200, height: 55 },
      }),
      [
        { x: 287.5, y: 272.5 },
        { x: 512.5, y: 342.5 },
      ]
    );

    // 3. 150% zoom: viewport narrows, element shifts left and shrinks to 0.75x
    assert.deepEqual(
      resolveAnchoredStrokeClientPoints({
        pagePoints,
        scroll: { x: 0, y: 40 },
        anchor,
        currentAnchorRect: { left: 80, top: 220, width: 120, height: 33 },
      }),
      [
        { x: 72.5, y: 215.5 },
        { x: 207.5, y: 257.5 },
      ]
    );

    // 4. Disconnected / unmounted anchor falls back cleanly to page-coordinate anchoring
    assert.deepEqual(
      resolveAnchoredStrokeClientPoints({
        pagePoints,
        scroll: { x: 10, y: 50 },
        anchor,
        currentAnchorRect: null,
      }),
      [
        { x: 180, y: 244 },
        { x: 360, y: 300 },
      ]
    );
  });

  it('selects the circled interactive element over huge ancestor grid/page wrappers', () => {
    const viewport = { width: 1280, height: 800 };
    // Stroke drawn around the primary button (slightly off-center)
    const strokeBounds = { left: 64, top: 326, width: 158, height: 60 };
    const candidates = [
      {
        element: 'page-root-100vh',
        rect: { left: 0, top: 0, width: 1280, height: 800 },
        isInteractiveOrTagged: false,
      },
      {
        element: 'cards-grid',
        rect: { left: 48, top: 200, width: 1184, height: 220 },
        isInteractiveOrTagged: false,
      },
      {
        element: 'sample-card',
        rect: { left: 48, top: 200, width: 578, height: 220 },
        isInteractiveOrTagged: true,
      },
      {
        element: 'primary-button',
        rect: { left: 75, top: 336, width: 134, height: 39 },
        isInteractiveOrTagged: true,
      },
    ];

    const chosen = selectBestAnchorCandidate(candidates, strokeBounds, viewport);
    assert.equal(chosen?.element, 'primary-button');

    // When circling the whole sample card, selects sample-card over the page root / grid
    const cardStrokeBounds = { left: 40, top: 192, width: 594, height: 236 };
    const chosenCard = selectBestAnchorCandidate(
      candidates,
      cardStrokeBounds,
      viewport
    );
    assert.equal(chosenCard?.element, 'sample-card');

    // Skips huge page wrapper when circling empty background space
    const emptySpaceChosen = selectBestAnchorCandidate(
      [candidates[0]],
      { left: 900, top: 600, width: 120, height: 80 },
      viewport
    );
    assert.equal(emptySpaceChosen, null);
  });

  it('computes synchronous SVG group transforms matching anchored and fallback coordinates', () => {
    assert.equal(
      computeAnchoredStrokeSvgTransform({
        scroll: { x: 0, y: 120 },
        anchorRect: { left: 200, top: 300, width: 160, height: 44 },
        currentAnchorRect: { left: 300, top: 280, width: 200, height: 55 },
      }),
      'translate(300, 280) scale(1.25, 1.25)'
    );
    assert.equal(
      computeAnchoredStrokeSvgTransform({
        scroll: { x: 12, y: 180 },
        anchorRect: null,
        currentAnchorRect: null,
      }),
      'translate(-12, -180)'
    );
  });
});

describe('computeWebToastBottomPx', () => {
  it('places toast near bottom when no bottom dock is open', () => {
    assert.equal(
      computeWebToastBottomPx({
        hasBottomDock: false,
        dockBottomPx: 22,
        bottomOffset: 0,
      }),
      26
    );
    assert.equal(
      computeWebToastBottomPx({
        hasBottomDock: false,
        dockBottomPx: 62,
        bottomOffset: 48,
      }),
      74
    );
  });

  it('clears the note dock card with a consistent gap even as multiline dock height grows', () => {
    // Single-line dock at bottom=22, measured height=104 (clamped to min 108) -> 22 + 108 + 16 = 146
    const singleLine = computeWebToastBottomPx({
      hasBottomDock: true,
      dockBottomPx: 22,
      dockHeightPx: 104,
      bottomOffset: 0,
      isCompact: false,
    });
    assert.equal(singleLine, 22 + 108 + WEB_TOAST_DOCK_GAP_PX);
    assert.ok(singleLine >= 22 + 104 + WEB_TOAST_DOCK_GAP_PX);

    // Tall multiline dock (height=180) -> toast lifts cleanly above it without overlapping
    const multiLine = computeWebToastBottomPx({
      hasBottomDock: true,
      dockBottomPx: 22,
      dockHeightPx: 180,
      bottomOffset: 0,
      isCompact: false,
    });
    assert.equal(multiLine, 22 + 180 + WEB_TOAST_DOCK_GAP_PX);
  });
});
