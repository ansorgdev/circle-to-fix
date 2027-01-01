import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { domToPng } from 'modern-screenshot';
import {
  DEVICE_FRAME_SHORTCUT_MESSAGE_TYPE,
  FeedbackBounds,
  FeedbackCapturePayload,
  FeedbackElementSummary,
  WebFeedbackOverlayProps,
  isDevEnvironment,
} from './types';

interface Point {
  x: number;
  y: number;
}

type Stroke = Point[];

const DEFAULT_FEEDBACK_ENDPOINT = 'http://127.0.0.1:4545/feedback';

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

function collectElementsInBounds(bounds: FeedbackBounds): FeedbackElementSummary[] {
  const results: FeedbackElementSummary[] = [];
  const seen = new Set<HTMLElement>();

  const cols = 3;
  const rows = 3;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const px = bounds.x + (bounds.width * (c + 0.5)) / cols;
      const py = bounds.y + (bounds.height * (r + 0.5)) / rows;
      const stack = document.elementsFromPoint(px, py);
      for (const el of stack) {
        if (!(el instanceof HTMLElement)) continue;
        if (el.closest('[data-feedback-ignore="true"]')) continue;
        if (el === document.body || el === document.documentElement) continue;
        if (seen.has(el)) continue;

        const ariaLabel = el.getAttribute('aria-label');
        const role = el.getAttribute('role');
        const testId = el.getAttribute('data-testid');
        const rawText = (el.innerText || '').trim().replace(/\s+/g, ' ');
        const text = rawText.length > 0 && rawText.length <= 80 ? rawText : null;

        if (!ariaLabel && !role && !testId && !text) continue;

        seen.add(el);
        const rect = el.getBoundingClientRect();
        results.push({
          tag: el.tagName.toLowerCase(),
          role,
          ariaLabel,
          testId,
          text,
          rect: {
            x: Math.round(rect.left),
            y: Math.round(rect.top),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          },
        });
        if (results.length >= 8) return results;
      }
    }
  }
  return results;
}

