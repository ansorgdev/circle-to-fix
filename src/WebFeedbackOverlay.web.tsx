import React, {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { domToPng } from 'modern-screenshot';
import {
  applyHorizontalAlignmentFix,
  applyPinnedCloneLayout,
  applyRootCaptureLayout,
  computeHorizontalAlignmentFix,
  computeIframeCompositeGeometry,
  computeRootCaptureLayout,
  HorizontalAlignmentFix,
  IframeCompositeGeometry,
  resolvePageBackgroundColor,
} from './captureLayout';
import {
  buildAgentPromptText,
  collectDesignContext,
  collectElementsInBounds,
  computePinnedElementOffset,
} from './designContext';
import { DeviceFrameContext } from './frameContext';
import {
  AnchorCandidateLike,
  AnchorRectLike,
  ScrollOffset,
  StrokeAnchorSnapshot,
  TOUCH_MIN_STROKE_DISTANCE_PX,
  clientToPagePoint,
  computeAnchoredStrokeSvgTransform,
  computeNoteTextareaMaxHeight,
  computeSafeAreaBottomCss,
  computeSafeAreaTopCss,
  computeVisualViewportMetrics,
  computeWebToastBottomPx,
  isSignificantStroke,
  pageToClientPoint,
  resolveAnchoredStrokeClientPoints,
  selectBestAnchorCandidate,
  shouldShowTouchTrigger,
} from './touchOverlay';
import {
  FeedbackSubmitMode,
  fetchFeedbackCapabilities,
  formatShortThreadId,
  mergeDictationTranscript,
} from './feedbackClient';
import {
  DEVICE_FRAME_CLEAR_MESSAGE_TYPE,
  DEVICE_FRAME_RADIUS_MESSAGE_TYPE,
  DEVICE_FRAME_SHORTCUT_MESSAGE_TYPE,
  FeedbackBounds,
  FeedbackCapturePayload,
  WebFeedbackOverlayProps,
  isDevEnvironment,
} from './types';

interface WebSpeechRecognitionAlternativeLike {
  transcript: string;
}

interface WebSpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: WebSpeechRecognitionAlternativeLike | undefined;
}

interface WebSpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: WebSpeechRecognitionResultLike | undefined;
  };
}

interface WebSpeechRecognitionErrorEventLike {
  error?: string;
  message?: string;
}

interface WebSpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: WebSpeechRecognitionEventLike) => void) | null;
  onerror: ((event: WebSpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

type WebSpeechRecognitionCtor = new () => WebSpeechRecognitionLike;

function getSpeechRecognitionCtor(): WebSpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: WebSpeechRecognitionCtor;
    webkitSpeechRecognition?: WebSpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /mac|iphone|ipad|ipod/i.test(
    navigator.platform || navigator.userAgent || ''
  );
}

function readWindowScroll(): ScrollOffset {
  if (typeof window === 'undefined') return { x: 0, y: 0 };
  const docEl = typeof document !== 'undefined' ? document.documentElement : null;
  const x = window.scrollX || docEl?.scrollLeft || 0;
  const y = window.scrollY || docEl?.scrollTop || 0;
  return {
    x: Number.isFinite(x) ? x : 0,
    y: Number.isFinite(y) ? y : 0,
  };
}

declare const process:
  | { env?: Record<string, string | undefined> }
  | undefined;

interface Point {
  x: number;
  y: number;
}

type Stroke = Point[];

interface CommittedStroke {
  pagePoints: Stroke;
  anchor: (StrokeAnchorSnapshot & { element: Element }) | null;
}

const INTERACTIVE_ANCHOR_TAGS = new Set([
  'BUTTON',
  'A',
  'INPUT',
  'TEXTAREA',
  'SELECT',
  'IMG',
  'SVG',
  'VIDEO',
  'CANVAS',
]);

function isInteractiveOrTaggedElement(el: Element): boolean {
  if (INTERACTIVE_ANCHOR_TAGS.has(el.tagName)) return true;
  if (el.hasAttribute('data-testid')) return true;
  const role = el.getAttribute('role');
  if (role === 'button' || role === 'link' || role === 'textbox') return true;
  return false;
}

function findBestAnchorElementForBounds(
  bounds: FeedbackBounds
): { element: Element; rect: AnchorRectLike } | null {
  if (
    typeof document === 'undefined' ||
    typeof document.elementsFromPoint !== 'function'
  ) {
    return null;
  }
  const seen = new Set<Element>();
  const candidates: AnchorCandidateLike<Element>[] = [];
  const xs = [
    bounds.x + bounds.width * 0.5,
    bounds.x + bounds.width * 0.25,
    bounds.x + bounds.width * 0.75,
  ];
  const ys = [
    bounds.y + bounds.height * 0.5,
    bounds.y + bounds.height * 0.25,
    bounds.y + bounds.height * 0.75,
  ];
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

  for (const x of xs) {
    for (const y of ys) {
      if (x < 0 || y < 0 || x > vw || y > vh) continue;
      const elements = document.elementsFromPoint(x, y);
      for (const el of elements) {
        if (seen.has(el)) continue;
        seen.add(el);
        if (el === document.documentElement || el === document.body) continue;
        if (el.closest('[data-feedback-ignore="true"]')) continue;
        const r = el.getBoundingClientRect();
        if (
          Number.isFinite(r.left) &&
          Number.isFinite(r.top) &&
          Number.isFinite(r.width) &&
          Number.isFinite(r.height) &&
          r.width >= 8 &&
          r.height >= 8
        ) {
          candidates.push({
            element: el,
            rect: { left: r.left, top: r.top, width: r.width, height: r.height },
            isInteractiveOrTagged: isInteractiveOrTaggedElement(el),
          });
        }
      }
    }
  }

  const best = selectBestAnchorCandidate(
    candidates,
    { left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height },
    { width: vw, height: vh }
  );
  return best ? { element: best.element, rect: best.rect } : null;
}

function createCommittedStroke(
  pagePoints: Stroke,
  scroll: ScrollOffset
): CommittedStroke {
  const clientPoints = pagePoints.map((pt) => pageToClientPoint(pt, scroll));
  const bounds = computeBounds([clientPoints]);
  if (!bounds) {
    return { pagePoints, anchor: null };
  }
  const found = findBestAnchorElementForBounds(bounds);
  if (!found) {
    return { pagePoints, anchor: null };
  }
  return {
    pagePoints,
    anchor: {
      element: found.element,
      rect: found.rect,
      localPoints: clientPoints.map((pt) => ({
        x: pt.x - found.rect.left,
        y: pt.y - found.rect.top,
      })),
    },
  };
}

function resolveCommittedStrokesToClient(
  committed: ReadonlyArray<CommittedStroke>,
  scroll: ScrollOffset
): Stroke[] {
  return committed.map((entry) => {
    let currentRect: AnchorRectLike | null = null;
    if (entry.anchor && entry.anchor.element.isConnected) {
      const r = entry.anchor.element.getBoundingClientRect();
      currentRect = { left: r.left, top: r.top, width: r.width, height: r.height };
    }
    return resolveAnchoredStrokeClientPoints({
      pagePoints: entry.pagePoints,
      scroll,
      anchor: entry.anchor,
      currentAnchorRect: currentRect,
    });
  });
}

const DEFAULT_FEEDBACK_ENDPOINT = 'http://127.0.0.1:4545/feedback';

function readEnvEndpoint(): string | undefined {
  try {
    if (
      typeof import.meta !== 'undefined' &&
      typeof import.meta.env !== 'undefined'
    ) {
      const viteEndpoint = import.meta.env.VITE_CIRCLE_TO_FIX_ENDPOINT;
      if (typeof viteEndpoint === 'string' && viteEndpoint.trim()) {
        return viteEndpoint.trim();
      }
    }
  } catch {
    // ignore
  }
  try {
    if (typeof process !== 'undefined' && typeof process.env !== 'undefined') {
      const candidate =
        process.env.NEXT_PUBLIC_CIRCLE_TO_FIX_ENDPOINT ||
        process.env.EXPO_PUBLIC_CIRCLE_TO_FIX_ENDPOINT ||
        process.env.REACT_APP_CIRCLE_TO_FIX_ENDPOINT ||
        process.env.VITE_CIRCLE_TO_FIX_ENDPOINT;
      if (typeof candidate === 'string' && candidate.trim()) {
        return candidate.trim();
      }
    }
  } catch {
    // ignore
  }
  return undefined;
}

function readEnvToken(): string | undefined {
  try {
    if (
      typeof import.meta !== 'undefined' &&
      typeof import.meta.env !== 'undefined'
    ) {
      const viteToken = import.meta.env.VITE_CIRCLE_TO_FIX_TOKEN;
      if (typeof viteToken === 'string' && viteToken.trim()) {
        return viteToken.trim();
      }
    }
  } catch {
    // ignore
  }
  try {
    if (typeof process !== 'undefined' && typeof process.env !== 'undefined') {
      const candidate =
        process.env.NEXT_PUBLIC_CIRCLE_TO_FIX_TOKEN ||
        process.env.EXPO_PUBLIC_CIRCLE_TO_FIX_TOKEN ||
        process.env.REACT_APP_CIRCLE_TO_FIX_TOKEN ||
        process.env.VITE_CIRCLE_TO_FIX_TOKEN;
      if (typeof candidate === 'string' && candidate.trim()) {
        return candidate.trim();
      }
    }
  } catch {
    // ignore
  }
  return undefined;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

function strokeToSvgPath(stroke: ReadonlyArray<Point>): string {
  if (stroke.length === 0) return '';
  if (stroke.length === 1) {
    const p = stroke[0];
    return `M ${p.x} ${p.y} L ${p.x + 0.1} ${p.y + 0.1}`;
  }
  let d = `M ${stroke[0].x.toFixed(1)} ${stroke[0].y.toFixed(1)}`;
  for (let i = 1; i < stroke.length; i++) {
    const prev = stroke[i - 1];
    const curr = stroke[i];
    const mx = ((prev.x + curr.x) / 2).toFixed(1);
    const my = ((prev.y + curr.y) / 2).toFixed(1);
    d += ` Q ${prev.x.toFixed(1)} ${prev.y.toFixed(1)} ${mx} ${my}`;
  }
  const last = stroke[stroke.length - 1];
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

function computeBounds(strokes: Stroke[]): FeedbackBounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const stroke of strokes) {
    for (const p of stroke) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!Number.isFinite(minX)) return null;
  return {
    x: Math.round(minX),
    y: Math.round(minY),
    width: Math.round(Math.max(1, maxX - minX)),
    height: Math.round(Math.max(1, maxY - minY)),
  };
}

interface PinnedCloneEntry {
  el: HTMLElement;
  position: 'fixed' | 'sticky';
  top: number;
  left: number;
  width: number;
  height: number;
  zIndex: string;
}

interface AlignmentCloneEntry {
  el: HTMLElement;
  fix: HorizontalAlignmentFix;
}

interface CachedParentLayoutInfo {
  rect: DOMRect;
  cs: CSSStyleDeclaration;
  inFlowChildCount?: number;
  hasFloatedChild?: boolean;
}

const PIN_ATTR = 'data-c2f-pin';
const ALIGN_ATTR = 'data-c2f-align';

interface CompositableIframeEntry {
  iframe: HTMLIFrameElement;
  contentDoc: Document;
  contentWin: Window;
  geometry: IframeCompositeGeometry;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode screenshot image'));
    img.src = src;
  });
}

function traceRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: [number, number, number, number]
): void {
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, radii);
    return;
  }
  const [tl, tr, br, bl] = radii;
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  if (tr > 0) ctx.arcTo(x + w, y, x + w, y + tr, tr);
  ctx.lineTo(x + w, y + h - br);
  if (br > 0) ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
  ctx.lineTo(x + bl, y + h);
  if (bl > 0) ctx.arcTo(x, y + h, x, y + h - bl, bl);
  ctx.lineTo(x, y + tl);
  if (tl > 0) ctx.arcTo(x, y, x + tl, y, tl);
  ctx.closePath();
}

function collectCompositableIframes(
  doc: Document,
  win: Window,
  viewport: { width: number; height: number }
): CompositableIframeEntry[] {
  const results: CompositableIframeEntry[] = [];
  const iframes = doc.querySelectorAll('iframe');
  for (let i = 0; i < iframes.length; i++) {
    const iframe = iframes[i];
    if (iframe.closest('[data-feedback-ignore="true"]')) continue;
    const cs = win.getComputedStyle(iframe);
    if (
      cs.display === 'none' ||
      cs.visibility === 'hidden' ||
      parseFloat(cs.opacity || '1') <= 0
    ) {
      continue;
    }

    const geometry = computeIframeCompositeGeometry({
      rect: iframe.getBoundingClientRect(),
      offsetWidth: iframe.offsetWidth,
      offsetHeight: iframe.offsetHeight,
      borderRadiusStyle: {
        borderTopLeftRadius: cs.borderTopLeftRadius,
        borderTopRightRadius: cs.borderTopRightRadius,
        borderBottomRightRadius: cs.borderBottomRightRadius,
        borderBottomLeftRadius: cs.borderBottomLeftRadius,
      },
      viewport,
    });
    if (!geometry) continue;

    try {
      const contentDoc = iframe.contentDocument;
      const contentWin = iframe.contentWindow;
      if (
        !contentDoc?.body ||
        !contentWin ||
        !contentWin.location.href ||
        contentWin.location.href === 'about:blank' ||
        contentWin.location.origin !== win.location.origin
      ) {
        continue;
      }
      results.push({ iframe, contentDoc, contentWin, geometry });
    } catch {
      // Cross-origin iframe — cannot access contentDocument
    }
  }
  return results;
}

async function captureDocumentToPng(
  doc: Document,
  win: Window,
  options: { scale?: number; skipElements?: Set<Element> } = {}
): Promise<string> {
  const vw = win.innerWidth;
  const vh = win.innerHeight;
  const scrollX = Math.max(0, win.scrollX || doc.documentElement.scrollLeft || 0);
  const scrollY = Math.max(0, win.scrollY || doc.documentElement.scrollTop || 0);
  const scale = options.scale ?? Math.min(win.devicePixelRatio || 1, 2);

  const winGlobals = win as Window & typeof globalThis;
  const HtmlElementCtor = winGlobals.HTMLElement;
  const ElementCtor = winGlobals.Element;
  const isHtmlElement = (node: unknown): node is HTMLElement =>
    (typeof HtmlElementCtor === 'function' && node instanceof HtmlElementCtor) ||
    (typeof HTMLElement !== 'undefined' && node instanceof HTMLElement);
  const isElement = (node: unknown): node is Element =>
    (typeof ElementCtor === 'function' && node instanceof ElementCtor) ||
    (typeof Element !== 'undefined' && node instanceof Element);

  const bodyRect = doc.body.getBoundingClientRect();
  const bodyCs = win.getComputedStyle(doc.body);
  const htmlCs = win.getComputedStyle(doc.documentElement);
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
  const backgroundColor = resolvePageBackgroundColor(
    htmlCs.backgroundColor,
    bodyCs.backgroundColor
  );

  // 1. When scrolled, translating the cloned <body> shifts `position: fixed` and stuck
  // `position: sticky` elements out of the viewport. Pin them back to their live
  // viewport coordinates inside the cloned tree.
  // 2. Preserve live horizontal offsets for centered / auto-margin children (e.g.
  // flex-column `<main class="mx-auto w-full max-w-[1200px] flex-1">`) so
  // `modern-screenshot` style diffing and SVG `<foreignObject>` layout never push
  // centered content back to the left edge.
  const pinnedEntries = new Map<string, PinnedCloneEntry>();
  const pinnedElements = new Set<HTMLElement>();
  const alignmentEntries = new Map<string, AlignmentCloneEntry>();
  const parentCache = new Map<HTMLElement, CachedParentLayoutInfo>();
  const isScrolled = scrollX !== 0 || scrollY !== 0;

  const getParentInfo = (parent: HTMLElement): CachedParentLayoutInfo => {
    const cached = parentCache.get(parent);
    if (cached) return cached;
    const rect =
      parent === doc.body ? bodyRect : parent.getBoundingClientRect();
    const cs = parent === doc.body ? bodyCs : win.getComputedStyle(parent);
    const info: CachedParentLayoutInfo = { rect, cs };
    const display = cs.display;
    if (display === 'flex' || display === 'inline-flex') {
      const dir = cs.flexDirection;
      if (dir === 'row' || dir === 'row-reverse') {
        let count = 0;
        for (let j = 0; j < parent.children.length; j++) {
          const sibling = parent.children[j];
          if (!isHtmlElement(sibling)) continue;
          if (sibling.dataset?.feedbackIgnore === 'true') continue;
          const sibCs = win.getComputedStyle(sibling);
          if (
            sibCs.display === 'none' ||
            sibCs.position === 'absolute' ||
            sibCs.position === 'fixed'
          ) {
            continue;
          }
          count += 1;
          if (count > 1) break;
        }
        info.inFlowChildCount = count;
      }
    } else if (
      display === 'block' ||
      display === 'flow-root' ||
      display === 'list-item'
    ) {
      let hasFloat = false;
      for (let j = 0; j < parent.children.length; j++) {
        const sibling = parent.children[j];
        if (!isHtmlElement(sibling)) continue;
        if (sibling.dataset?.feedbackIgnore === 'true') continue;
        const sibCs = win.getComputedStyle(sibling);
        if (sibCs.float && sibCs.float !== 'none' && sibCs.display !== 'none') {
          hasFloat = true;
          break;
        }
      }
      info.hasFloatedChild = hasFloat;
    }
    parentCache.set(parent, info);
    return info;
  };

  let nextPinId = 0;
  let nextAlignId = 0;
  const allElements = doc.body.querySelectorAll('*');
  for (let i = 0; i < allElements.length; i++) {
    const node = allElements[i];
    if (!isHtmlElement(node)) continue;
    if (node.closest('[data-feedback-ignore="true"]')) continue;

    const cs = win.getComputedStyle(node);
    if (cs.display === 'none') continue;

    let isPinned = false;
    if (
      isScrolled &&
      (cs.position === 'fixed' || cs.position === 'sticky') &&
      cs.visibility !== 'hidden' &&
      !node.parentElement?.closest(`[${PIN_ATTR}]`)
    ) {
      const rect = node.getBoundingClientRect();
      if (
        rect.width > 0 &&
        rect.height > 0 &&
        rect.bottom > 0 &&
        rect.top < vh &&
        rect.right > 0 &&
        rect.left < vw
      ) {
        const pinId = String(++nextPinId);
        node.setAttribute(PIN_ATTR, pinId);
        const offset = computePinnedElementOffset(rect, bodyRect, bodyBorder);
        pinnedEntries.set(pinId, {
          el: node,
          position: cs.position,
          ...offset,
          zIndex: cs.zIndex,
        });
        pinnedElements.add(node);
        isPinned = true;
      }
    }

    if (
      isPinned ||
      cs.position === 'absolute' ||
      cs.position === 'fixed' ||
      cs.display === 'contents' ||
      cs.display.startsWith('table-') ||
      (cs.float && cs.float !== 'none') ||
      (cs.transform && cs.transform !== 'none')
    ) {
      continue;
    }

    const parent = node.parentElement;
    if (!isHtmlElement(parent)) continue;
    const parentInfo = getParentInfo(parent);
    const parentDisplay = parentInfo.cs.display;
    const isCandidateParent =
      parentDisplay === 'flex' ||
      parentDisplay === 'inline-flex' ||
      parentDisplay === 'grid' ||
      parentDisplay === 'inline-grid' ||
      ((parentDisplay === 'block' ||
        parentDisplay === 'flow-root' ||
        parentDisplay === 'list-item') &&
        !cs.display.startsWith('inline') &&
        !parentInfo.hasFloatedChild);
    if (!isCandidateParent) continue;

    const elRect = node.getBoundingClientRect();
    const fix = computeHorizontalAlignmentFix({
      elRect,
      parentRect: parentInfo.rect,
      elStyle: cs,
      parentStyle: parentInfo.cs,
      parentScrollLeft: parent.scrollLeft,
      parentOffsetWidth: parent.offsetWidth,
      inFlowSiblingCount: parentInfo.inFlowChildCount,
      parentHasFloatedChild: parentInfo.hasFloatedChild,
    });
    if (fix) {
      const alignId = String(++nextAlignId);
      node.setAttribute(ALIGN_ATTR, alignId);
      alignmentEntries.set(alignId, { el: node, fix });
    }
  }

  try {
    return await domToPng(doc.body, {
      width: vw,
      height: vh,
      scale,
      ...(backgroundColor ? { backgroundColor } : {}),
      ...(rootLayout.transform
        ? {
            style: {
              transform: rootLayout.transform,
              transformOrigin: rootLayout.transformOrigin ?? 'top left',
            },
          }
        : {}),
      onCloneNode: (clonedRoot) => {
        if (!isHtmlElement(clonedRoot)) {
          return;
        }
        applyRootCaptureLayout(clonedRoot.style, rootLayout);

        for (const [alignId, entry] of alignmentEntries) {
          const clonedEl = clonedRoot.querySelector(
            `[${ALIGN_ATTR}="${alignId}"]`
          );
          if (!isHtmlElement(clonedEl)) continue;
          clonedEl.removeAttribute(ALIGN_ATTR);
          applyHorizontalAlignmentFix(clonedEl.style, entry.fix);
        }

        for (const [pinId, entry] of pinnedEntries) {
          const clonedEl = clonedRoot.querySelector(`[${PIN_ATTR}="${pinId}"]`);
          if (!isHtmlElement(clonedEl)) continue;
          clonedEl.removeAttribute(PIN_ATTR);

          if (entry.position === 'sticky' && clonedEl.parentElement) {
            const spacer = doc.createElement('div');
            spacer.style.width = `${entry.width}px`;
            spacer.style.height = `${entry.height}px`;
            spacer.style.flexShrink = '0';
            spacer.style.visibility = 'hidden';
            spacer.style.pointerEvents = 'none';
            clonedEl.parentElement.insertBefore(spacer, clonedEl);
          }

          clonedRoot.appendChild(clonedEl);
          applyPinnedCloneLayout(clonedEl.style, entry);
        }
      },
      filter: (node) => {
        if (options.skipElements && isElement(node) && options.skipElements.has(node)) {
          return false;
        }
        if (isElement(node) && node.tagName === 'NOSCRIPT') {
          return false;
        }
        if (isHtmlElement(node) && node.dataset?.feedbackIgnore === 'true') {
          return false;
        }
        return true;
      },
    });
  } finally {
    for (const entry of pinnedEntries.values()) {
      entry.el.removeAttribute(PIN_ATTR);
    }
    for (const entry of alignmentEntries.values()) {
      entry.el.removeAttribute(ALIGN_ATTR);
    }
    pinnedElements.clear();
  }
}

