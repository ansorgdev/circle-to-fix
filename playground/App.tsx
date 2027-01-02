import React, { useMemo, useState } from 'react';
import pkg from '../package.json';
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

  const pagePadX = insideIframe ? 'clamp(24px, 5vw, 32px)' : '2rem';
  const contentMaxWidth = insideIframe ? 880 : '78rem';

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
          backgroundColor: '#070709',
          backgroundImage: insideIframe
            ? undefined
            : 'radial-gradient(1100px 520px at 50% -80px, rgba(255, 45, 85, 0.11), transparent 70%), radial-gradient(rgba(255, 255, 255, 0.045) 1px, transparent 1px)',
          backgroundSize: insideIframe ? undefined : 'auto, 28px 28px',
          color: '#f4f4f5',
          fontFamily:
            'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
          display: 'flex',
          flexDirection: 'column',
          paddingBottom: insideIframe ? 'clamp(16px, 3vh, 28px)' : 64,
        }}
      >
        <nav
          data-testid="sticky-nav"
          style={{
            position: 'sticky',
            top: 0,
            zIndex: 40,
            width: '100%',
            boxSizing: 'border-box',
            marginBottom: insideIframe ? 'clamp(14px, 2.4vh, 24px)' : 0,
            backgroundColor: '#070709c7',
            backdropFilter: 'blur(12px)',
            borderBottom: '1px solid #ffffff12',
          }}
        >
          <div
            data-testid="sticky-nav-inner"
            style={{
              width: '100%',
              maxWidth: contentMaxWidth,
              boxSizing: 'border-box',
              margin: '0 auto',
              padding: insideIframe
                ? `14px ${pagePadX}`
                : '0.75rem 2rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.75rem',
            }}
          >
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.5rem',
                minHeight: '2rem',
              }}
            >
              <span
                aria-hidden="true"
                style={{
                  width: '0.625rem',
                  height: '0.625rem',
                  borderRadius: 999,
                  backgroundColor: '#ff2d55',
                  boxShadow:
                    '0 0 6px #ff2d55, 0 0 14px rgba(255, 45, 85, 0.85), 0 0 24px rgba(255, 45, 85, 0.45)',
                  flexShrink: 0,
                }}
              />
              <span
                style={{
                  fontFamily:
                    'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
                  fontWeight: 600,
                  fontSize: '0.875rem',
                  lineHeight: '1.25rem',
                  letterSpacing: '-0.025em',
                  color: '#fafafa',
                }}
              >
                circle-to-fix
              </span>
            </div>
            <span
              data-testid="status-badge"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                height: '1.875rem',
                boxSizing: 'border-box',
                fontSize: '0.78125rem',
                fontWeight: 600,
                lineHeight: 1,
                padding: '0 0.6875rem',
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
            paddingTop: insideIframe ? 0 : 'clamp(24px, 4vh, 44px)',
            paddingBottom: insideIframe ? 0 : 'clamp(16px, 2vh, 24px)',
            flex: insideIframe ? undefined : 1,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'flex-start',
            gap: insideIframe
              ? 'clamp(14px, 2.2vh, 22px)'
              : 'clamp(14px, 2vh, 22px)',
          }}
        >
          <style>{`
            [data-c2f-playground-elements="true"]::-webkit-scrollbar {
              width: 6px;
              height: 6px;
            }
            [data-c2f-playground-elements="true"]::-webkit-scrollbar-track {
              background: transparent;
            }
            [data-c2f-playground-elements="true"]::-webkit-scrollbar-thumb {
              background: rgba(255, 255, 255, 0.16);
              border-radius: 999px;
            }
          `}</style>
          <header
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: insideIframe ? 6 : 8,
            }}
          >
            <h1
              style={{
                margin: 0,
                paddingBottom: '0.06em',
                fontSize: insideIframe
                  ? 'clamp(22px, 2.8vw, 32px)'
                  : 'clamp(1.85rem, 3vw, 2.6rem)',
                fontWeight: 800,
                letterSpacing: '-0.03em',
                lineHeight: 1.12,
                backgroundImage:
                  'linear-gradient(180deg, #fafafa 35%, #a1a1aa 100%)',
                WebkitBackgroundClip: 'text',
                backgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
              }}
            >
              Interactive playground
            </h1>
            <p
              style={{
                margin: 0,
                fontSize: insideIframe
                  ? 'clamp(13.5px, 1.1vw, 15.5px)'
                  : 'clamp(14.5px, 1.1vw, 16.5px)',
                lineHeight: 1.5,
                color: '#a1a1aa',
              }}
            >
              Hold{' '}
              <kbd
                style={{
                  ...kbdStyle,
                  fontSize: insideIframe ? 12.5 : 13.5,
                  padding: insideIframe ? '2px 7px' : '2px 8px',
                }}
              >
                {isDev ? 'Alt' : 'Shift'}
              </kbd>{' '}
              and drag (or tap <strong>Circle</strong> on touchscreens) to circle any element below.
            </p>
          </header>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: insideIframe
                ? 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))'
                : 'repeat(auto-fit, minmax(min(100%, 420px), 1fr))',
              gap: insideIframe
                ? 'clamp(14px, 2vw, 20px)'
                : 'clamp(18px, 2vw, 28px)',
              alignItems: 'start',
            }}
          >
            <section
              data-testid="sample-card"
              aria-label="Sample UI card"
              style={{
                backgroundColor: '#141418',
                border: '1px solid rgba(255, 255, 255, 0.1)',
                borderRadius: insideIframe ? 16 : 20,
                padding: insideIframe
                  ? 'clamp(16px, 2.2vw, 24px)'
                  : 'clamp(20px, 2vw, 28px)',
                display: 'flex',
                flexDirection: 'column',
                gap: insideIframe
                  ? 'clamp(14px, 2vh, 18px)'
                  : 'clamp(16px, 2vh, 22px)',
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
                    letterSpacing: '-0.015em',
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
                  v{pkg.version}
                </span>
              </div>

              <label
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: insideIframe ? 8 : 8,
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
                    padding: insideIframe ? '10px 14px' : '11px 14px',
                    fontSize: insideIframe ? 14.5 : 15,
                    outline: 'none',
                  }}
                />
              </label>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: insideIframe ? 10 : 10,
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
                backgroundColor: '#0e0e12',
                border: '1px solid rgba(255, 255, 255, 0.1)',
                borderRadius: insideIframe ? 16 : 20,
                padding: insideIframe
                  ? 'clamp(16px, 2.2vw, 24px)'
                  : 'clamp(18px, 1.8vw, 24px)',
                minHeight: insideIframe ? undefined : 210,
                fontSize: insideIframe ? 13 : 13.5,
                lineHeight: 1.5,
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
                  marginBottom: insideIframe ? 10 : 10,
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
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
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
                      <ul
                        data-c2f-playground-elements="true"
                        style={{
                          margin: '2px 0 0',
                          paddingLeft: 18,
                          paddingRight: 6,
                          maxHeight: 108,
                          overflowY: 'auto',
                          scrollbarWidth: 'thin',
                          scrollbarColor: 'rgba(255, 255, 255, 0.16) transparent',
                        }}
                      >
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
                        maxHeight: 190,
                        objectFit: 'contain',
                        borderRadius: 8,
                        border: '1px solid #27272a',
                        backgroundColor: '#09090b',
                        marginTop: 2,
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
                gap: 18,
                paddingTop: 2,
                fontSize: 13.5,
                color: '#71717a',
              }}
            >
              <span>
                <kbd style={{ ...kbdStyle, fontSize: 12.5, padding: '2px 8px' }}>
                  {isDev ? 'Alt' : 'Shift'}
                </kbd>{' '}
                + drag to draw
              </span>
              {isDev && hasFeedbackReceiver ? (
                <span>
                  <kbd style={{ ...kbdStyle, fontSize: 12.5, padding: '2px 8px' }}>
                    Shift
                  </kbd>{' '}
                  + drag for dev feedback
                </span>
              ) : null}
              <span>
                <kbd style={{ ...kbdStyle, fontSize: 12.5, padding: '2px 8px' }}>
                  Enter
                </kbd>{' '}
                to save capture
              </span>
              <span>
                <kbd style={{ ...kbdStyle, fontSize: 12.5, padding: '2px 8px' }}>
                  Esc
                </kbd>{' '}
                to cancel
              </span>
            </div>
          ) : null}
        </main>
      </div>

      <WebFeedbackOverlay
        enabled
        shortcutKey={isDev ? 'Alt' : 'Shift'}
        touchTrigger={insideIframe ? 'always' : 'auto'}
        getAppState={() => ({
          surface: insideIframe ? 'phone-iframe' : 'full-page',
          clicks,
          inputValue,
        })}
        onCapture={(payload) => setLastCapture(payload)}
      />
    </WebDeviceFrame>

    {isDev && !insideIframe ? (
      <WebFeedbackOverlay
        enabled
        shortcutKey="Shift"
        touchTrigger="never"
        zIndex={100010}
        bottomOffset={
          typeof window !== 'undefined' && window.innerWidth < 640
            ? 0
            : typeof window !== 'undefined' &&
                (window.innerWidth >= 3000 || window.innerHeight >= 1350)
              ? 84
              : typeof window !== 'undefined' &&
                  (window.innerWidth >= 2200 || window.innerHeight >= 1150)
                ? 74
                : 66
        }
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
