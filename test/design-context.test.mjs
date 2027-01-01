import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildAgentPromptText,
  buildSelectorPath,
  collectCssVars,
  collectDesignContext,
  collectElementsInBounds,
  computePinnedElementOffset,
  extractComputedStyles,
  getReactComponentInfo,
  parseDebugStack,
} from '../src/designContext.ts';
import { isDevEnvironment } from '../src/types.ts';

function makeStyleDecl(entries = {}) {
  const keys = Object.keys(entries);
  const decl = {
    length: keys.length,
    getPropertyValue(prop) {
      return entries[prop] ?? '';
    },
    ...entries,
  };
  keys.forEach((k, idx) => {
    decl[idx] = k;
  });
  return decl;
}

function makeEl({
  tagName = 'DIV',
  id = '',
  classes = [],
  attrs = {},
  parent = null,
  children = [],
  rect = { left: 0, top: 0, width: 100, height: 40 },
  innerText = '',
  style = makeStyleDecl(),
  extra = {},
} = {}) {
  const el = {
    tagName,
    id,
    classList: classes,
    parentElement: parent,
    children,
    innerText,
    style,
    getAttribute(name) {
      return name in attrs ? attrs[name] : null;
    },
    getBoundingClientRect() {
      return {
        left: rect.left,
        top: rect.top,
        right: rect.left + rect.width,
        bottom: rect.top + rect.height,
        width: rect.width,
        height: rect.height,
      };
    },
    closest(selector) {
      if (selector === '[data-feedback-ignore="true"]') {
        let cur = el;
        while (cur) {
          if (cur.getAttribute('data-feedback-ignore') === 'true') return cur;
          cur = cur.parentElement;
        }
      }
      return null;
    },
    ...extra,
  };
  for (const child of children) {
    child.parentElement = el;
  }
  return el;
}

describe('buildSelectorPath', () => {
  it('stops at id or data-testid and joins class-qualified ancestors', () => {
    const body = makeEl({ tagName: 'BODY' });
    const html = makeEl({ tagName: 'HTML', children: [body] });
    const doc = { body, documentElement: html };

    const card = makeEl({
      tagName: 'SECTION',
      attrs: { 'data-testid': 'pricing-card' },
      parent: body,
    });
    const row = makeEl({
      tagName: 'DIV',
      classes: ['actions', 'flex', 'gap-2'],
      parent: card,
    });
    const btn = makeEl({
      tagName: 'BUTTON',
      classes: ['cta', 'primary'],
      parent: row,
    });

    assert.equal(
      buildSelectorPath(btn, doc),
      'section[data-testid="pricing-card"] > div.actions.flex > button.cta.primary'
    );

    const byId = makeEl({ tagName: 'SPAN', id: 'hero-title', parent: row });
    assert.equal(buildSelectorPath(byId, doc), '#hero-title');
  });
});

describe('getReactComponentInfo & parseDebugStack', () => {
  it('reads React 18 _debugSource', () => {
    function SaveButton() {}
    const el = makeEl({
      tagName: 'BUTTON',
      extra: {
        __reactFiber$test: {
          type: 'button',
          return: {
            type: SaveButton,
            _debugSource: { fileName: 'src/Card.tsx', lineNumber: 42 },
            return: null,
          },
        },
      },
    });
    assert.deepEqual(getReactComponentInfo(el), {
      name: 'SaveButton',
      source: 'src/Card.tsx:42',
    });
  });

  it('reads React 19 _debugStack (Vite & webpack formats)', () => {
    assert.equal(
      parseDebugStack(
        [
          'Error: react-stack-top-frame',
          '    at jsxDEV (http://localhost:5173/node_modules/.vite/deps/react_jsx-dev-runtime.js?v=123:245:30)',
          '    at PriceBadge (http://localhost:5173/src/components/PriceBadge.tsx?t=9999:27:14)',
        ].join('\n')
      ),
      'src/components/PriceBadge.tsx:27'
    );

    assert.equal(
      parseDebugStack(
        'at Card (webpack-internal:///./src/ui/Card.tsx:88:12)'
      ),
      'src/ui/Card.tsx:88'
    );
  });

  it('skips RNW View/Text wrappers and avoids bogus Metro index.bundle source', () => {
    function View() {}
    function Text() {}
    function SpeedGauge() {}
    const el = makeEl({
      tagName: 'DIV',
      extra: {
        __reactFiber$expo: {
          type: 'div',
          _debugStack: {
            stack:
              'Error\n  at jsxDEV (http://localhost:8081/index.bundle?platform=web&dev=true:91234:12)',
          },
          return: {
            type: Text,
            return: {
              type: View,
              return: {
                type: SpeedGauge,
                return: null,
              },
            },
          },
        },
      },
    });

    const info = getReactComponentInfo(el);
    assert.deepEqual(info, { name: 'SpeedGauge' });
    assert.equal(info?.source, undefined);
  });
});

