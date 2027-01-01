import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type PointerEvent,
} from 'react';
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

type InspectorTab = 'preview' | 'json' | 'prompt';

export function App() {
  const [billing, setBilling] = useState<'monthly' | 'yearly'>('yearly');
  const [theme, setTheme] = useState<'dark' | 'slate'>('dark');
  const [captures, setCaptures] = useState<DemoCaptureItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<InspectorTab>('preview');
  const [copiedJson, setCopiedJson] = useState(false);
  const [copiedInstall, setCopiedInstall] = useState(false);

  useEffect(() => {
    const targets = Array.from(document.querySelectorAll<HTMLElement>('.scroll-reveal'));
    if (targets.length === 0) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion || typeof IntersectionObserver === 'undefined') {
      targets.forEach((el) => el.classList.add('is-visible'));
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.05 }
    );

    for (const el of targets) {
      const rect = el.getBoundingClientRect();
      if (rect.top < window.innerHeight) {
        el.classList.add('is-visible');
      } else {
        observer.observe(el);
      }
    }

    return () => observer.disconnect();
  }, []);

  const handleSpotlightMove = useCallback((e: PointerEvent<HTMLElement>) => {
    if (
      typeof window === 'undefined' ||
      !window.matchMedia('(hover: hover)').matches ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
  }, []);

  const handleCapture = useCallback(async (payload: FeedbackCapturePayload) => {
    setCaptures((prev) => {
      const id = String(prev.length + 1).padStart(3, '0');
      const item: DemoCaptureItem = {
        id,
        createdAt: new Date().toISOString(),
        payload,
      };
      setSelectedId(id);
      setActiveTab('preview');
      return [item, ...prev];
    });

    // When running locally in dev mode, also forward captures to the local
    // .feedback/ receiver so we can dogfood Circle to Fix on its own demo site!
    if (import.meta.env.DEV) {
      const feedbackPort = import.meta.env.VITE_FEEDBACK_PORT ?? '4546';
      try {
        await fetch(`http://127.0.0.1:${feedbackPort}/feedback`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      } catch {
        // Local feedback server not running — ignore in demo inspector
      }
    }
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

  const copyText = async (text: string, onDone: (v: boolean) => void) => {
    try {
      await navigator.clipboard.writeText(text);
      onDone(true);
      setTimeout(() => onDone(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <WebDeviceFrame enabled>
      <div className="shell">
        <header className="site-header">
          <div className="site-header-inner">
            <div className="brand">
              <span className="brand-dot" aria-hidden="true" />
              <span>Circle to Fix</span>
              <span className="nav-badge">MIT · React &amp; Expo Web</span>
            </div>
            <nav className="nav-links" aria-label="Primary">
              <a
                className="nav-link-ghost"
                href="https://ansorg.dev"
                target="_blank"
                rel="noreferrer"
              >
                ansorg.dev
              </a>
              <a
                className="nav-link btn-tactile btn-shimmer"
                href="https://github.com/ansorgdev/circle-to-fix"
                target="_blank"
                rel="noreferrer"
              >
                GitHub ↗
              </a>
            </nav>
          </div>
        </header>

        <main className="site-main">
          <section className="hero">
            <div className="hero-eyebrow">
              Visual feedback for T3 Code, Claude Code &amp; Cursor
            </div>
            <h1>Circle any UI bug. Let your AI agent fix it.</h1>
            <p>
              Hold Shift, draw a circle around what looks off, type a one-line note, and
              save an annotated PNG + DOM metadata straight to <code>.feedback/</code>.
            </p>
            <div className="hero-actions">
              <button
                type="button"
                className="install-pill btn-tactile btn-shimmer"
                onClick={() =>
                  void copyText('npm install -D circle-to-fix', setCopiedInstall)
                }
              >
                <span className="prefix">$</span>
                <span>npm install -D circle-to-fix</span>
                <span className="copy-tag">{copiedInstall ? 'Copied!' : 'Copy'}</span>
              </button>
              <div className="try-pill">
                Hold <kbd>Shift</kbd> + drag anywhere below to try it live
              </div>
            </div>
          </section>

          <section className="playground-grid" aria-label="Interactive playground">
            {/* Left: Sample app with intentional UI flaws */}
            <section className="panel" onPointerMove={handleSpotlightMove}>
              <div className="panel-head">
                <div className="panel-title-wrap">
                  <div className="window-dots" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </div>
                  <h2 className="panel-title">Sample App · Try Circling a Bug</h2>
                </div>
                <span style={{ fontSize: 11, color: '#71717a' }}>
                  Device frame switcher ↓
                </span>
              </div>

              <div className="panel-body">
                <div className="controls">
                  <div className="chip-group">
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
                  </div>
                  <div className="chip-group">
                    <button
                      type="button"
                      className={`chip ${theme === 'dark' ? 'active' : ''}`}
                      onClick={() => setTheme('dark')}
                    >
                      Dark
                    </button>
                    <button
                      type="button"
                      className={`chip ${theme === 'slate' ? 'active' : ''}`}
                      onClick={() => setTheme('slate')}
                    >
                      Slate
                    </button>
                  </div>
                </div>

                <div className={`mock-app ${theme}`}>
                  <div className="mock-topbar">
                    <span className="mock-brand">
                      <span className="mock-logo" />
                      Acme Cloud
                    </span>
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
                  <div className="bug-ideas-box">
                    <strong>3 intentional bugs to try circling:</strong>
                    <div>1. Yellow “SAVE 40%” badge overlaps the “Pro Plan” title.</div>
                    <div>2. “Upgrade to Pro” button has low contrast and odd margin.</div>
                    <div>3. Green “Syncing workspace…” pill truncates too early.</div>
                  </div>
                </div>
              </div>
            </section>

            {/* Right: Live AI agent inspector */}
            <section className="panel" onPointerMove={handleSpotlightMove}>
              <div className="panel-head">
                <h2 className="panel-title">What Your AI Agent Sees</h2>
                {activeCapture ? (
                  <div className="inspector-tabs">
                    <button
                      type="button"
                      className={`tab-btn ${activeTab === 'preview' ? 'active' : ''}`}
                      onClick={() => setActiveTab('preview')}
                    >
                      PNG + JSON
                    </button>
                    <button
                      type="button"
                      className={`tab-btn ${activeTab === 'json' ? 'active' : ''}`}
                      onClick={() => setActiveTab('json')}
                    >
                      latest.json
                    </button>
                    <button
                      type="button"
                      className={`tab-btn ${activeTab === 'prompt' ? 'active' : ''}`}
                      onClick={() => setActiveTab('prompt')}
                    >
                      Agent Prompt
                    </button>
                  </div>
                ) : (
                  <span style={{ fontSize: 11, color: '#71717a' }}>
                    .feedback/latest.json
                  </span>
                )}
              </div>

              <div className="panel-body">
                {!activeCapture ? (
                  <div className="empty-state">
                    <div className="empty-circle">◎</div>
                    <div>
                      Circle any element on the left to inspect the exact annotated PNG
                      and DOM metadata your coding agent receives.
                    </div>
                    <div className="empty-steps">
                      <div className="empty-step">
                        <span className="step-num">1</span>
                        <span>
                          Hold <kbd>Shift</kbd> and drag to circle a UI bug
                        </span>
                      </div>
                      <div className="empty-step">
                        <span className="step-num">2</span>
                        <span>
                          Type what should change and press <kbd>Enter</kbd>
                        </span>
                      </div>
                      <div className="empty-step">
                        <span className="step-num">3</span>
                        <span>See the annotated screenshot + DOM selectors here</span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="controls" style={{ marginBottom: 12 }}>
                      <div className="chip-group">
                        {captures.map((item) => (
                          <button
                            key={item.id}
                            type="button"
                            className={`chip ${item.id === activeCapture.id ? 'active' : ''}`}
                            onClick={() => setSelectedId(item.id)}
                          >
                            #{item.id}
                            {item.payload.note
                              ? ` · ${item.payload.note.slice(0, 16)}`
                              : ''}
                          </button>
                        ))}
                      </div>
                      <div className="action-row">
                        {activeCapture.payload.imageDataUrl && (
                          <a
                            className="btn-small btn-tactile"
                            href={activeCapture.payload.imageDataUrl}
                            download={`circle-to-fix-${activeCapture.id}.png`}
                          >
                            Download PNG
                          </a>
                        )}
                        <button
                          type="button"
                          className="btn-small btn-tactile"
                          onClick={() => void copyText(formattedJson, setCopiedJson)}
                        >
                          {copiedJson ? 'Copied!' : 'Copy JSON'}
                        </button>
                      </div>
                    </div>

                    {activeTab === 'preview' && (
                      <>
                        {activeCapture.payload.imageDataUrl && (
                          <div className="preview-img-wrap">
                            <img
                              src={activeCapture.payload.imageDataUrl}
                              alt={`Annotated capture #${activeCapture.id}`}
                            />
                          </div>
                        )}
                        <pre className="json-box" style={{ maxHeight: 200 }}>
                          {formattedJson}
                        </pre>
                      </>
                    )}

                    {activeTab === 'json' && (
                      <pre className="json-box" style={{ maxHeight: 420 }}>
                        {formattedJson}
                      </pre>
                    )}

                    {activeTab === 'prompt' && (
                      <div className="prompt-box">
                        <p style={{ marginTop: 0 }}>
                          Paste this into <strong>T3 Code</strong>,{' '}
                          <strong>Claude Code</strong>, or <strong>Cursor</strong>:
                        </p>
                        <pre className="step-code" style={{ whiteSpace: 'pre-wrap' }}>
                          {`Read .feedback/latest.json and inspect its annotated PNG screenshot, then fix the circled issue${
                            activeCapture.payload.note
                              ? `: "${activeCapture.payload.note}"`
                              : '.'
                          }`}
                        </pre>
                        <p style={{ marginBottom: 0, marginTop: 14, color: '#8e8e9a' }}>
                          Detected{' '}
                          <code>{activeCapture.payload.elementsUnderCircle.length}</code>{' '}
                          DOM element(s) under your circle with{' '}
                          <code>data-testid</code>, <code>aria-label</code>, and exact
                          bounding boxes.
                        </p>
                      </div>
                    )}
                  </>
                )}
              </div>
            </section>
          </section>

          <section className="steps-section scroll-reveal" aria-label="How it works">
            <div className="step-card" onPointerMove={handleSpotlightMove}>
              <div className="step-card-num">Step 01</div>
              <h3>Install the dev dependency</h3>
              <p>
                Zero-overhead no-op stubs on React Native iOS/Android via conditional
                package exports.
              </p>
              <pre className="step-code">npm install -D circle-to-fix</pre>
            </div>
            <div className="step-card" onPointerMove={handleSpotlightMove}>
              <div className="step-card-num">Step 02</div>
              <h3>Drop into your app root</h3>
              <p>
                Dev-only by default. Pass <code>getAppState</code> to attach route, theme,
                or feature flags.
              </p>
              <pre className="step-code">{`<WebFeedbackOverlay />`}</pre>
            </div>
            <div className="step-card" onPointerMove={handleSpotlightMove}>
              <div className="step-card-num">Step 03</div>
              <h3>Run the local receiver</h3>
              <p>
                Saves numbered PNG + JSON pairs into <code>.feedback/</code> for any AI
                coding agent to read.
              </p>
              <pre className="step-code">npx circle-to-fix</pre>
            </div>
          </section>
        </main>

        <footer className="site-footer">
          <div className="site-footer-inner">
            <span>
              Part of{' '}
              <a href="https://ansorg.dev" target="_blank" rel="noreferrer">
                ansorg.dev
              </a>{' '}
              · MIT License
            </span>
            <div className="footer-links">
              <a href="https://ansorg.dev" target="_blank" rel="noreferrer">
                Hub
              </a>
              <a href="https://speedometer.ansorg.dev" target="_blank" rel="noreferrer">
                Speedometer
              </a>
              <a
                href="https://github.com/ansorgdev/circle-to-fix"
                target="_blank"
                rel="noreferrer"
              >
                GitHub
              </a>
              <a href="https://x.com/ansorgdev" target="_blank" rel="noreferrer">
                @ansorgdev
              </a>
            </div>
          </div>
        </footer>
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
