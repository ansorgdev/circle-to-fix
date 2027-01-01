export type FeedbackShortcutKey = 'Shift' | 'Alt';

export interface FeedbackBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FeedbackComponentInfo {
  name: string;
  source?: string;
}

export interface FeedbackElementSummary {
  tag: string;
  role: string | null;
  ariaLabel: string | null;
  testId: string | null;
  text: string | null;
  rect: FeedbackBounds;
  selector?: string;
  classes?: string[];
  component?: FeedbackComponentInfo;
  styles?: Record<string, string>;
}

export interface FeedbackGapSummary {
  between: [string, string];
  axis: 'x' | 'y';
  px: number;
}

export interface FeedbackDesignContext {
  page?: Record<string, string>;
  cssVars?: Record<string, string>;
  nearbyGaps?: FeedbackGapSummary[];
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
  designContext?: FeedbackDesignContext | null;
  previousCapture?: {
    id: string;
    createdAt: string | null;
    note: string;
    gitHead?: string | null;
  };
  gitHead?: string | null;
  gitChanges?: string[];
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
  designContext?: FeedbackDesignContext | null;
  viewport: FeedbackViewport;
  url: string;
  appState: Record<string, unknown> | null;
}

export interface WebFeedbackOverlayProps {
  /**
   * Local feedback receiver endpoint. Defaults to the injected env var
   * (`VITE_/NEXT_PUBLIC_/EXPO_PUBLIC_/REACT_APP_CIRCLE_TO_FIX_ENDPOINT`) or
   * `http://127.0.0.1:4545/feedback`.
   */
  endpoint?: string;
  /** Optional session token sent via `X-Feedback-Token` header (printed by `npx circle-to-fix` on startup). */
  token?: string;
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
  /** Optional z-index override for the overlay container. Defaults to `99999`. */
  zIndex?: number;
  /** Optional bottom offset (px) for the floating note dock and toast. */
  bottomOffset?: number;
  /**
   * When `true`, captures visible same-origin iframes in their own viewport and
   * composites them (with rounded-corner clipping) into the outer screenshot
   * underneath the red annotation strokes. Defaults to `false`.
   */
  compositeIframes?: boolean;
}

export type DeviceFrameSwitcherVisibility = 'auto' | 'always';

export interface WebDeviceFrameProps {
  children: React.ReactNode;
  /** Override whether the device frame shell is active. Defaults to development mode only. */
  enabled?: boolean;
  /** localStorage key used to persist selected preset & orientation. */
  storageKey?: string;
  /**
   * Controls visibility of the floating bottom-center viewport switcher bar in
   * `Full` mode.
   * - `'auto'` (default): always visible in Phone/Tablet presets and near the
   *   top of `Full` mode (preserving default behavior on short apps); tucks
   *   away when scrolling down a long page so it never covers content while
   *   reading, and re-shows on return to top, bottom-center pointer proximity,
   *   keyboard focus, or switcher interaction.
   * - `'always'`: keeps the floating switcher bar visible at all scroll positions.
   */
  switcherVisibility?: DeviceFrameSwitcherVisibility;
  /**
   * Dev-only opt-in allowing an outer `<WebFeedbackOverlay />` to inspect and
   * capture the device frame chrome outside the framed iframe. Ignored outside
   * development environments. Defaults to `false`.
   */
  allowOuterFeedback?: boolean;
  /**
   * Shortcut key forwarded into the framed iframe when `allowOuterFeedback` is
   * enabled (the complementary modifier key is forwarded up to the outer window).
   * Defaults to `'Alt'` when `allowOuterFeedback` is enabled.
   */
  iframeShortcutKey?: FeedbackShortcutKey;
}

export const DEVICE_FRAME_SHORTCUT_MESSAGE_TYPE = 'circle-to-fix:shortcut';
export const DEVICE_FRAME_CLEAR_MESSAGE_TYPE = 'circle-to-fix:clear';
export const DEVICE_FRAME_RADIUS_MESSAGE_TYPE = 'circle-to-fix:frame-radius';

declare global {
  interface ImportMeta {
    readonly env?: {
      readonly PROD?: boolean;
      readonly DEV?: boolean;
      readonly MODE?: string;
      readonly VITE_CIRCLE_TO_FIX_TOKEN?: string;
      readonly VITE_CIRCLE_TO_FIX_ENDPOINT?: string;
      readonly [key: string]: unknown;
    };
  }
}

declare const __DEV__: boolean | undefined;
declare const process:
  | { env?: Record<string, string | undefined> }
  | undefined;

export function isDevEnvironment(): boolean {
  // React Native / Expo (__DEV__)
  if (typeof __DEV__ !== 'undefined') {
    return Boolean(__DEV__);
  }
  // Vite / Astro / ESM bundlers (literal import.meta.env checks for static replacement)
  try {
    if (
      typeof import.meta !== 'undefined' &&
      typeof import.meta.env !== 'undefined'
    ) {
      if (typeof import.meta.env.PROD === 'boolean') {
        return !import.meta.env.PROD;
      }
      if (typeof import.meta.env.DEV === 'boolean') {
        return import.meta.env.DEV;
      }
      if (typeof import.meta.env.MODE === 'string') {
        return import.meta.env.MODE !== 'production';
      }
    }
  } catch {
    // ignore
  }
  // Next.js / CRA / Node / Webpack (literal process.env.NODE_ENV for static replacement)
  try {
    if (
      typeof process !== 'undefined' &&
      typeof process.env !== 'undefined' &&
      typeof process.env.NODE_ENV === 'string'
    ) {
      return process.env.NODE_ENV !== 'production';
    }
  } catch {
    // ignore
  }
  // Fail closed: never render the dev overlay when dev mode cannot be confirmed
  return false;
}
