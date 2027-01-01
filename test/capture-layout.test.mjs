import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  applyHorizontalAlignmentFix,
  applyRootCaptureLayout,
  computeHorizontalAlignmentFix,
  computeIframeCompositeGeometry,
  computeRootCaptureLayout,
  isTransparentColor,
  resolvePageBackgroundColor,
} from '../src/captureLayout.ts';

function createRecordedStyle() {
  const props = new Map();
  return {
    props,
    setProperty(name, value, priority = '') {
      props.set(name, [value, priority]);
    },
  };
}

describe('isTransparentColor & resolvePageBackgroundColor', () => {
  it('detects legacy and CSS Color 4 transparent values', () => {
    assert.equal(isTransparentColor(''), true);
    assert.equal(isTransparentColor('transparent'), true);
    assert.equal(isTransparentColor('rgba(0, 0, 0, 0)'), true);
    assert.equal(isTransparentColor('hsla(0, 0%, 0%, 0.0)'), true);
    assert.equal(isTransparentColor('rgb(0 0 0 / 0)'), true);
    assert.equal(isTransparentColor('oklab(0.5 0 0 / 0%)'), true);
    assert.equal(isTransparentColor('rgb(7, 7, 9)'), false);
    assert.equal(isTransparentColor('rgba(7, 7, 9, 0.9)'), false);
  });

  it('prefers opaque html background over body background', () => {
    assert.equal(
      resolvePageBackgroundColor('rgb(7, 7, 9)', 'rgb(255, 255, 255)'),
      'rgb(7, 7, 9)'
    );
    assert.equal(
      resolvePageBackgroundColor('rgba(0, 0, 0, 0)', 'rgb(7, 7, 9)'),
      'rgb(7, 7, 9)'
    );
    assert.equal(
      resolvePageBackgroundColor('rgba(0, 0, 0, 0)', 'transparent'),
      undefined
    );
  });
});

describe('computeRootCaptureLayout & applyRootCaptureLayout', () => {
  it('explicitly zeroes body margins when unscrolled so UA 8px body margin cannot shift capture', () => {
    const layout = computeRootCaptureLayout({
      bodyRect: { left: 0, top: 0, width: 3840, height: 1465 },
      viewport: { width: 3840, height: 1465 },
      scroll: { x: 0, y: 0 },
      bodyStyle: { display: 'block', direction: 'ltr', writingMode: 'horizontal-tb' },
    });

    assert.equal(layout.marginTop, 0);
    assert.equal(layout.marginLeft, 0);
    assert.equal(layout.marginInlineStart, 0);
    assert.equal(layout.width, 3840);
    assert.equal(layout.height, null);
    assert.equal(layout.transform, null);

    const style = createRecordedStyle();
    applyRootCaptureLayout(style, layout);
    assert.deepEqual(style.props.get('margin-top'), ['0px', 'important']);
    assert.deepEqual(style.props.get('margin-left'), ['0px', 'important']);
    assert.deepEqual(style.props.get('margin-inline-start'), ['0px', 'important']);
    assert.deepEqual(style.props.get('width'), ['3840px', 'important']);
    assert.equal(style.props.has('transform'), false);
  });

  it('preserves live body margin and centered body width when unscrolled', () => {
    const layout = computeRootCaptureLayout({
      bodyRect: { left: 1320, top: 8, width: 1200, height: 1400 },
      viewport: { width: 3840, height: 1465 },
      scroll: { x: 0, y: 0 },
      bodyStyle: { display: 'block', direction: 'ltr' },
    });

    assert.equal(layout.marginLeft, 1320);
    assert.equal(layout.marginTop, 8);
    assert.equal(layout.width, 1200);
    assert.equal(layout.transform, null);
  });

  it('translates cloned body to exact live bodyRect when scrolled and preserves tall body height', () => {
    const layout = computeRootCaptureLayout({
      bodyRect: { left: 8, top: -192, width: 3825, height: 2600 },
      viewport: { width: 3840, height: 1465 },
      scroll: { x: 0, y: 200 },
      bodyStyle: { display: 'block', direction: 'ltr' },
    });

    assert.equal(layout.marginTop, 0);
    assert.equal(layout.marginLeft, 0);
    assert.equal(layout.width, 3825);
    assert.equal(layout.height, 2600);
    assert.equal(layout.transform, 'translate(8px, -192px)');
    assert.equal(layout.transformOrigin, 'top left');

    const style = createRecordedStyle();
    applyRootCaptureLayout(style, layout);
    assert.deepEqual(style.props.get('height'), ['2600px', 'important']);
    assert.deepEqual(style.props.get('transform'), [
      'translate(8px, -192px)',
      'important',
    ]);
  });
});

