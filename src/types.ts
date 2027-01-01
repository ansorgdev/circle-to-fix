export type FeedbackShortcutKey = 'Shift' | 'Alt';

export interface FeedbackBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FeedbackElementSummary {
  tag: string;
  role: string | null;
  ariaLabel: string | null;
  testId: string | null;
  text: string | null;
  rect: FeedbackBounds;
}

export interface FeedbackViewport {
  width: number;
  height: number;
  devicePixelRatio: number;
}

export interface FeedbackRecord {
  id: string;
  createdAt: string;
  note: string;
  imageFile: string | null;
  metaFile: string;
  bounds: FeedbackBounds | null;
  strokeCount: number;
  elementsUnderCircle: FeedbackElementSummary[];
  viewport: FeedbackViewport | null;
  url: string | null;
  appState: Record<string, unknown> | null;
  captureError?: string | null;
}

export interface FeedbackCapturePayload {
  imageDataUrl: string | null;
  captureError: string | null;
  note: string;
  bounds: FeedbackBounds | null;
  strokeCount: number;
  elementsUnderCircle: FeedbackElementSummary[];
  viewport: FeedbackViewport;
  url: string;
  appState: Record<string, unknown> | null;
}

export interface WebFeedbackOverlayProps {
  /** Local feedback receiver endpoint. Defaults to `http://127.0.0.1:4545/feedback`. */
  endpoint?: string;
  /** Modifier key held while drawing circles. Defaults to `'Shift'`. */
  shortcutKey?: FeedbackShortcutKey;
  /** Optional callback returning app-specific state to attach to each feedback JSON record. */
  getAppState?: () => Record<string, unknown>;
  /**
   * Optional custom capture handler. When provided, called instead of POSTing to `endpoint`.
   * Useful for serverless demos or forwarding captures to custom tools (Slack, Linear, etc.).
   */
  onCapture?: (payload: FeedbackCapturePayload) => void | Promise<void>;
  /**
   * Copy the agent prompt to the clipboard after saving to `endpoint`.
   * Defaults to `true` (safe no-op if the Clipboard API is unavailable or blocked).
   * Ignored when `onCapture` is provided.
   */
  copyPromptOnSave?: boolean;
  /** Override whether the overlay is active. Defaults to development mode only. */
  enabled?: boolean;
}

export interface WebDeviceFrameProps {
  children: React.ReactNode;
  /** Override whether the device frame shell is active. Defaults to development mode only. */
  enabled?: boolean;
  /** localStorage key used to persist selected preset & orientation. */
  storageKey?: string;
}

export const DEVICE_FRAME_SHORTCUT_MESSAGE_TYPE = 'circle-to-fix:shortcut';

export function isDevEnvironment(): boolean {
  const g = globalThis as {
    __DEV__?: unknown;
    process?: { env?: { NODE_ENV?: string } };
  };
  if (typeof g.__DEV__ !== 'undefined') {
    return Boolean(g.__DEV__);
  }
  if (g.process?.env?.NODE_ENV) {
    return g.process.env.NODE_ENV !== 'production';
  }
  return true;
}