async function captureAnnotatedPng(
  strokes: Stroke[],
  options: { compositeIframes?: boolean } = {}
): Promise<string> {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const scale = Math.min(window.devicePixelRatio || 1, 2);

  const compositableIframes = options.compositeIframes
    ? collectCompositableIframes(document, window, { width: vw, height: vh })
    : [];
  const skipElements =
    compositableIframes.length > 0
      ? new Set<Element>(compositableIframes.map((entry) => entry.iframe))
      : undefined;

  const [baseDataUrl, iframeCaptures] = await Promise.all([
    captureDocumentToPng(document, window, { scale, skipElements }),
    Promise.allSettled(
      compositableIframes.map(async (entry) => {
        const iframeScale = Math.min(
          Math.max(scale * Math.max(entry.geometry.scaleX, entry.geometry.scaleY), 1),
          2
        );
        const dataUrl = await captureDocumentToPng(
          entry.contentDoc,
          entry.contentWin,
          { scale: iframeScale }
        );
        return { geometry: entry.geometry, dataUrl };
      })
    ),
  ]);

  const img = await loadImage(baseDataUrl);

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vw * scale);
  canvas.height = Math.round(vh * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return baseDataUrl;

  // 1. Draw the outer document screenshot
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  // 2. Composite captured same-origin iframes (e.g. phone preview) underneath the red strokes
  for (const settled of iframeCaptures) {
    if (settled.status !== 'fulfilled') continue;
    const { geometry, dataUrl } = settled.value;
    try {
      const iframeImg = await loadImage(dataUrl);
      ctx.save();
      ctx.scale(scale, scale);
      traceRoundedRectPath(
        ctx,
        geometry.x,
        geometry.y,
        geometry.width,
        geometry.height,
        geometry.radii
      );
      ctx.clip();
      ctx.drawImage(
        iframeImg,
        geometry.x,
        geometry.y,
        geometry.width,
        geometry.height
      );
      ctx.restore();
    } catch {
      // Ignore individual iframe decode failures so the outer capture still succeeds
    }
  }

  // 3. Draw annotation strokes LAST across the full viewport so circles are never cut off
  ctx.save();
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const stroke of strokes) {
    if (stroke.length === 0) continue;
    const drawPath = () => {
      ctx.beginPath();
      ctx.moveTo(stroke[0].x, stroke[0].y);
      if (stroke.length === 1) {
        ctx.lineTo(stroke[0].x + 0.1, stroke[0].y + 0.1);
      } else {
        for (let i = 1; i < stroke.length; i++) {
          const prev = stroke[i - 1];
          const curr = stroke[i];
          const mx = (prev.x + curr.x) / 2;
          const my = (prev.y + curr.y) / 2;
          ctx.quadraticCurveTo(prev.x, prev.y, mx, my);
        }
        const last = stroke[stroke.length - 1];
        ctx.lineTo(last.x, last.y);
      }
      ctx.stroke();
    };

    // Subtle dark outer halo so red ink stays legible on both light & dark themes
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.lineWidth = 7;
    drawPath();

    // Bright red annotation stroke
    ctx.strokeStyle = '#FF2D55';
    ctx.lineWidth = 3.5;
    drawPath();
  }

  ctx.restore();
  return canvas.toDataURL('image/png');
}

function buildFallbackAgentPrompt(
  result: { id?: string; imageFile?: string | null; metaFile?: string | null },
  payload: FeedbackCapturePayload
): string {
  return buildAgentPromptText({
    id: result.id,
    note: payload.note,
    imageFile: result.imageFile,
    metaFile: result.metaFile,
    elementsUnderCircle: payload.elementsUnderCircle,
    designContext: payload.designContext,
  });
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function waitForVisualViewportSettle(timeoutMs: number = 200): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  return new Promise<void>((resolve) => {
    const vv = window.visualViewport;
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let rafId: number | null = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      if (rafId !== null) cancelAnimationFrame(rafId);
      vv?.removeEventListener('resize', onResize);
      resolve();
    };

    const onResize = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => finish());
    };

    vv?.addEventListener('resize', onResize);
    timer = setTimeout(finish, timeoutMs);
  });
}