describe('computeHorizontalAlignmentFix & applyHorizontalAlignmentFix', () => {
  it('locks horizontal margins and align-self for centered flex-column <main> (mx-auto + flex: 1)', () => {
    const fix = computeHorizontalAlignmentFix({
      elRect: { left: 1320, top: 65, right: 2520, bottom: 1383, width: 1200, height: 1318 },
      parentRect: { left: 0, top: 0, right: 3840, bottom: 1465, width: 3840, height: 1465 },
      elStyle: { display: 'block', position: 'static', float: 'none', transform: 'none' },
      parentStyle: {
        display: 'flex',
        flexDirection: 'column',
        flexWrap: 'nowrap',
        direction: 'ltr',
        borderLeftWidth: '0px',
        borderRightWidth: '0px',
        paddingLeft: '0px',
        paddingRight: '0px',
        transform: 'none',
      },
      parentOffsetWidth: 3840,
    });

    assert.deepEqual(fix, {
      marginLeft: 1320,
      marginRight: 1320,
      marginInlineStart: 1320,
      marginInlineEnd: 1320,
      useLogicalMargins: true,
      alignSelf: 'flex-start',
    });

    const style = createRecordedStyle();
    applyHorizontalAlignmentFix(style, fix);
    assert.deepEqual(style.props.get('margin-left'), ['1320px', 'important']);
    assert.deepEqual(style.props.get('margin-right'), ['1320px', 'important']);
    assert.deepEqual(style.props.get('margin-inline-start'), ['1320px', 'important']);
    assert.deepEqual(style.props.get('margin-inline-end'), ['1320px', 'important']);
    assert.deepEqual(style.props.get('align-self'), ['flex-start', 'important']);
  });

  it('handles centered block children, single-column grids, single-child flex-rows, and relative mx-auto', () => {
    const blockFix = computeHorizontalAlignmentFix({
      elRect: { left: 1320, top: 0, width: 1200, height: 64 },
      parentRect: { left: 0, top: 0, width: 3840, height: 64 },
      elStyle: { display: 'flex', position: 'relative', left: 'auto', right: 'auto' },
      parentStyle: { display: 'block', direction: 'ltr' },
    });
    assert.deepEqual(blockFix, {
      marginLeft: 1320,
      marginRight: 1320,
      marginInlineStart: 1320,
      marginInlineEnd: 1320,
      useLogicalMargins: true,
    });

    const gridFix = computeHorizontalAlignmentFix({
      elRect: { left: 1320, top: 64, width: 1200, height: 900 },
      parentRect: { left: 0, top: 0, width: 3840, height: 1000 },
      elStyle: { display: 'block', position: 'static' },
      parentStyle: {
        display: 'grid',
        gridTemplateColumns: '3840px',
        direction: 'ltr',
      },
    });
    assert.equal(gridFix?.marginLeft, 1320);
    assert.equal(gridFix?.justifySelf, 'start');

    const singleFlexRowFix = computeHorizontalAlignmentFix({
      elRect: { left: 400, top: 0, width: 800, height: 200 },
      parentRect: { left: 0, top: 0, width: 1600, height: 200 },
      elStyle: { display: 'block', position: 'static' },
      parentStyle: { display: 'flex', flexDirection: 'row', flexWrap: 'nowrap' },
      inFlowSiblingCount: 1,
    });
    assert.equal(singleFlexRowFix?.marginLeft, 400);
    assert.equal(singleFlexRowFix?.marginRight, 400);
  });

  it('skips multi-child flex-rows, multi-column grids, relative left offsets, transforms, scaled ancestors, floats, and inline children', () => {
    // Multi-child flex-row
    assert.equal(
      computeHorizontalAlignmentFix({
        elRect: { left: 900, top: 0, width: 300, height: 40 },
        parentRect: { left: 0, top: 0, width: 1200, height: 40 },
        elStyle: { display: 'block' },
        parentStyle: { display: 'flex', flexDirection: 'row', flexWrap: 'nowrap' },
        inFlowSiblingCount: 2,
      }),
      null
    );

    // Multi-column grid
    assert.equal(
      computeHorizontalAlignmentFix({
        elRect: { left: 420, top: 0, width: 380, height: 200 },
        parentRect: { left: 0, top: 0, width: 1200, height: 200 },
        elStyle: { display: 'block' },
        parentStyle: { display: 'grid', gridTemplateColumns: '380px 380px 380px' },
      }),
      null
    );

    // Relative with explicit left offset (would double-shift)
    assert.equal(
      computeHorizontalAlignmentFix({
        elRect: { left: 24, top: 0, width: 200, height: 40 },
        parentRect: { left: 0, top: 0, width: 1200, height: 40 },
        elStyle: { display: 'block', position: 'relative', left: '24px' },
        parentStyle: { display: 'flex', flexDirection: 'column' },
      }),
      null
    );

    // Transformed element
    assert.equal(
      computeHorizontalAlignmentFix({
        elRect: { left: 200, top: 0, width: 200, height: 40 },
        parentRect: { left: 0, top: 0, width: 1200, height: 40 },
        elStyle: { display: 'block', transform: 'matrix(1, 0, 0, 1, 200, 0)' },
        parentStyle: { display: 'flex', flexDirection: 'column' },
      }),
      null
    );

    // Scaled ancestor
    assert.equal(
      computeHorizontalAlignmentFix({
        elRect: { left: 300, top: 0, width: 600, height: 100 },
        parentRect: { left: 0, top: 0, width: 1200, height: 200 },
        elStyle: { display: 'block' },
        parentStyle: { display: 'flex', flexDirection: 'column' },
        parentOffsetWidth: 2400,
      }),
      null
    );

    // Inline-block inside block container (centered by text-align)
    assert.equal(
      computeHorizontalAlignmentFix({
        elRect: { left: 500, top: 0, width: 200, height: 30 },
        parentRect: { left: 0, top: 0, width: 1200, height: 30 },
        elStyle: { display: 'inline-block' },
        parentStyle: { display: 'block' },
      }),
      null
    );

    // Block container with floated sibling
    assert.equal(
      computeHorizontalAlignmentFix({
        elRect: { left: 200, top: 0, width: 600, height: 100 },
        parentRect: { left: 0, top: 0, width: 1200, height: 100 },
        elStyle: { display: 'block' },
        parentStyle: { display: 'block' },
        parentHasFloatedChild: true,
      }),
      null
    );
  });

  it('accounts for parent border/padding, RTL direction, and vertical writing mode', () => {
    const rtlFix = computeHorizontalAlignmentFix({
      elRect: { left: 100, top: 0, width: 400, height: 100 },
      parentRect: { left: 0, top: 0, width: 1020, height: 100 },
      elStyle: { display: 'block', direction: 'rtl' },
      parentStyle: {
        display: 'flex',
        flexDirection: 'column',
        direction: 'rtl',
        borderLeftWidth: '2px',
        borderRightWidth: '2px',
        paddingLeft: '8px',
        paddingRight: '8px',
      },
    });
    assert.deepEqual(rtlFix, {
      marginLeft: 90,
      marginRight: 510,
      marginInlineStart: 510,
      marginInlineEnd: 90,
      useLogicalMargins: true,
      alignSelf: 'flex-start',
    });

    const verticalFix = computeHorizontalAlignmentFix({
      elRect: { left: 200, top: 0, width: 400, height: 100 },
      parentRect: { left: 0, top: 0, width: 800, height: 100 },
      elStyle: { display: 'block', writingMode: 'vertical-rl' },
      parentStyle: {
        display: 'flex',
        flexDirection: 'column',
        writingMode: 'horizontal-tb',
      },
    });
    assert.equal(verticalFix?.useLogicalMargins, false);
    const style = createRecordedStyle();
    applyHorizontalAlignmentFix(style, verticalFix);
    assert.deepEqual(style.props.get('margin-left'), ['200px', 'important']);
    assert.equal(style.props.has('margin-inline-start'), false);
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
  'browser capture alignment (modern-screenshot + captureLayout)',
  { skip: !CHROME_BIN || typeof WebSocket === 'undefined' },
  () => {
    it('keeps centered flex-column <main> and sticky header aligned unscrolled, scrolled, and when flex auto-margins collapse', async () => {
      const modernScreenshotPath = path.resolve(
        process.cwd(),
        'node_modules/modern-screenshot/dist/index.mjs'
      );
      const captureLayoutSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/captureLayout.ts'),
        'utf8'
      );
      assert.ok(
        fs.existsSync(modernScreenshotPath),
        'modern-screenshot must be installed'
      );
      assert.ok(captureLayoutSrc.length > 0);

      const { stripTypeScriptTypes } = await import('node:module');
      const captureLayoutJs = stripTypeScriptTypes(captureLayoutSrc).replace(
        /^\s*import\s+type\s+[\s\S]*?;\s*$/gm,
        ''
      );
      const designContextJs = stripTypeScriptTypes(
        fs.readFileSync(
          path.resolve(process.cwd(), 'src/designContext.ts'),
          'utf8'
        )
      ).replace(/^\s*import\s+type\s+[\s\S]*?;\s*$/gm, '');

      const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  *, *::before, *::after { box-sizing: border-box; }
  html, body {
    margin: 0;
    min-height: 100dvh;
    background-color: #070709;
    color: #fafafa;
  }
  .shell-classic {
    position: relative;
    isolation: isolate;
    min-height: 100dvh;
    display: flex;
    flex-direction: column;
    background-color: #070709;
  }
  header {
    position: sticky;
    top: 0;
    z-index: 40;
    background: #0b0b10;
  }
  .header-inner {
    margin-inline: auto;
    max-width: 1200px;
    height: 64px;
    background: #2563eb;
  }
  main {
    margin-inline: auto;
    width: 100%;
    max-width: 1200px;
    flex: 1;
    padding: 96px 32px;
  }
  .hero-block {
    width: 600px;
    height: 140px;
    background: #22c55e;
  }
  .spacer-block {
    margin-top: 800px;
    width: 600px;
    height: 600px;
    background: #eab308;
  }
  footer {
    background: #0b0b10;
  }
  .footer-inner {
    margin-inline: auto;
    max-width: 1200px;
    height: 80px;
    background: #a855f7;
  }
</style>
</head>
<body>
  <div class="shell-classic">
    <header><div class="header-inner"></div></header>
    <main id="main-el">
      <div class="hero-block" id="hero-el"></div>
      <div class="spacer-block" id="spacer-el" style="display:none;"></div>
    </main>
    <footer><div class="footer-inner"></div></footer>
  </div>
  <script type="module">
    import { domToPng } from '/modern-screenshot.mjs';
    import {
      applyHorizontalAlignmentFix,
      applyPinnedCloneLayout,
      applyRootCaptureLayout,
      computeHorizontalAlignmentFix,
      computeRootCaptureLayout,
      resolvePageBackgroundColor,
    } from '/captureLayout.mjs';
    import { computePinnedElementOffset } from '/designContext.mjs';

    async function decodePng(dataUrl) {
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = dataUrl; });
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      return { canvas, ctx };
    }

    function findColorBounds(ctx, width, height, predicate) {
      const data = ctx.getImageData(0, 0, width, height).data;
      let minX = Infinity, maxX = -1, minY = Infinity, maxY = -1;
      for (let y = 0; y < height; y += 2) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          if (predicate(data[i], data[i+1], data[i+2], data[i+3])) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      return { minX, maxX, minY, maxY };
    }

    async function capture({ useFix, simulateCollapsedFlexMargin }) {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const scrollX = window.scrollX || 0;
      const scrollY = window.scrollY || 0;
      const isScrolled = scrollX !== 0 || scrollY !== 0;

      const bodyRect = document.body.getBoundingClientRect();
      const bodyCs = getComputedStyle(document.body);
      const htmlCs = getComputedStyle(document.documentElement);
      const bodyBorder = {
        top: parseFloat(bodyCs.borderTopWidth) || 0,
        left: parseFloat(bodyCs.borderLeftWidth) || 0,
      };
      const rootLayout = computeRootCaptureLayout({
        bodyRect,
        viewport: { width: vw, height: vh },
        scroll: { x: scrollX, y: scrollY },
        bodyStyle: bodyCs,
      });
      const bg = resolvePageBackgroundColor(htmlCs.backgroundColor, bodyCs.backgroundColor);

      const pinned = new Map();
      const aligned = new Map();
      if (useFix) {
        let pinSeq = 0;
        let alignSeq = 0;
        for (const node of document.body.querySelectorAll('*')) {
          if (!(node instanceof HTMLElement)) continue;
          const cs = getComputedStyle(node);
          if (cs.display === 'none') continue;
          let isPinned = false;
          if (isScrolled && (cs.position === 'fixed' || cs.position === 'sticky')) {
            const rect = node.getBoundingClientRect();
            const id = String(++pinSeq);
            node.setAttribute('data-c2f-pin', id);
            pinned.set(id, {
              el: node,
              position: cs.position,
              ...computePinnedElementOffset(rect, bodyRect, bodyBorder),
              zIndex: cs.zIndex,
            });
            isPinned = true;
          }
          if (!isPinned && node.parentElement instanceof HTMLElement) {
            const parent = node.parentElement;
            const fix = computeHorizontalAlignmentFix({
              elRect: node.getBoundingClientRect(),
              parentRect: parent.getBoundingClientRect(),
              elStyle: cs,
              parentStyle: getComputedStyle(parent),
              parentScrollLeft: parent.scrollLeft,
              parentOffsetWidth: parent.offsetWidth,
            });
            if (fix) {
              const id = String(++alignSeq);
              node.setAttribute('data-c2f-align', id);
              aligned.set(id, { el: node, fix });
            }
          }
        }
      }

      let dataUrl;
      try {
        dataUrl = await domToPng(document.body, {
          width: vw,
          height: vh,
          scale: 1,
          ...(useFix && bg ? { backgroundColor: bg } : {}),
          ...(useFix && rootLayout.transform
            ? { style: { transform: rootLayout.transform, transformOrigin: 'top left' } }
            : !useFix && isScrolled
              ? { style: { transform: \`translate(\${-scrollX}px, \${-scrollY}px)\`, transformOrigin: 'top left' } }
              : {}),
          onCloneNode: (clonedRoot) => {
            if (!(clonedRoot instanceof HTMLElement)) return;
            if (simulateCollapsedFlexMargin) {
              const clonedMain = clonedRoot.querySelector('#main-el');
              if (clonedMain instanceof HTMLElement) {
                clonedMain.style.marginLeft = '0px';
                clonedMain.style.marginRight = '0px';
                clonedMain.style.marginInlineStart = '0px';
                clonedMain.style.marginInlineEnd = '0px';
              }
            }
            if (!useFix) return;
            applyRootCaptureLayout(clonedRoot.style, rootLayout);
            for (const [id, entry] of aligned) {
              const el = clonedRoot.querySelector(\`[data-c2f-align="\${id}"]\`);
              if (el instanceof HTMLElement) {
                el.removeAttribute('data-c2f-align');
                applyHorizontalAlignmentFix(el.style, entry.fix);
              }
            }
            for (const [id, entry] of pinned) {
              const el = clonedRoot.querySelector(\`[data-c2f-pin="\${id}"]\`);
              if (!(el instanceof HTMLElement)) continue;
              el.removeAttribute('data-c2f-pin');
              if (entry.position === 'sticky' && el.parentElement) {
                const spacer = document.createElement('div');
                spacer.style.width = \`\${entry.width}px\`;
                spacer.style.height = \`\${entry.height}px\`;
                spacer.style.flexShrink = '0';
                spacer.style.visibility = 'hidden';
                el.parentElement.insertBefore(spacer, el);
              }
              clonedRoot.appendChild(el);
              applyPinnedCloneLayout(el.style, entry);
            }
          },
        });
      } finally {
        for (const e of pinned.values()) e.el.removeAttribute('data-c2f-pin');
        for (const e of aligned.values()) e.el.removeAttribute('data-c2f-align');
      }

      const { canvas, ctx } = await decodePng(dataUrl);
      const topLeftPixel = Array.from(ctx.getImageData(0, 0, 1, 1).data);
      const header = findColorBounds(ctx, canvas.width, canvas.height, (r, g, b) => b > 180 && r < 80);
      const hero = findColorBounds(ctx, canvas.width, canvas.height, (r, g, b) => g > 170 && r < 80 && b < 120);
      const liveHero = document.getElementById('hero-el').getBoundingClientRect().toJSON();
      const liveHeader = document.querySelector('.header-inner').getBoundingClientRect().toJSON();
      return { topLeftPixel, header, hero, liveHero, liveHeader };
    }

    window.runSuite = async () => {
      // 1. Unscrolled baseline WITHOUT fix (shows +8px UA body margin shift + collapsed flex margin repro)
      const brokenCollapsed = await capture({ useFix: false, simulateCollapsedFlexMargin: true });
      // 2. Unscrolled WITH fix (even when modern-screenshot drops flex margin-left to 0px!)
      const fixedUnscrolled = await capture({ useFix: true, simulateCollapsedFlexMargin: true });
      // 3. Scrolled WITH fix (tall page + vertical scrollbar + sticky header + collapsed flex margin)
      document.getElementById('spacer-el').style.display = 'block';
      window.scrollTo(0, 120);
      await new Promise((r) => setTimeout(r, 80));
      const fixedScrolled = await capture({ useFix: true, simulateCollapsedFlexMargin: true });
      return { brokenCollapsed, fixedUnscrolled, fixedScrolled };
    };
  </script>
</body>
</html>`;

      const server = http.createServer((req, res) => {
        if (req.url === '/modern-screenshot.mjs') {
          res.writeHead(200, { 'Content-Type': 'application/javascript' });
          fs.createReadStream(modernScreenshotPath).pipe(res);
          return;
        }
        if (req.url === '/captureLayout.mjs') {
          res.writeHead(200, { 'Content-Type': 'application/javascript' });
          res.end(captureLayoutJs);
          return;
        }
        if (req.url === '/designContext.mjs') {
          res.writeHead(200, { 'Content-Type': 'application/javascript' });
          res.end(designContextJs);
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(html);
      });

      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = server.address().port;
      const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'c2f-test-'));

      const proc = spawn(
        CHROME_BIN,
        [
          '--headless=new',
          '--no-sandbox',
          '--disable-gpu',
          '--remote-debugging-port=0',
          `--user-data-dir=${userDataDir}`,
          '--window-size=2400,1000',
          'about:blank',
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] }
      );

      let ws;
      try {
        const wsUrl = await new Promise((resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error('Timed out waiting for headless browser')),
            15000
          );
          let buf = '';
          proc.stderr.on('data', (chunk) => {
            buf += chunk.toString();
            const match = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
            if (match) {
              clearTimeout(timer);
              resolve(match[1]);
            }
          });
          proc.once('exit', (code) => {
            clearTimeout(timer);
            reject(new Error(`Browser exited early (${code})`));
          });
        });

        const debugPort = new URL(wsUrl).port;
        const targets = await fetch(`http://127.0.0.1:${debugPort}/json/list`).then(
          (r) => r.json()
        );
        const pageTarget = targets.find((t) => t.type === 'page');
        ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
        await new Promise((r) => ws.addEventListener('open', r, { once: true }));

        let nextId = 0;
        const pending = new Map();
        ws.addEventListener('message', (ev) => {
          const msg = JSON.parse(ev.data);
          if (msg.id && pending.has(msg.id)) {
            const { resolve, reject } = pending.get(msg.id);
            pending.delete(msg.id);
            if (msg.error) reject(new Error(msg.error.message));
            else resolve(msg.result);
          }
        });
        const send = (method, params = {}) =>
          new Promise((resolve, reject) => {
            const id = ++nextId;
            pending.set(id, { resolve, reject });
            ws.send(JSON.stringify({ id, method, params }));
          });

        await send('Emulation.setDeviceMetricsOverride', {
          width: 2400,
          height: 1000,
          deviceScaleFactor: 1,
          mobile: false,
        });
        await send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
        await new Promise((r) => setTimeout(r, 800));

        const evalRes = await send('Runtime.evaluate', {
          expression: 'window.runSuite()',
          awaitPromise: true,
          returnByValue: true,
        });
        const { brokenCollapsed, fixedUnscrolled, fixedScrolled } =
          evalRes.result.value;

        // Verify broken baseline reproduces both the 8px transparent body margin
        // and the massive left shift of <main> while <header> stays centered.
        assert.deepEqual(brokenCollapsed.topLeftPixel, [0, 0, 0, 0]);
        assert.ok(
          brokenCollapsed.hero.minX < 60,
          `expected broken hero to shift to left edge, got x=${brokenCollapsed.hero.minX}`
        );
        assert.ok(
          Math.abs(brokenCollapsed.header.minX - brokenCollapsed.liveHeader.left) >= 7,
          'expected broken header to show +8px UA body margin shift'
        );

        // Verify unscrolled fix: header fills (0,0) with zero 8px body-margin gap,
        // and header & flex-column <main> align within 1px of live viewport coordinates
        assert.deepEqual(fixedUnscrolled.topLeftPixel, [11, 11, 16, 255]);
        assert.ok(
          Math.abs(fixedUnscrolled.header.minX - fixedUnscrolled.liveHeader.left) <= 1,
          `header x mismatch: captured=${fixedUnscrolled.header.minX} live=${fixedUnscrolled.liveHeader.left}`
        );
        assert.ok(
          Math.abs(fixedUnscrolled.header.minY - fixedUnscrolled.liveHeader.top) <= 2,
          `header y mismatch: captured=${fixedUnscrolled.header.minY} live=${fixedUnscrolled.liveHeader.top}`
        );
        assert.ok(
          Math.abs(fixedUnscrolled.hero.minX - fixedUnscrolled.liveHero.left) <= 1,
          `hero x mismatch: captured=${fixedUnscrolled.hero.minX} live=${fixedUnscrolled.liveHero.left}`
        );
        assert.ok(
          Math.abs(fixedUnscrolled.hero.minY - fixedUnscrolled.liveHero.top) <= 2,
          `hero y mismatch: captured=${fixedUnscrolled.hero.minY} live=${fixedUnscrolled.liveHero.top}`
        );

        // Verify scrolled fix: sticky header pinned at top & centered, hero shifted by exact scrollY & centered
        assert.ok(
          Math.abs(fixedScrolled.header.minX - fixedScrolled.liveHeader.left) <= 1,
          `scrolled header x mismatch: captured=${fixedScrolled.header.minX} live=${fixedScrolled.liveHeader.left}`
        );
        assert.ok(
          Math.abs(fixedScrolled.header.minY - fixedScrolled.liveHeader.top) <= 2,
          `scrolled header y mismatch: captured=${fixedScrolled.header.minY} live=${fixedScrolled.liveHeader.top}`
        );
        assert.ok(
          Math.abs(fixedScrolled.hero.minX - fixedScrolled.liveHero.left) <= 1,
          `scrolled hero x mismatch: captured=${fixedScrolled.hero.minX} live=${fixedScrolled.liveHero.left}`
        );
        // When scrolled 120px, the top of hero (y=40..64) sits behind the 64px opaque sticky header.
        const expectedVisibleHeroTop = Math.max(
          fixedScrolled.liveHero.top,
          fixedScrolled.liveHeader.bottom
        );
        assert.ok(
          Math.abs(fixedScrolled.hero.minY - expectedVisibleHeroTop) <= 2,
          `scrolled hero visible top mismatch: captured=${fixedScrolled.hero.minY} expected=${expectedVisibleHeroTop}`
        );
        assert.ok(
          Math.abs(fixedScrolled.hero.maxY - fixedScrolled.liveHero.bottom) <= 2,
          `scrolled hero bottom mismatch: captured=${fixedScrolled.hero.maxY} live=${fixedScrolled.liveHero.bottom}`
        );
      } finally {
        ws?.close();
        proc.kill();
        server.close();
        // Give Windows a brief moment to release Chromium profile file locks
        await new Promise((r) => setTimeout(r, 300));
        try {
          fs.rmSync(userDataDir, { recursive: true, force: true });
        } catch {
          // ignore transient Windows file lock on temp profile dir
        }
      }
    });
  }
);

describe('computeIframeCompositeGeometry', () => {
  it('scales border-radius proportionally to transformed phone iframe size', () => {
    // 393×852 phone iframe scaled down to 0.8x inside the morphing bezel
    const geom = computeIframeCompositeGeometry({
      rect: { left: 482.8, top: 64.2, width: 314.4, height: 681.6 },
      offsetWidth: 393,
      offsetHeight: 852,
      borderRadiusStyle: {
        borderTopLeftRadius: '44px',
        borderTopRightRadius: '44px',
        borderBottomRightRadius: '44px',
        borderBottomLeftRadius: '44px',
      },
      viewport: { width: 1280, height: 800 },
    });

    assert.deepEqual(geom, {
      x: 482.8,
      y: 64.2,
      width: 314.4,
      height: 681.6,
      scaleX: 0.8,
      scaleY: 0.8,
      radii: [35.2, 35.2, 35.2, 35.2],
    });
  });

  it('clamps overlapping corner radii and supports percentage radii', () => {
    const geom = computeIframeCompositeGeometry({
      rect: { left: 10, top: 20, width: 100, height: 60 },
      offsetWidth: 100,
      offsetHeight: 60,
      borderRadiusStyle: {
        borderTopLeftRadius: '80px',
        borderTopRightRadius: '80px',
        borderBottomRightRadius: '50%',
        borderBottomLeftRadius: '0px',
      },
      viewport: { width: 800, height: 600 },
    });

    assert.ok(geom);
    // tl+tr = 160 > width 100 => scale factor f = 100/160 = 0.625 (tl=50, tr=50);
    // check height constraint too: tr(80)+br(30)=110 > 60 => f = 60/110 = 0.54545...
    assert.equal(geom.radii[0], 43.64);
    assert.equal(geom.radii[1], 43.64);
    assert.equal(geom.radii[2], 16.36);
    assert.equal(geom.radii[3], 0);
  });

  it('returns null for zero-sized or completely offscreen iframes', () => {
    assert.equal(
      computeIframeCompositeGeometry({
        rect: { left: 0, top: 0, width: 0, height: 500 },
        viewport: { width: 1280, height: 800 },
      }),
      null
    );
    assert.equal(
      computeIframeCompositeGeometry({
        rect: { left: 1300, top: 10, width: 393, height: 852 },
        viewport: { width: 1280, height: 800 },
      }),
      null
    );
  });
});
