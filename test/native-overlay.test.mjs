import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createFeedbackServer } from '../scripts/feedback-server.mjs';
import {
  MAX_OVERLAY_SCREEN_RATIO,
  NATIVE_DOCK_ANDROID_KEYBOARD_CUSHION,
  NATIVE_DOCK_ANIM_DURATION_MS,
  NATIVE_DOCK_KEYBOARD_GAP,
  NATIVE_DRAW_PAN_CONFIG,
  PILL_ARMED_SIZE,
  PILL_DEFAULT_BOTTOM,
  PILL_DRAG_SLOP_PX,
  PILL_EDGE_MARGIN,
  PILL_HEIGHT,
  PILL_IDLE_DEFAULT_WIDTH,
  PILL_IDLE_RING_CENTER_X,
  PILL_IDLE_RING_SIZE,
  PILL_SAFE_TOP,
  appendStrokePoint,
  buildNativeDrawPanGesture,
  buildNativeFeedbackPayload,
  buildNativePillGesture,
  clampPillPosition,
  computeDefaultPillPosition,
  computeDockMorphStartTransform,
  computeNativeDockBottomOffset,
  computeNativeDockLift,
  computeNormalizedBounds,
  computePillMorphOriginOffset,
  computeStrokeBounds,
  estimateInitialKeyboardHeight,
  extractGesturePoint,
  finalizeNativeStroke,
  normalizeImageDataUrl,
  normalizePlatform,
  readNativeEnvEndpoint,
  readNativeEnvToken,
  repositionPillForSizeChange,
  resolveDockAnimationDuration,
  resolvePillDragStartPosition,
  resolveSafeOverlaySize,
  resolveViewShotModule,
  sanitizeWindowSize,
  shouldUpdateDockLift,
  strokeToSvgPath,
} from '../src/nativeOverlay.ts';
import {
  fetchFeedbackCapabilities,
  formatShortThreadId,
  mergeDictationTranscript,
  resolveCapabilitiesEndpoint,
} from '../src/feedbackClient.ts';
import {
  TOUCH_MIN_STROKE_DISTANCE_PX,
  isSignificantStroke,
  shouldShowTouchTrigger,
} from '../src/touchOverlay.ts';

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('native stroke geometry helpers', () => {
  it('converts strokes into smooth SVG path data and ignores non-finite points', () => {
    assert.equal(strokeToSvgPath([]), '');
    assert.equal(
      strokeToSvgPath([{ x: 10, y: 20 }]),
      'M 10.0 20.0 L 10.1 20.1'
    );
    assert.equal(
      strokeToSvgPath([
        { x: 0, y: 0 },
        { x: 10, y: 20 },
        { x: 30, y: 40 },
      ]),
      'M 0.0 0.0 Q 0.0 0.0 5.0 10.0 Q 10.0 20.0 20.0 30.0 L 30.0 40.0'
    );
    assert.equal(
      strokeToSvgPath([
        { x: Number.NaN, y: 0 },
        { x: 12, y: 34 },
      ]),
      'M 12.0 34.0 L 12.1 34.1'
    );
  });

  it('computes screen-point bounds across multiple strokes', () => {
    assert.equal(computeStrokeBounds([]), null);
    assert.equal(computeStrokeBounds([[]]), null);
    assert.deepEqual(
      computeStrokeBounds([
        [
          { x: 50.2, y: 100.4 },
          { x: 120.7, y: 150.6 },
        ],
        [
          { x: 40.1, y: 110.0 },
          { x: 180.9, y: 210.2 },
        ],
      ]),
      { x: 40, y: 100, width: 141, height: 110 }
    );
    // Single point produces a 1x1 minimum rect
    assert.deepEqual(computeStrokeBounds([[{ x: 25, y: 75 }]]), {
      x: 25,
      y: 75,
      width: 1,
      height: 1,
    });
  });

  it('normalizes bounds into [0, 1] viewport coordinates and clamps out-of-bounds values', () => {
    assert.equal(computeNormalizedBounds(null, { width: 390, height: 844 }), null);
    assert.equal(
      computeNormalizedBounds(
        { x: 10, y: 20, width: 30, height: 40 },
        { width: 0, height: 844 }
      ),
      null
    );
    assert.deepEqual(
      computeNormalizedBounds(
        { x: 100, y: 200, width: 200, height: 100 },
        { width: 400, height: 800 }
      ),
      { x: 0.25, y: 0.25, width: 0.5, height: 0.125 }
    );
    assert.deepEqual(
      computeNormalizedBounds(
        { x: -20, y: 750, width: 500, height: 200 },
        { width: 400, height: 800 }
      ),
      { x: 0, y: 0.9375, width: 1, height: 0.0625 }
    );
  });
});