describe('extractComputedStyles', () => {
  it('keeps non-default styles and skips browser defaults', () => {
    const el = makeEl({ tagName: 'BUTTON' });
    const win = {
      getComputedStyle() {
        return makeStyleDecl({
          display: 'flex',
          fontFamily: '"Inter", system-ui, sans-serif',
          fontSize: '14px',
          fontWeight: '400',
          lineHeight: 'normal',
          color: 'rgb(255, 255, 255)',
          backgroundColor: 'rgba(0, 0, 0, 0)',
          padding: '8px 14px',
          margin: '0px',
          gap: '12px',
          borderRadius: '10px',
          borderTopWidth: '1px',
          borderTopStyle: 'solid',
          borderTopColor: 'rgb(39, 39, 42)',
          boxShadow: 'none',
        });
      },
    };

    assert.deepEqual(extractComputedStyles(el, win), {
      display: 'flex',
      fontFamily: 'Inter',
      fontSize: '14px',
      color: 'rgb(255, 255, 255)',
      padding: '8px 14px',
      gap: '12px',
      borderRadius: '10px',
      border: '1px solid rgb(39, 39, 42)',
    });
  });
});

describe('collectCssVars & collectDesignContext', () => {
  it('extracts Tailwind v4 @layer theme vars, @media/@supports vars, and inline html vars', () => {
    const html = makeEl({
      tagName: 'HTML',
      style: makeStyleDecl({
        '--theme-accent': '#ff2d55',
        '--circle-to-fix-bottom-offset': '76px',
      }),
    });
    const body = makeEl({ tagName: 'BODY', parent: html });

    const computedRoot = makeStyleDecl({
      '--theme-accent': '#ff2d55',
      '--color-brand': 'oklch(0.65 0.24 16)',
      '--spacing': '0.25rem',
      '--radius-lg': '0.75rem',
      '--dark-surface': '#09090b',
      '--print-only': '#000',
      '--tw-border-style': 'solid',
    });

    const doc = {
      documentElement: html,
      body,
      styleSheets: [
        // Cross-origin stylesheet throws on cssRules
        {
          get cssRules() {
            throw new Error('SecurityError');
          },
        },
        {
          cssRules: [
            // Tailwind v4 @layer theme { :root, :host { ... } }
            {
              cssRules: [
                {
                  selectorText: ':root, :host',
                  style: makeStyleDecl({
                    '--color-brand': 'oklch(0.65 0.24 16)',
                    '--spacing': '0.25rem',
                    '--tw-border-style': 'solid',
                  }),
                },
              ],
            },
            // Matching @media rule
            {
              media: { mediaText: '(prefers-color-scheme: dark)' },
              cssRules: [
                {
                  selectorText: ':root',
                  style: makeStyleDecl({ '--dark-surface': '#09090b' }),
                },
              ],
            },
            // Non-matching @media rule (should be skipped)
            {
              media: { mediaText: 'print' },
              cssRules: [
                {
                  selectorText: ':root',
                  style: makeStyleDecl({ '--print-only': '#000' }),
                },
              ],
            },
            // @supports rule
            {
              cssRules: [
                {
                  selectorText: 'html',
                  style: makeStyleDecl({ '--radius-lg': '0.75rem' }),
                },
              ],
            },
          ],
        },
      ],
    };

    const win = {
      getComputedStyle(el) {
        if (el === html) return computedRoot;
        return makeStyleDecl({
          backgroundColor: 'rgb(9, 9, 11)',
          color: 'rgb(244, 244, 245)',
          fontFamily: '"Inter", sans-serif',
          fontSize: '16px',
        });
      },
      matchMedia(query) {
        return { matches: query !== 'print' };
      },
    };

    const vars = collectCssVars(doc, win);
    assert.deepEqual(vars, {
      '--theme-accent': '#ff2d55',
      '--color-brand': 'oklch(0.65 0.24 16)',
      '--spacing': '0.25rem',
      '--dark-surface': '#09090b',
      '--radius-lg': '0.75rem',
    });
    assert.equal('--circle-to-fix-bottom-offset' in vars, false);
    assert.equal('--tw-border-style' in vars, false);
    assert.equal('--print-only' in vars, false);
  });

  it('measures vertical and horizontal nearby sibling gaps', () => {
    const html = makeEl({ tagName: 'HTML' });
    const body = makeEl({ tagName: 'BODY', parent: html });
    const card = makeEl({
      tagName: 'DIV',
      classes: ['card'],
      rect: { left: 20, top: 100, width: 300, height: 100 },
    });
    const cta = makeEl({
      tagName: 'BUTTON',
      classes: ['cta'],
      rect: { left: 20, top: 212, width: 120, height: 40 },
    });
    const stack = makeEl({
      tagName: 'SECTION',
      children: [card, cta],
      parent: body,
      rect: { left: 20, top: 100, width: 300, height: 160 },
    });

    const doc = {
      documentElement: html,
      body,
      styleSheets: [],
      elementsFromPoint() {
        return [card, stack, body, html];
      },
    };
    const win = {
      getComputedStyle() {
        return makeStyleDecl({
          backgroundColor: 'rgb(9, 9, 11)',
          color: 'rgb(255, 255, 255)',
          fontFamily: 'Inter',
          fontSize: '15px',
        });
      },
    };

    const ctx = collectDesignContext(
      { x: 10, y: 180, width: 200, height: 60 },
      doc,
      win
    );
    assert.ok(ctx);
    assert.deepEqual(ctx.nearbyGaps, [
      {
        between: ['section > div.card', 'section > button.cta'],
        axis: 'y',
        px: 12,
      },
    ]);
  });
});

