import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createServer } from 'vite';
import {
  SWITCHER_HIDE_SCROLL_Y_PX,
  SWITCHER_KEEP_OPEN_EDGE_PX,
  SWITCHER_REVEAL_EDGE_PX,
  computeSwitcherPresentation,
  computeSwitcherVisible,
  isMobileViewportForDeviceFrame,
  isPointerNearSwitcherZone,
} from '../src/deviceFrameVisibility.ts';

describe('WebDeviceFrame switcher visibility helpers', () => {
  it('hides the device-frame switcher on mobile viewports and touch tablets', () => {
    assert.equal(
      isMobileViewportForDeviceFrame({ viewportWidth: 412, isCoarsePointer: true }),
      true
    );
    assert.equal(
      isMobileViewportForDeviceFrame({ viewportWidth: 412, isCoarsePointer: false }),
      true
    );
    assert.equal(
      isMobileViewportForDeviceFrame({ viewportWidth: 820, isCoarsePointer: true }),
      true
    );
    assert.equal(
      isMobileViewportForDeviceFrame({ viewportWidth: 820, isCoarsePointer: false }),
      false
    );
    assert.equal(
      isMobileViewportForDeviceFrame({ viewportWidth: 1440, isCoarsePointer: false }),
      false
    );
  });

  it('keeps the switcher visible by default on short pages and near the top in Full mode', () => {
    assert.equal(
      computeSwitcherVisible({
        mode: 'auto',
        isFramedOrStageVisible: false,
        scrollY: 0,
        focused: false,
        pointerNear: false,
        recentlyInteracted: false,
      }),
      true
    );
    assert.equal(
      computeSwitcherVisible({
        mode: 'auto',
        isFramedOrStageVisible: false,
        scrollY: SWITCHER_HIDE_SCROLL_Y_PX,
        focused: false,
        pointerNear: false,
        recentlyInteracted: false,
      }),
      true
    );
  });

  it('auto-hides in Full mode once scrolled down a long page so it never covers content while reading', () => {
    assert.equal(
      computeSwitcherVisible({
        mode: 'auto',
        isFramedOrStageVisible: false,
        scrollY: SWITCHER_HIDE_SCROLL_Y_PX + 1,
        focused: false,
        pointerNear: false,
        recentlyInteracted: false,
      }),
      false
    );
    assert.equal(
      computeSwitcherVisible({
        mode: 'auto',
        isFramedOrStageVisible: false,
        scrollY: 520,
        focused: false,
        pointerNear: false,
        recentlyInteracted: false,
      }),
      false
    );
  });

  it('re-shows while scrolled on keyboard focus, pointer proximity, recent interaction, framed presets, or always mode', () => {
    const scrolledHiddenBase = {
      mode: 'auto',
      isFramedOrStageVisible: false,
      scrollY: 520,
      focused: false,
      pointerNear: false,
      recentlyInteracted: false,
    };

    assert.equal(
      computeSwitcherVisible({ ...scrolledHiddenBase, focused: true }),
      true
    );
    assert.equal(
      computeSwitcherVisible({ ...scrolledHiddenBase, pointerNear: true }),
      true
    );
    assert.equal(
      computeSwitcherVisible({
        ...scrolledHiddenBase,
        recentlyInteracted: true,
      }),
      true
    );
    assert.equal(
      computeSwitcherVisible({
        ...scrolledHiddenBase,
        isFramedOrStageVisible: true,
      }),
      true
    );
    assert.equal(
      computeSwitcherVisible({
        ...scrolledHiddenBase,
        mode: 'always',
      }),
      true
    );
  });

  it('uses bottom-center edge trigger with hysteresis for pointer proximity', () => {
    const vp = { viewportWidth: 1200, viewportHeight: 760 };

    // Hidden: mid-page and bottom-left corners do not reveal
    assert.equal(
      isPointerNearSwitcherZone({
        ...vp,
        clientX: 600,
        clientY: 400,
        currentlyRevealed: false,
      }),
      false
    );
    assert.equal(
      isPointerNearSwitcherZone({
        ...vp,
        clientX: 120,
        clientY: 750,
        currentlyRevealed: false,
      }),
      false
    );
    // Hidden: hovering a page button 50px from bottom does not accidentally pop up the bar
    assert.equal(
      isPointerNearSwitcherZone({
        ...vp,
        clientX: 600,
        clientY: vp.viewportHeight - SWITCHER_REVEAL_EDGE_PX - 14,
        currentlyRevealed: false,
      }),
      false
    );
    // Hidden: moving to the bottom-center edge reveals the bar
    assert.equal(
      isPointerNearSwitcherZone({
        ...vp,
        clientX: 600,
        clientY: vp.viewportHeight - SWITCHER_REVEAL_EDGE_PX + 8,
        currentlyRevealed: false,
      }),
      true
    );

    // Revealed: hysteresis keeps the bar open as pointer moves up onto the pill
    assert.equal(
      isPointerNearSwitcherZone({
        ...vp,
        clientX: 600,
        clientY: vp.viewportHeight - SWITCHER_KEEP_OPEN_EDGE_PX + 10,
        currentlyRevealed: true,
      }),
      true
    );
    // Revealed: moving above the keep-open zone dismisses it
    assert.equal(
      isPointerNearSwitcherZone({
        ...vp,
        clientX: 600,
        clientY: vp.viewportHeight - SWITCHER_KEEP_OPEN_EDGE_PX - 10,
        currentlyRevealed: true,
      }),
      false
    );
    // Invalid viewport fails closed
    assert.equal(
      isPointerNearSwitcherZone({
        clientX: 100,
        clientY: 100,
        viewportWidth: 0,
        viewportHeight: 0,
        currentlyRevealed: false,
      }),
      false
    );
  });

  it('omits slide and transition under prefers-reduced-motion while remaining compositor-only', () => {
    const visibleMotion = computeSwitcherPresentation({
      visible: true,
      reducedMotion: false,
    });
    assert.equal(visibleMotion.opacity, 1);
    assert.equal(visibleMotion.pointerEvents, 'auto');
    assert.equal(visibleMotion.transform, 'translate3d(-50%, 0px, 0)');
    assert.match(visibleMotion.transition, /opacity/);

    const hiddenMotion = computeSwitcherPresentation({
      visible: false,
      reducedMotion: false,
    });
    assert.equal(hiddenMotion.opacity, 0);
    assert.equal(hiddenMotion.pointerEvents, 'none');
    assert.equal(hiddenMotion.transform, 'translate3d(-50%, 16px, 0)');

    const hiddenReduced = computeSwitcherPresentation({
      visible: false,
      reducedMotion: true,
    });
    assert.equal(hiddenReduced.opacity, 0);
    assert.equal(hiddenReduced.pointerEvents, 'none');
    assert.equal(hiddenReduced.transform, 'translate3d(-50%, 0px, 0)');
    assert.equal(hiddenReduced.transition, 'none');
  });
});

