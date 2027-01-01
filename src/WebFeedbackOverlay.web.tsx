import React, {
  useCallback,
  useContext,
  useEffect,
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
  DEVICE_FRAME_CLEAR_MESSAGE_TYPE,
  DEVICE_FRAME_RADIUS_MESSAGE_TYPE,
  DEVICE_FRAME_SHORTCUT_MESSAGE_TYPE,
  FeedbackBounds,
  FeedbackCapturePayload,
  WebFeedbackOverlayProps,
  isDevEnvironment,
} from './types';

declare const process:
  | { env?: Record<string, string | undefined> }
  | undefined;

interface Point {
  x: number;
  y: number;
}

type Stroke = Point[];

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

function strokeToSvgPath(stroke: Stroke): string {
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
  const scrollX = win.scrollX || doc.documentElement.scrollLeft || 0;
  const scrollY = win.scrollY || doc.documentElement.scrollTop || 0;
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
}: WebFeedbackOverlayProps = {}) {
  const { bottomOffset: ctxBottomOffset } = useContext(DeviceFrameContext);
  const bottomOffset = bottomOffsetProp ?? ctxBottomOffset;
  const [frameRadius, setFrameRadius] = useState(0);
  const [shortcutHeld, setShortcutHeld] = useState(false);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [activeStroke, setActiveStroke] = useState<Stroke | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{
    kind: 'ok' | 'err';
    text: string;
    copyPrompt?: string;
  } | null>(null);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window === 'undefined' ? 1280 : window.innerWidth
  );

  const noteInputRef = useRef<HTMLTextAreaElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isDrawingRef = useRef(false);
  const strokesRef = useRef<Stroke[]>(strokes);
  const activeStrokeRef = useRef<Stroke | null>(activeStroke);
  strokesRef.current = strokes;
  activeStrokeRef.current = activeStroke;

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

  const clearAll = useCallback(() => {
    setStrokes([]);
    setActiveStroke(null);
    setNote('');
    isDrawingRef.current = false;
  }, []);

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
        (strokesRef.current.length > 0 || activeStrokeRef.current !== null)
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
    if (!enabled || typeof window === 'undefined') return;
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [enabled]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (!shortcutHeld && strokes.length === 0) return;
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      isDrawingRef.current = true;
      setActiveStroke([{ x: e.clientX, y: e.clientY }]);
    },
    [shortcutHeld, strokes.length]
  );

  const handlePointerMove = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    if (!isDrawingRef.current) return;
    e.preventDefault();
    const x = e.clientX;
    const y = e.clientY;
    setActiveStroke((prev) => {
      if (!prev || prev.length === 0) return [{ x, y }];
      const last = prev[prev.length - 1];
      const dx = x - last.x;
      const dy = y - last.y;
      if (dx * dx + dy * dy < 9) return prev;
      return [...prev, { x, y }];
    });
  }, []);

  const handlePointerUp = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    if (!isDrawingRef.current) return;
    e.preventDefault();
    isDrawingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if capture was already released
    }
    setActiveStroke((prev) => {
      if (prev && prev.length > 0) {
        setStrokes((existing) => [...existing, prev]);
      }
      return null;
    });
    // Focus the note input right after finishing a circle
    requestAnimationFrame(() => {
      noteInputRef.current?.focus();
    });
  }, []);

  const handleSave = useCallback(async () => {
    if (strokes.length === 0 || saving) return;
    setSaving(true);
    const resolvedEndpoint =
      endpoint ?? readEnvEndpoint() ?? DEFAULT_FEEDBACK_ENDPOINT;
    try {
      const bounds = computeBounds(strokes);
      const elementsUnderCircle = bounds ? collectElementsInBounds(bounds) : [];
      const designContext = bounds ? collectDesignContext(bounds) : null;

      let imageDataUrl: string | null = null;
      let captureError: string | null = null;
      try {
        imageDataUrl = await captureAnnotatedPng(strokes, {
          compositeIframes,
        });
      } catch (captureErr) {
        captureError =
          captureErr instanceof Error
            ? captureErr.message
            : 'Failed to capture screenshot';
        console.warn('[circle-to-fix] Screenshot capture failed, saving metadata only:', captureError);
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
      if (copyPromptOnSave && !result.forwardedToT3) {
        copiedPrompt = await copyTextToClipboard(promptText);
      }

      clearAll();
      if (result.forwardedToT3) {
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
        lower.includes('fetch') || lower.includes('load failed') || lower.includes('network');
      if (isNetworkError) {
        const pageHost = window.location.hostname;
        const isLocalPage =
          pageHost === 'localhost' || pageHost === '127.0.0.1' || pageHost === '::1';
        const isLocalEndpoint = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\b/i.test(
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
        showToast('err', `Save failed: ${msg}`);
      }
    } finally {
      setSaving(false);
    }
  }, [clearAll, compositeIframes, copyPromptOnSave, endpoint, getAppState, note, onCapture, saving, showToast, strokes, token]);

  const allStrokes = useMemo(
    () => (activeStroke ? [...strokes, activeStroke] : strokes),
    [activeStroke, strokes]
  );

  const dockAtTop = useMemo(() => {
    if (typeof window === 'undefined' || strokes.length === 0) return false;
    const b = computeBounds(strokes);
    if (!b) return false;
    return b.y + b.height > window.innerHeight * 0.68;
  }, [strokes]);

  if (!enabled || typeof window === 'undefined') {
    return null;
  }

  const canDraw = shortcutHeld;
  const hasStrokes = strokes.length > 0;
  const isCompact = viewportWidth < 520;

  return (
    <div
      data-feedback-ignore="true"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex,
        pointerEvents: 'none',
        userSelect: 'none',
      }}
    >
      {/* Full-viewport SVG canvas for freehand circles */}
      <svg
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        style={{
          position: 'fixed',
          inset: 0,
          width: '100vw',
          height: '100vh',
          pointerEvents: canDraw ? 'auto' : 'none',
          cursor: canDraw ? 'crosshair' : 'default',
          touchAction: 'none',
        }}
      >
        {allStrokes.map((stroke, idx) => {
          const d = strokeToSvgPath(stroke);
          return (
            <g key={idx}>
              <path
                d={d}
                fill="none"
                stroke="rgba(0, 0, 0, 0.55)"
                strokeWidth={7}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d={d}
                fill="none"
                stroke="#FF2D55"
                strokeWidth={3.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>
          );
        })}
      </svg>

      {/* Subtle top-center hint pill while holding the shortcut key */}
      {shortcutHeld && !saving && (
        <div
          style={{
            position: 'fixed',
            top: isCompact ? 12 : 20,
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

      {/* Floating note & save dock once at least one circle is drawn */}
      {hasStrokes && (() => {
        const dockPadding = isCompact ? 12 : 10;
        const dockRadiusPx = isCompact ? Math.max(22, frameRadius - 16) : 20;
        const dockRadius = `${dockRadiusPx}px`;
        const innerRadius = isCompact
          ? `${Math.max(8, dockRadiusPx - dockPadding)}px`
          : '10px';
        return (
        <div
          style={{
            position: 'fixed',
            ...(dockAtTop
              ? { top: isCompact ? 16 : 20 }
              : {
                  bottom: bottomOffset + (isCompact ? 16 : 22),
                }),
            left: '50%',
            transform: 'translateX(-50%)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: isCompact ? 8 : 10,
            backgroundColor: 'rgba(14, 14, 18, 0.96)',
            border: '1px solid rgba(255, 255, 255, 0.2)',
            borderRadius: dockRadius,
            padding: dockPadding,
            boxShadow:
              '0 20px 56px rgba(0, 0, 0, 0.68), 0 0 0 1px rgba(255, 45, 85, 0.22)',
            backdropFilter: 'blur(18px)',
            pointerEvents: 'auto',
            fontFamily: 'system-ui, -apple-system, sans-serif',
            width: isCompact
              ? 'calc(100vw - 32px)'
              : 'min(660px, calc(100vw - 32px))',
            boxSizing: 'border-box',
          }}
        >
          <textarea
            ref={noteInputRef}
            rows={1}
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSave();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                clearAll();
              }
            }}
            placeholder="What should change? (Shift+Enter for new line)"
            disabled={saving}
            style={{
              flex: isCompact ? '1 1 100%' : '1 1 260px',
              minWidth: 0,
              backgroundColor: 'rgba(255, 255, 255, 0.09)',
              color: '#FFFFFF',
              border: '1px solid rgba(255, 255, 255, 0.18)',
              borderRadius: innerRadius,
              padding: isCompact ? '10px 14px' : '10px 14px',
              fontSize: isCompact ? 14 : 15,
              lineHeight: 1.4,
              fontFamily: 'inherit',
              resize: 'none',
              overflowY: 'auto',
              maxHeight: 120,
              outline: 'none',
              boxSizing: 'border-box',
            }}
          />
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: isCompact ? 'flex-end' : 'flex-start',
              width: isCompact ? '100%' : 'auto',
              gap: 6,
              marginLeft: 'auto',
              flexShrink: 0,
            }}
          >
            <button
              type="button"
              onClick={() => setStrokes((prev) => prev.slice(0, -1))}
              disabled={saving}
              style={{
                backgroundColor: 'rgba(255, 255, 255, 0.1)',
                color: '#F4F4F5',
                border: 'none',
                borderRadius: innerRadius,
                padding: isCompact ? '8px 14px' : '10px 15px',
                fontSize: isCompact ? 13 : 14,
                fontWeight: 600,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              Undo
            </button>
            <button
              type="button"
              onClick={clearAll}
              disabled={saving}
              style={{
                backgroundColor: 'rgba(255, 255, 255, 0.1)',
                color: '#F4F4F5',
                border: 'none',
                borderRadius: innerRadius,
                padding: isCompact ? '8px 14px' : '10px 15px',
                fontSize: isCompact ? 13 : 14,
                fontWeight: 600,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving}
              style={{
                backgroundColor: '#FF2D55',
                color: '#FFFFFF',
                border: 'none',
                borderRadius: innerRadius,
                padding: isCompact ? '8px 16px' : '10px 18px',
                fontSize: isCompact ? 13 : 14,
                fontWeight: 700,
                cursor: saving ? 'wait' : 'pointer',
                opacity: saving ? 0.7 : 1,
                whiteSpace: 'nowrap',
              }}
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
        );
      })()}

      {/* Confirmation / error toast */}
      {toast && (
        <div
          style={{
            position: 'fixed',
            bottom:
              hasStrokes && !dockAtTop
                ? bottomOffset + (isCompact ? 124 : 104)
                : bottomOffset + 26,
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