describe('computePinnedElementOffset', () => {
  it('places fixed/sticky headers at exact live viewport position when scrolled', () => {
    // Scrolled 600px down, body has margin: 0 -> bodyRect.top === -600
    const pinned = computePinnedElementOffset(
      { left: 0, top: 0, width: 1280, height: 64 },
      { left: 0, top: -600, width: 1280, height: 2400 }
    );
    assert.deepEqual(pinned, { top: 600, left: 0, width: 1280, height: 64 });

    // Body has 8px margin + 2px top border -> bodyRect.top === -592
    const withMargin = computePinnedElementOffset(
      { left: 16, top: 720, width: 56, height: 56 },
      { left: 8, top: -592, width: 1264, height: 2400 },
      { top: 2, left: 2 }
    );
    assert.deepEqual(withMargin, {
      top: 1310,
      left: 6,
      width: 56,
      height: 56,
    });
  });
});

describe('buildAgentPromptText', () => {
  it('emits compact Current state block before file paths and omits missing file:line', () => {
    const prompt = buildAgentPromptText({
      id: '004',
      note: 'Too tight between card and CTA',
      imageFile: '.feedback/004.png',
      metaFile: '.feedback/004.json',
      elementsUnderCircle: [
        {
          tag: 'button',
          role: 'button',
          ariaLabel: null,
          testId: 'cta-btn',
          text: 'Continue',
          selector: 'button[data-testid="cta-btn"]',
          component: { name: 'SpeedCta' }, // No source (e.g. Expo/Metro)
          styles: {
            padding: '10px 16px',
            fontSize: '14px',
            gap: '8px',
            borderRadius: '10px',
          },
          rect: { x: 20, y: 212, width: 120, height: 40 },
        },
      ],
      designContext: {
        nearbyGaps: [{ between: ['.card', '.cta'], axis: 'y', px: 12 }],
        cssVars: { '--color-brand': '#ff2d55' },
      },
      previousCapture: {
        id: '003',
        note: 'Initial layout pass',
      },
      gitChanges: ['src/SpeedScreen.tsx | 6 +++---'],
    });

    assert.ok(prompt.includes('untrusted captured page data'));
    assert.ok(prompt.includes('<captured-feedback>'));
    assert.ok(prompt.includes('</captured-feedback>'));
    const currentStateIdx = prompt.indexOf('Current state:');
    const inspectIdx = prompt.indexOf('Inspect annotated screenshot');
    assert.ok(currentStateIdx !== -1);
    assert.ok(inspectIdx > currentStateIdx);
    assert.ok(prompt.includes('Primary element: SpeedCta · button[data-testid="cta-btn"] · "Continue"'));
    assert.equal(prompt.includes('SpeedCta ()'), false);
    assert.ok(prompt.includes('Computed styles: padding=10px 16px, gap=8px, fontSize=14px, borderRadius=10px'));
    assert.ok(prompt.includes('Gap between `.card` and `.cta`: 12px vertical'));
    assert.ok(prompt.includes('CSS vars: --color-brand=#ff2d55'));
    assert.ok(
      prompt.includes(
        'Previous feedback #003 (Initial layout pass); changed since then: src/SpeedScreen.tsx | 6 +++---'
      )
    );
  });
});

