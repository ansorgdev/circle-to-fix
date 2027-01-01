import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DeviceFrameContext } from './frameContext';
import {
  DEVICE_FRAME_CLEAR_MESSAGE_TYPE,
  DEVICE_FRAME_RADIUS_MESSAGE_TYPE,
  DEVICE_FRAME_SHORTCUT_MESSAGE_TYPE,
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
const MORPH_DURATION_MS = 360;
const ENTER_LOAD_FALLBACK_MS = 220;
const IFRAME_BLOCKED_TIMEOUT_MS = 3000;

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
        transform: landscape ? 'rotate(90deg)' : 'rotate(0deg)',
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
}: WebDeviceFrameProps) {
  const insideIframe = useMemo(() => isInsideDeviceIframe(), []);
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
  const [iframeUrl, setIframeUrl] = useState(() =>
    frameState.presetId === 'full' ? '' : buildDeviceIframeUrl()
  );
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const iframeNavCleanupRef = useRef<(() => void) | null>(null);
  const iframeNavigatedRef = useRef(false);
  const raf1Ref = useRef<number | null>(null);
  const raf2Ref = useRef<number | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const snapRaf1Ref = useRef<number | null>(null);
  const snapRaf2Ref = useRef<number | null>(null);
  const iframeBlockTimerRef = useRef<number | null>(null);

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
      clearIframeBlockTimer();
      detachIframeNavListeners();
    },
    [detachIframeNavListeners]
  );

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

  // Forward Shift / Alt key state to the framed app so circling works even if focus is on the outer shell
  useEffect(() => {
    if (!enabled || insideIframe || frameState.presetId === 'full') return;
    const postShortcut = (held: boolean, key?: 'Shift' | 'Alt') => {
      iframeRef.current?.contentWindow?.postMessage(
        { type: DEVICE_FRAME_SHORTCUT_MESSAGE_TYPE, key, held },
        window.location.origin
      );
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Shift' || e.key === 'Alt') {
        postShortcut(true, e.key);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Shift' || e.key === 'Alt') {
        postShortcut(false, e.key);
      }
    };
    const onBlur = () => postShortcut(false);

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [enabled, frameState.presetId, insideIframe]);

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
        }, MORPH_DURATION_MS + 40);
      });
    });
  };

  const selectPreset = (nextPresetId: PresetId) => {
    if (nextPresetId === frameState.presetId) return;
    clearOverlayAnnotations();
    clearTransitionTimers();
    clearSnapTimers();
    setSnapGeometry(false);
    const reduced = prefersReducedMotion();

    if (nextPresetId === 'full') {
      clearIframeBlockTimer();
      setIframeBlocked(false);
      syncOuterUrlFromIframe();
      const shouldNotifyRouter = iframeNavigatedRef.current;
      iframeNavigatedRef.current = false;
      detachIframeNavListeners();
      setFrameState((prev) => ({ ...prev, presetId: 'full' }));
      if (reduced || stagePhaseRef.current === 'loading-enter') {
        setShowChildren(true);
        updateStagePhase('hidden');
        setIframeLoaded(false);
        if (shouldNotifyRouter && typeof window !== 'undefined') {
          window.dispatchEvent(new PopStateEvent('popstate'));
        }
      } else {
        // Morph the live iframe smoothly from device size out to exact 100vw × 100vh first;
        // only mount full-screen children once the morph finishes for a zero-hitch handoff.
        updateStagePhase('exiting');
        timeoutRef.current = window.setTimeout(() => {
          timeoutRef.current = null;
          setShowChildren(true);
          if (shouldNotifyRouter && typeof window !== 'undefined') {
            window.dispatchEvent(new PopStateEvent('popstate'));
          }
          raf1Ref.current = window.requestAnimationFrame(() => {
            raf1Ref.current = null;
            raf2Ref.current = window.requestAnimationFrame(() => {
              raf2Ref.current = null;
              updateStagePhase('hidden');
              setIframeLoaded(false);
            });
          });
        }, MORPH_DURATION_MS);
      }
      return;
    }

    setLastFramedPresetId(nextPresetId);
    const comingFromFull = frameState.presetId === 'full';
    setFrameState((prev) => ({ ...prev, presetId: nextPresetId }));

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
          // Mount iframe hidden at exact full-viewport geometry until loaded, then morph down to device frame
          updateStagePhase('loading-enter');
          timeoutRef.current = window.setTimeout(() => {
            timeoutRef.current = null;
            triggerEnterMorph();
          }, ENTER_LOAD_FALLBACK_MS);
        }
      } else {
        // Re-entered framed mode mid-exit: smoothly morph back into the device frame without reloading
        attachIframeNavListeners();
        updateStagePhase('framed');
        if (showChildren) {
          timeoutRef.current = window.setTimeout(() => {
            timeoutRef.current = null;
            setShowChildren(false);
          }, MORPH_DURATION_MS + 40);
        }
      }
    } else if (stagePhaseRef.current === 'exiting') {
      attachIframeNavListeners();
      updateStagePhase('framed');
      if (showChildren) {
        timeoutRef.current = window.setTimeout(() => {
          timeoutRef.current = null;
          setShowChildren(false);
        }, MORPH_DURATION_MS + 40);
      }
    }
  };

  const toggleOrientation = () => {
    clearOverlayAnnotations();
    clearSnapTimers();
    setSnapGeometry(true);
    setFrameState((prev) => ({
      ...prev,
      landscape: !prev.landscape,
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
  };

  const isFramed = frameState.presetId !== 'full';
  const activeFramedId: Exclude<PresetId, 'full'> =
    frameState.presetId !== 'full' ? frameState.presetId : lastFramedPresetId;
  const framedPreset =
    PRESETS.find((p) => p.id === activeFramedId) ?? PRESETS[1];
  const isFullGeometry =
    stagePhase === 'loading-enter' ||
    stagePhase === 'ready-enter' ||
    stagePhase === 'exiting';

  useEffect(() => {
    if (!enabled || insideIframe || !iframeLoaded) return;
    postFrameRadius(isFullGeometry ? 0 : framedPreset.radius);
  }, [
    enabled,
    framedPreset.radius,
    iframeLoaded,
    insideIframe,
    isFullGeometry,
    postFrameRadius,
  ]);

  const deviceFrameContextValue = useMemo(
    () => ({ bottomOffset: frameState.presetId === 'full' ? 76 : 0 }),
    [frameState.presetId]
  );

  if (!enabled || typeof window === 'undefined' || insideIframe) {
    return <>{children}</>;
  }

  const frameW = frameState.landscape
    ? framedPreset.height
    : framedPreset.width;
  const frameH = frameState.landscape
    ? framedPreset.width
    : framedPreset.height;
  const bezelPad = 14;
  const barBottom = winSize.h < 680 ? 12 : 18;
  const bottomBarSpace = winSize.h < 680 ? 78 : 92;
  const topSpace = winSize.h < 680 ? 18 : 28;
  const outerW = frameW + bezelPad * 2;
  const outerH = frameH + bezelPad * 2;
  const availW = Math.max(240, winSize.w - 48);
  const availH = Math.max(240, winSize.h - bottomBarSpace - topSpace);
  // Allow modest scale-up (up to 1.25x) on large monitors so phones stay legible
  const scale = Math.min(1.25, availW / outerW, availH / outerH);
  const smooth = 'cubic-bezier(0.22, 1, 0.36, 1)';
  const reducedMotion = prefersReducedMotion();

  // Unified morph geometry: Full screen <-> Phone <-> Tablet
  const morphW = isFullGeometry ? winSize.w : frameW;
  const morphH = isFullGeometry ? winSize.h : frameH;
  const morphPad = isFullGeometry ? 0 : bezelPad;
  const morphOuterW = morphW + morphPad * 2;
  const morphOuterH = morphH + morphPad * 2;
  const morphInnerRadius = isFullGeometry ? 0 : framedPreset.radius;
  const morphOuterRadius = isFullGeometry ? 0 : framedPreset.radius + bezelPad;
  const morphScale = isFullGeometry ? 1 : scale;
  const morphOffsetY = isFullGeometry
    ? 0
    : Math.round((topSpace - bottomBarSpace) / 2);
  const animateMorph =
    !reducedMotion &&
    !snapGeometry &&
    stagePhase !== 'loading-enter' &&
    stagePhase !== 'ready-enter';
  const morphDuration = `${MORPH_DURATION_MS}ms`;

  // Responsive bottom selector sizing
  const isTinyBar = winSize.w < 500;
  const isCompactBar = winSize.w < 780;
  const useAnchoredAccessory = winSize.w >= 860;
  const showRotateText = winSize.w >= 580;
  const showDimensions = winSize.w >= 520;
  const pillPad = isTinyBar ? 4 : 5;
  const btnFontSize = isTinyBar
    ? 12
    : isCompactBar
      ? 13
      : winSize.w >= 1600
        ? 14
        : 13.5;
  const btnPadY = isTinyBar ? 6 : isCompactBar ? 6 : 7;
  const btnPadX = isTinyBar
    ? 11
    : isCompactBar
      ? 12
      : winSize.w >= 1600
        ? 16
        : 14;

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
          data-feedback-ignore="true"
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
            opacity: stagePhase === 'loading-enter' ? 0 : 1,
            pointerEvents:
              stagePhase === 'loading-enter' || stagePhase === 'exiting'
                ? 'none'
                : 'auto',
          }}
        >
          {/* Morphing Device Bezel — seamlessly transitions between 100vw×100vh and Phone/Tablet */}
          <div
            style={{
              position: 'absolute',
              top: '50%',
              left: '50%',
              width: morphOuterW,
              height: morphOuterH,
              padding: morphPad,
              borderRadius: morphOuterRadius,
              backgroundColor: isFullGeometry ? '#070709' : '#18181B',
              boxShadow: isFullGeometry
                ? '0 0 0 0 rgba(0, 0, 0, 0), 0 0 0 0 rgba(255, 255, 255, 0), inset 0 0 0 0 rgba(255, 255, 255, 0)'
                : '0 28px 80px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(255, 255, 255, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.12)',
              transform: `translate3d(-50%, calc(-50% + ${morphOffsetY}px), 0) scale(${morphScale})`,
              transformOrigin: 'center center',
              boxSizing: 'border-box',
              willChange: animateMorph ? 'transform, width, height' : 'auto',
              transition: animateMorph
                ? `width ${morphDuration} ${smooth}, height ${morphDuration} ${smooth}, padding ${morphDuration} ${smooth}, border-radius ${morphDuration} ${smooth}, transform ${morphDuration} ${smooth}, background-color ${morphDuration} ease, box-shadow ${morphDuration} ease`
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
                  postFrameRadius(isFullGeometry ? 0 : framedPreset.radius);
                  setIframeLoaded(true);
                  triggerEnterMorph();
                }}
                title={`Device preview (${framedPreset.label}, ${
                  frameState.landscape ? 'Landscape' : 'Portrait'
                })`}
                style={{
                  width: morphW,
                  height: morphH,
                  border: 'none',
                  borderRadius: morphInnerRadius,
                  backgroundColor: '#070709',
                  display: 'block',
                  opacity: iframeBlocked
                    ? 0
                    : iframeLoaded || stagePhase !== 'framed'
                      ? 1
                      : 0,
                  transition: animateMorph
                    ? `width ${morphDuration} ${smooth}, height ${morphDuration} ${smooth}, border-radius ${morphDuration} ${smooth}, opacity 180ms ease`
                    : 'none',
                }}
              />
            ) : null}

            {iframeBlocked && !isFullGeometry ? (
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
        data-feedback-ignore="true"
        style={{
          position: 'fixed',
          bottom: barBottom,
          left: '50%',
          transform: 'translate3d(-50%, 0, 0)',
          zIndex: stagePhase === 'hidden' ? 99990 : 100001,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          maxWidth: 'calc(100vw - 24px)',
          fontFamily: 'system-ui, -apple-system, sans-serif',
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
                  ? 'Switch to portrait'
                  : 'Switch to landscape'
              }
              aria-label={
                frameState.landscape
                  ? 'Switch to portrait'
                  : 'Switch to landscape'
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
                <span>{frameState.landscape ? 'Landscape' : 'Portrait'}</span>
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
