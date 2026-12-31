import { useCallback, useMemo, useState } from 'react';
import {
  WebDeviceFrame,
  WebFeedbackOverlay,
  type FeedbackCapturePayload,
} from 'circle-to-fix';

interface DemoCaptureItem {
  id: string;
  createdAt: string;
  payload: FeedbackCapturePayload;
}

export function App() {
  const [billing, setBilling] = useState<'monthly' | 'yearly'>('yearly');
  const [theme, setTheme] = useState<'dark' | 'slate'>('dark');
  const [captures, setCaptures] = useState<DemoCaptureItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const handleCapture = useCallback((payload: FeedbackCapturePayload) => {
    setCaptures((prev) => {
      const id = String(prev.length + 1).padStart(3, '0');
      const item: DemoCaptureItem = {
        id,
        createdAt: new Date().toISOString(),
        payload,
      };
      setSelectedId(id);
      return [item, ...prev];
    });
  }, []);

  const activeCapture = useMemo(
    () => captures.find((c) => c.id === selectedId) ?? captures[0] ?? null,
    [captures, selectedId]
  );

  const formattedJson = useMemo(() => {
    if (!activeCapture) return '';
    const { imageDataUrl: _omitted, ...rest } = activeCapture.payload;
    return JSON.stringify(
      {
        id: activeCapture.id,
        createdAt: activeCapture.createdAt,
        imageFile: activeCapture.payload.imageDataUrl
          ? `.feedback/${activeCapture.id}-annotated.png`
          : null,
        ...rest,
      },
      null,
      2
    );
  }, [activeCapture]);

  const copyJson = async () => {
    if (!formattedJson) return;
    try {
      await navigator.clipboard.writeText(formattedJson);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <WebDeviceFrame enabled>
      <div className="page">
        <header className="header">
          <div>
            <div className="brand">
              <span className="brand-dot" />
              <h1>Circle to Fix</h1>
            </div>
            <p className="brand-sub">
              Hold Shift, circle any UI bug, type a note, and hand your AI coding agent an
              annotated PNG + DOM metadata.
            </p>
          </div>
          <div className="hint-banner">
            <span>
              Hold <kbd>Shift</kbd> + drag to circle something → type a note → press{' '}
              <kbd>Enter</kbd>
            </span>
          </div>
        </header>

        <main className="grid">
          {/* Left: Sample app with intentional UI flaws to circle */}
          <section className="panel">
            <div className="panel-head">
              <h2 className="panel-title">Sample App (Try Circling a Bug)</h2>
              <span style={{ fontSize: 11, color: '#a1a1aa' }}>
                Bottom-left pill switches device frames
              </span>
            </div>

            <div className="panel-body">
              <div className="controls">
                <button
                  type="button"
                  className={`chip ${billing === 'monthly' ? 'active' : ''}`}
                  onClick={() => setBilling('monthly')}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  className={`chip ${billing === 'yearly' ? 'active' : ''}`}
                  onClick={() => setBilling('yearly')}
                >
                  Yearly
                </button>
                <button
                  type="button"
                  className={`chip ${theme === 'dark' ? 'active' : ''}`}
                  onClick={() => setTheme('dark')}
                >
                  Theme: Dark
                </button>
                <button
                  type="button"
                  className={`chip ${theme === 'slate' ? 'active' : ''}`}
                  onClick={() => setTheme('slate')}
                >
                  Theme: Slate
                </button>
              </div>

              <div className={`mock-app ${theme}`}>
                <div className="mock-topbar">
                  <span className="mock-brand">Acme Cloud</span>
                  <span
                    className="sync-pill"
                    data-testid="sync-status"
                    aria-label="Sync status indicator"
                  >
                    Syncing workspace settings...
                  </span>
                </div>

                <div className="pricing-card" data-testid="pricing-card">
                  <span
                    className="promo-badge"
                    data-testid="promo-badge"
                    aria-label="Save 40 percent badge"
                  >
                    SAVE 40%
                  </span>
                  <h3 className="plan-name">Pro Plan</h3>
                  <div className="plan-price" data-testid="plan-price">
                    {billing === 'yearly' ? '$19' : '$32'}{' '}
                    <span>/ month{billing === 'yearly' ? ' (billed yearly)' : ''}</span>
                  </div>
                  <ul className="feature-list">
                    <li>Unlimited team workspaces</li>
                    <li>Priority CI runners &amp; preview links</li>
                    <li>90-day audit history</li>
                  </ul>
                  <button
                    type="button"
                    className="upgrade-cta"
                    data-testid="upgrade-cta"
                    aria-label="Upgrade to Pro plan"
                  >
                    Upgrade to Pro
                  </button>
                </div>
              </div>

              <div className="bug-ideas">
                <strong>3 intentional bugs to try circling:</strong>
                <div>1. The yellow “SAVE 40%” badge overlaps the “Pro Plan” heading.</div>
                <div>2. The “Upgrade to Pro” button has low contrast and odd left margin.</div>
                <div>3. The green “Syncing workspace…” pill truncates too early.</div>
              </div>
            </div>
          </section>

          {/* Right: Live AI agent payload preview */}
          <section className="panel">
            <div className="panel-head">
              <h2 className="panel-title">What Your AI Agent Sees (.feedback/latest.json)</h2>
              {activeCapture && (
                <div className="action-row">
                  {activeCapture.payload.imageDataUrl && (
                    <a
                      className="btn-small"
                      href={activeCapture.payload.imageDataUrl}
                      download={`circle-to-fix-${activeCapture.id}.png`}
                    >
                      Download PNG
                    </a>
                  )}
                  <button type="button" className="btn-small" onClick={() => void copyJson()}>
                    {copied ? 'Copied!' : 'Copy JSON'}
                  </button>
                </div>
              )}
            </div>

            <div className="panel-body">
              {!activeCapture ? (
                <div className="empty-state">
                  <div className="empty-circle">◎</div>
                  <div>
                    No captures yet. Hold <kbd>Shift</kbd> and draw a red circle around one of
                    the bugs on the left, type a short note, and hit <kbd>Enter</kbd>.
                  </div>
                </div>
              ) : (
                <>
                  {captures.length > 1 && (
                    <div className="history-row">
                      {captures.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className={`chip ${item.id === activeCapture.id ? 'active' : ''}`}
                          onClick={() => setSelectedId(item.id)}
                        >
                          #{item.id}
                          {item.payload.note ? ` · ${item.payload.note.slice(0, 18)}` : ''}
                        </button>
                      ))}
                    </div>
                  )}

                  {activeCapture.payload.imageDataUrl && (
                    <div className="preview-img-wrap">
                      <img
                        src={activeCapture.payload.imageDataUrl}
                        alt={`Annotated capture #${activeCapture.id}`}
                      />
                    </div>
                  )}

                  <pre className="json-box">{formattedJson}</pre>
                </>
              )}
            </div>
          </section>
        </main>
      </div>

      <WebFeedbackOverlay
        enabled
        onCapture={handleCapture}
        getAppState={() => ({
          billing,
          theme,
          captureCount: captures.length,
        })}
      />
    </WebDeviceFrame>
  );
}