async function captureAnnotatedPng(strokes: Stroke[]): Promise<string> {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const scale = Math.min(window.devicePixelRatio || 1, 2);

  const baseDataUrl = await domToPng(document.body, {
    width: vw,
    height: vh,
    scale,
    filter: (node) => {
      if (node instanceof Element && node.tagName === 'NOSCRIPT') {
        return false;
      }
      if (node instanceof HTMLElement && node.dataset?.feedbackIgnore === 'true') {
        return false;
      }
      return true;
    },
  });

  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Failed to decode screenshot image'));
    img.src = baseDataUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vw * scale);
  canvas.height = Math.round(vh * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return baseDataUrl;

  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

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
  const id = result.id ?? 'latest';
  const metaFile = result.metaFile ?? '.feedback/latest.json';
  const lines = [
    payload.note
      ? `UI feedback #${id}: "${payload.note}"`
      : `UI feedback #${id}: Fix the circled UI issue.`,
    result.imageFile
      ? `Inspect annotated screenshot ${result.imageFile} and metadata ${metaFile}, then fix the circled issue.`
      : `Inspect metadata ${metaFile}, then fix the circled issue.`,
  ];

  const hints = payload.elementsUnderCircle.slice(0, 3).map((el) => {
    const attrs: string[] = [];
    if (el.testId) attrs.push(`data-testid="${el.testId}"`);
    if (el.ariaLabel) attrs.push(`aria-label="${el.ariaLabel}"`);
    if (el.role) attrs.push(`role="${el.role}"`);
    const head = attrs.length > 0 ? `<${el.tag} ${attrs.join(' ')}>` : `<${el.tag}>`;
    if (el.text) {
      const clipped = el.text.length > 48 ? `${el.text.slice(0, 47)}…` : el.text;
      return `${head} "${clipped}"`;
    }
    return head;
  });
  if (hints.length > 0) {
    lines.push(`Circled elements: ${hints.join('; ')}`);
  }

  return lines.join('\n');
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
  endpoint = DEFAULT_FEEDBACK_ENDPOINT,
  shortcutKey = 'Shift',
  getAppState,
  onCapture,
  copyPromptOnSave = true,
  enabled = isDevEnvironment(),
}: WebFeedbackOverlayProps = {}) {
  const [shortcutHeld, setShortcutHeld] = useState(false);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [activeStroke, setActiveStroke] = useState<Stroke | null>(null);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const noteInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isDrawingRef = useRef(false);

  const showToast = useCallback((kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 4000);
  }, []);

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
          setShortcutHeld(true);
        }
        return;
      }
      if (e.key === 'Escape' && (strokes.length > 0 || activeStroke)) {
        e.preventDefault();
        clearAll();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === shortcutKey) {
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
      const msg = e.data as { type?: string; key?: string; held?: boolean } | null;
      if (msg?.type === DEVICE_FRAME_SHORTCUT_MESSAGE_TYPE) {
        if (msg.key && msg.key !== shortcutKey) return;
        if (msg.held && isEditableTarget(document.activeElement)) return;
        setShortcutHeld(Boolean(msg.held));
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
  }, [activeStroke, clearAll, enabled, shortcutKey, strokes.length]);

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
    try {
      const bounds = computeBounds(strokes);
      const elementsUnderCircle = bounds ? collectElementsInBounds(bounds) : [];

      let imageDataUrl: string | null = null;
      let captureError: string | null = null;
      try {
        imageDataUrl = await captureAnnotatedPng(strokes);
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

      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!resp.ok) {
        throw new Error(`Server responded ${resp.status}`);
      }
      const result = (await resp.json()) as {
        ok: boolean;
        id?: string;
        imageFile?: string | null;
        metaFile?: string | null;
        agentPrompt?: string;
        forwardedToT3?: boolean;
      };
      if (!result.ok) {
        throw new Error('Feedback server rejected payload');
      }

      const idLabel = `#${result.id ?? '?'}`;
      let copiedPrompt = false;
      if (copyPromptOnSave && !result.forwardedToT3) {
        const promptToCopy =
          typeof result.agentPrompt === 'string' && result.agentPrompt.trim()
            ? result.agentPrompt
            : buildFallbackAgentPrompt(result, payload);
        copiedPrompt = await copyTextToClipboard(promptToCopy);
      }

      clearAll();
      if (result.forwardedToT3) {
        showToast(
          'ok',
          captureError
            ? `Sent ${idLabel} to T3 Code (metadata only)`
            : `Sent ${idLabel} to T3 Code`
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
            ? `Saved ${idLabel} to .feedback/ (metadata only — screenshot failed)`
            : `Saved ${idLabel} to .feedback/`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save';
      showToast(
        'err',
        msg.toLowerCase().includes('fetch')
          ? 'Feedback server not running — run: npx circle-to-fix'
          : `Save failed: ${msg}`
      );
    } finally {
      setSaving(false);
    }
  }, [clearAll, copyPromptOnSave, endpoint, getAppState, note, onCapture, saving, showToast, strokes]);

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

  return (
    <div
      data-feedback-ignore="true"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 99999,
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
            top: 22,
            left: '50%',
            transform: 'translateX(-50%)',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            backgroundColor: 'rgba(12, 12, 16, 0.94)',
            color: '#FFFFFF',
            border: '1px solid rgba(255, 45, 85, 0.75)',
            borderRadius: 999,
            padding: '10px 20px',
            fontSize: 14,
            fontWeight: 600,
            letterSpacing: '-0.01em',
            fontFamily: 'system-ui, -apple-system, sans-serif',
            boxShadow:
              '0 12px 36px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 45, 85, 0.25)',
            backdropFilter: 'blur(14px)',
            pointerEvents: 'none',
            maxWidth: 'calc(100vw - 24px)',
            textAlign: 'center',
          }}
        >
          <span
            style={{
              width: 9,
              height: 9,
              borderRadius: 999,
              backgroundColor: '#FF2D55',
              boxShadow: '0 0 10px rgba(255, 45, 85, 0.9)',
              flexShrink: 0,
            }}
          />
          {shortcutKey} held — drag to circle what needs changing
        </div>
      )}

      {/* Floating note & save dock once at least one circle is drawn */}
      {hasStrokes && (
        <div
          style={{
            position: 'fixed',
            ...(dockAtTop ? { top: 20 } : { bottom: 24 }),
            left: '50%',
            transform: 'translateX(-50%)',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
            backgroundColor: 'rgba(14, 14, 18, 0.96)',
            border: '1px solid rgba(255, 255, 255, 0.2)',
            borderRadius: 16,
            padding: '10px 12px',
            boxShadow:
              '0 20px 56px rgba(0, 0, 0, 0.68), 0 0 0 1px rgba(255, 45, 85, 0.22)',
            backdropFilter: 'blur(18px)',
            pointerEvents: 'auto',
            fontFamily: 'system-ui, -apple-system, sans-serif',
            width: 'min(620px, calc(100vw - 24px))',
            boxSizing: 'border-box',
          }}
        >
          <input
            ref={noteInputRef}
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSave();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                clearAll();
              }
            }}
            placeholder="What should change?"
            disabled={saving}
            style={{
              flex: '1 1 240px',
              minWidth: 0,
              backgroundColor: 'rgba(255, 255, 255, 0.09)',
              color: '#FFFFFF',
              border: '1px solid rgba(255, 255, 255, 0.18)',
              borderRadius: 10,
              padding: '9px 13px',
              fontSize: 14,
              outline: 'none',
            }}
          />
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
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
                borderRadius: 10,
                padding: '9px 13px',
                fontSize: 13,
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
                borderRadius: 10,
                padding: '9px 13px',
                fontSize: 13,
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
                borderRadius: 10,
                padding: '9px 16px',
                fontSize: 13,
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
      )}

      {/* Confirmation / error toast */}
      {toast && (
        <div
          style={{
            position: 'fixed',
            bottom: hasStrokes && !dockAtTop ? 98 : 28,
            left: '50%',
            transform: 'translateX(-50%)',
            backgroundColor:
              toast.kind === 'ok'
                ? 'rgba(16, 185, 129, 0.95)'
                : 'rgba(220, 38, 38, 0.95)',
            color: '#FFFFFF',
            borderRadius: 999,
            padding: '9px 18px',
            fontSize: 13.5,
            fontWeight: 600,
            fontFamily: 'system-ui, -apple-system, sans-serif',
            boxShadow: '0 10px 30px rgba(0, 0, 0, 0.45)',
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
          }}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
