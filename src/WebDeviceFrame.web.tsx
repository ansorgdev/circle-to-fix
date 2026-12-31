import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEVICE_FRAME_SHORTCUT_MESSAGE_TYPE,
  WebDeviceFrameProps,
  isDevEnvironment,
} from './types';

type PresetId = 'full' | 'iphone16' | 'iphoneSE' | 'android' | 'ipad';

interface DevicePreset {
  id: PresetId;
  label: string;
  width: number;
  height: number;
  radius: number;
}

const PRESETS: DevicePreset[] = [
  { id: 'full', label: 'Full', width: 0, height: 0, radius: 0 },
  { id: 'iphone16', label: 'iPhone', width: 393, height: 852, radius: 44 },
  { id: 'iphoneSE', label: 'Compact', width: 375, height: 667, radius: 32 },
  { id: 'android', label: 'Android', width: 412, height: 915, radius: 36 },
  { id: 'ipad', label: 'Tablet', width: 820, height: 1180, radius: 28 },
];

const DEFAULT_STORAGE_KEY = '@circle_to_fix_device_frame_v1';

interface StoredFrameState {
  presetId: PresetId;
  landscape: boolean;
}

function readStoredState(storageKey: string): StoredFrameState {
  if (typeof window === 'undefined') {
    return { presetId: 'full', landscape: false };
  }
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return { presetId: 'full', landscape: false };
    const parsed = JSON.parse(raw) as Partial<StoredFrameState>;
    const validPreset = PRESETS.some((p) => p.id === parsed.presetId);
    return {
      presetId: validPreset ? (parsed.presetId as PresetId) : 'full',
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

export function WebDeviceFrame({
  children,
  enabled = isDevEnvironment(),
  storageKey = DEFAULT_STORAGE_KEY,
}: WebDeviceFrameProps) {
  const insideIframe = useMemo(() => isInsideDeviceIframe(), []);
  const [frameState, setFrameState] = useState<StoredFrameState>(() =>
    readStoredState(storageKey)
  );
  const [winSize, setWinSize] = useState(() =>
    typeof window === 'undefined'
      ? { w: 1280, h: 800 }
      : { w: window.innerWidth, h: window.innerHeight }
  );
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    if (frameState.presetId === 'full') {
      setIframeLoaded(false);
    }
  }, [frameState.presetId]);

  const iframeUrl = useMemo(() => {
    if (typeof window === 'undefined') return '';
    const u = new URL(window.location.href);
    u.searchParams.set('__deviceFrame', '1');
    return u.toString();
  }, []);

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

  if (!enabled || typeof window === 'undefined' || insideIframe) {
    return <>{children}</>;
  }

  const preset = PRESETS.find((p) => p.id === frameState.presetId) ?? PRESETS[0];

  // Full desktop mode: render app normally + compact floating switcher in bottom-left
  if (preset.id === 'full') {
    return (
      <>
        {children}
        <div
          data-feedback-ignore="true"
          style={{
            position: 'fixed',
            bottom: 24,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 99990,
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            padding: '6px 8px',
            borderRadius: 999,
            backgroundColor: 'rgba(14, 14, 18, 0.92)',
            border: '1px solid rgba(255, 255, 255, 0.18)',
            boxShadow: '0 14px 36px rgba(0, 0, 0, 0.52)',
            backdropFilter: 'blur(14px)',
            fontFamily: 'system-ui, -apple-system, sans-serif',
          }}
        >
          {PRESETS.map((p) => {
            const active = p.id === frameState.presetId;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setFrameState((prev) => ({ ...prev, presetId: p.id }))}
                style={{
                  backgroundColor: active ? 'rgba(255, 255, 255, 0.18)' : 'transparent',
                  color: active ? '#FFFFFF' : '#A1A1AA',
                  border: 'none',
                  borderRadius: 999,
                  padding: '6px 13px',
                  fontSize: 13,
                  fontWeight: active ? 700 : 500,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </>
    );
  }

  const frameW = frameState.landscape ? preset.height : preset.width;
  const frameH = frameState.landscape ? preset.width : preset.height;
  const bezelPad = 12;
  const toolbarH = 62;
  const availW = Math.max(240, winSize.w - 48);
  const availH = Math.max(240, winSize.h - toolbarH - 32);
  // Allow modest scale-up (up to 1.25x) on large monitors so phones stay legible
  const scale = Math.min(
    1.25,
    availW / (frameW + bezelPad * 2),
    availH / (frameH + bezelPad * 2)
  );
  const smooth = 'cubic-bezier(0.22, 1, 0.36, 1)';

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: '#0A0A0D',
        backgroundImage:
          'radial-gradient(circle at 50% 0%, rgba(255,255,255,0.06), transparent 60%)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'flex-start',
        overflow: 'hidden',
        fontFamily: 'system-ui, -apple-system, sans-serif',
      }}
    >
      {/* Top Dev Viewport Toolbar */}
      <div
        style={{
          height: toolbarH,
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          padding: '0 16px',
          flexShrink: 0,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            padding: 4,
            borderRadius: 999,
            backgroundColor: 'rgba(255, 255, 255, 0.06)',
            border: '1px solid rgba(255, 255, 255, 0.10)',
          }}
        >
          {PRESETS.map((p) => {
            const active = p.id === frameState.presetId;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setFrameState((prev) => ({ ...prev, presetId: p.id }))}
                style={{
                  backgroundColor: active ? '#FFFFFF' : 'transparent',
                  color: active ? '#09090B' : '#A1A1AA',
                  border: 'none',
                  borderRadius: 999,
                  padding: '6px 13px',
                  fontSize: 13,
                  fontWeight: active ? 700 : 500,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() =>
            setFrameState((prev) => ({ ...prev, landscape: !prev.landscape }))
          }
          title={
            frameState.landscape ? 'Switch to portrait' : 'Switch to landscape'
          }
          style={{
            backgroundColor: 'rgba(255, 255, 255, 0.08)',
            color: '#F4F4F5',
            border: '1px solid rgba(255, 255, 255, 0.12)',
            borderRadius: 999,
            padding: '7px 14px',
            fontSize: 13,
            fontWeight: 600,
            cursor: 'pointer',
            whiteSpace: 'nowrap',
          }}
        >
          {frameState.landscape ? 'Portrait ↻' : 'Landscape ↻'}
        </button>

        <span
          style={{
            color: '#71717A',
            fontSize: 13,
            fontVariantNumeric: 'tabular-nums',
            paddingLeft: 4,
            whiteSpace: 'nowrap',
          }}
        >
          {frameW} × {frameH}
          {Math.abs(scale - 1) > 0.01 ? ` · ${Math.round(scale * 100)}%` : ''}
        </span>
      </div>

      {/* Centered Device Bezel */}
      <div
        style={{
          flex: 1,
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div
          style={{
            width: frameW + bezelPad * 2,
            height: frameH + bezelPad * 2,
            padding: bezelPad,
            borderRadius: preset.radius + bezelPad,
            backgroundColor: '#18181B',
            border: '1px solid rgba(255, 255, 255, 0.16)',
            boxShadow:
              '0 28px 80px rgba(0, 0, 0, 0.72), inset 0 1px 0 rgba(255, 255, 255, 0.12)',
            transform: `scale(${scale})`,
            transformOrigin: 'center center',
            boxSizing: 'border-box',
            transition: `width 240ms ${smooth}, height 240ms ${smooth}, border-radius 240ms ease, transform 240ms ${smooth}`,
          }}
        >
          <iframe
            ref={iframeRef}
            src={iframeUrl}
            onLoad={() => setIframeLoaded(true)}
            title={`Device preview (${preset.label})`}
            style={{
              width: frameW,
              height: frameH,
              border: 'none',
              borderRadius: preset.radius,
              backgroundColor: '#09090B',
              display: 'block',
              opacity: iframeLoaded ? 1 : 0,
              transition: `width 240ms ${smooth}, height 240ms ${smooth}, border-radius 240ms ease, opacity 180ms ease`,
            }}
          />
        </div>
      </div>
    </div>
  );
}