describe('native env, image, and dock helpers', () => {
  it('normalizes raw base64 and existing data URLs', () => {
    assert.equal(normalizeImageDataUrl(null), null);
    assert.equal(normalizeImageDataUrl('   '), null);
    assert.equal(
      normalizeImageDataUrl(TINY_PNG_BASE64),
      `data:image/png;base64,${TINY_PNG_BASE64}`
    );
    const existing = `data:image/jpeg;base64,${TINY_PNG_BASE64}`;
    assert.equal(normalizeImageDataUrl(existing), existing);
  });

  it('normalizes platform OS names', () => {
    assert.equal(normalizePlatform('ios'), 'ios');
    assert.equal(normalizePlatform('Android'), 'android');
    assert.equal(normalizePlatform('web'), 'unknown');
    assert.equal(normalizePlatform(undefined), 'unknown');
  });

  it('computes native dock bottom offset above keyboard or with bottomOffset', () => {
    assert.equal(computeNativeDockBottomOffset(0, 0), 20);
    assert.equal(computeNativeDockBottomOffset(48, 0), 68);
    assert.equal(
      computeNativeDockBottomOffset(48, 310),
      310 + NATIVE_DOCK_KEYBOARD_GAP
    );
    assert.equal(
      computeNativeDockBottomOffset(48, 310, 'ios'),
      310 + NATIVE_DOCK_KEYBOARD_GAP
    );
    assert.equal(
      computeNativeDockBottomOffset(48, 310, 'android'),
      310 + NATIVE_DOCK_KEYBOARD_GAP + NATIVE_DOCK_ANDROID_KEYBOARD_CUSHION
    );
    assert.equal(computeNativeDockBottomOffset(-10, -5), 20);
  });

  it('resolves captureScreen from named-export and default-only react-native-view-shot shapes', async () => {
    // Named export alongside default ViewShot React component (react-native-view-shot@6.x)
    const ViewShotComponent = function ViewShot() {
      return null;
    };
    const namedCapture = async () => 'named-base64';
    const namedResolved = resolveViewShotModule({
      default: ViewShotComponent,
      captureScreen: namedCapture,
    });
    assert.ok(namedResolved);
    assert.equal(await namedResolved.captureScreen(), 'named-base64');

    // Default-only namespace export
    const defaultCapture = async () => 'default-base64';
    const defaultResolved = resolveViewShotModule({
      default: { captureScreen: defaultCapture },
    });
    assert.ok(defaultResolved);
    assert.equal(await defaultResolved.captureScreen(), 'default-base64');

    // Invalid / missing shapes return null
    assert.equal(resolveViewShotModule(null), null);
    assert.equal(resolveViewShotModule(undefined), null);
    assert.equal(resolveViewShotModule({}), null);
    assert.equal(resolveViewShotModule({ default: ViewShotComponent }), null);
  });

  it('reads EXPO_PUBLIC endpoint and token env vars with expected precedence', () => {
    assert.equal(
      readNativeEnvEndpoint({
        EXPO_PUBLIC_CIRCLE_TO_FIX_ENDPOINT: ' http://192.168.1.5:4545/feedback ',
        VITE_CIRCLE_TO_FIX_ENDPOINT: 'http://127.0.0.1:4545/feedback',
      }),
      'http://192.168.1.5:4545/feedback'
    );
    assert.equal(
      readNativeEnvToken({
        EXPO_PUBLIC_CIRCLE_TO_FIX_TOKEN: 'tok_expo_123',
        NEXT_PUBLIC_CIRCLE_TO_FIX_TOKEN: 'tok_next_456',
      }),
      'tok_expo_123'
    );
    assert.equal(readNativeEnvEndpoint({}), undefined);
    assert.equal(readNativeEnvToken({ EXPO_PUBLIC_CIRCLE_TO_FIX_TOKEN: '   ' }), undefined);
  });
});

describe('touch trigger & stroke filtering reuse for native', () => {
  it('shows touch trigger by default in auto mode on native (coarse pointer assumed)', () => {
    assert.equal(shouldShowTouchTrigger('auto', true, false, false), true);
    assert.equal(shouldShowTouchTrigger('always', true, false, false), true);
    assert.equal(shouldShowTouchTrigger('never', true, false, false), false);
    assert.equal(shouldShowTouchTrigger('auto', true, true, false), false);
    assert.equal(shouldShowTouchTrigger('auto', true, false, true), false);
  });

  it('filters micro-taps below touch stroke threshold', () => {
    assert.equal(
      isSignificantStroke(
        [
          { x: 100, y: 100 },
          { x: 102, y: 102 },
        ],
        TOUCH_MIN_STROKE_DISTANCE_PX
      ),
      false
    );
    assert.equal(
      isSignificantStroke(
        [
          { x: 100, y: 100 },
          { x: 120, y: 100 },
        ],
        TOUCH_MIN_STROKE_DISTANCE_PX
      ),
      true
    );
  });
});

