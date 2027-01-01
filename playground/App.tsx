import React, { useState } from 'react';
import {
  WebDeviceFrame,
  WebFeedbackOverlay,
  type FeedbackCapturePayload,
} from '../src/index.web.ts';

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
          minHeight: '100vh',
          boxSizing: 'border-box',
          backgroundColor: '#09090b',
          color: '#f4f4f5',
          fontFamily:
            'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
          padding: '32px 20px 104px',
        }}
      >
        <main
          style={{
            maxWidth: 560,
            margin: '0 auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 20,
          }}
        >
          <header
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <div>
              <h1 style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>
                circle-to-fix playground
              </h1>
              <p style={{ margin: '4px 0 0', fontSize: 13, color: '#a1a1aa' }}>
                Hold <kbd style={kbdStyle}>Shift</kbd> and drag to circle any
                element below.
              </p>
            </div>
            <span
              data-testid="status-badge"
              style={{
                fontSize: 12,
                fontWeight: 600,
                padding: '4px 10px',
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
              borderRadius: 12,
              padding: 18,
              display: 'flex',
              flexDirection: 'column',
              gap: 14,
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
              <strong style={{ fontSize: 14 }}>Sample Card</strong>
              <span
                data-testid="beta-badge"
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  padding: '2px 8px',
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
                gap: 6,
                fontSize: 12,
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
                  borderRadius: 8,
                  padding: '8px 10px',
                  fontSize: 13,
                  outline: 'none',
                }}
              />
            </label>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <button
                type="button"
                data-testid="primary-button"
                onClick={() => setClicks((c) => c + 1)}
                style={{
                  backgroundColor: '#f4f4f5',
                  color: '#09090b',
                  border: 'none',
                  borderRadius: 8,
                  padding: '8px 14px',
                  fontSize: 13,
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
                  borderRadius: 8,
                  padding: '8px 12px',
                  fontSize: 13,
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
              borderRadius: 12,
              padding: 14,
              fontSize: 12,
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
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
                      maxHeight: 220,
                      objectFit: 'contain',
                      borderRadius: 6,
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
  borderRadius: 4,
  padding: '1px 5px',
  fontSize: 11,
  color: '#e4e4e7',
};
