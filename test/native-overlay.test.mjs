import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createFeedbackServer } from '../scripts/feedback-server.mjs';
import {
  buildNativeFeedbackPayload,
  computeNativeDockBottomOffset,
  computeNormalizedBounds,
  computeStrokeBounds,
  normalizeImageDataUrl,
  normalizePlatform,
  readNativeEnvEndpoint,
  readNativeEnvToken,
  strokeToSvgPath,
} from '../src/nativeOverlay.ts';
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
    assert.equal(computeNativeDockBottomOffset(48, 310), 322);
    assert.equal(computeNativeDockBottomOffset(-10, -5), 20);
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