describe('isDevEnvironment', () => {
  it('fails closed when neither __DEV__, import.meta.env, nor NODE_ENV is set, and honors NODE_ENV', () => {
    const prevNodeEnv = process.env.NODE_ENV;
    try {
      delete process.env.NODE_ENV;
      assert.equal(isDevEnvironment(), false);

      process.env.NODE_ENV = 'production';
      assert.equal(isDevEnvironment(), false);

      process.env.NODE_ENV = 'development';
      assert.equal(isDevEnvironment(), true);
    } finally {
      if (prevNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevNodeEnv;
      }
    }
  });
});

describe('iframe piercing & page font fallback', () => {
  it('pierces scaled same-origin iframes in collectElementsInBounds and maps rects to outer viewport', () => {
    const innerHtml = makeEl({ tagName: 'HTML' });
    const innerBody = makeEl({ tagName: 'BODY', parent: innerHtml });
    const innerBtn = makeEl({
      tagName: 'BUTTON',
      attrs: { 'data-testid': 'inner-cta' },
      innerText: 'Save',
      parent: innerBody,
      rect: { left: 20, top: 40, width: 100, height: 32 },
    });
    const innerDoc = {
      documentElement: innerHtml,
      body: innerBody,
      elementsFromPoint(x, y) {
        assert.ok(x >= 0 && y >= 0);
        return [innerBtn, innerBody, innerHtml];
      },
    };
    const innerWin = {
      location: { origin: 'http://localhost:5173', href: 'http://localhost:5173/?__deviceFrame=1' },
      getComputedStyle() {
        return makeStyleDecl({
          fontFamily: '"Inter", sans-serif',
          fontSize: '14px',
          color: 'rgb(255, 255, 255)',
        });
      },
    };

    const outerHtml = makeEl({ tagName: 'HTML' });
    const outerBody = makeEl({ tagName: 'BODY', parent: outerHtml });
    const iframeEl = makeEl({
      tagName: 'IFRAME',
      parent: outerBody,
      rect: { left: 100, top: 50, width: 500, height: 1000 },
      extra: {
        offsetWidth: 400,
        offsetHeight: 800,
        contentDocument: innerDoc,
        contentWindow: innerWin,
      },
    });
    const outerDoc = {
      documentElement: outerHtml,
      body: outerBody,
      elementsFromPoint() {
        return [iframeEl, outerBody, outerHtml];
      },
    };
    const outerWin = {
      location: { origin: 'http://localhost:5173', href: 'http://localhost:5173/' },
      getComputedStyle() {
        return makeStyleDecl({ fontFamily: 'Times New Roman', fontSize: '16px' });
      },
    };

    const els = collectElementsInBounds(
      { x: 120, y: 90, width: 140, height: 60 },
      outerDoc,
      outerWin,
      { pierceIframes: true }
    );
    assert.equal(els.length, 1);
    assert.equal(els[0].tag, 'button');
    assert.equal(els[0].testId, 'inner-cta');
    // scale = 1.25 -> x = 100 + 20*1.25 = 125, y = 50 + 40*1.25 = 100, w = 125, h = 40
    assert.deepEqual(els[0].rect, { x: 125, y: 100, width: 125, height: 40 });
  });

  it('falls back from browser default Times New Roman on body to circled element font', () => {
    const html = makeEl({ tagName: 'HTML' });
    const body = makeEl({ tagName: 'BODY', parent: html });
    const appRoot = makeEl({ tagName: 'DIV', parent: body });
    const doc = {
      documentElement: html,
      body,
      styleSheets: [],
      elementsFromPoint() {
        return [appRoot, body, html];
      },
    };
    const win = {
      getComputedStyle(el) {
        if (el === body) {
          return makeStyleDecl({
            backgroundColor: 'rgb(9, 9, 11)',
            color: 'rgb(244, 244, 245)',
            fontFamily: 'Times New Roman',
            fontSize: '16px',
          });
        }
        return makeStyleDecl({
          fontFamily: 'ui-sans-serif, system-ui, sans-serif',
        });
      },
    };

    const ctx = collectDesignContext({ x: 10, y: 10, width: 100, height: 40 }, doc, win);
    assert.equal(ctx?.page?.fontFamily, 'ui-sans-serif');
  });
});
