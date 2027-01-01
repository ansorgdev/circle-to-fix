import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  SWITCHER_INTERACTION_HOLD_MS,
  SWITCHER_SCROLL_CLEAR_DELTA_PX,
  computeSwitcherPresentation,
  computeSwitcherVisible,
  isMobileViewportForDeviceFrame,
  isPointerNearSwitcherZone,
} from './deviceFrameVisibility';
import { DeviceFrameContext } from './frameContext';
import {
  DEVICE_FRAME_CLEAR_MESSAGE_TYPE,
  DEVICE_FRAME_RADIUS_MESSAGE_TYPE,
  DEVICE_FRAME_SHORTCUT_MESSAGE_TYPE,
  type FeedbackShortcutKey,
  type WebDeviceFrameProps,
  isDevEnvironment,
} from './types';

type PresetId = 'full' | 'phone' | 'tablet';
type StagePhase =
  | 'hidden'
  | 'loading-enter'
  | 'ready-enter'
  | 'framed'
  | 'exiting';

interface DevicePreset {
  id: PresetId;
  label: string;
  width: number;
  height: number;
  radius: number;
}

const PRESETS: DevicePreset[] = [
  { id: 'full', label: 'Full', width: 0, height: 0, radius: 0 },
  { id: 'phone', label: 'Phone', width: 393, height: 852, radius: 44 },
  { id: 'tablet', label: 'Tablet', width: 820, height: 1180, radius: 28 },
];

const DEFAULT_STORAGE_KEY = '@circle_to_fix_device_frame_v1';
const MORPH_DURATION_MS = 380;
const STAGE_ENTER_MS = 340;
const STAGE_EXIT_MS = 260;
const ENTER_LOAD_FALLBACK_MS = 220;
const IFRAME_BLOCKED_TIMEOUT_MS = 3000;

interface OrientationFlip {
  startAngleDeg: number;
  startScale: number;
}

function computeDeviceScale(
  preset: DevicePreset,
  landscape: boolean,
  availW: number,
  availH: number,
  bezelPad: number
): number {
  const outerW = (landscape ? preset.height : preset.width) + bezelPad * 2;
  const outerH = (landscape ? preset.width : preset.height) + bezelPad * 2;
  // Allow modest scale-up (up to 1.25x) on large monitors so phones stay legible
  return Math.min(1.25, availW / outerW, availH / outerH);
}

type IframeAccessState = 'accessible' | 'blank' | 'blocked';

function inspectIframeAccess(
  iframe: HTMLIFrameElement | null
): IframeAccessState {
  if (!iframe || typeof window === 'undefined') return 'blank';
  try {
    const doc = iframe.contentDocument;
    const win = iframe.contentWindow;
    if (!doc || !win) return 'blocked';
    const href = win.location.href;
    if (!href || href === 'about:blank') return 'blank';
    if (win.location.origin !== window.location.origin) return 'blocked';
    return 'accessible';
  } catch {
    return 'blocked';
  }
}

function buildDeviceIframeUrl(href?: string): string {
  if (typeof window === 'undefined') return '';
  const u = new URL(href ?? window.location.href);
  u.searchParams.set('__deviceFrame', '1');
  return u.toString();
}

function stripDeviceFrameParam(href: string): string {
  const u = new URL(href);
  u.searchParams.delete('__deviceFrame');
  return `${u.pathname}${u.search}${u.hash}`;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function detectCoarsePointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

function readWindowScrollY(): number {
  if (typeof window === 'undefined') return 0;
  return (
    window.scrollY ||
    document.documentElement?.scrollTop ||
    document.body?.scrollTop ||
    0
  );
}

interface StoredFrameState {
  presetId: PresetId;
  landscape: boolean;
}

function normalizePresetId(value: unknown): PresetId {
  if (value === 'full' || value === 'phone' || value === 'tablet') {
    return value;
  }
  if (value === 'iphone16' || value === 'iphoneSE' || value === 'android') {
    return 'phone';
  }
  if (value === 'ipad') {
    return 'tablet';
  }
  return 'full';
}

function readStoredState(storageKey: string): StoredFrameState {
  if (typeof window === 'undefined') {
    return { presetId: 'full', landscape: false };
  }
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return { presetId: 'full', landscape: false };
    const parsed = JSON.parse(raw) as { presetId?: unknown; landscape?: unknown };
    return {
      presetId: normalizePresetId(parsed.presetId),
      landscape: Boolean(parsed.landscape),
    };
  } catch {
    return { presetId: 'full', landscape: false };
  }
}

function isInsideDeviceIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.self !== window.top) return true;
  } catch {
    return true;
  }
  return new URLSearchParams(window.location.search).has('__deviceFrame');
}

function isEditableElementInWindow(
  target: EventTarget | null,
  win: Window
): boolean {
  const winGlobals = win as Window & typeof globalThis;
  const HtmlEl = winGlobals.HTMLElement;
  const isHtml =
    (typeof HtmlEl === 'function' && target instanceof HtmlEl) ||
    (typeof HTMLElement !== 'undefined' && target instanceof HTMLElement);
  if (!isHtml) return false;
  const el = target as HTMLElement;
  const tag = el.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    el.isContentEditable
  );
}

function DeviceOrientationIcon({
  device,
  landscape,
  reducedMotion,
}: {
  device: Exclude<PresetId, 'full'>;
  landscape: boolean;
  reducedMotion: boolean;
}) {
  const isTablet = device === 'tablet';
  return (
    <svg
      width={15}
      height={15}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      style={{
        display: 'block',
        flexShrink: 0,
        transform: landscape ? 'rotate(-90deg)' : 'rotate(0deg)',
        transformOrigin: 'center',
        transition: reducedMotion
          ? 'none'
          : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
      }}
    >
      <rect
        x={isTablet ? 2.75 : 4.25}
        y={1.75}
        width={isTablet ? 10.5 : 7.5}
        height={12.5}
        rx={1.75}
        stroke="currentColor"
        strokeWidth={1.4}
      />
      <line
        x1={isTablet ? 6.25 : 6.75}
        y1={12.25}
        x2={isTablet ? 9.75 : 9.25}
        y2={12.25}
        stroke="currentColor"
        strokeWidth={1.2}
        strokeLinecap="round"
      />
    </svg>
  );
}