function findChromiumBinary() {
  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          process.env.LOCALAPPDATA
            ? path.join(
                process.env.LOCALAPPDATA,
                'Google\\Chrome\\Application\\chrome.exe'
              )
            : '',
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Chromium.app/Contents/MacOS/Chromium',
          ]
        : [
            '/usr/bin/google-chrome',
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
          ];
  return candidates.find((p) => p && fs.existsSync(p)) ?? null;
}

const CHROME_BIN = findChromiumBinary();

describe(
  'WebDeviceFrame playground layout & counter-clockwise rotation',
  { skip: !CHROME_BIN || typeof WebSocket === 'undefined' },
  () => {
    it('hides device scrollbars, removes bottom empty scroll space, labels Portrait mode, and turns counter-clockwise', async () => {
      const viteServer = await createServer({
        configFile: path.resolve(process.cwd(), 'vite.config.ts'),
        server: {
          host: '127.0.0.1',
          port: 0,
          strictPort: false,
        },
        logLevel: 'silent',
      });
      await viteServer.listen();
      const addr = viteServer.httpServer?.address();
      assert.ok(addr && typeof addr === 'object');
      const baseUrl = `http://127.0.0.1:${addr.port}/`;

      const profileDir = fs.mkdtempSync(
        path.join(os.tmpdir(), 'c2f-device-frame-test-')
      );
      const chrome = spawn(
        CHROME_BIN,
        [
          '--headless=new',
          '--disable-gpu',
          '--disable-dev-shm-usage',
          '--no-first-run',
          '--no-default-browser-check',
          '--remote-debugging-port=0',
          '--window-size=1440,1080',
          `--user-data-dir=${profileDir}`,
          'about:blank',
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] }
      );

      let ws = null;
      try {
        const wsEndpoint = await new Promise((resolve, reject) => {
          let stderrBuf = '';
          const timer = setTimeout(
            () =>
              reject(
                new Error(
                  `Timed out waiting for DevTools URL. stderr: ${stderrBuf}`
                )
              ),
            30000
          );
          chrome.stderr.on('data', (chunk) => {
            stderrBuf += chunk.toString('utf8');
            const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
            if (m) {
              clearTimeout(timer);
              resolve(m[1]);
            }
          });
          chrome.once('exit', (code) => {
            clearTimeout(timer);
            reject(
              new Error(
                `Chrome exited early with code ${code}. stderr: ${stderrBuf}`
              )
            );
          });
        });

        const debugPort = new URL(wsEndpoint).port;
        const targetsRes = await fetch(
          `http://127.0.0.1:${debugPort}/json/list`
        );
        const targets = await targetsRes.json();
        const pageTarget = targets.find((t) => t.type === 'page');
        assert.ok(pageTarget?.webSocketDebuggerUrl, 'Expected a CDP page');

        ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
          ws.addEventListener('open', resolve, { once: true });
          ws.addEventListener('error', reject, { once: true });
        });

        let nextId = 1;
        const pending = new Map();
        ws.addEventListener('message', (event) => {
          const msg = JSON.parse(String(event.data));
          if (msg.id && pending.has(msg.id)) {
            const { resolve, reject } = pending.get(msg.id);
            pending.delete(msg.id);
            if (msg.error) reject(new Error(msg.error.message));
            else resolve(msg.result);
          }
        });
        const send = (method, params = {}) =>
          new Promise((resolve, reject) => {
            const id = nextId++;
            pending.set(id, { resolve, reject });
            ws.send(JSON.stringify({ id, method, params }));
          });

        const evalJson = async (expression) => {
          const res = await send('Runtime.evaluate', {
            expression,
            awaitPromise: true,
            returnByValue: true,
          });
          if (res.exceptionDetails) {
            throw new Error(
              res.exceptionDetails.exception?.description ||
                res.exceptionDetails.text
            );
          }
          return res.result.value;
        };

        await send('Page.enable');
        await send('Runtime.enable');
        await send('Emulation.setDeviceMetricsOverride', {
          width: 1440,
          height: 1080,
          deviceScaleFactor: 1,
          mobile: false,
        });
        // Pin motion preference: some CI runners report `reduce` by default,
        // which skips the morph and snaps straight to the final phone width.
        await send('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
        });

        await send('Page.navigate', { url: baseUrl });

        // Wait for the toolbar, click "Phone", and verify the enter morph starts
        // from a bounded desktop width (720px, never full desktop 1440px) with bezel blending in
        const mountCheck = await evalJson(`(async () => {
          for (let i = 0; i < 100; i++) {
            const phoneBtn = [...document.querySelectorAll('button')].find(
              (b) => b.textContent?.trim() === 'Phone'
            );
            if (phoneBtn) {
              phoneBtn.click();
              await new Promise((r) => requestAnimationFrame(r));
              const iframe = document.querySelector('iframe');
              return {
                initialWidth: parseFloat(iframe?.style.width || '0'),
                initialHeight: parseFloat(iframe?.style.height || '0'),
              };
            }
            await new Promise((r) => setTimeout(r, 50));
          }
          throw new Error('Phone button never appeared');
        })()`);

        assert.ok(
          mountCheck.initialWidth > 393 && mountCheck.initialWidth < 1440,
          `Expected bounded morph start width between 393 and 1440, got ${mountCheck.initialWidth}`
        );
        assert.ok(
          mountCheck.initialHeight > 852 && mountCheck.initialHeight <= 1080,
          `Expected bounded morph start height between 852 and 1080, got ${mountCheck.initialHeight}`
        );

        // Wait for the framed iframe to load and stage fade-in to finish
        const initialCheck = await evalJson(`(async () => {
          for (let i = 0; i < 120; i++) {
            const iframe = document.querySelector('iframe');
            const bezel = iframe?.parentElement;
            const stage = bezel?.parentElement;
            const doc = iframe?.contentDocument;
            const nav = doc?.querySelector('[data-testid="sticky-nav"]');
            if (
              iframe &&
              bezel &&
              stage &&
              doc &&
              nav &&
              iframe.style.width === '393px' &&
              iframe.style.height === '852px' &&
              parseFloat(getComputedStyle(iframe).opacity || '0') > 0.9 &&
              parseFloat(getComputedStyle(bezel).opacity || '0') > 0.9 &&
              parseFloat(getComputedStyle(stage).opacity || '0') > 0.9
            ) {
              const orientBtn = [...document.querySelectorAll('button')].find((b) =>
                /mode/i.test(b.getAttribute('aria-label') || '')
              );
              const bezel = iframe.parentElement;
              const styleTag = doc.querySelector(
                'style[data-circle-to-fix-device-scrollbar="true"]'
              );
              const navInner = doc.querySelector('[data-testid="sticky-nav-inner"]');
              const mainEl = doc.querySelector('main');
              const navRect = navInner?.getBoundingClientRect();
              const mainRect = mainEl?.getBoundingClientRect();
              return {
                buttonText: orientBtn?.textContent?.trim() ?? null,
                ariaLabel: orientBtn?.getAttribute('aria-label') ?? null,
                iconTransform: orientBtn?.querySelector('svg')?.style.transform ?? '',
                scrollHeight: doc.documentElement.scrollHeight,
                clientHeight: doc.documentElement.clientHeight,
                hasScrollbarStyle: Boolean(styleTag),
                scrollbarWidth: getComputedStyle(doc.documentElement).scrollbarWidth,
                bezelTransform: bezel?.style.transform ?? '',
                iframeWidth: iframe.style.width,
                iframeHeight: iframe.style.height,
                navAlignedWithMain:
                  Boolean(navRect && mainRect) &&
                  Math.abs(navRect.left - mainRect.left) < 0.5 &&
                  Math.abs(navRect.right - mainRect.right) < 0.5,
              };
            }
            await new Promise((r) => setTimeout(r, 50));
          }
          throw new Error('Phone iframe did not finish loading');
        })()`);

        assert.equal(initialCheck.buttonText, 'Landscape mode');
        assert.equal(initialCheck.ariaLabel, 'Switch to landscape mode');
        assert.equal(initialCheck.iconTransform, 'rotate(0deg)');
        assert.equal(
          initialCheck.scrollHeight,
          initialCheck.clientHeight,
          'Playground phone view should not have empty scrollable space at the bottom'
        );
        assert.equal(initialCheck.hasScrollbarStyle, true);
        assert.equal(initialCheck.scrollbarWidth, 'none');
        assert.equal(
          initialCheck.navAlignedWithMain,
          true,
          'Header inner container should align pixel-for-pixel with main content'
        );
        assert.match(initialCheck.bezelTransform, /rotate\(0deg\)/);

        // Click "Portrait mode" and verify pure-GPU FLIP counter-clockwise turn:
        // computed rotation angle starts > 0deg (+90deg) and decreases monotonically
        // toward 0deg (-90deg counter-clockwise) while staying opacity 1 throughout.
        const toLandscape = await evalJson(`(async () => {
          const readAngle = (el) => {
            const t = getComputedStyle(el).transform;
            if (!t || t === 'none') return 0;
            const m = t.match(/matrix\\(([^)]+)\\)/);
            if (!m) return 0;
            const [a, b] = m[1].split(',').map((n) => parseFloat(n.trim()));
            return Math.atan2(b, a) * (180 / Math.PI);
          };
          const orientBtn = [...document.querySelectorAll('button')].find(
            (b) => b.textContent?.trim() === 'Landscape mode'
          );
          if (!orientBtn) throw new Error('Landscape mode button not found');
          orientBtn.click();
          const iframe = document.querySelector('iframe');
          const bezel = iframe?.parentElement;
          const samples = [];
          for (let i = 0; i < 16; i++) {
            await new Promise((r) => setTimeout(r, 35));
            samples.push({
              angle: readAngle(bezel),
              opacity: getComputedStyle(iframe).opacity,
            });
          }
          const icon = orientBtn.querySelector('svg');
          const doc = iframe?.contentDocument;
          const cardRect = doc
            ?.querySelector('[data-testid="sample-card"]')
            ?.getBoundingClientRect();
          const readoutRect = doc
            ?.querySelector('[data-testid="capture-readout"]')
            ?.getBoundingClientRect();
          return {
            buttonText: orientBtn.textContent?.trim() ?? null,
            ariaLabel: orientBtn.getAttribute('aria-label') ?? null,
            iconTransform: icon?.style.transform ?? '',
            iframeWidth: iframe?.style.width ?? '',
            iframeHeight: iframe?.style.height ?? '',
            landscapeScrollHeight: doc?.documentElement.scrollHeight ?? 0,
            landscapeClientHeight: doc?.documentElement.clientHeight ?? 0,
            cardsSideBySide:
              Boolean(cardRect && readoutRect) &&
              Math.abs(cardRect.top - readoutRect.top) < 1 &&
              readoutRect.left > cardRect.left,
            samples,
          };
        })()`);

        assert.equal(toLandscape.buttonText, 'Portrait mode');
        assert.equal(toLandscape.ariaLabel, 'Switch to portrait mode');
        assert.equal(toLandscape.iconTransform, 'rotate(-90deg)');
        assert.equal(toLandscape.iframeWidth, '852px');
        assert.equal(toLandscape.iframeHeight, '393px');
        assert.equal(
          toLandscape.cardsSideBySide,
          true,
          'Playground cards should arrange side-by-side in phone landscape'
        );
        assert.equal(
          toLandscape.landscapeScrollHeight,
          toLandscape.landscapeClientHeight,
          'Playground phone landscape should fit without vertical overflow'
        );
        assert.ok(
          toLandscape.samples.every((s) => s.opacity === '1'),
          'Iframe should remain opacity 1 throughout orientation turn'
        );
        const positiveMidSample = toLandscape.samples.find(
          (s) => s.angle > 5 && s.angle <= 90.1
        );
        assert.ok(
          positiveMidSample,
          `Expected positive intermediate angle turning counter-clockwise toward 0deg, got: ${JSON.stringify(toLandscape.samples.map((s) => Math.round(s.angle)))}`
        );
        assert.ok(
          Math.abs(toLandscape.samples.at(-1).angle) < 1,
          `Expected rotation to settle at 0deg, got ${toLandscape.samples.at(-1).angle}`
        );

        // Click "Landscape mode" and verify clockwise turn (-90deg -> 0deg) back to Portrait mode
        const backToPortrait = await evalJson(`(async () => {
          const readAngle = (el) => {
            const t = getComputedStyle(el).transform;
            if (!t || t === 'none') return 0;
            const m = t.match(/matrix\\(([^)]+)\\)/);
            if (!m) return 0;
            const [a, b] = m[1].split(',').map((n) => parseFloat(n.trim()));
            return Math.atan2(b, a) * (180 / Math.PI);
          };
          const orientBtn = [...document.querySelectorAll('button')].find(
            (b) => b.textContent?.trim() === 'Portrait mode'
          );
          if (!orientBtn) throw new Error('Portrait mode button not found');
          orientBtn.click();
          const iframe = document.querySelector('iframe');
          const bezel = iframe?.parentElement;
          const samples = [];
          for (let i = 0; i < 16; i++) {
            await new Promise((r) => setTimeout(r, 35));
            samples.push({
              angle: readAngle(bezel),
              opacity: getComputedStyle(iframe).opacity,
            });
          }
          const icon = orientBtn.querySelector('svg');
          return {
            buttonText: orientBtn.textContent?.trim() ?? null,
            ariaLabel: orientBtn.getAttribute('aria-label') ?? null,
            iconTransform: icon?.style.transform ?? '',
            iframeWidth: iframe?.style.width ?? '',
            iframeHeight: iframe?.style.height ?? '',
            samples,
          };
        })()`);

        assert.equal(backToPortrait.buttonText, 'Landscape mode');
        assert.equal(backToPortrait.ariaLabel, 'Switch to landscape mode');
        assert.equal(backToPortrait.iconTransform, 'rotate(0deg)');
        assert.equal(backToPortrait.iframeWidth, '393px');
        assert.equal(backToPortrait.iframeHeight, '852px');
        assert.ok(
          backToPortrait.samples.every((s) => s.opacity === '1'),
          'Iframe should remain opacity 1 when returning to portrait'
        );
        const negativeMidSample = backToPortrait.samples.find(
          (s) => s.angle < -5 && s.angle >= -90.1
        );
        assert.ok(
          negativeMidSample,
          `Expected negative intermediate angle turning clockwise toward 0deg, got: ${JSON.stringify(backToPortrait.samples.map((s) => Math.round(s.angle)))}`
        );
        assert.ok(
          Math.abs(backToPortrait.samples.at(-1).angle) < 1,
          `Expected rotation to settle at 0deg, got ${backToPortrait.samples.at(-1).angle}`
        );

        // Click "Full" and verify bounded morph + fade-out back to full-screen app
        const exitToFull = await evalJson(`(async () => {
          const fullBtn = [...document.querySelectorAll('button')].find(
            (b) => b.textContent?.trim() === 'Full'
          );
          if (!fullBtn) throw new Error('Full button not found');
          fullBtn.click();
          await new Promise((r) => requestAnimationFrame(r));
          const iframeMid = document.querySelector('iframe');
          const midWidth = parseFloat(iframeMid?.style.width || '0');
          const hasFullNavImmediately = Boolean(
            document.querySelector('[data-testid="sticky-nav"]')
          );
          for (let i = 0; i < 40; i++) {
            if (!document.querySelector('iframe')) {
              return {
                midWidth,
                hasFullNavImmediately,
                iframeUnmounted: true,
              };
            }
            await new Promise((r) => setTimeout(r, 30));
          }
          return {
            midWidth,
            hasFullNavImmediately,
            iframeUnmounted: false,
          };
        })()`);

        assert.ok(
          exitToFull.midWidth > 393 && exitToFull.midWidth < 1440,
          `Expected bounded exit morph width between 393 and 1440, got ${exitToFull.midWidth}`
        );
        assert.equal(exitToFull.hasFullNavImmediately, true);
        assert.equal(exitToFull.iframeUnmounted, true);

        // Verify short-page default: switcher remains visible on the playground in Full mode
        const shortPageSwitcher = await evalJson(`(() => {
          const bar = document.querySelector('[data-circle-to-fix-switcher="true"]');
          if (!bar) throw new Error('Switcher bar not found');
          const cs = getComputedStyle(bar);
          return {
            scrollY: window.scrollY,
            visibleAttr: bar.getAttribute('data-switcher-visible'),
            opacity: cs.opacity,
            pointerEvents: cs.pointerEvents,
          };
        })()`);
        assert.equal(shortPageSwitcher.scrollY, 0);
        assert.equal(shortPageSwitcher.visibleAttr, 'true');
        assert.equal(shortPageSwitcher.opacity, '1');
        assert.equal(shortPageSwitcher.pointerEvents, 'auto');

        // Simulate a long page at 1200x760 scrolled ~520px (like ansorg.dev/circle-to-fix)
        await send('Emulation.setDeviceMetricsOverride', {
          width: 1200,
          height: 760,
          deviceScaleFactor: 1,
          mobile: false,
        });
        await evalJson(`(async () => {
          const spacer = document.createElement('div');
          spacer.setAttribute('data-testid', 'long-page-spacer');
          spacer.style.height = '2400px';
          document.body.appendChild(spacer);
          window.scrollTo(0, 0);
          await new Promise((r) => setTimeout(r, 80));
        })()`);

        // Move pointer to neutral mid-page and scroll down to 520px
        await send('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x: 600,
          y: 360,
        });
        const scrolledHidden = await evalJson(`(async () => {
          const bar = document.querySelector('[data-circle-to-fix-switcher="true"]');
          const atTopVisible = bar?.getAttribute('data-switcher-visible');
          window.scrollTo(0, 520);
          // Wait past any idle window to ensure it stays hidden while reading
          await new Promise((r) => setTimeout(r, 750));
          const cs = bar ? getComputedStyle(bar) : null;
          return {
            atTopVisible,
            scrollY: window.scrollY,
            visibleAttr: bar?.getAttribute('data-switcher-visible') ?? null,
            opacity: cs?.opacity ?? null,
            pointerEvents: cs?.pointerEvents ?? null,
          };
        })()`);
        assert.equal(scrolledHidden.atTopVisible, 'true');
        assert.equal(scrolledHidden.scrollY, 520);
        assert.equal(scrolledHidden.visibleAttr, 'false');
        assert.equal(scrolledHidden.opacity, '0');
        assert.equal(scrolledHidden.pointerEvents, 'none');

        // Pointer near bottom-left should NOT reveal; bottom-center edge SHOULD reveal;
        // moving up onto the pill stays revealed (hysteresis); moving back to page hides.
        await send('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x: 120,
          y: 745,
        });
        const afterLeftCorner = await evalJson(`(async () => {
          await new Promise((r) => setTimeout(r, 50));
          return document
            .querySelector('[data-circle-to-fix-switcher="true"]')
            ?.getAttribute('data-switcher-visible');
        })()`);
        assert.equal(afterLeftCorner, 'false');

        await send('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x: 600,
          y: 745,
        });
        const afterCenterEdge = await evalJson(`(async () => {
          await new Promise((r) => setTimeout(r, 250));
          const bar = document.querySelector('[data-circle-to-fix-switcher="true"]');
          const cs = bar ? getComputedStyle(bar) : null;
          return {
            visibleAttr: bar?.getAttribute('data-switcher-visible') ?? null,
            opacity: cs?.opacity ?? null,
            pointerEvents: cs?.pointerEvents ?? null,
          };
        })()`);
        assert.equal(afterCenterEdge.visibleAttr, 'true');
        assert.equal(afterCenterEdge.opacity, '1');
        assert.equal(afterCenterEdge.pointerEvents, 'auto');

        await send('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x: 600,
          y: 705,
        });
        const afterHysteresis = await evalJson(`(async () => {
          await new Promise((r) => setTimeout(r, 50));
          return document
            .querySelector('[data-circle-to-fix-switcher="true"]')
            ?.getAttribute('data-switcher-visible');
        })()`);
        assert.equal(afterHysteresis, 'true');

        await send('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x: 600,
          y: 360,
        });
        const afterPointerLeave = await evalJson(`(async () => {
          await new Promise((r) => setTimeout(r, 250));
          return document
            .querySelector('[data-circle-to-fix-switcher="true"]')
            ?.getAttribute('data-switcher-visible');
        })()`);
        assert.equal(afterPointerLeave, 'false');

        // Keyboard reachability: focusing a switcher button reveals immediately, blurring hides (no focus trap)
        const keyboardReach = await evalJson(`(async () => {
          const bar = document.querySelector('[data-circle-to-fix-switcher="true"]');
          const phoneBtn = [...(bar?.querySelectorAll('button') ?? [])].find(
            (b) => b.textContent?.trim() === 'Phone'
          );
          if (!phoneBtn) throw new Error('Phone button missing');
          phoneBtn.focus();
          await new Promise((r) => setTimeout(r, 40));
          const onFocusVisible = bar?.getAttribute('data-switcher-visible');
          const focusedElIsBtn = document.activeElement === phoneBtn;
          phoneBtn.blur();
          await new Promise((r) => setTimeout(r, 40));
          const onBlurVisible = bar?.getAttribute('data-switcher-visible');
          return { onFocusVisible, focusedElIsBtn, onBlurVisible };
        })()`);
        assert.equal(keyboardReach.focusedElIsBtn, true);
        assert.equal(keyboardReach.onFocusVisible, 'true');
        assert.equal(keyboardReach.onBlurVisible, 'false');

        // Reduced motion: no slide animation when hidden
        await send('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
        });
        const reducedMotionCheck = await evalJson(`(async () => {
          const bar = document.querySelector('[data-circle-to-fix-switcher="true"]');
          for (let i = 0; i < 20; i++) {
            if (bar?.style.transition === 'none') break;
            await new Promise((r) => setTimeout(r, 30));
          }
          return {
            visibleAttr: bar?.getAttribute('data-switcher-visible') ?? null,
            transition: bar?.style.transition ?? null,
            transform: bar?.style.transform ?? null,
          };
        })()`);
        assert.equal(reducedMotionCheck.visibleAttr, 'false');
        assert.equal(reducedMotionCheck.transition, 'none');
        assert.match(
          reducedMotionCheck.transform,
          /^translate3d\(-50%, 0px, 0(px)?\)$/
        );
        await send('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
        });

        // Interacting with presets while scrolled keeps the bar visible in Phone mode
        // and immediately after returning to Full, then tucks away again on scroll
        await send('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x: 600,
          y: 360,
        });
        const scrolledPresetSwitch = await evalJson(`(async () => {
          const bar = document.querySelector('[data-circle-to-fix-switcher="true"]');
          const phoneBtn = [...(bar?.querySelectorAll('button') ?? [])].find(
            (b) => b.textContent?.trim() === 'Phone'
          );
          const fullBtn = [...(bar?.querySelectorAll('button') ?? [])].find(
            (b) => b.textContent?.trim() === 'Full'
          );
          if (!phoneBtn || !fullBtn) throw new Error('Preset buttons missing');
          phoneBtn.click();
          await new Promise((r) => setTimeout(r, 80));
          const inPhoneVisible = bar?.getAttribute('data-switcher-visible');
          fullBtn.click();
          await new Promise((r) => setTimeout(r, 80));
          const rightAfterFullVisible = bar?.getAttribute('data-switcher-visible');
          for (let i = 0; i < 30; i++) {
            if (!document.querySelector('iframe')) break;
            await new Promise((r) => setTimeout(r, 30));
          }
          const rightAfterExitVisible = bar?.getAttribute('data-switcher-visible');
          window.scrollTo(0, 560);
          await new Promise((r) => setTimeout(r, 250));
          const afterScrollAgainVisible = bar?.getAttribute('data-switcher-visible');
          return {
            inPhoneVisible,
            rightAfterFullVisible,
            rightAfterExitVisible,
            afterScrollAgainVisible,
          };
        })()`);
        assert.equal(scrolledPresetSwitch.inPhoneVisible, 'true');
        assert.equal(scrolledPresetSwitch.rightAfterFullVisible, 'true');
        assert.equal(scrolledPresetSwitch.rightAfterExitVisible, 'true');
        assert.equal(scrolledPresetSwitch.afterScrollAgainVisible, 'false');

        // Scrolling back to top re-shows the bar immediately
        const backAtTop = await evalJson(`(async () => {
          window.scrollTo(0, 0);
          await new Promise((r) => setTimeout(r, 80));
          return document
            .querySelector('[data-circle-to-fix-switcher="true"]')
            ?.getAttribute('data-switcher-visible');
        })()`);
        assert.equal(backAtTop, 'true');
      } finally {
        try {
          ws?.close();
        } catch {
          // ignore
        }
        chrome.kill();
        await viteServer.close();
        try {
          fs.rmSync(profileDir, { recursive: true, force: true });
        } catch {
          // ignore
        }
      }
    });
  }
);