export function WebFeedbackOverlay({
  endpoint,
  token,
  shortcutKey = 'Shift',
  getAppState,
  onCapture,
  copyPromptOnSave = true,
  enabled = isDevEnvironment(),
  zIndex = 99999,
  bottomOffset: bottomOffsetProp,
  compositeIframes = false,
  touchTrigger = 'auto',
  touchTriggerPosition = 'bottom-right',
  active,
  onActiveChange,
  dockPosition = 'auto',
  targetRef,
}: WebFeedbackOverlayProps = {}) {
  const { bottomOffset: ctxBottomOffset } = useContext(DeviceFrameContext);
  const bottomOffset = bottomOffsetProp ?? ctxBottomOffset;
  const [frameRadius, setFrameRadius] = useState(0);
  const [shortcutHeld, setShortcutHeld] = useState(false);
  const [uncontrolledArmed, setUncontrolledArmed] = useState(false);
  const [isCoarsePointer, setIsCoarsePointer] = useState(() => {
    if (
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return false;
    }
    return window.matchMedia('(pointer: coarse)').matches;
  });
  const [strokes, setStrokes] = useState<CommittedStroke[]>([]);
  const [activeStroke, setActiveStroke] = useState<Stroke | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [submitMode, setSubmitMode] = useState<FeedbackSubmitMode | null>(null);
  const [canSend, setCanSend] = useState(false);
  const [speechSupported] = useState<boolean>(() =>
    Boolean(getSpeechRecognitionCtor())
  );
  const [isListening, setIsListening] = useState(false);
  const [toast, setToast] = useState<{
    kind: 'ok' | 'err';
    text: string;
    copyPrompt?: string;
  } | null>(null);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window === 'undefined' ? 1280 : window.innerWidth
  );
  const [dockHeight, setDockHeight] = useState<number>(0);
  const [viewportMetrics, setViewportMetrics] = useState(() => {
    if (typeof window === 'undefined') {
      return { keyboardInset: 0, topOffset: 0, visualHeight: 800 };
    }
    const vv = window.visualViewport;
    const layoutViewportHeight =
      typeof document !== 'undefined'
        ? document.documentElement?.clientHeight
        : undefined;
    const metrics = computeVisualViewportMetrics({
      innerHeight: window.innerHeight,
      layoutViewportHeight,
      visualViewportHeight: vv?.height,
      visualViewportOffsetTop: vv?.offsetTop,
    });
    return {
      ...metrics,
      visualHeight:
        vv?.height ?? (layoutViewportHeight || window.innerHeight),
    };
  });

  const isControlledActive = active !== undefined;
  const isArmed = isControlledActive ? Boolean(active) : uncontrolledArmed;

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const committedStrokeGroupRefs = useRef<Array<SVGGElement | null>>([]);
  const activeStrokeGroupRef = useRef<SVGGElement | null>(null);
  const targetClipRectRef = useRef<SVGRectElement | null>(null);
  const noteDockRef = useRef<HTMLDivElement | null>(null);
  const noteInputRef = useRef<HTMLTextAreaElement | null>(null);
  const touchPillContentRef = useRef<HTMLDivElement | null>(null);
  const touchPillMountedRef = useRef(false);
  const [touchPillWidth, setTouchPillWidth] = useState<number | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isDrawingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const strokesRef = useRef<CommittedStroke[]>(strokes);
  const activeStrokeRef = useRef<Stroke | null>(activeStroke);
  const isArmedRef = useRef<boolean>(isArmed);
  const noteRef = useRef<string>(note);
  const recognitionRef = useRef<WebSpeechRecognitionLike | null>(null);
  const dictationBaseNoteRef = useRef<string>('');
  const dictationFinalRef = useRef<string>('');
  strokesRef.current = strokes;
  activeStrokeRef.current = activeStroke;
  isArmedRef.current = isArmed;
  noteRef.current = note;

  const setArmed = useCallback(
    (next: boolean) => {
      if (next === isArmedRef.current) return;
      if (!isControlledActive) {
        setUncontrolledArmed(next);
      }
      onActiveChange?.(next);
    },
    [isControlledActive, onActiveChange]
  );

  const showToast = useCallback(
    (kind: 'ok' | 'err', text: string, copyPrompt?: string) => {
      setToast({ kind, text, copyPrompt });
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      toastTimerRef.current = setTimeout(
        () => setToast(null),
        copyPrompt ? 8000 : 4500
      );
    },
    []
  );

  const readLayoutViewportHeight = useCallback((): number => {
    const overlayHeight = overlayRef.current?.clientHeight ?? 0;
    if (Number.isFinite(overlayHeight) && overlayHeight > 0) {
      return overlayHeight;
    }
    const docHeight =
      typeof document !== 'undefined'
        ? (document.documentElement?.clientHeight ?? 0)
        : 0;
    if (Number.isFinite(docHeight) && docHeight > 0) {
      return docHeight;
    }
    return typeof window !== 'undefined' ? window.innerHeight : 0;
  }, []);

  const resizeNoteInput = useCallback((el: HTMLTextAreaElement | null) => {
    if (!el || typeof window === 'undefined') return;
    el.style.height = 'auto';
    // scrollHeight is the padding-box height; under box-sizing: border-box,
    // add vertical border thickness so setting height doesn't clip content and trigger a scrollbar.
    const borderY = Math.max(0, el.offsetHeight - el.clientHeight);
    const vv = window.visualViewport;
    const layoutViewportHeight = readLayoutViewportHeight();
    const vvHeight = vv?.height ?? layoutViewportHeight;
    const { keyboardInset } = computeVisualViewportMetrics({
      innerHeight: window.innerHeight,
      layoutViewportHeight,
      visualViewportHeight: vv?.height,
      visualViewportOffsetTop: vv?.offsetTop,
    });
    const maxHeight = computeNoteTextareaMaxHeight(vvHeight, keyboardInset > 0);
    const neededHeight = el.scrollHeight + borderY;
    el.style.height = `${Math.min(neededHeight, maxHeight)}px`;
    el.style.overflowY = neededHeight > maxHeight ? 'auto' : 'hidden';
  }, [readLayoutViewportHeight]);

  const stopDictation = useCallback(() => {
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        // ignore stop errors when recognition already ended
      }
    }
    setIsListening(false);
  }, []);

  const toggleDictation = useCallback(() => {
    if (isListening || recognitionRef.current) {
      stopDictation();
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      showToast('err', 'Voice input is not supported in this browser.');
      return;
    }
    try {
      const rec = new Ctor();
      rec.continuous = true;
      rec.interimResults = true;
      rec.lang =
        (typeof navigator !== 'undefined' && navigator.language) || 'en-US';
      dictationBaseNoteRef.current = noteRef.current;
      dictationFinalRef.current = '';

      rec.onresult = (event) => {
        let finalChunk = '';
        let interimChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const alt = res?.[0];
          if (!res || !alt?.transcript) continue;
          if (res.isFinal) {
            finalChunk += alt.transcript;
          } else {
            interimChunk += alt.transcript;
          }
        }
        if (finalChunk.trim()) {
          dictationFinalRef.current = mergeDictationTranscript(
            dictationFinalRef.current,
            finalChunk
          );
        }
        const merged = mergeDictationTranscript(
          dictationBaseNoteRef.current,
          dictationFinalRef.current,
          interimChunk
        );
        setNote(merged);
        requestAnimationFrame(() => resizeNoteInput(noteInputRef.current));
      };

      rec.onerror = (event) => {
        const code = event?.error || 'unknown';
        if (code !== 'aborted') {
          const msg =
            code === 'not-allowed' || code === 'service-not-allowed'
              ? 'Microphone permission denied.'
              : code === 'audio-capture'
                ? 'No microphone detected.'
                : code === 'no-speech'
                  ? 'No speech detected.'
                  : `Voice input error: ${code}`;
          showToast('err', msg);
        }
        stopDictation();
      };

      rec.onend = () => {
        if (recognitionRef.current === rec) {
          recognitionRef.current = null;
          setIsListening(false);
        }
      };

      recognitionRef.current = rec;
      setIsListening(true);
      rec.start();
    } catch (err) {
      stopDictation();
      showToast(
        'err',
        err instanceof Error
          ? `Voice input failed: ${err.message}`
          : 'Could not start voice input.'
      );
    }
  }, [isListening, resizeNoteInput, showToast, stopDictation]);

  const clearAll = useCallback(() => {
    stopDictation();
    setStrokes([]);
    setActiveStroke(null);
    setNote('');
    isDrawingRef.current = false;
    activePointerIdRef.current = null;
    setArmed(false);
  }, [setArmed, stopDictation]);

  useEffect(() => {
    if (!enabled || onCapture) {
      setCanSend(false);
      return;
    }
    let cancelled = false;
    const resolvedEndpoint =
      endpoint ?? readEnvEndpoint() ?? DEFAULT_FEEDBACK_ENDPOINT;
    const resolvedToken = token ?? readEnvToken();
    void fetchFeedbackCapabilities(resolvedEndpoint, resolvedToken).then(
      (caps) => {
        if (!cancelled) {
          setCanSend(caps.canSend);
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, [enabled, endpoint, onCapture, token]);

  useEffect(() => {
    return () => {
      stopDictation();
    };
  }, [stopDictation]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === shortcutKey) {
        if (!isEditableTarget(e.target)) {
          if (e.key === 'Alt' && !e.ctrlKey && !e.metaKey) {
            // Prevent Windows browsers from moving keyboard focus to the menu bar on Alt release
            e.preventDefault();
          }
          setShortcutHeld(true);
        }
        return;
      }
      if (
        e.key === 'Escape' &&
        (strokesRef.current.length > 0 ||
          activeStrokeRef.current !== null ||
          isArmedRef.current)
      ) {
        e.preventDefault();
        clearAll();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === shortcutKey) {
        if (
          e.key === 'Alt' &&
          !e.ctrlKey &&
          !e.metaKey &&
          !isEditableTarget(e.target)
        ) {
          e.preventDefault();
        }
        setShortcutHeld(false);
      }
    };

    const onBlur = () => {
      setShortcutHeld(false);
      if (isDrawingRef.current) {
        isDrawingRef.current = false;
        activePointerIdRef.current = null;
        setActiveStroke(null);
      }
    };

    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const msg = e.data as {
        type?: string;
        key?: string;
        held?: boolean;
        radius?: number;
      } | null;
      if (msg?.type === DEVICE_FRAME_SHORTCUT_MESSAGE_TYPE) {
        if (msg.key && msg.key !== shortcutKey) return;
        if (msg.held && isEditableTarget(document.activeElement)) return;
        setShortcutHeld(Boolean(msg.held));
      } else if (msg?.type === DEVICE_FRAME_CLEAR_MESSAGE_TYPE) {
        setShortcutHeld(false);
        clearAll();
      } else if (
        msg?.type === DEVICE_FRAME_RADIUS_MESSAGE_TYPE &&
        typeof msg.radius === 'number' &&
        Number.isFinite(msg.radius)
      ) {
        setFrameRadius(Math.max(0, msg.radius));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('message', onMessage);
    };
  }, [clearAll, enabled, shortcutKey]);

  useEffect(() => {
    if (
      !enabled ||
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }
    const mq = window.matchMedia('(pointer: coarse)');
    setIsCoarsePointer(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setIsCoarsePointer(e.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, [enabled]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    let rafId: number | null = null;
    const readViewport = () => {
      setViewportWidth(window.innerWidth);
      const vv = window.visualViewport;
      const layoutViewportHeight = readLayoutViewportHeight();
      const metrics = computeVisualViewportMetrics({
        innerHeight: window.innerHeight,
        layoutViewportHeight,
        visualViewportHeight: vv?.height,
        visualViewportOffsetTop: vv?.offsetTop,
      });
      const visualHeight =
        typeof vv?.height === 'number' &&
        Number.isFinite(vv.height) &&
        vv.height > 0
          ? vv.height
          : layoutViewportHeight;
      setViewportMetrics((prev) =>
        prev.keyboardInset === metrics.keyboardInset &&
        prev.topOffset === metrics.topOffset &&
        prev.visualHeight === visualHeight
          ? prev
          : {
              ...metrics,
              visualHeight,
            }
      );
    };
    const syncViewport = () => {
      readViewport();
      if (typeof window.requestAnimationFrame === 'function') {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          readViewport();
        });
      }
    };
    readViewport();
    window.addEventListener('resize', syncViewport);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncViewport);
    vv?.addEventListener('scroll', syncViewport);
    return () => {
      if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener('resize', syncViewport);
      vv?.removeEventListener('resize', syncViewport);
      vv?.removeEventListener('scroll', syncViewport);
    };
  }, [enabled, readLayoutViewportHeight]);

  useEffect(() => {
    if (!enabled || !isArmed || typeof document === 'undefined') return;
    const svg = svgRef.current;
    const onTouchMove = (e: TouchEvent) => {
      e.preventDefault();
    };
    svg?.addEventListener('touchmove', onTouchMove, { passive: false });

    const docEl = document.documentElement;
    const prevOverscroll = docEl.style.overscrollBehavior;
    docEl.style.overscrollBehavior = 'none';

    return () => {
      svg?.removeEventListener('touchmove', onTouchMove);
      docEl.style.overscrollBehavior = prevOverscroll;
    };
  }, [enabled, isArmed]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const hasAnyStrokes = strokes.length > 0 || activeStroke !== null;

  const syncStrokeTransformsDom = useCallback(() => {
    const scroll = readWindowScroll();
    const list = strokesRef.current;
    for (let i = 0; i < list.length; i++) {
      const g = committedStrokeGroupRefs.current[i];
      if (!g) continue;
      const entry = list[i];
      let currentRect: AnchorRectLike | null = null;
      if (entry.anchor && entry.anchor.element.isConnected) {
        const r = entry.anchor.element.getBoundingClientRect();
        currentRect = { left: r.left, top: r.top, width: r.width, height: r.height };
      }
      const transform = computeAnchoredStrokeSvgTransform({
        scroll,
        anchorRect: entry.anchor?.rect ?? null,
        currentAnchorRect: currentRect,
      });
      if (g.getAttribute('transform') !== transform) {
        g.setAttribute('transform', transform);
      }
    }
    if (activeStrokeGroupRef.current) {
      const activeTransform = `translate(${-scroll.x}, ${-scroll.y})`;
      if (activeStrokeGroupRef.current.getAttribute('transform') !== activeTransform) {
        activeStrokeGroupRef.current.setAttribute('transform', activeTransform);
      }
    }
    const clipRectEl = targetClipRectRef.current;
    const targetEl = targetRef?.current ?? null;
    if (clipRectEl && targetEl) {
      const r = targetEl.getBoundingClientRect();
      clipRectEl.setAttribute('x', String(r.left));
      clipRectEl.setAttribute('y', String(r.top));
      clipRectEl.setAttribute('width', String(Math.max(0, r.width)));
      clipRectEl.setAttribute('height', String(Math.max(0, r.height)));
    }
  }, [targetRef]);

  useLayoutEffect(() => {
    if (!enabled || !hasAnyStrokes || typeof window === 'undefined') return;
    // Apply synchronously before first paint and whenever ResizeObserver,
    // resize, visualViewport, or scroll fires so browser zoom never flashes
    // a stale-position frame.
    syncStrokeTransformsDom();
    window.addEventListener('scroll', syncStrokeTransformsDom, {
      passive: true,
      capture: true,
    });
    window.addEventListener('resize', syncStrokeTransformsDom, { passive: true });
    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncStrokeTransformsDom);
    vv?.addEventListener('scroll', syncStrokeTransformsDom);

    let anchorRo: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      anchorRo = new ResizeObserver(syncStrokeTransformsDom);
      for (const s of strokes) {
        if (s.anchor?.element && s.anchor.element.isConnected) {
          anchorRo.observe(s.anchor.element);
        }
      }
      if (document.documentElement) {
        anchorRo.observe(document.documentElement);
      }
      if (document.body) {
        anchorRo.observe(document.body);
      }
    }

    return () => {
      window.removeEventListener('scroll', syncStrokeTransformsDom, true);
      window.removeEventListener('resize', syncStrokeTransformsDom);
      vv?.removeEventListener('resize', syncStrokeTransformsDom);
      vv?.removeEventListener('scroll', syncStrokeTransformsDom);
      anchorRo?.disconnect();
    };
  }, [enabled, hasAnyStrokes, strokes, syncStrokeTransformsDom]);

  useLayoutEffect(() => {
    if (strokes.length > 0) {
      resizeNoteInput(noteInputRef.current);
      const dockEl = noteDockRef.current;
      if (dockEl) {
        const h = Math.ceil(dockEl.offsetHeight);
        if (h > 0) {
          setDockHeight((prev) => (prev === h ? prev : h));
        }
      }
    } else {
      setDockHeight(0);
    }
  }, [note, resizeNoteInput, strokes.length, viewportMetrics.visualHeight, viewportWidth]);

  useEffect(() => {
    if (strokes.length === 0 || typeof ResizeObserver === 'undefined') return;
    const dockEl = noteDockRef.current;
    if (!dockEl) return;
    const ro = new ResizeObserver(() => {
      const h = Math.ceil(dockEl.offsetHeight);
      if (h > 0) {
        setDockHeight((prev) => (prev === h ? prev : h));
      }
    });
    ro.observe(dockEl);
    return () => ro.disconnect();
  }, [strokes.length]);

  const canDraw = shortcutHeld || isArmed;

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (!e.isPrimary) return;
      if (!canDraw && strokes.length === 0) return;
      if (e.button !== 0) return;
      if (activePointerIdRef.current !== null) return;
      if (targetRef) {
        const rect = targetRef.current?.getBoundingClientRect();
        if (
          !rect ||
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        ) {
          return;
        }
      }
      e.preventDefault();
      activePointerIdRef.current = e.pointerId;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore if pointer capture is unsupported
      }
      isDrawingRef.current = true;
      const scroll = readWindowScroll();
      setActiveStroke([
        clientToPagePoint({ x: e.clientX, y: e.clientY }, scroll),
      ]);
    },
    [canDraw, strokes.length, targetRef]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (!isDrawingRef.current || activePointerIdRef.current !== e.pointerId) {
        return;
      }
      e.preventDefault();
      let x = e.clientX;
      let y = e.clientY;
      if (targetRef) {
        const rect = targetRef.current?.getBoundingClientRect();
        if (rect) {
          const padX = rect.width > 12 ? 4 : 0;
          const padY = rect.height > 12 ? 4 : 0;
          x = Math.max(rect.left + padX, Math.min(rect.right - padX, x));
          y = Math.max(rect.top + padY, Math.min(rect.bottom - padY, y));
        }
      }
      const pagePt = clientToPagePoint({ x, y }, readWindowScroll());
      setActiveStroke((prev) => {
        if (!prev || prev.length === 0) return [pagePt];
        const last = prev[prev.length - 1];
        const dx = pagePt.x - last.x;
        const dy = pagePt.y - last.y;
        if (dx * dx + dy * dy < 9) return prev;
        return [...prev, pagePt];
      });
    },
    [targetRef]
  );

  const handlePointerUp = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    if (!isDrawingRef.current || activePointerIdRef.current !== e.pointerId) {
      return;
    }
    e.preventDefault();
    isDrawingRef.current = false;
    activePointerIdRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if capture was already released
    }
    const currentStroke = activeStrokeRef.current;
    setActiveStroke(null);
    const isTouch = e.pointerType === 'touch';
    if (currentStroke && currentStroke.length > 0) {
      const shouldKeep =
        !isTouch ||
        strokesRef.current.length === 0 ||
        isSignificantStroke(currentStroke, TOUCH_MIN_STROKE_DISTANCE_PX);
      if (shouldKeep) {
        const committed = createCommittedStroke(
          currentStroke,
          readWindowScroll()
        );
        setStrokes((existing) => [...existing, committed]);
      }
    }
    // Focus the note input right after finishing a circle on non-touch pointers.
    // On touch, let users inspect their circle or draw a 2nd stroke before opening the virtual keyboard.
    if (!isTouch) {
      requestAnimationFrame(() => {
        noteInputRef.current?.focus();
      });
    }
  }, []);

  const handleSubmit = useCallback(
    async (mode: FeedbackSubmitMode) => {
      if (strokes.length === 0 || saving) return;
      stopDictation();
      setSaving(true);
      setSubmitMode(mode);
      const resolvedEndpoint =
        endpoint ?? readEnvEndpoint() ?? DEFAULT_FEEDBACK_ENDPOINT;
      try {
        const isNoteFocused =
          typeof document !== 'undefined' &&
          noteInputRef.current !== null &&
          document.activeElement === noteInputRef.current;
        if (
          (isNoteFocused &&
            (isCoarsePointer || viewportMetrics.keyboardInset > 0)) ||
          viewportMetrics.keyboardInset > 0
        ) {
          if (isNoteFocused) {
            noteInputRef.current?.blur();
          } else if (
            typeof document !== 'undefined' &&
            document.activeElement instanceof HTMLElement
          ) {
            document.activeElement.blur();
          }
          await waitForVisualViewportSettle(200);
        }

        const viewportStrokes = resolveCommittedStrokesToClient(
          strokes,
          readWindowScroll()
        );
        const bounds = computeBounds(viewportStrokes);
        const elementsUnderCircle = bounds
          ? collectElementsInBounds(bounds, undefined, undefined, {
              pierceIframes: compositeIframes,
            })
          : [];
        const designContext = bounds
          ? collectDesignContext(bounds, undefined, undefined, {
              pierceIframes: compositeIframes,
            })
          : null;

        let imageDataUrl: string | null = null;
        let captureError: string | null = null;
        try {
          imageDataUrl = await captureAnnotatedPng(viewportStrokes, {
            compositeIframes,
          });
        } catch (captureErr) {
          captureError =
            captureErr instanceof Error
              ? captureErr.message
              : 'Failed to capture screenshot';
          console.warn(
            '[circle-to-fix] Screenshot capture failed, saving metadata only:',
            captureError
          );
        }

        let appState: Record<string, unknown> | null = null;
        if (getAppState) {
          try {
            appState = getAppState();
          } catch (stateErr) {
            appState = {
              _error:
                stateErr instanceof Error
                  ? stateErr.message
                  : 'Failed to read appState',
            };
          }
        }

        const payload: FeedbackCapturePayload = {
          imageDataUrl,
          captureError,
          note: note.trim(),
          bounds,
          strokeCount: strokes.length,
          elementsUnderCircle,
          designContext,
          viewport: {
            width: window.innerWidth,
            height: window.innerHeight,
            devicePixelRatio: window.devicePixelRatio || 1,
          },
          url: window.location.href,
          appState,
          mode,
        };

        if (onCapture) {
          await onCapture(payload);
          clearAll();
          showToast(
            'ok',
            captureError
              ? 'Captured (metadata only — screenshot failed)'
              : 'Captured feedback!'
          );
          return;
        }

        const resolvedToken = token ?? readEnvToken();
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (resolvedToken) {
          headers['X-Feedback-Token'] = resolvedToken;
        }

        const resp = await fetch(resolvedEndpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        });

        const result = (await resp.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
          id?: string;
          imageFile?: string | null;
          metaFile?: string | null;
          agentPrompt?: string;
          threadId?: string | null;
          sentToT3?: boolean;
          forwardedToT3?: boolean;
          t3Error?: string;
        } | null;

        if (!resp.ok || !result?.ok) {
          const serverMsg =
            typeof result?.error === 'string' && result.error.trim()
              ? result.error.trim()
              : `Server responded ${resp.status}`;
          throw new Error(serverMsg);
        }

        const idLabel = `#${result.id ?? '?'}`;
        const promptText =
          typeof result.agentPrompt === 'string' && result.agentPrompt.trim()
            ? result.agentPrompt
            : buildFallbackAgentPrompt(result, payload);

        let copiedPrompt = false;
        if (
          copyPromptOnSave &&
          mode !== 'send' &&
          !result.forwardedToT3
        ) {
          copiedPrompt = await copyTextToClipboard(promptText);
        }

        clearAll();
        if (mode === 'send') {
          if (result.sentToT3) {
            const shortThread = formatShortThreadId(result.threadId);
            const suffix = shortThread ? ` ${shortThread}` : '';
            showToast(
              'ok',
              captureError
                ? `Sent to new thread${suffix} (metadata only)`
                : `Sent to new thread${suffix}`
            );
          } else {
            showToast(
              'err',
              `Saved ${idLabel}, but Send failed: ${result.t3Error || 'T3 unavailable'}`,
              promptText
            );
          }
        } else if (result.forwardedToT3) {
          showToast(
            'ok',
            captureError
              ? `Sent ${idLabel} to T3 Code (metadata only)`
              : `Sent ${idLabel} to T3 Code`
          );
        } else if (result.t3Error) {
          showToast(
            'err',
            `Saved ${idLabel}, but T3 send failed: ${result.t3Error}`,
            copiedPrompt ? undefined : promptText
          );
        } else if (copiedPrompt) {
          showToast(
            'ok',
            captureError
              ? `Saved ${idLabel} · copied prompt (metadata only)`
              : `Saved ${idLabel} · copied prompt`
          );
        } else {
          showToast(
            'ok',
            captureError
              ? `Saved ${idLabel} to .feedback/ (metadata only)`
              : `Saved ${idLabel} to .feedback/`,
            copyPromptOnSave ? promptText : undefined
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save';
        const lower = msg.toLowerCase();
        const isNetworkError =
          lower.includes('fetch') ||
          lower.includes('load failed') ||
          lower.includes('network');
        if (isNetworkError) {
          const pageHost = window.location.hostname;
          const isLocalPage =
            pageHost === 'localhost' ||
            pageHost === '127.0.0.1' ||
            pageHost === '::1';
          const isLocalEndpoint =
            /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\b/i.test(
              resolvedEndpoint
            );
          if (!isLocalPage && isLocalEndpoint) {
            showToast(
              'err',
              `Cannot reach ${resolvedEndpoint} from ${pageHost} — pass your machine's LAN IP to endpoint and start the server with --host 0.0.0.0`
            );
          } else {
            showToast(
              'err',
              `Cannot reach feedback server at ${resolvedEndpoint} (not running or blocked by CORS) — run: npx circle-to-fix`
            );
          }
        } else {
          showToast(
            'err',
            `${mode === 'send' ? 'Send' : 'Save'} failed: ${msg}`
          );
        }
      } finally {
        setSaving(false);
        setSubmitMode(null);
      }
    },
    [
      clearAll,
      compositeIframes,
      copyPromptOnSave,
      endpoint,
      getAppState,
      isCoarsePointer,
      note,
      onCapture,
      saving,
      showToast,
      stopDictation,
      strokes,
      token,
      viewportMetrics.keyboardInset,
    ]
  );

  const committedStrokePaths = useMemo(
    () =>
      strokes.map((entry) => ({
        entry,
        d: strokeToSvgPath(
          entry.anchor ? entry.anchor.localPoints : entry.pagePoints
        ),
      })),
    [strokes]
  );

  const activeStrokePath = useMemo(
    () => (activeStroke ? strokeToSvgPath(activeStroke) : ''),
    [activeStroke]
  );

  const dockAtTop = dockPosition === 'top';

  const hasStrokes = strokes.length > 0;
  const showTouchTrigger = shouldShowTouchTrigger(
    touchTrigger,
    isCoarsePointer,
    isArmed,
    hasStrokes
  );
  const armedPillActive = isArmed && !hasStrokes;
  const showCornerPill =
    enabled && !saving && (showTouchTrigger || armedPillActive);

  useLayoutEffect(() => {
    if (!showCornerPill) {
      touchPillMountedRef.current = false;
      setTouchPillWidth(null);
      return;
    }
    const el = touchPillContentRef.current;
    if (!el) return;
    // Use offsetWidth (CSS layout px, unaffected by ancestor transform: scale()
    // such as WebDeviceFrame's 1.25x zoom) + 2px for the outer 1px left/right border.
    const nextWidth = Math.ceil(el.offsetWidth) + 2;
    if (nextWidth > 2) {
      setTouchPillWidth(nextWidth);
    }
    touchPillMountedRef.current = true;
  }, [armedPillActive, showCornerPill]);

  if (!enabled || typeof window === 'undefined') {
    return null;
  }

  const isCompact = viewportWidth < 520;
  const dockBottomPx =
    bottomOffset > 0
      ? bottomOffset + (isCompact ? 12 : 14)
      : isCompact
        ? 16
        : 22;
  const toastBottomPx = computeWebToastBottomPx({
    hasBottomDock: hasStrokes && !dockAtTop,
    dockBottomPx,
    dockHeightPx: dockHeight,
    bottomOffset,
    isCompact,
  });

  return (
    <div
      ref={overlayRef}
      data-feedback-ignore="true"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex,
        pointerEvents: 'none',
        userSelect: 'none',
        ...(isArmed
          ? {
              WebkitUserSelect: 'none',
              WebkitTouchCallout: 'none',
            }
          : {}),
      }}
    >
      {/* Full-viewport SVG canvas for freehand circles */}
      {(() => {
        const targetEl = targetRef?.current ?? null;
        const targetClipRect =
          targetEl && hasAnyStrokes
            ? targetEl.getBoundingClientRect()
            : null;
        const targetClipRadius =
          targetEl && targetClipRect && typeof window !== 'undefined'
            ? parseFloat(window.getComputedStyle(targetEl).borderRadius) || 0
            : 0;
        const renderScroll = readWindowScroll();
        return (
          <svg
            ref={svgRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            style={{
              position: 'fixed',
              inset: 0,
              width: '100%',
              height: '100%',
              pointerEvents: canDraw ? 'auto' : 'none',
              cursor: canDraw ? 'crosshair' : 'default',
              touchAction: 'none',
            }}
          >
            {targetClipRect && (
              <defs>
                <clipPath id="c2f-target-clip">
                  <rect
                    ref={targetClipRectRef}
                    x={targetClipRect.left}
                    y={targetClipRect.top}
                    width={Math.max(0, targetClipRect.width)}
                    height={Math.max(0, targetClipRect.height)}
                    rx={targetClipRadius}
                    ry={targetClipRadius}
                  />
                </clipPath>
              </defs>
            )}
            <g clipPath={targetClipRect ? 'url(#c2f-target-clip)' : undefined}>
              {committedStrokePaths.map(({ entry, d }, idx) => {
                if (!d) return null;
                let currentRect: AnchorRectLike | null = null;
                if (entry.anchor && entry.anchor.element.isConnected) {
                  const r = entry.anchor.element.getBoundingClientRect();
                  currentRect = {
                    left: r.left,
                    top: r.top,
                    width: r.width,
                    height: r.height,
                  };
                }
                const initialTransform = computeAnchoredStrokeSvgTransform({
                  scroll: renderScroll,
                  anchorRect: entry.anchor?.rect ?? null,
                  currentAnchorRect: currentRect,
                });
                return (
                  <g
                    key={idx}
                    ref={(el) => {
                      committedStrokeGroupRefs.current[idx] = el;
                    }}
                    transform={initialTransform}
                  >
                    <path
                      d={d}
                      fill="none"
                      stroke="rgba(0, 0, 0, 0.55)"
                      strokeWidth={7}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    <path
                      d={d}
                      fill="none"
                      stroke="#FF2D55"
                      strokeWidth={3.5}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                );
              })}
              {activeStrokePath ? (
                <g
                  ref={activeStrokeGroupRef}
                  transform={`translate(${-renderScroll.x}, ${-renderScroll.y})`}
                >
                  <path
                    d={activeStrokePath}
                    fill="none"
                    stroke="rgba(0, 0, 0, 0.55)"
                    strokeWidth={7}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d={activeStrokePath}
                    fill="none"
                    stroke="#FF2D55"
                    strokeWidth={3.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </g>
              ) : null}
            </g>
          </svg>
        );
      })()}

      {/* Subtle top-center hint pill while holding the shortcut key */}
      {!isArmed && shortcutHeld && !saving && (
        <div
          style={{
            position: 'fixed',
            top: computeSafeAreaTopCss(
              isCompact ? 12 : 20,
              viewportMetrics.topOffset
            ),
            left: '50%',
            transform: 'translateX(-50%)',
            display: 'flex',
            alignItems: 'center',
            gap: isCompact ? 8 : 10,
            backgroundColor: 'rgba(12, 12, 16, 0.94)',
            color: '#FFFFFF',
            border: '1px solid rgba(255, 45, 85, 0.75)',
            borderRadius: 999,
            padding: isCompact ? '8px 14px' : '11px 22px',
            fontSize: isCompact ? 12.5 : 15,
            lineHeight: 1.35,
            fontWeight: 600,
            letterSpacing: '-0.01em',
            fontFamily: 'system-ui, -apple-system, sans-serif',
            boxShadow:
              '0 12px 36px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 45, 85, 0.25)',
            backdropFilter: 'blur(14px)',
            pointerEvents: 'none',
            maxWidth: 'calc(100vw - 24px)',
            whiteSpace: isCompact ? 'normal' : 'nowrap',
            textAlign: 'center',
          }}
        >
          <span
            style={{
              width: isCompact ? 8 : 9,
              height: isCompact ? 8 : 9,
              borderRadius: 999,
              backgroundColor: '#FF2D55',
              boxShadow: '0 0 10px rgba(255, 45, 85, 0.9)',
              flexShrink: 0,
            }}
          />
          {isCompact
            ? `${shortcutKey} held — drag to circle`
            : `${shortcutKey} held — drag to circle what needs changing`}
        </div>
      )}

      {/* Floating touch trigger pill — smoothly expands in-place in the corner when armed */}
      {showCornerPill && (() => {
        const isLeftAnchored = touchTriggerPosition === 'bottom-left';
        const shouldAnimate = touchPillMountedRef.current;
        return (
          <div
            data-c2f-corner-pill="true"
            data-c2f-armed-pill={armedPillActive ? 'true' : undefined}
            style={{
              position: 'fixed',
              bottom: computeSafeAreaBottomCss(bottomOffset + 16),
              ...(isLeftAnchored ? { left: 16 } : { right: 16 }),
              width: touchPillWidth !== null ? touchPillWidth : 'auto',
              minWidth: 44,
              height: 44,
              maxWidth: 'calc(100vw - 32px)',
              overflow: 'hidden',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: isLeftAnchored ? 'flex-start' : 'flex-end',
              backgroundColor: armedPillActive
                ? 'rgba(12, 12, 16, 0.95)'
                : 'rgba(14, 14, 18, 0.92)',
              color: '#FFFFFF',
              border: armedPillActive
                ? '1px solid rgba(255, 45, 85, 0.75)'
                : '1px solid rgba(255, 255, 255, 0.18)',
              borderRadius: 999,
              fontSize: 14,
              lineHeight: 1.3,
              fontWeight: 600,
              letterSpacing: '-0.01em',
              fontFamily: 'system-ui, -apple-system, sans-serif',
              boxShadow: armedPillActive
                ? '0 12px 32px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 45, 85, 0.28)'
                : '0 10px 28px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(255, 45, 85, 0.2)',
              backdropFilter: 'blur(14px)',
              pointerEvents: 'auto',
              whiteSpace: 'nowrap',
              boxSizing: 'border-box',
              transition: shouldAnimate
                ? 'width 260ms cubic-bezier(0.22, 1, 0.36, 1), border-color 200ms ease, background-color 200ms ease, box-shadow 200ms ease'
                : 'none',
            }}
          >
            <style>{`
              @keyframes c2f-pill-in-right {
                from { opacity: 0; transform: translateX(6px); }
                to { opacity: 1; transform: translateX(0); }
              }
              @keyframes c2f-pill-in-left {
                from { opacity: 0; transform: translateX(-6px); }
                to { opacity: 1; transform: translateX(0); }
              }
              @media (prefers-reduced-motion: reduce) {
                [data-c2f-corner-pill="true"],
                [data-c2f-corner-pill-dot="true"] { transition: none !important; }
                [data-c2f-corner-pill-inner="true"] { animation: none !important; }
              }
            `}</style>
            <div
              ref={touchPillContentRef}
              onClick={!armedPillActive ? () => setArmed(true) : undefined}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: armedPillActive ? 9 : 8,
                // Outer pill is 44px tall with 1px border -> 42px inner height (R = 21px).
                // Indicator wrapper is 16px wide (half = 8px), so paddingLeft = 13px places
                // both the 14px circle and 9px dot at exact center (21px, 21px) of the left arc.
                // Cancel button is 32px tall -> (42 - 32) / 2 = 5px concentric right padding.
                padding: armedPillActive ? '0 5px 0 13px' : '0 16px 0 13px',
                height: 42,
                boxSizing: 'border-box',
                width: 'max-content',
                whiteSpace: 'nowrap',
                cursor: armedPillActive ? 'default' : 'pointer',
                WebkitTapHighlightColor: 'transparent',
              }}
            >
              {/* Persistent indicator: morphs smoothly from red ring (idle) into glowing red dot (armed) */}
              <span
                aria-hidden="true"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 16,
                  height: 16,
                  flexShrink: 0,
                }}
              >
                <span
                  data-c2f-corner-pill-dot="true"
                  style={{
                    display: 'block',
                    width: armedPillActive ? 9 : 14,
                    height: armedPillActive ? 9 : 14,
                    borderRadius: 999,
                    boxSizing: 'border-box',
                    backgroundColor: armedPillActive ? '#FF2D55' : 'transparent',
                    border: armedPillActive
                      ? '0px solid #FF2D55'
                      : '2.25px solid #FF2D55',
                    boxShadow: armedPillActive
                      ? '0 0 6px #FF2D55, 0 0 14px rgba(255, 45, 85, 0.9), 0 0 24px rgba(255, 45, 85, 0.5)'
                      : '0 0 8px rgba(255, 45, 85, 0.45), inset 0 0 4px rgba(255, 45, 85, 0.25)',
                    transition: shouldAnimate
                      ? 'width 260ms cubic-bezier(0.22, 1, 0.36, 1), height 260ms cubic-bezier(0.22, 1, 0.36, 1), border-width 220ms cubic-bezier(0.22, 1, 0.36, 1), background-color 220ms ease, box-shadow 260ms ease'
                      : 'none',
                  }}
                />
              </span>

              <div
                key={armedPillActive ? 'armed' : 'idle'}
                data-c2f-corner-pill-inner="true"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 10,
                  animation: shouldAnimate
                    ? `${isLeftAnchored ? 'c2f-pill-in-left' : 'c2f-pill-in-right'} 200ms cubic-bezier(0.22, 1, 0.36, 1) both`
                    : undefined,
                }}
              >
                {armedPillActive ? (
                  <>
                    <span>Drag to circle</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        clearAll();
                      }}
                      style={{
                        backgroundColor: 'rgba(255, 255, 255, 0.14)',
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: 999,
                        padding: '0 13px',
                        height: 32,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 13,
                        fontWeight: 600,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        WebkitTapHighlightColor: 'transparent',
                      }}
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    data-c2f-touch-trigger="true"
                    aria-label="Circle an element to give feedback"
                    onClick={(e) => {
                      e.stopPropagation();
                      setArmed(true);
                    }}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      padding: 0,
                      backgroundColor: 'transparent',
                      color: '#FFFFFF',
                      border: 'none',
                      fontSize: 14,
                      fontWeight: 600,
                      letterSpacing: '-0.01em',
                      fontFamily: 'inherit',
                      cursor: 'pointer',
                      WebkitTapHighlightColor: 'transparent',
                    }}
                  >
                    Circle
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Floating note & save dock once at least one circle is drawn */}
      {hasStrokes && (() => {
        const isLargeViewport = viewportWidth >= 2200;
        const dockPadding = isCompact ? 12 : 14;
        const dockRadiusPx = isCompact ? Math.max(20, frameRadius - 16) : 18;
        const dockRadius = `${dockRadiusPx}px`;
        const innerRadius = isCompact
          ? `${Math.max(8, dockRadiusPx - dockPadding)}px`
          : '10px';
        const actionMinHeight = isCoarsePointer ? 40 : 34;
        const dockMorphFromCorner = !dockAtTop && isArmed;
        const dockOrigin = dockMorphFromCorner
          ? touchTriggerPosition === 'bottom-left'
            ? 'left bottom'
            : 'right bottom'
          : dockAtTop
            ? 'center top'
            : 'center bottom';
        const showSendButton = canSend && !onCapture;
        const showShortcutHints = !isCompact && !isCoarsePointer;
        const sendShortcutLabel = isMacPlatform() ? '⌘↵' : 'Ctrl+↵';
        return (
        <div
          ref={noteDockRef}
          data-c2f-note-dock="true"
          style={{
            position: 'fixed',
            ...(dockAtTop
              ? {
                  top: computeSafeAreaTopCss(
                    isCompact ? 16 : 20,
                    viewportMetrics.topOffset
                  ),
                }
              : {
                  bottom: computeSafeAreaBottomCss(
                    dockBottomPx,
                    viewportMetrics.keyboardInset
                  ),
                }),
            left: '50%',
            transform: 'translateX(-50%)',
            transformOrigin: dockOrigin,
            animation: dockMorphFromCorner
              ? 'c2f-dock-morph-from-pill 260ms cubic-bezier(0.22, 1, 0.36, 1) both'
              : 'c2f-dock-fade-in 200ms cubic-bezier(0.22, 1, 0.36, 1) both',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'stretch',
            gap: isCompact ? 8 : 10,
            backgroundColor: 'rgba(14, 14, 18, 0.96)',
            border: '1.5px solid #FF2D55',
            borderRadius: dockRadius,
            padding: `${dockPadding}px ${dockPadding}px ${Math.max(10, dockPadding - 2)}px`,
            boxShadow:
              '0 20px 56px rgba(0, 0, 0, 0.68), 0 0 0 1px rgba(255, 45, 85, 0.25)',
            backdropFilter: 'blur(18px)',
            pointerEvents: 'auto',
            fontFamily: 'system-ui, -apple-system, sans-serif',
            width: isCompact
              ? 'calc(100vw - 32px)'
              : `min(${isLargeViewport ? 680 : 620}px, calc(100vw - 32px))`,
            boxSizing: 'border-box',
          }}
        >
          <style>{`
            [data-c2f-note-input="true"]::-webkit-scrollbar{display:none;width:0;height:0}
            @keyframes c2f-dock-morph-from-pill {
              0% {
                opacity: 0;
                transform: translateX(-50%) translateY(6px) scale(0.84, 0.52);
              }
              100% {
                opacity: 1;
                transform: translateX(-50%) translateY(0) scale(1, 1);
              }
            }
            @keyframes c2f-dock-fade-in {
              0% {
                opacity: 0;
                transform: translateX(-50%) translateY(6px) scale(0.96);
              }
              100% {
                opacity: 1;
                transform: translateX(-50%) translateY(0) scale(1);
              }
            }
            @media (prefers-reduced-motion: reduce) {
              [data-c2f-note-dock="true"] { animation: none !important; }
            }
          `}</style>
          <textarea
            ref={noteInputRef}
            data-c2f-note-input="true"
            rows={1}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              resizeNoteInput(e.target);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && showSendButton) {
                e.preventDefault();
                void handleSubmit('send');
              } else if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
                e.preventDefault();
                void handleSubmit('save');
              } else if (e.key === 'Escape') {
                e.preventDefault();
                clearAll();
              }
            }}
            placeholder="What should change?"
            disabled={saving}
            style={{
              width: '100%',
              minWidth: 0,
              backgroundColor: 'transparent',
              color: '#FFFFFF',
              border: 'none',
              borderRadius: 0,
              padding: '2px 2px 4px',
              fontSize: isCompact || isCoarsePointer ? 16 : 15,
              lineHeight: 1.45,
              fontFamily: 'inherit',
              resize: 'none',
              overflowY: 'hidden',
              scrollbarWidth: 'none',
              outline: 'none',
              boxSizing: 'border-box',
            }}
          />
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              width: '100%',
              gap: 8,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                flexShrink: 0,
              }}
            >
              <button
                type="button"
                onClick={() => {
                  if (strokes.length <= 1) {
                    clearAll();
                  } else {
                    setStrokes((prev) => prev.slice(0, -1));
                  }
                }}
                disabled={saving}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  minHeight: actionMinHeight,
                  backgroundColor: 'transparent',
                  color: 'rgba(244, 244, 245, 0.78)',
                  border: 'none',
                  borderRadius: innerRadius,
                  padding: '6px 10px',
                  fontSize: isCompact ? 13 : 13.5,
                  lineHeight: 1.2,
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  boxSizing: 'border-box',
                }}
              >
                Undo
              </button>
              {speechSupported && (
                <button
                  type="button"
                  data-c2f-mic-button="true"
                  onClick={toggleDictation}
                  disabled={saving}
                  aria-label={isListening ? 'Stop voice dictation' : 'Start voice dictation'}
                  aria-pressed={isListening}
                  title={isListening ? 'Stop dictation' : 'Voice input'}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: actionMinHeight,
                    height: actionMinHeight,
                    backgroundColor: isListening
                      ? 'rgba(255, 45, 85, 0.24)'
                      : 'rgba(255, 255, 255, 0.08)',
                    color: isListening ? '#FF2D55' : '#F4F4F5',
                    border: isListening
                      ? '1px solid rgba(255, 45, 85, 0.7)'
                      : '1px solid transparent',
                    borderRadius: 999,
                    padding: 0,
                    cursor: 'pointer',
                    boxSizing: 'border-box',
                  }}
                >
                  <svg
                    width="15"
                    height="15"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <rect x="9" y="2" width="6" height="12" rx="3" />
                    <path d="M5 10a7 7 0 0 0 14 0" />
                    <line x1="12" y1="17" x2="12" y2="21" />
                    <line x1="9" y1="21" x2="15" y2="21" />
                  </svg>
                </button>
              )}
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                marginLeft: 'auto',
                flexShrink: 0,
              }}
            >
              <button
                type="button"
                onClick={clearAll}
                disabled={saving}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  minHeight: actionMinHeight,
                  backgroundColor: 'rgba(255, 255, 255, 0.08)',
                  color: '#F4F4F5',
                  border: 'none',
                  borderRadius: innerRadius,
                  padding: isCompact ? '6px 12px' : '6px 14px',
                  fontSize: isCompact ? 13 : 13.5,
                  lineHeight: 1.2,
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  boxSizing: 'border-box',
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleSubmit('save')}
                disabled={saving}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  minHeight: actionMinHeight,
                  backgroundColor: showSendButton
                    ? 'rgba(255, 255, 255, 0.14)'
                    : '#FF2D55',
                  color: '#FFFFFF',
                  border: 'none',
                  borderRadius: innerRadius,
                  padding: isCompact ? '6px 14px' : '6px 16px',
                  fontSize: isCompact ? 13 : 13.5,
                  lineHeight: 1.2,
                  fontWeight: showSendButton ? 600 : 700,
                  cursor: saving ? 'wait' : 'pointer',
                  opacity: saving ? 0.7 : 1,
                  whiteSpace: 'nowrap',
                  boxSizing: 'border-box',
                }}
              >
                <span>{saving && submitMode === 'save' ? 'Saving…' : 'Save'}</span>
                {showShortcutHints && !(saving && submitMode === 'save') && (
                  <span style={{ opacity: 0.72, fontSize: 12, fontWeight: 500 }}>
                    ↵
                  </span>
                )}
              </button>
              {showSendButton && (
                <button
                  type="button"
                  onClick={() => void handleSubmit('send')}
                  disabled={saving}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    minHeight: actionMinHeight,
                    backgroundColor: '#FF2D55',
                    color: '#FFFFFF',
                    border: 'none',
                    borderRadius: innerRadius,
                    padding: isCompact ? '6px 14px' : '6px 16px',
                    fontSize: isCompact ? 13 : 13.5,
                    lineHeight: 1.2,
                    fontWeight: 700,
                    cursor: saving ? 'wait' : 'pointer',
                    opacity: saving ? 0.7 : 1,
                    whiteSpace: 'nowrap',
                    boxSizing: 'border-box',
                  }}
                >
                  <span>{saving && submitMode === 'send' ? 'Sending…' : 'Send'}</span>
                  {showShortcutHints && !(saving && submitMode === 'send') && (
                    <span style={{ opacity: 0.8, fontSize: 12, fontWeight: 500 }}>
                      {sendShortcutLabel}
                    </span>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
        );
      })()}

      {/* Confirmation / error toast */}
      {toast && (
        <div
          data-c2f-toast="true"
          style={{
            position: 'fixed',
            bottom: computeSafeAreaBottomCss(
              toastBottomPx,
              viewportMetrics.keyboardInset
            ),
            left: '50%',
            transform: 'translateX(-50%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexWrap: 'wrap',
            gap: 10,
            backgroundColor:
              toast.kind === 'ok'
                ? 'rgba(16, 185, 129, 0.95)'
                : 'rgba(220, 38, 38, 0.95)',
            color: '#FFFFFF',
            borderRadius: 999,
            padding: isCompact ? '8px 14px' : '10px 20px',
            fontSize: isCompact ? 13 : 14,
            fontWeight: 600,
            fontFamily: 'system-ui, -apple-system, sans-serif',
            boxShadow: '0 10px 30px rgba(0, 0, 0, 0.45)',
            pointerEvents: toast.copyPrompt ? 'auto' : 'none',
            maxWidth: 'calc(100vw - 24px)',
            textAlign: 'center',
          }}
        >
          <span>{toast.text}</span>
          {toast.copyPrompt && (
            <button
              type="button"
              onClick={() => {
                const prompt = toast.copyPrompt;
                if (!prompt) return;
                void copyTextToClipboard(prompt).then((ok) => {
                  showToast(
                    ok ? 'ok' : 'err',
                    ok ? 'Copied prompt to clipboard' : 'Clipboard access blocked by browser'
                  );
                });
              }}
              style={{
                backgroundColor: 'rgba(0, 0, 0, 0.25)',
                color: '#FFFFFF',
                border: '1px solid rgba(255, 255, 255, 0.35)',
                borderRadius: 999,
                padding: '4px 10px',
                fontSize: 12.5,
                fontWeight: 700,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              Copy prompt
            </button>
          )}
        </div>
      )}
    </div>
  );
}
