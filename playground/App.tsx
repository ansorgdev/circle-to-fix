import React, { useState } from 'react';
import {
  WebDeviceFrame,
  WebFeedbackOverlay,
  type FeedbackCapturePayload,
} from '../src/index.web';

export function App() {
  const [clicks, setClicks] = useState(0);
  const [inputValue, setInputValue] = useState('Fix padding on primary action');
  const [lastCapture, setLastCapture] = useState<FeedbackCapturePayload | null>(
    null
  );

  return (
    <WebDeviceFrame enabled>
      <div
        style={{
          minHeight: '180vh',
          boxSizing: 'border-box',
          backgroundColor: '#09090b',
          color: '#f4f4f5',
          fontFamily:
            'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
          display: 'flex',
          flexDirection: 'column',
          padding:
            '0 clamp(16px, 4vw, 32px) clamp(104px, 12vh, 132px)',
        }}
      >
        <nav
          data-testid="sticky-nav"
          style={{
            position: 'sticky',
            top: 0,
            zIndex: 10,
            margin: '0 calc(clamp(16px, 4vw, 32px) * -1) 24px',
            padding: '14px clamp(16px, 4vw, 32px)',
            backgroundColor: 'rgba(9, 9, 11, 0.9)',
            backdropFilter: 'blur(10px)',
            borderBottom: '1px solid #27272a',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <span style={{ fontWeight: 700, fontSize: 14 }}>circle-to-fix</span>
          <span style={{ fontSize: 12.5, color: '#a1a1aa' }}>
            Sticky header (scroll down &amp; circle to verify)
          </span>
        </nav>

        <main
          style={{
            width: '100%',
            maxWidth: 680,
            margin: '0 auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 'clamp(16px, 2.4vw, 24px)',
          }}
        >
          <header
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 12,
            }}
          >
            <div>
              <h1
                style={{
                  margin: 0,
                  fontSize: 'clamp(22px, 2.4vw, 28px)',
                  fontWeight: 650,
                  letterSpacing: '-0.02em',
                  lineHeight: 1.2,
                }}
              >
                circle-to-fix playground
              </h1>
              <p
                style={{
                  margin: '6px 0 0',
                  fontSize: 'clamp(14px, 1.3vw, 15.5px)',
                  lineHeight: 1.5,
                  color: '#a1a1aa',
                }}
              >
                Hold <kbd style={kbdStyle}>Shift</kbd> and drag to circle any
                element below.
              </p>
            </div>
            <span
              data-testid="status-badge"
              style={{
                fontSize: 12.5,
                fontWeight: 600,
                padding: '5px 12px',
                borderRadius: 999,
                backgroundColor: 'rgba(16, 185, 129, 0.14)',
                color: '#34d399',
                border: '1px solid rgba(52, 211, 153, 0.3)',
                whiteSpace: 'nowrap',
              }}
            >
              HMR Ready
            </span>
          </header>

          <section
            data-testid="sample-card"
            aria-label="Sample UI card"
            style={{
              backgroundColor: '#18181b',
              border: '1px solid #27272a',
              borderRadius: 16,
              padding: 'clamp(18px, 2.6vw, 26px)',
              display: 'flex',
              flexDirection: 'column',
              gap: 18,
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
              <strong style={{ fontSize: 'clamp(16px, 1.5vw, 18px)' }}>
                Sample Card
              </strong>
              <span
                data-testid="beta-badge"
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  padding: '3px 10px',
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
                gap: 8,
                fontSize: 13.5,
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
                  backgroundColor: '#09090b',
                  color: '#f4f4f5',
                  border: '1px solid #3f3f46',
                  borderRadius: 10,
                  padding: '11px 14px',
                  fontSize: 15,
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
                  borderRadius: 10,
                  padding: '10px 18px',
                  fontSize: 14.5,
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
                  borderRadius: 10,
                  padding: '10px 16px',
                  fontSize: 14.5,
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
              borderRadius: 14,
              padding: 'clamp(16px, 2vw, 20px)',
              fontSize: 13,
              lineHeight: 1.55,
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 6,
                marginBottom: 8,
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
        </main>
      </div>

      <WebFeedbackOverlay
        enabled
        getAppState={() => ({ clicks, inputValue })}
        onCapture={(payload) => setLastCapture(payload)}
      />
    </WebDeviceFrame>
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
