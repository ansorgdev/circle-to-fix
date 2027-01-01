import React, { useMemo, useState } from 'react';
import {
  WebDeviceFrame,
  WebFeedbackOverlay,
  type FeedbackCapturePayload,
} from '../src/index.web';

function isInsideDeviceIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.self !== window.top) return true;
  } catch {
    return true;
  }
  return new URLSearchParams(window.location.search).has('__deviceFrame');
}

export function App() {
  const insideIframe = useMemo(() => isInsideDeviceIframe(), []);
  const isDev = Boolean(import.meta.env?.DEV);
  const hasFeedbackReceiver = Boolean(
    import.meta.env?.VITE_CIRCLE_TO_FIX_ENDPOINT
  );
  const [clicks, setClicks] = useState(0);
  const [inputValue, setInputValue] = useState('Fix padding on primary action');
  const [lastCapture, setLastCapture] = useState<FeedbackCapturePayload | null>(
    null
  );

  const pagePadX = insideIframe
    ? 'clamp(24px, 5vw, 32px)'
    : 'clamp(24px, 4vw, 48px)';
  const contentMaxWidth = insideIframe ? 880 : 'min(1200px, 90vw)';

  return (
    <>
    <WebDeviceFrame
      enabled
      allowOuterFeedback={isDev}
      iframeShortcutKey="Alt"
    >
      <div
        style={{
          minHeight: '100vh',
          boxSizing: 'border-box',
          backgroundColor: '#09090b',
          backgroundImage: insideIframe
            ? undefined
            : 'radial-gradient(1200px 560px at 50% -120px, rgba(255, 45, 85, 0.08), transparent 70%)',
          color: '#f4f4f5',
          fontFamily:
            'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
          display: 'flex',
          flexDirection: 'column',
          paddingBottom: insideIframe ? 'clamp(16px, 3vh, 28px)' : 88,
        }}
      >
        <nav
          data-testid="sticky-nav"
          style={{
            position: 'sticky',
            top: 0,
            zIndex: 10,
            width: '100%',
            boxSizing: 'border-box',
            paddingTop: insideIframe ? 'clamp(16px, 3.2vh, 26px)' : 18,
            paddingBottom: insideIframe ? 12 : 18,
            marginBottom: insideIframe ? 'clamp(14px, 2.4vh, 24px)' : 0,
            backgroundColor: 'rgba(9, 9, 11, 0.86)',
            backdropFilter: 'blur(12px)',
            borderBottom: '1px solid rgba(39, 39, 42, 0.9)',
          }}
        >
          <div
            data-testid="sticky-nav-inner"
            style={{
              width: '100%',
              maxWidth: contentMaxWidth,
              boxSizing: 'border-box',
              margin: '0 auto',
              paddingInline: pagePadX,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span
                aria-hidden="true"
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 999,
                  backgroundColor: '#ff2d55',
                  boxShadow: '0 0 10px rgba(255, 45, 85, 0.65)',
                  flexShrink: 0,
                }}
              />
              <span
                style={{
                  fontWeight: 700,
                  fontSize: insideIframe
                    ? 'clamp(13.5px, 1.2vw, 15px)'
                    : 'clamp(15px, 1.1vw, 17px)',
                  letterSpacing: '-0.01em',
                }}
              >
                circle-to-fix
              </span>
            </div>
            <span
              data-testid="status-badge"
              style={{
                fontSize: insideIframe ? 12 : 13,
                fontWeight: 600,
                padding: insideIframe ? '4px 10px' : '5px 12px',
                borderRadius: 999,
                backgroundColor: 'rgba(16, 185, 129, 0.14)',
                color: '#34d399',
                border: '1px solid rgba(52, 211, 153, 0.3)',
                whiteSpace: 'nowrap',
              }}
            >
              HMR Ready
            </span>
          </div>
        </nav>

        <main
          style={{
            width: '100%',
            maxWidth: contentMaxWidth,
            boxSizing: 'border-box',
            margin: '0 auto',
            paddingInline: pagePadX,
            paddingBlock: insideIframe ? 0 : 'clamp(28px, 4vh, 56px)',
            flex: insideIframe ? undefined : 1,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: insideIframe ? 'flex-start' : 'center',
            gap: insideIframe
              ? 'clamp(14px, 2.2vh, 22px)'
              : 'clamp(24px, 2.8vh, 36px)',
          }}
        >
          <header
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: insideIframe ? 6 : 10,
            }}
          >
            <h1
              style={{
                margin: 0,
                fontSize: insideIframe
                  ? 'clamp(20px, 2.2vw, 30px)'
                  : 'clamp(28px, 2.4vw, 44px)',
                fontWeight: 650,
                letterSpacing: '-0.025em',
                lineHeight: 1.15,
              }}
            >
              Interactive playground
            </h1>
            <p
              style={{
                margin: 0,
                fontSize: insideIframe
                  ? 'clamp(13.5px, 1.1vw, 15.5px)'
                  : 'clamp(15px, 1.1vw, 18.5px)',
                lineHeight: 1.5,
                color: '#a1a1aa',
              }}
            >
              Hold{' '}
              <kbd style={kbdStyle}>
                {isDev && insideIframe ? 'Alt' : 'Shift'}
              </kbd>{' '}
              and drag to circle any element below.
            </p>
          </header>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: insideIframe
                ? 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))'
                : 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))',
              gap: insideIframe
                ? 'clamp(14px, 2vw, 20px)'
                : 'clamp(20px, 2vw, 32px)',
              alignItems: 'stretch',
            }}
          >
            <section
              data-testid="sample-card"
              aria-label="Sample UI card"
              style={{
                backgroundColor: '#18181b',
                border: '1px solid #27272a',
                borderRadius: insideIframe ? 16 : 20,
                padding: insideIframe
                  ? 'clamp(16px, 2.2vw, 24px)'
                  : 'clamp(24px, 2.2vw, 34px)',
                minHeight: insideIframe ? undefined : 'clamp(260px, 30vh, 360px)',
                display: 'flex',
                flexDirection: 'column',
                gap: insideIframe
                  ? 'clamp(14px, 2vh, 18px)'
                  : 'clamp(18px, 2.2vh, 24px)',
                boxSizing: 'border-box',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <strong
                  style={{
                    fontSize: insideIframe
                      ? 'clamp(15.5px, 1.4vw, 18px)'
                      : 'clamp(18px, 1.3vw, 22px)',
                  }}
                >
                  Sample Card
                </strong>
                <span
                  data-testid="beta-badge"
                  style={{
                    fontSize: insideIframe ? 12 : 13,
                    fontWeight: 600,
                    padding: insideIframe ? '3px 10px' : '4px 12px',
                    borderRadius: 999,
                    backgroundColor: 'rgba(244, 63, 94, 0.16)',
                    color: '#fb7185',
                    border: '1px solid rgba(251, 113, 133, 0.3)',
                  }}
                >
                  v0.1.0
                </span>
              </div>

              <label
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: insideIframe ? 8 : 10,
                  fontSize: insideIframe ? 13.5 : 14.5,
                  color: '#a1a1aa',
                }}
              >
                Sample input
                <input
                  data-testid="sample-input"
                  aria-label="Sample text input"
                  type="text"
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  placeholder="Type something..."
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    backgroundColor: '#09090b',
                    color: '#f4f4f5',
                    border: '1px solid #3f3f46',
                    borderRadius: insideIframe ? 10 : 12,
                    padding: insideIframe ? '10px 14px' : '12px 16px',
                    fontSize: insideIframe ? 14.5 : 15.5,
                    outline: 'none',
                  }}
                />
              </label>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 10,
                  marginTop: 'auto',
                }}
              >
                <button
                  type="button"
                  data-testid="primary-button"
                  onClick={() => setClicks((c) => c + 1)}
                  style={{
                    backgroundColor: '#f4f4f5',
                    color: '#09090b',
                    border: 'none',
                    borderRadius: insideIframe ? 10 : 12,
                    padding: insideIframe ? '9px 16px' : '11px 20px',
                    fontSize: insideIframe ? 14 : 15,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Increment ({clicks})
                </button>
                <button
                  type="button"
                  data-testid="reset-button"
                  onClick={() => {
                    setClicks(0);
                    setLastCapture(null);
                  }}
                  style={{
                    backgroundColor: 'transparent',
                    color: '#d4d4d8',
                    border: '1px solid #3f3f46',
                    borderRadius: insideIframe ? 10 : 12,
                    padding: insideIframe ? '9px 15px' : '11px 18px',
                    fontSize: insideIframe ? 14 : 15,
                    cursor: 'pointer',
                  }}
                >
                  Reset
                </button>
              </div>
            </section>

            <section
              data-testid="capture-readout"
              style={{
                backgroundColor: '#111113',
                border: '1px solid #27272a',
                borderRadius: insideIframe ? 16 : 20,
                padding: insideIframe
                  ? 'clamp(16px, 2.2vw, 24px)'
                  : 'clamp(24px, 2.2vw, 34px)',
                minHeight: insideIframe ? undefined : 'clamp(260px, 30vh, 360px)',
                fontSize: insideIframe ? 13 : 14,
                lineHeight: 1.6,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                display: 'flex',
                flexDirection: 'column',
                boxSizing: 'border-box',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 6,
                  marginBottom: 12,
                  color: '#a1a1aa',
                }}
              >
                <span>Latest capture</span>
                <span>
                  {lastCapture
                    ? `${lastCapture.elementsUnderCircle.length} elements · ${lastCapture.strokeCount} stroke(s)`
                    : 'none yet'}
                </span>
              </div>

              {lastCapture ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div>
                    <span style={{ color: '#71717a' }}>note: </span>
                    <span>{lastCapture.note || '(empty)'}</span>
                  </div>
                  <div>
                    <span style={{ color: '#71717a' }}>bounds: </span>
                    <span>
                      {lastCapture.bounds
                        ? `x=${lastCapture.bounds.x} y=${lastCapture.bounds.y} w=${lastCapture.bounds.width} h=${lastCapture.bounds.height}`
                        : 'null'}
                    </span>
                  </div>
                  <div>
                    <span style={{ color: '#71717a' }}>elements: </span>
                    {lastCapture.elementsUnderCircle.length > 0 ? (
                      <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                        {lastCapture.elementsUnderCircle.map((el, idx) => (
                          <li key={`${el.tag}-${idx}`} style={{ color: '#d4d4d8' }}>
                            &lt;{el.tag}&gt;
                            {el.testId ? ` [data-testid="${el.testId}"]` : ''}
                            {el.text ? ` "${el.text}"` : ''}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span>[]</span>
                    )}
                  </div>
                  {lastCapture.captureError ? (
                    <div style={{ color: '#fb7185' }}>
                      captureError: {lastCapture.captureError}
                    </div>
                  ) : null}
                  {lastCapture.imageDataUrl ? (
                    <img
                      src={lastCapture.imageDataUrl}
                      alt="Latest captured screenshot"
                      style={{
                        width: '100%',
                        maxHeight: 260,
                        objectFit: 'contain',
                        borderRadius: 8,
                        border: '1px solid #27272a',
                        backgroundColor: '#09090b',
                      }}
                    />
                  ) : null}
                </div>
              ) : (
                <div style={{ color: '#71717a' }}>
                  Circle an element and submit a note to inspect the payload here.
                </div>
              )}
            </section>
          </div>

          {!insideIframe ? (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 16,
                paddingTop: 4,
                fontSize: 13.5,
                color: '#71717a',
              }}
            >
              <span>
                <kbd style={kbdStyle}>Shift</kbd> + drag to draw
              </span>
              <span>
                <kbd style={kbdStyle}>Enter</kbd> to save capture
              </span>
              <span>
                <kbd style={kbdStyle}>Esc</kbd> to cancel
              </span>
            </div>
          ) : null}
        </main>
      </div>

      <WebFeedbackOverlay
        enabled
        shortcutKey={isDev ? 'Alt' : 'Shift'}
        getAppState={() => ({
          surface: insideIframe ? 'phone-iframe' : 'full-page',
          clicks,
          inputValue,
        })}
        {...(!hasFeedbackReceiver
          ? { onCapture: (payload) => setLastCapture(payload) }
          : {})}
      />
    </WebDeviceFrame>

    {isDev && !insideIframe ? (
      <WebFeedbackOverlay
        enabled
        shortcutKey="Shift"
        zIndex={100010}
        bottomOffset={76}
        compositeIframes
        getAppState={() => ({
          surface: 'outer-shell',
          clicks,
          inputValue,
        })}
        {...(!hasFeedbackReceiver
          ? { onCapture: (payload) => setLastCapture(payload) }
          : {})}
      />
    ) : null}
    </>
  );
}

const kbdStyle: React.CSSProperties = {
  backgroundColor: '#18181b',
  border: '1px solid #3f3f46',
  borderRadius: 6,
  padding: '2px 7px',
  fontSize: 12.5,
  color: '#e4e4e7',
};