export function WebDeviceFrame({
  children,
  enabled = isDevEnvironment(),
  storageKey = DEFAULT_STORAGE_KEY,
  switcherVisibility = 'auto',
  allowOuterFeedback = false,
  iframeShortcutKey,
}: WebDeviceFrameProps) {
  const insideIframe = useMemo(() => isInsideDeviceIframe(), []);
  const outerFeedbackEnabled = Boolean(
    allowOuterFeedback && enabled && isDevEnvironment()
  );
  const effectiveIframeShortcutKey: FeedbackShortcutKey | null =
    outerFeedbackEnabled ? (iframeShortcutKey ?? 'Alt') : null;
  const outerShortcutKey: FeedbackShortcutKey | null = outerFeedbackEnabled
    ? effectiveIframeShortcutKey === 'Alt'
      ? 'Shift'
      : 'Alt'
    : null;
  const [frameState, setFrameState] = useState<StoredFrameState>(() =>
    readStoredState(storageKey)
  );
  const [lastFramedPresetId, setLastFramedPresetId] = useState<
    Exclude<PresetId, 'full'>
  >(() => (frameState.presetId === 'full' ? 'phone' : frameState.presetId));
  const [stagePhase, setStagePhase] = useState<StagePhase>(() =>
    frameState.presetId === 'full' ? 'hidden' : 'framed'
  );
  const stagePhaseRef = useRef<StagePhase>(stagePhase);
  const updateStagePhase = (next: StagePhase) => {
    stagePhaseRef.current = next;
    setStagePhase(next);
  };
  const [showChildren, setShowChildren] = useState<boolean>(
    () => frameState.presetId === 'full'
  );
  const [winSize, setWinSize] = useState(() =>
    typeof window === 'undefined'
      ? { w: 1280, h: 800 }
      : { w: window.innerWidth, h: window.innerHeight }
  );
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [iframeBlocked, setIframeBlocked] = useState(false);
  const [snapGeometry, setSnapGeometry] = useState(false);
  const [orientationFlip, setOrientationFlip] =
    useState<OrientationFlip | null>(null);
  const [iframeUrl, setIframeUrl] = useState(() =>
    frameState.presetId === 'full' ? '' : buildDeviceIframeUrl()
  );
  const [reducedMotion, setReducedMotion] = useState<boolean>(() =>
    prefersReducedMotion()
  );
  const [isCoarsePointer, setIsCoarsePointer] = useState<boolean>(() =>
    detectCoarsePointer()
  );
  const [scrollY, setScrollY] = useState<number>(() => readWindowScrollY());
  const [switcherFocused, setSwitcherFocused] = useState(false);
  const [pointerInSwitcherZone, setPointerInSwitcherZone] = useState(false);
  const [switcherHovered, setSwitcherHovered] = useState(false);
  const [switcherInteracted, setSwitcherInteracted] = useState(false);
  const bezelRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const iframeNavCleanupRef = useRef<(() => void) | null>(null);
  const iframeNavigatedRef = useRef(false);
  const raf1Ref = useRef<number | null>(null);
  const raf2Ref = useRef<number | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const snapRaf1Ref = useRef<number | null>(null);
  const snapRaf2Ref = useRef<number | null>(null);
  const flipRafRef = useRef<number | null>(null);
  const iframeBlockTimerRef = useRef<number | null>(null);
  const interactionTimerRef = useRef<number | null>(null);
  const interactionScrollYRef = useRef<number>(0);
  const pointerDownInSwitcherRef = useRef(false);
  const switcherVisibleRef = useRef(true);
  const switcherInteractedRef = useRef(false);

  const clearInteractionTimer = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (interactionTimerRef.current !== null) {
      window.clearTimeout(interactionTimerRef.current);
      interactionTimerRef.current = null;
    }
  }, []);

  const markSwitcherInteraction = useCallback(() => {
    clearInteractionTimer();
    interactionScrollYRef.current = readWindowScrollY();
    switcherInteractedRef.current = true;
    setSwitcherInteracted(true);
    if (typeof window !== 'undefined') {
      interactionTimerRef.current = window.setTimeout(() => {
        interactionTimerRef.current = null;
        switcherInteractedRef.current = false;
        setSwitcherInteracted(false);
      }, SWITCHER_INTERACTION_HOLD_MS);
    }
  }, [clearInteractionTimer]);

  const clearFlipTimer = () => {
    if (typeof window === 'undefined') return;
    if (flipRafRef.current !== null) {
      window.cancelAnimationFrame(flipRafRef.current);
      flipRafRef.current = null;
    }
  };

  const clearSnapTimers = () => {
    if (typeof window === 'undefined') return;
    if (snapRaf1Ref.current !== null) {
      window.cancelAnimationFrame(snapRaf1Ref.current);
      snapRaf1Ref.current = null;
    }
    if (snapRaf2Ref.current !== null) {
      window.cancelAnimationFrame(snapRaf2Ref.current);
      snapRaf2Ref.current = null;
    }
  };

  const clearIframeBlockTimer = () => {
    if (typeof window === 'undefined') return;
    if (iframeBlockTimerRef.current !== null) {
      window.clearTimeout(iframeBlockTimerRef.current);
      iframeBlockTimerRef.current = null;
    }
  };

  const clearTransitionTimers = () => {
    if (typeof window === 'undefined') return;
    if (raf1Ref.current !== null) {
      window.cancelAnimationFrame(raf1Ref.current);
      raf1Ref.current = null;
    }
    if (raf2Ref.current !== null) {
      window.cancelAnimationFrame(raf2Ref.current);
      raf2Ref.current = null;
    }
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  };

  const syncOuterUrlFromIframe = useCallback((): boolean => {
    if (typeof window === 'undefined') return false;
    try {
      const iframeWin = iframeRef.current?.contentWindow;
      const iframeHref = iframeWin?.location.href;
      if (
        !iframeWin ||
        !iframeHref ||
        iframeHref === 'about:blank' ||
        iframeWin.location.origin !== window.location.origin
      ) {
        return false;
      }
      const nextRel = stripDeviceFrameParam(iframeHref);
      const currRel = stripDeviceFrameParam(window.location.href);
      if (nextRel !== currRel) {
        window.history.replaceState(window.history.state, '', nextRel);
        iframeNavigatedRef.current = true;
        return true;
      }
    } catch {
      // ignore cross-origin iframe access errors
    }
    return false;
  }, []);

  const detachIframeNavListeners = useCallback(() => {
    iframeNavCleanupRef.current?.();
    iframeNavCleanupRef.current = null;
  }, []);

  const attachIframeNavListeners = useCallback(() => {
    detachIframeNavListeners();
    try {
      const iframeWin = iframeRef.current?.contentWindow;
      if (!iframeWin || iframeWin.location.origin !== window.location.origin) {
        return;
      }
      const onNav = () => {
        syncOuterUrlFromIframe();
      };
      iframeWin.addEventListener('popstate', onNav);
      iframeWin.addEventListener('hashchange', onNav);

      const origPushState = iframeWin.history.pushState.bind(iframeWin.history);
      const origReplaceState = iframeWin.history.replaceState.bind(
        iframeWin.history
      );
      iframeWin.history.pushState = function patchedPushState(
        ...args: Parameters<History['pushState']>
      ) {
        origPushState(...args);
        onNav();
      };
      iframeWin.history.replaceState = function patchedReplaceState(
        ...args: Parameters<History['replaceState']>
      ) {
        origReplaceState(...args);
        onNav();
      };

      iframeNavCleanupRef.current = () => {
        try {
          iframeWin.removeEventListener('popstate', onNav);
          iframeWin.removeEventListener('hashchange', onNav);
          iframeWin.history.pushState = origPushState;
          iframeWin.history.replaceState = origReplaceState;
        } catch {
          // iframe may already be unloaded
        }
      };
    } catch {
      // ignore cross-origin restrictions
    }
  }, [detachIframeNavListeners, syncOuterUrlFromIframe]);

  const postFrameRadius = useCallback((radius: number) => {
    if (typeof window === 'undefined') return;
    try {
      iframeRef.current?.contentWindow?.postMessage(
        { type: DEVICE_FRAME_RADIUS_MESSAGE_TYPE, radius },
        window.location.origin
      );
    } catch {
      // ignore cross-origin postMessage errors
    }
  }, []);

  useEffect(
    () => () => {
      clearTransitionTimers();
      clearSnapTimers();
      clearFlipTimer();
      clearIframeBlockTimer();
      clearInteractionTimer();
      detachIframeNavListeners();
    },
    [clearInteractionTimer, detachIframeNavListeners]
  );

  useEffect(() => {
    if (
      !enabled ||
      insideIframe ||
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(mq.matches);
    onChange();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    return undefined;
  }, [enabled, insideIframe]);

  useEffect(() => {
    if (
      !enabled ||
      insideIframe ||
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }
    const mq = window.matchMedia('(pointer: coarse)');
    const onChange = () => setIsCoarsePointer(mq.matches);
    onChange();
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    return undefined;
  }, [enabled, insideIframe]);

  // Release inverted FLIP rotation on the very next frame so the GPU compositor
  // runs a smooth transform-only turn (+90deg -> 0deg CCW, or -90deg -> 0deg CW).
  useLayoutEffect(() => {
    if (!orientationFlip || typeof window === 'undefined') return;
    // Flush the inverted start transform before re-enabling transitions.
    void bezelRef.current?.getBoundingClientRect();
    clearFlipTimer();
    flipRafRef.current = window.requestAnimationFrame(() => {
      flipRafRef.current = null;
      setOrientationFlip(null);
    });
  }, [orientationFlip]);

  // Hide desktop scrollbars inside the device preview iframe so phones/tablets
  // render edge-to-edge without a chunky scrollbar gutter while keeping scroll working.
  useEffect(() => {
    if (!enabled || !insideIframe || typeof document === 'undefined') return;
    const style = document.createElement('style');
    style.setAttribute('data-circle-to-fix-device-scrollbar', 'true');
    style.textContent = [
      'html, body { scrollbar-width: none; -ms-overflow-style: none; }',
      'html::-webkit-scrollbar, body::-webkit-scrollbar { display: none; width: 0; height: 0; }',
    ].join('\n');
    document.head.appendChild(style);
    return () => {
      style.remove();
    };
  }, [enabled, insideIframe]);

  // Detect iframes blocked by X-Frame-Options: DENY / CSP frame-ancestors
  useEffect(() => {
    clearIframeBlockTimer();
    if (
      !enabled ||
      insideIframe ||
      !iframeUrl ||
      stagePhase === 'hidden' ||
      iframeLoaded ||
      typeof window === 'undefined'
    ) {
      return;
    }
    iframeBlockTimerRef.current = window.setTimeout(() => {
      iframeBlockTimerRef.current = null;
      const access = inspectIframeAccess(iframeRef.current);
      if (access === 'accessible') {
        setIframeBlocked(false);
        setIframeLoaded(true);
      } else {
        setIframeBlocked(true);
      }
    }, IFRAME_BLOCKED_TIMEOUT_MS);

    return () => {
      clearIframeBlockTimer();
    };
  }, [enabled, iframeLoaded, iframeUrl, insideIframe, stagePhase]);

  useEffect(() => {
    if (!enabled || insideIframe || typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(frameState));
    } catch {
      // ignore storage quota errors
    }
  }, [enabled, frameState, insideIframe, storageKey]);

  useEffect(() => {
    if (!enabled || insideIframe || typeof window === 'undefined') return;
    const onResize = () => {
      setWinSize({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [enabled, insideIframe]);

  // Keep outer URL & iframe URL synchronized in both directions while framed
  useEffect(() => {
    if (
      !enabled ||
      insideIframe ||
      frameState.presetId === 'full' ||
      typeof window === 'undefined'
    ) {
      return;
    }

    // Fallback poll in case a router cached history.pushState before onLoad ran
    const pollId = window.setInterval(() => {
      syncOuterUrlFromIframe();
    }, 300);

    // Outer browser back/forward/hash changes -> sync into iframe
    const onOuterNav = () => {
      try {
        const iframeWin = iframeRef.current?.contentWindow;
        if (!iframeWin) return;
        const outerRel = stripDeviceFrameParam(window.location.href);
        const iframeRel = stripDeviceFrameParam(iframeWin.location.href);
        if (outerRel !== iframeRel) {
          iframeWin.location.replace(buildDeviceIframeUrl(window.location.href));
        }
      } catch {
        setIframeUrl(buildDeviceIframeUrl(window.location.href));
      }
    };

    window.addEventListener('popstate', onOuterNav);
    window.addEventListener('hashchange', onOuterNav);
    return () => {
      window.clearInterval(pollId);
      window.removeEventListener('popstate', onOuterNav);
      window.removeEventListener('hashchange', onOuterNav);
    };
  }, [enabled, frameState.presetId, insideIframe, syncOuterUrlFromIframe]);

  // Forward shortcut key state to the framed app so circling works even if focus is on the outer shell
  useEffect(() => {
    if (!enabled || insideIframe || frameState.presetId === 'full') return;
    const postShortcut = (held: boolean, key?: FeedbackShortcutKey) => {
      iframeRef.current?.contentWindow?.postMessage(
        { type: DEVICE_FRAME_SHORTCUT_MESSAGE_TYPE, key, held },
        window.location.origin
      );
    };
    const matchesForwardedKey = (
      key: string
    ): key is FeedbackShortcutKey => {
      if (effectiveIframeShortcutKey) {
        return key === effectiveIframeShortcutKey;
      }
      return key === 'Shift' || key === 'Alt';
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (matchesForwardedKey(e.key)) {
        if (isEditableElementInWindow(e.target, window)) return;
        if (e.key === 'Alt' && !e.ctrlKey && !e.metaKey) {
          // Prevent Windows browsers from moving keyboard focus to the menu bar on Alt release
          e.preventDefault();
        }
        postShortcut(true, e.key);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (matchesForwardedKey(e.key)) {
        if (
          e.key === 'Alt' &&
          !e.ctrlKey &&
          !e.metaKey &&
          !isEditableElementInWindow(e.target, window)
        ) {
          e.preventDefault();
        }
        postShortcut(false, e.key);
      }
    };
    const onBlur = () => {
      if (document.activeElement === iframeRef.current) return;
      postShortcut(false, effectiveIframeShortcutKey ?? undefined);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    effectiveIframeShortcutKey,
    enabled,
    frameState.presetId,
    insideIframe,
  ]);

  // When outer feedback is enabled (dev-only), forward the outer shortcut key UP from
  // the same-origin iframe so holding Shift activates the outer overlay even if focus is inside the phone.
  useEffect(() => {
    if (
      !outerFeedbackEnabled ||
      !outerShortcutKey ||
      insideIframe ||
      !iframeLoaded ||
      frameState.presetId === 'full' ||
      typeof window === 'undefined'
    ) {
      return;
    }
    let iframeWin: Window | null = null;
    try {
      const candidate = iframeRef.current?.contentWindow;
      if (!candidate || candidate.location.origin !== window.location.origin) {
        return;
      }
      iframeWin = candidate;
    } catch {
      return;
    }

    const postOuterShortcut = (held: boolean) => {
      window.postMessage(
        {
          type: DEVICE_FRAME_SHORTCUT_MESSAGE_TYPE,
          key: outerShortcutKey,
          held,
        },
        window.location.origin
      );
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== outerShortcutKey) return;
      if (isEditableElementInWindow(e.target, iframeWin)) return;
      if (e.key === 'Alt' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
      }
      postOuterShortcut(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== outerShortcutKey) return;
      if (
        e.key === 'Alt' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !isEditableElementInWindow(e.target, iframeWin)
      ) {
        e.preventDefault();
      }
      postOuterShortcut(false);
    };
    const onBlur = () => {
      if (document.hasFocus()) return;
      postOuterShortcut(false);
    };

    iframeWin.addEventListener('keydown', onKeyDown);
    iframeWin.addEventListener('keyup', onKeyUp);
    iframeWin.addEventListener('blur', onBlur);
    return () => {
      try {
        iframeWin.removeEventListener('keydown', onKeyDown);
        iframeWin.removeEventListener('keyup', onKeyUp);
        iframeWin.removeEventListener('blur', onBlur);
      } catch {
        // iframe may already be unloaded
      }
    };
  }, [
    frameState.presetId,
    iframeLoaded,
    insideIframe,
    outerFeedbackEnabled,
    outerShortcutKey,
  ]);

  const clearOverlayAnnotations = () => {
    if (typeof window === 'undefined') return;
    const msg = { type: DEVICE_FRAME_CLEAR_MESSAGE_TYPE };
    iframeRef.current?.contentWindow?.postMessage(msg, window.location.origin);
    window.postMessage(msg, window.location.origin);
  };

  const triggerEnterMorph = () => {
    if (stagePhaseRef.current !== 'loading-enter') return;
    clearTransitionTimers();
    if (prefersReducedMotion()) {
      updateStagePhase('framed');
      setShowChildren(false);
      return;
    }
    updateStagePhase('ready-enter');
    raf1Ref.current = window.requestAnimationFrame(() => {
      raf1Ref.current = null;
      raf2Ref.current = window.requestAnimationFrame(() => {
        raf2Ref.current = null;
        updateStagePhase('framed');
        timeoutRef.current = window.setTimeout(() => {
          timeoutRef.current = null;
          setShowChildren(false);
        }, STAGE_ENTER_MS + 40);
      });
    });
  };

  const isFramedOrStageVisible =
    frameState.presetId !== 'full' || stagePhase !== 'hidden';
  const switcherVisible = computeSwitcherVisible({
    mode: switcherVisibility,
    isFramedOrStageVisible,
    scrollY,
    focused: switcherFocused,
    pointerNear: pointerInSwitcherZone || switcherHovered,
    recentlyInteracted: switcherInteracted,
  });

  useEffect(() => {
    switcherVisibleRef.current = switcherVisible;
  }, [switcherVisible]);

  useEffect(() => {
    if (
      !enabled ||
      insideIframe ||
      switcherVisibility !== 'auto' ||
      isFramedOrStageVisible ||
      typeof window === 'undefined'
    ) {
      return;
    }

    const syncScroll = () => {
      const nextScrollY = readWindowScrollY();
      setScrollY(nextScrollY);
      if (
        switcherInteractedRef.current &&
        Math.abs(nextScrollY - interactionScrollYRef.current) >=
          SWITCHER_SCROLL_CLEAR_DELTA_PX
      ) {
        clearInteractionTimer();
        switcherInteractedRef.current = false;
        setSwitcherInteracted(false);
      }
    };

    syncScroll();

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const near = isPointerNearSwitcherZone({
        clientX: e.clientX,
        clientY: e.clientY,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        currentlyRevealed: switcherVisibleRef.current,
      });
      setPointerInSwitcherZone(near);
    };

    const clearPointerState = () => {
      setPointerInSwitcherZone(false);
      setSwitcherHovered(false);
    };

    window.addEventListener('scroll', syncScroll, { passive: true });
    window.addEventListener('resize', syncScroll, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('blur', clearPointerState);
    document.addEventListener('mouseleave', clearPointerState);

    return () => {
      window.removeEventListener('scroll', syncScroll);
      window.removeEventListener('resize', syncScroll);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('blur', clearPointerState);
      document.removeEventListener('mouseleave', clearPointerState);
    };
  }, [
    clearInteractionTimer,
    enabled,
    insideIframe,
    isFramedOrStageVisible,
    switcherVisibility,
  ]);

  const selectPreset = (nextPresetId: PresetId) => {
    markSwitcherInteraction();
    if (nextPresetId === frameState.presetId) return;
    if (nextPresetId !== 'full') {
      setPointerInSwitcherZone(false);
    }
    clearOverlayAnnotations();
    clearTransitionTimers();
    clearSnapTimers();
    clearFlipTimer();
    setOrientationFlip(null);
    setSnapGeometry(false);
    const reduced = prefersReducedMotion();

    if (nextPresetId === 'full') {
      clearIframeBlockTimer();
      setIframeBlocked(false);
      syncOuterUrlFromIframe();
      const shouldNotifyRouter = iframeNavigatedRef.current;
      iframeNavigatedRef.current = false;
      detachIframeNavListeners();
      setFrameState((prev) => ({
        ...prev,
        presetId: 'full',
      }));
      if (reduced || stagePhaseRef.current === 'loading-enter') {
        setShowChildren(true);
        updateStagePhase('hidden');
        setIframeLoaded(false);
        if (shouldNotifyRouter && typeof window !== 'undefined') {
          window.dispatchEvent(new PopStateEvent('popstate'));
        }
      } else {
        // Mount the full-screen app underneath the opaque stage first, then fade
        // and gently lift the device frame away so big monitors never explode
        // a phone-sized iframe out to full desktop width.
        setShowChildren(true);
        if (shouldNotifyRouter && typeof window !== 'undefined') {
          window.dispatchEvent(new PopStateEvent('popstate'));
        }
        updateStagePhase('exiting');
        timeoutRef.current = window.setTimeout(() => {
          timeoutRef.current = null;
          updateStagePhase('hidden');
          setIframeLoaded(false);
        }, STAGE_EXIT_MS);
      }
      return;
    }

    setLastFramedPresetId(nextPresetId);
    const comingFromFull = frameState.presetId === 'full';
    setFrameState((prev) => ({
      ...prev,
      presetId: nextPresetId,
    }));

    if (comingFromFull) {
      if (stagePhaseRef.current === 'hidden') {
        iframeNavigatedRef.current = false;
        const nextUrl = buildDeviceIframeUrl();
        setIframeLoaded(false);
        setIframeBlocked(false);
        setIframeUrl(nextUrl);
        if (reduced) {
          updateStagePhase('framed');
          setShowChildren(false);
        } else {
          // Mount iframe hidden at its target device dimensions until loaded, then
          // fade the studio stage in and settle the device smoothly into focus.
          updateStagePhase('loading-enter');
          timeoutRef.current = window.setTimeout(() => {
            timeoutRef.current = null;
            triggerEnterMorph();
          }, ENTER_LOAD_FALLBACK_MS);
        }
      } else {
        // Re-entered framed mode mid-exit: smoothly fade back into the device frame without reloading
        attachIframeNavListeners();
        updateStagePhase('framed');
        if (showChildren) {
          timeoutRef.current = window.setTimeout(() => {
            timeoutRef.current = null;
            setShowChildren(false);
          }, STAGE_ENTER_MS + 40);
        }
      }
    } else if (stagePhaseRef.current === 'exiting') {
      attachIframeNavListeners();
      updateStagePhase('framed');
      if (showChildren) {
        timeoutRef.current = window.setTimeout(() => {
          timeoutRef.current = null;
          setShowChildren(false);
        }, STAGE_ENTER_MS + 40);
      }
    }
  };

  const isFramed = frameState.presetId !== 'full';
  const activeFramedId: Exclude<PresetId, 'full'> =
    frameState.presetId !== 'full' ? frameState.presetId : lastFramedPresetId;
  const framedPreset =
    PRESETS.find((p) => p.id === activeFramedId) ?? PRESETS[1];
  const isStageEntering =
    stagePhase === 'loading-enter' || stagePhase === 'ready-enter';
  const isStageExiting = stagePhase === 'exiting';
  const stageVisible = stagePhase === 'framed';

  const bezelPad = 14;
  const isTinyBar = winSize.w < 500;
  const isCompactBar = winSize.w < 780;
  const isLargeScreen = winSize.w >= 2200 || winSize.h >= 1150;
  const isXLargeScreen = winSize.w >= 3000 || winSize.h >= 1350;
  const pillPad = isTinyBar ? 4 : isXLargeScreen ? 6 : 5;
  const btnFontSize = isTinyBar
    ? 12
    : isCompactBar
      ? 13
      : isXLargeScreen
        ? 15.5
        : isLargeScreen
          ? 14.5
          : winSize.w >= 1600
            ? 14
            : 13.5;
  const btnPadY = isTinyBar
    ? 6
    : isCompactBar
      ? 6
      : isXLargeScreen
        ? 9
        : isLargeScreen
          ? 8
          : 7;
  const btnPadX = isTinyBar
    ? 11
    : isCompactBar
      ? 12
      : isXLargeScreen
        ? 20
        : isLargeScreen
          ? 18
          : winSize.w >= 1600
            ? 16
            : 14;
  const barBottom =
    winSize.h < 680 ? 12 : isXLargeScreen ? 30 : isLargeScreen ? 24 : 18;
  const approxSwitcherHeight = Math.round(
    pillPad * 2 + btnPadY * 2 + btnFontSize * 1.35 + 2
  );
  const bottomBarSpace = barBottom + approxSwitcherHeight + (winSize.h < 680 ? 24 : 28);
  const topSpace = winSize.h < 680 ? 18 : isXLargeScreen ? 36 : 28;
  const availW = Math.max(240, winSize.w - 48);
  const availH = Math.max(240, winSize.h - bottomBarSpace - topSpace);

  const toggleOrientation = () => {
    markSwitcherInteraction();
    clearOverlayAnnotations();
    clearFlipTimer();
    clearSnapTimers();
    const nextLandscape = !frameState.landscape;
    if (
      prefersReducedMotion() ||
      typeof window === 'undefined' ||
      stagePhaseRef.current !== 'framed'
    ) {
      setOrientationFlip(null);
      setSnapGeometry(true);
      setFrameState((prev) => ({
        ...prev,
        landscape: nextLandscape,
      }));
      if (typeof window !== 'undefined') {
        snapRaf1Ref.current = window.requestAnimationFrame(() => {
          snapRaf1Ref.current = null;
          snapRaf2Ref.current = window.requestAnimationFrame(() => {
            snapRaf2Ref.current = null;
            setSnapGeometry(false);
          });
        });
      }
      return;
    }

    // FLIP pure-GPU turn: commit the target dimensions once, invert the bezel
    // by +90deg (so animating back to 0deg turns -90deg counter-clockwise into
    // landscape) or -90deg (turning +90deg clockwise back to portrait), then
    // release on the next frame for a locked 60/120fps transform-only turn.
    const prevScale = computeDeviceScale(
      framedPreset,
      frameState.landscape,
      availW,
      availH,
      bezelPad
    );
    setSnapGeometry(false);
    setOrientationFlip({
      startAngleDeg: nextLandscape ? 90 : -90,
      startScale: prevScale,
    });
    setFrameState((prev) => ({
      ...prev,
      landscape: nextLandscape,
    }));
  };

  useEffect(() => {
    if (!enabled || insideIframe || !iframeLoaded) return;
    postFrameRadius(framedPreset.radius);
  }, [
    enabled,
    framedPreset.radius,
    iframeLoaded,
    insideIframe,
    postFrameRadius,
  ]);

  const hideOnMobile = isMobileViewportForDeviceFrame({
    viewportWidth: winSize.w,
    isCoarsePointer,
  });
  const switcherClearance = barBottom + approxSwitcherHeight;
  const deviceFrameContextValue = useMemo(
    () => ({
      bottomOffset:
        !hideOnMobile && frameState.presetId === 'full' ? switcherClearance : 0,
    }),
    [frameState.presetId, hideOnMobile, switcherClearance]
  );

  if (!enabled || typeof window === 'undefined' || insideIframe || hideOnMobile) {
    return <>{children}</>;
  }

  const frameW = frameState.landscape
    ? framedPreset.height
    : framedPreset.width;
  const frameH = frameState.landscape
    ? framedPreset.width
    : framedPreset.height;
  const scale = computeDeviceScale(
    framedPreset,
    frameState.landscape,
    availW,
    availH,
    bezelPad
  );
  const smooth = 'cubic-bezier(0.22, 1, 0.36, 1)';
  const switcherPresentation = computeSwitcherPresentation({
    visible: switcherVisible,
    reducedMotion,
  });

  // Bounded morph for Full <-> Phone/Tablet: start/end from a centered desktop
  // column size (rather than crushing a 4K 3840px viewport) while blending the
  // phone bezel chrome (padding, radius, background, shadow, opacity) in/out.
  const isStageTransition = isStageEntering || isStageExiting;
  const boundedStartW = Math.min(
    winSize.w,
    Math.max(Math.round(frameW * scale * 1.45), Math.min(winSize.w, 720))
  );
  const boundedStartH = Math.min(
    winSize.h,
    Math.round(Math.max(frameH * scale * 1.08, frameH * scale + 48))
  );
  const morphW = isStageTransition ? boundedStartW : frameW;
  const morphH = isStageTransition ? boundedStartH : frameH;
  const morphPad = isStageTransition ? 0 : bezelPad;
  const morphOuterW = morphW + morphPad * 2;
  const morphOuterH = morphH + morphPad * 2;
  const morphInnerRadius = isStageTransition ? 18 : framedPreset.radius;
  const morphOuterRadius = isStageTransition
    ? 18
    : framedPreset.radius + bezelPad;
  const morphScale = isStageTransition
    ? 1
    : (orientationFlip?.startScale ?? scale);
  const bezelRotateDeg =
    !orientationFlip || isStageTransition ? 0 : orientationFlip.startAngleDeg;
  const morphOffsetY = isStageTransition
    ? 0
    : Math.round((topSpace - bottomBarSpace) / 2);
  const animateMorph =
    !reducedMotion &&
    !snapGeometry &&
    !orientationFlip &&
    !isStageEntering;
  const animateStageBackdrop = !reducedMotion && !isStageEntering;
  const morphDuration = `${isStageExiting ? STAGE_EXIT_MS : MORPH_DURATION_MS}ms`;
  const stageOpacityDuration = `${isStageExiting ? STAGE_EXIT_MS : STAGE_ENTER_MS}ms`;
  const bezelBlendDuration = `${isStageExiting ? 220 : 240}ms`;

  // Responsive bottom selector layout flags
  const useAnchoredAccessory = winSize.w >= 860;
  const showRotateText = winSize.w >= 580;
  const showDimensions = winSize.w >= 520;

  const pillSurfaceStyle: React.CSSProperties = {
    display: 'flex',
    alignItems: 'center',
    gap: isTinyBar ? 2 : 4,
    padding: pillPad,
    borderRadius: 999,
    backgroundColor: 'rgba(14, 14, 18, 0.92)',
    border: '1px solid rgba(255, 255, 255, 0.16)',
    boxShadow: '0 12px 32px rgba(0, 0, 0, 0.5)',
    backdropFilter: 'blur(12px)',
  };

  return (
    <DeviceFrameContext.Provider value={deviceFrameContextValue}>
      {showChildren ? children : null}

      {stagePhase !== 'hidden' ? (
        <div
          data-feedback-ignore={outerFeedbackEnabled ? undefined : 'true'}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 100000,
            backgroundColor: '#070709',
            backgroundImage:
              'radial-gradient(900px 420px at 50% -60px, rgba(255, 45, 85, 0.10), transparent 70%), radial-gradient(rgba(255, 255, 255, 0.06) 1px, transparent 1px)',
            backgroundSize: 'auto, 24px 24px',
            boxSizing: 'border-box',
            overflow: 'hidden',
            fontFamily: 'system-ui, -apple-system, sans-serif',
            opacity: stageVisible ? 1 : 0,
            transition: animateStageBackdrop
              ? `opacity ${stageOpacityDuration} ${smooth}`
              : 'none',
            pointerEvents:
              isStageEntering || isStageExiting ? 'none' : 'auto',
          }}
        >
          {/* Device Bezel — bounded morph + bezel blend for Full <-> Framed, live morph for Phone <-> Tablet */}
          <div
            ref={bezelRef}
            style={{
              position: 'absolute',
              top: '50%',
              left: '50%',
              width: morphOuterW,
              height: morphOuterH,
              padding: morphPad,
              borderRadius: morphOuterRadius,
              backgroundColor: isStageTransition
                ? 'rgba(24, 24, 27, 0)'
                : '#18181B',
              boxShadow: isStageTransition
                ? '0 0 0 0 rgba(0, 0, 0, 0), 0 0 0 0 rgba(255, 255, 255, 0), inset 0 0 0 0 rgba(255, 255, 255, 0)'
                : '0 28px 80px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(255, 255, 255, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.12)',
              opacity: stageVisible ? 1 : 0,
              transform: `translate3d(-50%, calc(-50% + ${morphOffsetY}px), 0) rotate(${bezelRotateDeg}deg) scale(${morphScale})`,
              transformOrigin: 'center center',
              boxSizing: 'border-box',
              willChange: animateMorph ? 'transform, opacity' : 'auto',
              transition: animateMorph
                ? `width ${morphDuration} ${smooth}, height ${morphDuration} ${smooth}, padding ${morphDuration} ${smooth}, border-radius ${morphDuration} ${smooth}, transform ${morphDuration} ${smooth}, background-color ${bezelBlendDuration} ease, box-shadow ${bezelBlendDuration} ease, opacity ${bezelBlendDuration} ease-out`
                : 'none',
            }}
          >
            {iframeUrl ? (
              <iframe
                ref={iframeRef}
                src={iframeUrl}
                onLoad={() => {
                  const access = inspectIframeAccess(iframeRef.current);
                  if (access === 'blocked') {
                    clearIframeBlockTimer();
                    setIframeBlocked(true);
                    setIframeLoaded(false);
                    triggerEnterMorph();
                    return;
                  }
                  if (access === 'blank') {
                    return;
                  }
                  clearIframeBlockTimer();
                  setIframeBlocked(false);
                  syncOuterUrlFromIframe();
                  attachIframeNavListeners();
                  postFrameRadius(framedPreset.radius);
                  setIframeLoaded(true);
                  triggerEnterMorph();
                }}
                title={`Device preview (${framedPreset.label}, ${
                  frameState.landscape ? 'Landscape mode' : 'Portrait mode'
                })`}
                style={{
                  width: morphW,
                  height: morphH,
                  border: 'none',
                  borderRadius: morphInnerRadius,
                  backgroundColor: '#070709',
                  display: 'block',
                  opacity: iframeBlocked ? 0 : iframeLoaded ? 1 : 0,
                  transition: animateMorph
                    ? `width ${morphDuration} ${smooth}, height ${morphDuration} ${smooth}, border-radius ${morphDuration} ${smooth}, opacity 180ms ease`
                    : 'none',
                }}
              />
            ) : null}

            {iframeBlocked ? (
              <div
                role="status"
                style={{
                  position: 'absolute',
                  top: morphPad,
                  left: morphPad,
                  width: morphW,
                  height: morphH,
                  borderRadius: morphInnerRadius,
                  backgroundColor: '#0E0E12',
                  color: '#E4E4E7',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  textAlign: 'center',
                  padding: 28,
                  gap: 12,
                  boxSizing: 'border-box',
                  zIndex: 2,
                }}
              >
                <div
                  style={{
                    fontSize: 15,
                    fontWeight: 600,
                    color: '#FAFAFA',
                    lineHeight: 1.35,
                  }}
                >
                  This page can&apos;t be framed
                </div>
                <div
                  style={{
                    fontSize: 13,
                    color: '#A1A1AA',
                    lineHeight: 1.5,
                    maxWidth: 300,
                  }}
                >
                  <code>X-Frame-Options</code> / CSP{' '}
                  <code>frame-ancestors</code> is blocking same-origin iframes.
                  Allow same-origin framing (e.g.{' '}
                  <code>X-Frame-Options: SAMEORIGIN</code>) to use device
                  presets.
                </div>
                <button
                  type="button"
                  onClick={() => selectPreset('full')}
                  style={{
                    marginTop: 4,
                    backgroundColor: '#FFFFFF',
                    color: '#09090B',
                    border: 'none',
                    borderRadius: 999,
                    padding: '7px 14px',
                    fontSize: 12.5,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Switch to Full
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Unified Bottom Viewport Switcher — scales across viewport sizes without layout-thrashing */}
      <div
        data-feedback-ignore={outerFeedbackEnabled ? undefined : 'true'}
        data-circle-to-fix-switcher="true"
        data-switcher-visible={switcherVisible ? 'true' : 'false'}
        onPointerDown={() => {
          pointerDownInSwitcherRef.current = true;
          setSwitcherFocused(false);
          const reset = () => {
            pointerDownInSwitcherRef.current = false;
          };
          if (typeof window !== 'undefined') {
            window.addEventListener('pointerup', reset, { once: true });
            window.addEventListener('pointercancel', reset, { once: true });
          }
        }}
        onPointerEnter={(e) => {
          if (e.pointerType !== 'touch') {
            setSwitcherHovered(true);
          }
        }}
        onPointerLeave={() => {
          setSwitcherHovered(false);
        }}
        onFocus={() => {
          if (!pointerDownInSwitcherRef.current) {
            setSwitcherFocused(true);
          }
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setSwitcherFocused(false);
          }
        }}
        style={{
          position: 'fixed',
          bottom: barBottom,
          left: '50%',
          zIndex: stagePhase === 'hidden' ? 99990 : 100001,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          maxWidth: 'calc(100vw - 24px)',
          fontFamily: 'system-ui, -apple-system, sans-serif',
          ...switcherPresentation,
        }}
      >
        <div style={pillSurfaceStyle}>
          {PRESETS.map((p) => {
            const active = p.id === frameState.presetId;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => selectPreset(p.id)}
                style={{
                  backgroundColor: active ? '#FFFFFF' : 'transparent',
                  color: active ? '#09090B' : '#A1A1AA',
                  border: 'none',
                  borderRadius: 999,
                  padding: `${btnPadY}px ${btnPadX}px`,
                  fontSize: btnFontSize,
                  lineHeight: 1.35,
                  fontWeight: active ? 700 : 500,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  transition: reducedMotion
                    ? 'none'
                    : 'background-color 160ms ease, color 160ms ease',
                }}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        {/* Framed controls: only rendered while a framed device preset is active */}
        {isFramed ? (
          <div
            style={{
              ...pillSurfaceStyle,
              ...(useAnchoredAccessory
                ? {
                    position: 'absolute',
                    left: 'calc(100% + 8px)',
                    top: '50%',
                    transform: 'translate3d(0px, -50%, 0)',
                  }
                : {
                    flexShrink: 0,
                  }),
            }}
          >
            <button
              type="button"
              onClick={toggleOrientation}
              title={
                frameState.landscape
                  ? 'Switch to portrait mode'
                  : 'Switch to landscape mode'
              }
              aria-label={
                frameState.landscape
                  ? 'Switch to portrait mode'
                  : 'Switch to landscape mode'
              }
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                backgroundColor: 'rgba(255, 255, 255, 0.08)',
                color: '#F4F4F5',
                border: 'none',
                borderRadius: 999,
                padding: `${btnPadY}px ${showRotateText ? btnPadX - 1 : btnPadY + 2}px`,
                fontSize: btnFontSize,
                lineHeight: 1.35,
                fontWeight: 600,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              <DeviceOrientationIcon
                device={activeFramedId}
                landscape={frameState.landscape}
                reducedMotion={reducedMotion}
              />
              {showRotateText ? (
                <span>
                  {frameState.landscape ? 'Portrait mode' : 'Landscape mode'}
                </span>
              ) : null}
            </button>

            {showDimensions ? (
              <span
                style={{
                  color: '#8E8E9A',
                  fontSize: Math.max(11.5, btnFontSize - 1),
                  fontVariantNumeric: 'tabular-nums',
                  padding: `0 ${isCompactBar ? 8 : 10}px 0 4px`,
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                {frameW} × {frameH}
                {Math.abs(scale - 1) > 0.01
                  ? ` · ${Math.round(scale * 100)}%`
                  : ''}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </DeviceFrameContext.Provider>
  );
}