describe('buildNativeFeedbackPayload & receiver compatibility', () => {
  it('builds a receiver-compatible payload without DOM fields and includes native metadata', () => {
    const payload = buildNativeFeedbackPayload({
      imageDataUrl: TINY_PNG_BASE64,
      captureError: null,
      note: '  Speed gauge clips on small screens  ',
      strokes: [
        [
          { x: 40, y: 100 },
          { x: 240, y: 300 },
        ],
        [
          { x: 100, y: 120 },
          { x: 180, y: 220 },
        ],
      ],
      screen: { width: 400, height: 800, scale: 3 },
      platform: 'ios',
      appState: { route: '/speedometer', gpsLocked: true },
    });

    assert.equal(payload.imageDataUrl, `data:image/png;base64,${TINY_PNG_BASE64}`);
    assert.equal(payload.captureError, null);
    assert.equal(payload.note, 'Speed gauge clips on small screens');
    assert.deepEqual(payload.bounds, { x: 40, y: 100, width: 200, height: 200 });
    assert.equal(payload.strokeCount, 2);
    assert.deepEqual(payload.elementsUnderCircle, []);
    assert.equal(payload.designContext, null);
    assert.deepEqual(payload.viewport, {
      width: 400,
      height: 800,
      devicePixelRatio: 3,
    });
    assert.equal(payload.url, 'native://ios');
    assert.deepEqual(payload.appState, {
      route: '/speedometer',
      gpsLocked: true,
      platform: 'ios',
      native: {
        platform: 'ios',
        screen: { width: 400, height: 800, scale: 3 },
        strokeCount: 2,
        normalizedBounds: { x: 0.1, y: 0.125, width: 0.5, height: 0.25 },
      },
    });
  });

  it('POSTs a native payload to the local receiver and persists PNG + JSON cleanly', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c2f-native-test-'));
    const token = 'native-test-token-123456';
    const server = createFeedbackServer({
      feedbackDir: dir,
      cwd: dir,
      token,
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const payload = buildNativeFeedbackPayload({
        imageDataUrl: TINY_PNG_BASE64,
        captureError: null,
        note: 'GPS badge overlaps speed text',
        strokes: [
          [
            { x: 50, y: 120 },
            { x: 250, y: 260 },
          ],
        ],
        screen: { width: 393, height: 852, scale: 3 },
        platform: 'android',
        appState: { screen: 'Speedometer', speedKmh: 42 },
      });

      const resp = await fetch(`http://127.0.0.1:${port}/feedback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Feedback-Token': token,
        },
        body: JSON.stringify(payload),
      });

      assert.equal(resp.status, 200);
      const result = await resp.json();
      assert.equal(result.ok, true);
      assert.equal(result.id, '001');
      assert.ok(result.imageFile?.endsWith('.png'));
      assert.ok(result.metaFile?.endsWith('.json'));
      assert.ok(
        typeof result.agentPrompt === 'string' &&
          result.agentPrompt.includes('GPS badge overlaps speed text')
      );

      const latest = JSON.parse(
        fs.readFileSync(path.join(dir, 'latest.json'), 'utf8')
      );
      assert.equal(latest.note, 'GPS badge overlaps speed text');
      assert.equal(latest.strokeCount, 1);
      assert.deepEqual(latest.bounds, { x: 50, y: 120, width: 200, height: 140 });
      assert.deepEqual(latest.elementsUnderCircle, []);
      assert.deepEqual(latest.viewport, {
        width: 393,
        height: 852,
        devicePixelRatio: 3,
      });
      assert.equal(latest.url, 'native://android');
      assert.equal(latest.appState.screen, 'Speedometer');
      assert.equal(latest.appState.platform, 'android');
      assert.deepEqual(latest.appState.native.screen, {
        width: 393,
        height: 852,
        scale: 3,
      });
      assert.ok(fs.existsSync(path.join(dir, path.basename(latest.imageFile))));
    } finally {
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps the built native entry importable in pure Node and renders null when disabled', async () => {
    const nativeMod = await import('../dist/native.mjs');
    assert.equal(typeof nativeMod.WebFeedbackOverlay, 'function');
    assert.equal(typeof nativeMod.WebDeviceFrame, 'function');
    assert.equal(nativeMod.WebFeedbackOverlay({ enabled: false }), null);
  });
});

function createMockRNGH() {
  const createChain = (kind) => {
    const config = { kind, calls: {}, handlers: {} };
    const chain = {
      config,
      enabled(v) {
        config.calls.enabled = v;
        return chain;
      },
      minDistance(v) {
        config.calls.minDistance = v;
        return chain;
      },
      maxDistance(v) {
        config.calls.maxDistance = v;
        return chain;
      },
      shouldCancelWhenOutside(v) {
        config.calls.shouldCancelWhenOutside = v;
        return chain;
      },
      runOnJS(v) {
        config.calls.runOnJS = v;
        return chain;
      },
      manualActivation(v) {
        config.calls.manualActivation = v;
        return chain;
      },
      onTouchesDown(cb) {
        config.handlers.onTouchesDown = cb;
        return chain;
      },
      onTouchesUp(cb) {
        config.handlers.onTouchesUp = cb;
        return chain;
      },
      onBegin(cb) {
        config.handlers.onBegin = cb;
        return chain;
      },
      onStart(cb) {
        config.handlers.onStart = cb;
        return chain;
      },
      onUpdate(cb) {
        config.handlers.onUpdate = cb;
        return chain;
      },
      onEnd(cb) {
        config.handlers.onEnd = cb;
        return chain;
      },
      onFinalize(cb) {
        config.handlers.onFinalize = cb;
        return chain;
      },
    };
    return chain;
  };

  return {
    Pan: () => createChain('Pan'),
    Tap: () => createChain('Tap'),
    Exclusive: (...gestures) => ({ composite: 'Exclusive', gestures }),
    Race: (...gestures) => ({ composite: 'Race', gestures }),
  };
}

describe('native RNGH drawing gesture & stroke finalization', () => {
  it('extracts view-local gesture points with absoluteX/Y fallback', () => {
    assert.deepEqual(extractGesturePoint({ x: 12, y: 34, absoluteX: 99, absoluteY: 99 }), {
      x: 12,
      y: 34,
    });
    assert.deepEqual(extractGesturePoint({ absoluteX: 50, absoluteY: 80 }), {
      x: 50,
      y: 80,
    });
    assert.equal(extractGesturePoint({ x: Number.NaN, y: 10 }), null);
    assert.equal(extractGesturePoint(null), null);
  });

  it('appends points without duplicating identical consecutive coordinates', () => {
    let stroke = appendStrokePoint(null, { x: 10, y: 20 });
    stroke = appendStrokePoint(stroke, { x: 10, y: 20 });
    stroke = appendStrokePoint(stroke, { x: 25, y: 35 });
    assert.deepEqual(stroke, [
      { x: 10, y: 20 },
      { x: 25, y: 35 },
    ]);
  });

  it('finalizes strokes on release or termination and filters micro-taps on subsequent strokes', () => {
    assert.deepEqual(finalizeNativeStroke([], null), []);
    assert.deepEqual(finalizeNativeStroke([], []), []);

    // First stroke is kept even if short
    const afterFirst = finalizeNativeStroke([], [{ x: 10, y: 10 }, { x: 12, y: 12 }]);
    assert.equal(afterFirst.length, 1);

    // Subsequent micro-tap is filtered out
    const afterMicroTap = finalizeNativeStroke(
      afterFirst,
      [{ x: 50, y: 50 }, { x: 52, y: 52 }],
      TOUCH_MIN_STROKE_DISTANCE_PX
    );
    assert.equal(afterMicroTap.length, 1);

    // Subsequent real drag is committed
    const afterSecond = finalizeNativeStroke(
      afterFirst,
      [{ x: 50, y: 50 }, { x: 90, y: 80 }],
      TOUCH_MIN_STROKE_DISTANCE_PX
    );
    assert.equal(afterSecond.length, 2);
  });

  it('builds RNGH draw pan with minDistance(0), shouldCancelWhenOutside(false), runOnJS(true), and commits on cancel', () => {
    const mockRNGH = createMockRNGH();
    let active = null;
    let committed = [];

    const finish = () => {
      if (!active) return;
      const current = active;
      active = null;
      committed = finalizeNativeStroke(committed, current);
    };

    const pan = buildNativeDrawPanGesture(
      mockRNGH,
      {
        onBegin: (e) => {
          const pt = extractGesturePoint(e);
          if (pt) active = [pt];
        },
        onStart: (e) => {
          const pt = extractGesturePoint(e);
          if (pt) active = appendStrokePoint(active, pt);
        },
        onUpdate: (e) => {
          const pt = extractGesturePoint(e);
          if (pt) active = appendStrokePoint(active, pt);
        },
        onEnd: finish,
        onFinalize: finish,
      },
      true
    );

    assert.equal(pan.config.calls.enabled, true);
    assert.equal(pan.config.calls.minDistance, NATIVE_DRAW_PAN_CONFIG.minDistance);
    assert.equal(pan.config.calls.minDistance, 0);
    assert.equal(pan.config.calls.shouldCancelWhenOutside, false);
    assert.equal(pan.config.calls.runOnJS, true);
    assert.equal(pan.config.calls.manualActivation, undefined);

    // Touch-down nudges stateManager.activate() when present (v2) and is a safe no-op when absent (v3)
    let activatedOnDown = false;
    pan.config.handlers.onTouchesDown(
      { x: 100, y: 200 },
      {
        activate: () => {
          activatedOnDown = true;
        },
      }
    );
    assert.equal(activatedOnDown, true);
    assert.doesNotThrow(() => pan.config.handlers.onTouchesDown({ x: 100, y: 200 }, undefined));

    // Simulate a gesture that begins, updates, and is cancelled (onFinalize with success=false)
    pan.config.handlers.onBegin({ x: 100, y: 200 });
    pan.config.handlers.onStart({ x: 100, y: 200 });
    pan.config.handlers.onUpdate({ x: 140, y: 220 });
    pan.config.handlers.onFinalize({ x: 140, y: 220 }, false);

    assert.equal(active, null);
    assert.equal(committed.length, 1);
    assert.deepEqual(committed[0], [
      { x: 100, y: 200 },
      { x: 140, y: 220 },
    ]);
  });
});

describe('native movable & collapsible pill helpers', () => {
  it('builds an Exclusive(Pan, Tap) pill gesture without manualActivation that handles v2 and v3 tap events', () => {
    const mockRNGH = createMockRNGH();
    const events = [];
    const composite = buildNativePillGesture(mockRNGH, {
      onDragStart: () => events.push(['start']),
      onDragUpdate: (tx, ty) => events.push(['update', tx, ty]),
      onDragFinalize: () => events.push(['finalize']),
      onTap: () => events.push(['tap']),
    });
    assert.equal(composite.composite, 'Exclusive');
    assert.equal(composite.gestures.length, 2);

    const [pan, tap] = composite.gestures;
    assert.equal(pan.config.kind, 'Pan');
    assert.equal(pan.config.calls.minDistance, PILL_DRAG_SLOP_PX);
    assert.equal(pan.config.calls.manualActivation, undefined);
    assert.equal(pan.config.calls.shouldCancelWhenOutside, false);
    assert.equal(pan.config.calls.runOnJS, true);

    assert.equal(tap.config.kind, 'Tap');
    assert.equal(tap.config.calls.maxDistance, PILL_DRAG_SLOP_PX);
    assert.equal(tap.config.calls.runOnJS, true);

    // RNGH v2 tap end (event, success)
    tap.config.handlers.onEnd({}, true);
    tap.config.handlers.onEnd({}, false);

    // RNGH v3 tap end (event with canceled flag, no 2nd arg)
    tap.config.handlers.onEnd({ canceled: false });
    tap.config.handlers.onEnd({ canceled: true });

    // Drag lifecycle
    pan.config.handlers.onStart({});
    pan.config.handlers.onUpdate({ translationX: -24, translationY: -40 });
    pan.config.handlers.onEnd({ translationX: -24, translationY: -40 });
    pan.config.handlers.onFinalize({}, true);

    assert.deepEqual(events, [
      ['tap'],
      ['tap'],
      ['start'],
      ['update', -24, -40],
      ['update', -24, -40],
      ['finalize'],
    ]);
  });

  it('respects custom safeTop when clamping pill positions (e.g. Android status bar)', () => {
    const screen = { width: 411, height: 891 };
    const idleSize = { width: 90, height: PILL_HEIGHT };
    assert.deepEqual(clampPillPosition({ x: 200, y: 12 }, idleSize, screen, 0, 64), {
      x: 200,
      y: 64,
    });
  });

  it('resolves pill drag start from anchor math when undragged and from stored pillPosition when dragged', () => {
    const overlayBox = { width: 411, height: 891 };
    const idleSize = { width: 90, height: PILL_HEIGHT };

    // Undragged bottom-right pill derives its true anchored corner (never stale onLayout y=-64)
    assert.deepEqual(
      resolvePillDragStartPosition(null, overlayBox, idleSize, 'bottom-right', 0, 56),
      {
        x: 411 - PILL_EDGE_MARGIN - 90,
        y: 891 - PILL_DEFAULT_BOTTOM - PILL_HEIGHT,
      }
    );

    // Undragged bottom-left pill with custom bottomOffset
    assert.deepEqual(
      resolvePillDragStartPosition(null, overlayBox, idleSize, 'bottom-left', 24, 56),
      {
        x: PILL_EDGE_MARGIN,
        y: 891 - (24 + PILL_DEFAULT_BOTTOM) - PILL_HEIGHT,
      }
    );

    // Already dragged pill starts from stored pillPosition
    assert.deepEqual(
      resolvePillDragStartPosition(
        { x: 180, y: 420 },
        overlayBox,
        idleSize,
        'bottom-right',
        0,
        56
      ),
      { x: 180, y: 420 }
    );

    // Non-finite stored position falls back safely to anchor math
    assert.deepEqual(
      resolvePillDragStartPosition(
        { x: Number.NaN, y: -64 },
        overlayBox,
        idleSize,
        'bottom-right',
        0,
        56
      ),
      {
        x: 411 - PILL_EDGE_MARGIN - 90,
        y: 891 - PILL_DEFAULT_BOTTOM - PILL_HEIGHT,
      }
    );
  });

  it('computes default corner positions and clamps dragged coordinates within safe screen bounds', () => {
    const screen = { width: 412, height: 915 };
    const idleSize = { width: PILL_IDLE_DEFAULT_WIDTH, height: PILL_HEIGHT };

    assert.deepEqual(
      computeDefaultPillPosition(screen, idleSize, 'bottom-right', 0),
      {
        x: 412 - PILL_EDGE_MARGIN - PILL_IDLE_DEFAULT_WIDTH,
        y: 915 - PILL_DEFAULT_BOTTOM - PILL_HEIGHT,
      }
    );
    assert.deepEqual(
      computeDefaultPillPosition(screen, idleSize, 'bottom-left', 24),
      {
        x: PILL_EDGE_MARGIN,
        y: 915 - (24 + PILL_DEFAULT_BOTTOM) - PILL_HEIGHT,
      }
    );

    // Clamps out-of-bounds drag coordinates to safe area
    assert.deepEqual(clampPillPosition({ x: -50, y: -10 }, idleSize, screen, 0), {
      x: PILL_EDGE_MARGIN,
      y: PILL_SAFE_TOP,
    });
    assert.deepEqual(clampPillPosition({ x: 999, y: 9999 }, idleSize, screen, 10), {
      x: 412 - PILL_EDGE_MARGIN - PILL_IDLE_DEFAULT_WIDTH,
      y: 915 - (10 + PILL_DEFAULT_BOTTOM) - PILL_HEIGHT,
    });
  });

  it('sanitizes window dimensions and rejects/clamps runaway overlay layout measurements', () => {
    const screen = { width: 411.05, height: 891.05 };
    assert.deepEqual(sanitizeWindowSize(screen), { width: 411, height: 891 });
    assert.deepEqual(sanitizeWindowSize({ width: 0, height: Number.NaN }), {
      width: 390,
      height: 844,
    });

    // Normal measurement within window bounds is preserved (rounded)
    assert.deepEqual(
      resolveSafeOverlaySize({ width: 411, height: 850 }, screen),
      { width: 411, height: 850 }
    );

    // Unmeasured / invalid overlay falls back to sanitized window size
    assert.deepEqual(resolveSafeOverlaySize({ width: 0, height: 0 }, screen), {
      width: 411,
      height: 891,
    });
    assert.deepEqual(resolveSafeOverlaySize(null, screen), {
      width: 411,
      height: 891,
    });

    // Slightly larger than window (<= 1.5x) is capped to window bounds
    assert.deepEqual(
      resolveSafeOverlaySize({ width: 450, height: 1000 }, screen),
      { width: 411, height: 891 }
    );

    // Runaway doubling (> 1.5x screen, e.g. 1782 / 3564 / 28512) falls back to window size
    assert.equal(MAX_OVERLAY_SCREEN_RATIO, 1.5);
    assert.deepEqual(
      resolveSafeOverlaySize({ width: 411, height: 1782 }, screen),
      { width: 411, height: 891 }
    );
    assert.deepEqual(
      resolveSafeOverlaySize({ width: 411, height: 28512 }, screen),
      { width: 411, height: 891 }
    );
    assert.deepEqual(
      resolveSafeOverlaySize({ width: 900, height: 891 }, screen),
      { width: 411, height: 891 }
    );
  });

  it('preserves pill center when collapsing to 44pt armed chip and expanding back', () => {
    const screen = { width: 412, height: 915 };
    const idleSize = { width: PILL_IDLE_DEFAULT_WIDTH, height: PILL_HEIGHT };
    const armedSize = { width: PILL_ARMED_SIZE, height: PILL_ARMED_SIZE };

    const draggedIdlePos = { x: 150, y: 300 };
    const armedPos = repositionPillForSizeChange(
      draggedIdlePos,
      idleSize,
      armedSize,
      screen,
      0
    );
    assert.deepEqual(armedPos, {
      x: 150 + (PILL_IDLE_DEFAULT_WIDTH - PILL_ARMED_SIZE) / 2,
      y: 300,
    });

    const restoredIdlePos = repositionPillForSizeChange(
      armedPos,
      armedSize,
      idleSize,
      screen,
      0
    );
    assert.deepEqual(restoredIdlePos, draggedIdlePos);

    // Expanding near the right edge clamps cleanly inside the screen
    const armedNearRight = { x: 412 - PILL_EDGE_MARGIN - PILL_ARMED_SIZE, y: 200 };
    const expandedNearRight = repositionPillForSizeChange(
      armedNearRight,
      armedSize,
      idleSize,
      screen,
      0
    );
    assert.equal(expandedNearRight.x, 412 - PILL_EDGE_MARGIN - PILL_IDLE_DEFAULT_WIDTH);
    assert.equal(expandedNearRight.y, 200);
  });

  it('computes pill morph origin offset from idle red ring center to armed chip center', () => {
    // Undragged bottom-right: idle x=300 (w=96), armed x=352 (w=44)
    // ring center = 300 + 19 = 319, armed center = 352 + 22 = 374 -> -55
    assert.equal(
      computePillMorphOriginOffset({ x: 300, y: 800 }, { x: 352, y: 800 }),
      300 + PILL_IDLE_RING_CENTER_X - (352 + PILL_ARMED_SIZE / 2)
    );
    // Undragged bottom-left: idle x=16, armed x=16 -> (16 + 19) - (16 + 22) = -3
    assert.equal(
      computePillMorphOriginOffset({ x: 16, y: 800 }, { x: 16, y: 800 }),
      -3
    );
    // Clamps extreme deltas and handles missing/non-finite inputs
    assert.equal(
      computePillMorphOriginOffset({ x: 0, y: 0 }, { x: 400, y: 0 }),
      -64
    );
    assert.equal(computePillMorphOriginOffset(null, { x: 100, y: 100 }), 0);
    assert.equal(
      computePillMorphOriginOffset({ x: Number.NaN, y: 0 }, { x: 100, y: 0 }),
      0
    );
    // Idle ring scales cleanly into armed chip
    assert.ok(PILL_IDLE_RING_SIZE > 0 && PILL_IDLE_RING_SIZE < PILL_ARMED_SIZE);
  });

  it('computes native dock translateY lift preserving exact keyboard clearance', () => {
    assert.deepEqual(computeNativeDockLift(0, 0, 'android'), {
      baseBottom: 20,
      targetBottom: 20,
      lift: 0,
      translateY: 0,
    });

    const androidLift = computeNativeDockLift(0, 310, 'android');
    assert.equal(androidLift.baseBottom, 20);
    assert.equal(
      androidLift.targetBottom,
      310 + NATIVE_DOCK_KEYBOARD_GAP + NATIVE_DOCK_ANDROID_KEYBOARD_CUSHION
    );
    assert.equal(androidLift.baseBottom - androidLift.translateY, androidLift.targetBottom);
    assert.equal(androidLift.lift, androidLift.targetBottom - androidLift.baseBottom);

    const iosLift = computeNativeDockLift(48, 310, 'ios');
    assert.equal(iosLift.baseBottom, 68);
    assert.equal(iosLift.targetBottom, 310 + NATIVE_DOCK_KEYBOARD_GAP);
    assert.equal(iosLift.baseBottom - iosLift.translateY, iosLift.targetBottom);
  });

  it('deduplicates redundant keyboard dock lift updates and resolves animation durations', () => {
    assert.equal(shouldUpdateDockLift(338, 338), false);
    assert.equal(shouldUpdateDockLift(338, 339), false);
    assert.equal(shouldUpdateDockLift(338, 340), true);
    assert.equal(shouldUpdateDockLift(338, 0), true);
    assert.equal(shouldUpdateDockLift(1, 0), true);
    assert.equal(shouldUpdateDockLift(0, 0), false);
    assert.equal(shouldUpdateDockLift(0, Number.NaN), false);
    assert.equal(shouldUpdateDockLift(0, -10), false);

    assert.equal(resolveDockAnimationDuration(undefined, false), NATIVE_DOCK_ANIM_DURATION_MS);
    assert.equal(resolveDockAnimationDuration(0, false), NATIVE_DOCK_ANIM_DURATION_MS);
    assert.equal(resolveDockAnimationDuration(250, false), 250);
    assert.equal(resolveDockAnimationDuration(100, false), 180);
    assert.equal(resolveDockAnimationDuration(450, false), 260);
    assert.equal(resolveDockAnimationDuration(250, true), 0);
  });

  it('estimates initial keyboard height from screen height and reuses last observed height', () => {
    // Pixel 7 Pro (~891pt tall): 40% = 356pt (generous cold-start clearance for Android adjustPan)
    assert.equal(estimateInitialKeyboardHeight(891, 0), 356);
    // Short / tall screens clamp cleanly to [300, 400]
    assert.equal(estimateInitialKeyboardHeight(600, 0), 300);
    assert.equal(estimateInitialKeyboardHeight(1400, 0), 400);
    // Non-finite screen height falls back safely
    assert.equal(estimateInitialKeyboardHeight(Number.NaN, 0), Math.round(844 * 0.4));
    // Reuses last observed keyboard height once known
    assert.equal(estimateInitialKeyboardHeight(891, 314.6), 315);
  });

  it('computes dock morph start transform from armed chip position to dock card', () => {
    const transform = computeDockMorphStartTransform({
      armedPos: { x: 330, y: 780 },
      layoutBox: { width: 390, height: 844 },
      dockBottom: 360,
      dockAtTop: false,
      estimatedDockHeight: 112,
    });
    // Armed chip is at bottom-right (center ~352, 802), dock center is (195, 428)
    assert.ok(transform.translateX > 100);
    assert.ok(transform.translateY > 200);
    assert.ok(transform.scaleX >= 0.12 && transform.scaleX < 0.3);
    assert.ok(transform.scaleY >= 0.25 && transform.scaleY < 0.6);

    // Falls back gracefully when armedPos is unavailable
    assert.deepEqual(
      computeDockMorphStartTransform({
        armedPos: null,
        layoutBox: { width: 390, height: 844 },
        dockBottom: 20,
        dockAtTop: false,
      }),
      { translateX: 0, translateY: 12, scaleX: 0.92, scaleY: 0.92 }
    );
  });
});

describe('feedbackClient helpers (capabilities, thread id, dictation transcript)', () => {
  it('resolves /capabilities endpoint from /feedback, /send, or base URL while preserving query params', () => {
    assert.equal(
      resolveCapabilitiesEndpoint('http://127.0.0.1:4545/feedback'),
      'http://127.0.0.1:4545/capabilities'
    );
    assert.equal(
      resolveCapabilitiesEndpoint('http://192.168.1.50:4545/send?token=abc'),
      'http://192.168.1.50:4545/capabilities?token=abc'
    );
    assert.equal(
      resolveCapabilitiesEndpoint('http://localhost:4545/custom'),
      'http://localhost:4545/custom/capabilities'
    );
    assert.equal(resolveCapabilitiesEndpoint('not-a-url'), null);
  });

  it('formats short thread ids and merges dictation transcripts cleanly', () => {
    assert.equal(formatShortThreadId('thr_1234567890abcdef'), 'thr_1234');
    assert.equal(formatShortThreadId('thr_short'), 'thr_short');
    assert.equal(formatShortThreadId('   '), '');
    assert.equal(formatShortThreadId(null), '');

    assert.equal(
      mergeDictationTranscript('Make this button', 'larger', 'please'),
      'Make this button larger please'
    );
    assert.equal(mergeDictationTranscript('', 'fix spacing', ''), 'fix spacing');
    assert.equal(mergeDictationTranscript('existing note', '', ''), 'existing note');
  });

  it('fetches capabilities from a running server and degrades safely when unreachable', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'c2f-cap-'));
    const server = createFeedbackServer({
      feedbackDir: path.join(dir, '.feedback'),
      cwd: dir,
      t3Bin: path.join(dir, 'missing-t3'),
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const caps = await fetchFeedbackCapabilities(
        `http://127.0.0.1:${port}/feedback`
      );
      assert.deepEqual(caps, { canSend: false });
    } finally {
      await new Promise((resolve) => server.close(resolve));
      fs.rmSync(dir, { recursive: true, force: true });
    }

    const unreachable = await fetchFeedbackCapabilities(
      'http://127.0.0.1:1/feedback'
    );
    assert.deepEqual(unreachable, { canSend: false });
  });
});
