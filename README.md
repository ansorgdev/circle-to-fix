# Circle to Fix

[![npm version](https://img.shields.io/npm/v/circle-to-fix)](https://www.npmjs.com/package/circle-to-fix)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Live Demo](https://img.shields.io/badge/demo-ansorg.dev%2Fcircle--to--fix-FF2D55)](https://ansorg.dev/circle-to-fix)

Hold **Shift** (or **Alt**), circle anything in your running web app, type a short note, and hit **Enter**. **Circle to Fix** captures an annotated PNG screenshot plus the DOM elements under your circle, saves them locally to `.feedback/`, and hands them directly to your AI coding agent (**T3 Code**, Claude Code, Cursor, etc.) so it can see *exactly* what to fix.

**[Try the live interactive demo → ansorg.dev/circle-to-fix](https://ansorg.dev/circle-to-fix)**

![Circle to Fix demo — hold Shift, circle a UI bug, type a note, press Enter, and the annotated screenshot plus component source land in your agent's payload](https://raw.githubusercontent.com/ansorgdev/circle-to-fix/main/demo.gif)

Works out of the box with **plain React** (Vite, Next.js, etc.), **Expo / React Native Web**, and **React Native / Expo dev builds** on iOS & Android (dev-only; renders nothing in production).

### What's included

- **`WebFeedbackOverlay`** — Dev-only Shift-to-circle freehand SVG overlay that renders an annotated PNG via `modern-screenshot`, samples DOM elements under your circle (React component name & source file:line, CSS selector, computed styles, nearby spacing gaps, `:root` CSS variables, `role`, `aria-label`, `data-testid`, text, bounding rects), POSTs to the local receiver, and copies a ready-to-paste agent prompt to your clipboard.
- **`WebDeviceFrame`** — Optional desktop phone/tablet device frame (Full, Phone, Tablet) with portrait/landscape rotation and automatic shortcut forwarding into the framed iframe.
- **`circle-to-fix` CLI (`scripts/feedback-server.mjs`)** — Zero-dependency Node HTTP server (auto-selects a free port starting from `127.0.0.1:4545`) that writes numbered PNG + JSON pairs, `latest.json`, and `index.json` into `.feedback/`, forwards captures directly to a **T3 Code** thread via `--t3-thread`, or triggers any custom script via `--on-capture`.
- **`circle-to-fix-dev` CLI (`scripts/dev-web-feedback.mjs`)** — Optional launcher that runs the feedback receiver alongside your dev server (`npx expo start --web` by default, or any custom command after `--`), auto-selects a free port, injects the receiver's endpoint + per-project token into your dev server's environment, and forwards receiver flags cleanly.

---

## 3-Step Quickstart

### 1. Install

```bash
npm install -D circle-to-fix
```

Add `.feedback/` to your `.gitignore` so local captures stay out of git.

### 2. Mount the overlay (and optional device frame) at your app root

```tsx
import { WebDeviceFrame, WebFeedbackOverlay } from 'circle-to-fix';

export default function App() {
  return (
    <WebDeviceFrame>
      <YourApp />
      <WebFeedbackOverlay
        token={import.meta.env.VITE_CIRCLE_TO_FIX_TOKEN}
        getAppState={() => ({
          route: currentRoute,
          theme: currentTheme,
        })}
      />
    </WebDeviceFrame>
  );
}
```

`circle-to-fix-dev` injects both the endpoint (`*_CIRCLE_TO_FIX_ENDPOINT`) and the per-project token (`*_CIRCLE_TO_FIX_TOKEN`, persisted in `.feedback/.token`) automatically — `<WebFeedbackOverlay />` reads them via `import.meta.env.VITE_*` or `process.env.{NEXT_PUBLIC,EXPO_PUBLIC,REACT_APP}_*` with zero manual config.

### 3. Start the receiver & circle something

```bash
# Recommended: start your dev server + receiver with T3 Code handoff (endpoint & token auto-injected):
npx circle-to-fix-dev --t3-thread <threadId> -- npm run dev

# Or run the receiver standalone alongside an already-running dev server
# (requires passing the token from .feedback/.token via the token prop/env, or --no-token):
npx circle-to-fix --t3-thread <threadId>

# Or standalone without T3 Code (auto-copies prompt to clipboard; requires token prop/env or --no-token):
npx circle-to-fix
```

In your browser:
1. Hold **Shift** and drag to circle what needs changing — or on phones/tablets, tap the floating **Circle** button and drag with your finger (draw multiple strokes if needed).
2. Type a short note in the floating bar and press **Enter** / tap **Save** (`Esc` or **Cancel** disarms, **Undo** removes the last stroke).
3. Your annotated PNG and JSON metadata are saved to `.feedback/` and sent straight to your T3 Code thread (or copied to your clipboard).

---

## React Native / Expo dev builds

`<WebFeedbackOverlay />` also runs natively inside React Native & Expo dev builds (`expo-dev-client` / Expo Go) via the `"react-native"` conditional export. It renders nothing in production (`__DEV__ === false`) with near-zero overhead.

### 1. Install optional native peer dependencies

```bash
npx expo install react-native-svg react-native-view-shot react-native-gesture-handler
```

> **Note:** `react-native-view-shot` includes native code — rebuild your Expo dev client (`npx expo run:ios` / `npx expo run:android` or EAS dev build) after installing it. `react-native-gesture-handler` is optional (the overlay falls back to React Native's `PanResponder` if absent), but recommended if your app already uses `GestureDetector` / `GestureHandlerRootView` so circle-drawing gestures win against host pan/swipe handlers.

### 2. Mount `<WebFeedbackOverlay />` at your app root

```tsx
import { WebFeedbackOverlay } from 'circle-to-fix';

export default function App() {
  return (
    <>
      <YourApp />
      <WebFeedbackOverlay
        endpoint={process.env.EXPO_PUBLIC_CIRCLE_TO_FIX_ENDPOINT}
        token={process.env.EXPO_PUBLIC_CIRCLE_TO_FIX_TOKEN}
        getAppState={() => ({
          route: currentRoute,
        })}
      />
    </>
  );
}
```

### 3. Start the receiver on your LAN

When testing on a physical phone, bind the receiver to your LAN interface and point `endpoint` (or `EXPO_PUBLIC_CIRCLE_TO_FIX_ENDPOINT`) at your computer's LAN IP:

```bash
npx circle-to-fix --host 0.0.0.0 --t3-thread <threadId>
```

Tap the floating **Circle** pill in your app (drag it anywhere along the screen if it covers something you want to circle; while armed it collapses to a compact **✕** cancel chip), drag with your finger to draw one or more red circles, type a note, and tap **Save** — the overlay hides its chrome for the capture frame, screenshots the app with the red strokes burned in, and POSTs the PNG + metadata (circle bounds, screen size, platform, and `getAppState()`) to the same local receiver.

---

## Running Multiple Projects Side by Side

Run `dev:feedback` (`npx circle-to-fix-dev -- npm run dev`) in as many projects as you like at the same time — no port conflicts or manual config needed:

- **Automatic port selection:** When neither `--port` nor `FEEDBACK_PORT` is explicitly set, each receiver probes upward from `4545` and binds the first free port (e.g. `Listening on http://127.0.0.1:4546 (auto-selected: 4545 in use)`).
- **Automatic endpoint + token injection:** `circle-to-fix-dev` exports `VITE_CIRCLE_TO_FIX_ENDPOINT`, `NEXT_PUBLIC_CIRCLE_TO_FIX_ENDPOINT`, `EXPO_PUBLIC_CIRCLE_TO_FIX_ENDPOINT`, and `REACT_APP_CIRCLE_TO_FIX_ENDPOINT` alongside the per-project `.feedback/.token` vars into that project's dev server without overwriting any variable you already set.
- **Isolated per-project state:** Each project keeps its own `.feedback/` directory and `.feedback/.token`, so overlays only post to their own project's receiver.
- **Explicit overrides still supported:** Passing `--port <n>` / `FEEDBACK_PORT=<n>` pins the receiver to that exact port, and passing `<WebFeedbackOverlay endpoint="..." />` always takes precedence over the env vars.

---

## Using with T3 Code

With `--t3-thread`, **Circle to Fix** turns visual UI feedback into a single-step loop: **hold Shift → circle UI → type note → Enter** — the annotated screenshot path, `.feedback/*.json` metadata, your note, and the top circled DOM elements land directly in your active T3 Code thread via `t3 thread send`, and your agent edits the file right away.

Find your thread ID with `t3 thread list --json`:

```bash
# Alongside an already-running dev server:
npx circle-to-fix --t3-thread <threadId>

# Or launch both the feedback receiver and your dev server in one command:
npx circle-to-fix-dev --t3-thread <threadId> -- npm run dev

# Or Expo Web + T3 Code handoff:
npx circle-to-fix-dev --t3-thread <threadId>
```

You can also configure the thread via `FEEDBACK_T3_THREAD=<threadId>`. When `--t3-thread` is active, the receiver awaits `t3 thread send` and only shows `Sent #001 to T3 Code` once forwarding succeeds (otherwise it reports the error and lets you copy the prompt).

---

## Using with Claude Code, Cursor, or Any Agent

When running without `--t3-thread`, **Circle to Fix** saves the capture to `.feedback/` and automatically copies a concise, ready-to-paste prompt to your clipboard (showing `Saved #001 · copied prompt`). Just paste (`Ctrl+V` / `Cmd+V`) into Claude Code, Cursor, Windsurf, or any coding agent.

You can also point any agent directly at `.feedback/latest.json`:

> "Read `.feedback/latest.json` and inspect its annotated PNG screenshot, then fix the circled issue."

To batch multiple fixes, circle several issues in a row and tell your agent to process `.feedback/index.json`.

### Custom automation with `--on-capture`

Run any script or CLI command automatically after every capture:

```bash
npx circle-to-fix --on-capture "node scripts/notify-agent.mjs"
```

The command receives these environment variables:

| Variable | Description |
| --- | --- |
| `FEEDBACK_ID` | Zero-padded capture ID (e.g. `001`). |
| `FEEDBACK_NOTE` | Trimmed user note entered in the overlay. |
| `FEEDBACK_META_FILE` | Relative path to the saved JSON metadata file (e.g. `.feedback/001-....json`). |
| `FEEDBACK_IMAGE_FILE` | Relative path to the annotated PNG (or empty string if screenshot capture failed). |
| `FEEDBACK_PROMPT` | Ready-to-use concise prompt referencing the PNG, JSON, note, and circled elements. |

---

## Component Props

### `WebFeedbackOverlay`

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `endpoint` | `string` | Auto via `circle-to-fix-dev` env (`VITE_/NEXT_PUBLIC_/EXPO_PUBLIC_/REACT_APP_CIRCLE_TO_FIX_ENDPOINT`), falling back to `'http://127.0.0.1:4545/feedback'` | Local HTTP receiver URL. Explicit `endpoint` prop always wins over env vars. |
| `token` | `string` | Auto via `circle-to-fix-dev` env (`VITE_/NEXT_PUBLIC_/EXPO_PUBLIC_CIRCLE_TO_FIX_TOKEN`) | Auth token sent as `X-Feedback-Token`. By default, the receiver persists a per-project token in `.feedback/.token` and requires it on all endpoints. `circle-to-fix-dev` passes this token to your dev server automatically; when running `circle-to-fix` standalone, pass `token={import.meta.env.VITE_CIRCLE_TO_FIX_TOKEN}` (or copy the token printed on startup, or pass `--no-token`). |
| `shortcutKey` | `'Shift' \| 'Alt'` | `'Shift'` | Modifier key held while drawing circles. |
| `getAppState` | `() => Record<string, unknown>` | `undefined` | Optional callback returning custom app state to store in `appState`. |
| `onCapture` | `(payload: FeedbackCapturePayload) => void \| Promise<void>` | `undefined` | Optional custom handler called instead of POSTing to `endpoint`. |
| `copyPromptOnSave` | `boolean` | `true` | Copy the agent prompt to the clipboard after saving to `endpoint` (shows a fallback **Copy prompt** button if the browser blocks automatic clipboard writes; ignored when `onCapture` is used or when forwarded to T3 Code). |
| `enabled` | `boolean` | Dev mode only (`__DEV__` / `NODE_ENV !== 'production'`) | Override whether the overlay is active. |
| `zIndex` | `number` | `99999` | Override the overlay container's CSS `z-index`. |
| `bottomOffset` | `number` | `undefined` | Bottom offset in px for the floating note dock, touch trigger, and toast (useful when host UI sits at the bottom edge). |
| `compositeIframes` | `boolean` | `false` | Capture visible same-origin iframes in their own viewport and composite them (with rounded-corner clipping) into the outer screenshot underneath the red annotations. |
| `touchTrigger` | `'auto' \| 'always' \| 'never'` | `'auto'` | Controls the floating **Circle** button for keyboardless/touchscreen devices. `'auto'` renders it only on coarse-pointer (`(pointer: coarse)`) devices so desktop sees zero extra chrome; `'always'` always shows it; `'never'` hides it (pair with `active` / `onActiveChange` for a custom button). |
| `touchTriggerPosition` | `'bottom-right' \| 'bottom-left'` | `'bottom-right'` | Corner placement for the floating touch trigger button (automatically respects `bottomOffset` and `env(safe-area-inset-bottom)`). |
| `active` | `boolean` | `undefined` | Optional controlled "circle mode" state. When `true`, dragging draws circles without holding `shortcutKey` and locks page scrolling / pull-to-refresh until disarmed. |
| `onActiveChange` | `(active: boolean) => void` | `undefined` | Called when circle mode is armed or disarmed via the touch trigger, Cancel, Escape, Undo of the last stroke, device-frame clear, or after Save completes. |

### `WebDeviceFrame`

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `children` | `React.ReactNode` | — | Your app tree. |
| `enabled` | `boolean` | Dev mode only | Override whether the device frame shell is active. |
| `storageKey` | `string` | `'@circle_to_fix_device_frame_v1'` | `localStorage` key for persisting preset & orientation. |
| `switcherVisibility` | `'auto' \| 'always'` | `'auto'` | Controls visibility of the floating `Full / Phone / Tablet` switcher bar in `Full` mode. `'auto'` keeps it visible on short apps, near the top of long pages, and in framed presets, while tucking it away as you scroll down a long page (re-showing on scroll back to top, bottom-center pointer proximity, keyboard focus, or chip interaction). `'always'` keeps it pinned at all scroll positions. |
| `allowOuterFeedback` | `boolean` | `false` | Dev-only opt-in: lets an outer `<WebFeedbackOverlay />` inspect and capture the device frame chrome outside the framed iframe (ignored outside development). |
| `iframeShortcutKey` | `'Shift' \| 'Alt'` | `'Alt'` when `allowOuterFeedback` is on | Shortcut key forwarded into the framed iframe when `allowOuterFeedback` is enabled (the complementary modifier is forwarded to the outer window). |

---

## CLI Flags & Environment Variables

Both `circle-to-fix` and `circle-to-fix-dev` (for flags placed before `--`) accept:

| Flag | Env Var | Default | Description |
| --- | --- | --- | --- |
| `--t3-thread <threadId>` | `FEEDBACK_T3_THREAD` | — | Forward each capture to a T3 Code thread via `t3 thread send`. |
| `--t3-bin <path>` | `FEEDBACK_T3_BIN` | `t3` | Custom path to the `t3` executable. |
| `--on-capture <command>` | `FEEDBACK_ON_CAPTURE` | — | Shell command to run asynchronously after each capture. |
| `--port <port>` | `FEEDBACK_PORT` | Auto from `4545` | Port for the local feedback receiver to listen on. When omitted, probes upward from `4545` and picks the first free port; when explicitly set, binds that port or exits with `EADDRINUSE`. |
| `--host <host>` | `FEEDBACK_HOST` | `127.0.0.1` | Interface to bind (use `0.0.0.0` when testing from a phone on your LAN). |
| `--token <token>` | `FEEDBACK_TOKEN` | Persisted `.feedback/.token` | Require `X-Feedback-Token` / `?token=` on all endpoints (`/feedback`, `/latest`, `/health`). |
| `--no-token` | — | `false` | Disable token authentication (not recommended when `--t3-thread` is active). |
| `--allow-origin <origin>` | `FEEDBACK_ALLOW_ORIGIN` | localhost + LAN | Additional trusted `Origin` values (repeatable or comma-separated). |
| `--max-captures <n>` | `FEEDBACK_MAX_CAPTURES` | `50` | Maximum captures retained in `.feedback/` (`0` disables pruning). |
| `--dir <dir>` | `FEEDBACK_DIR` | `<cwd>/.feedback` | Directory where PNG and JSON captures are written. |
| `-h`, `--help` | — | — | Print CLI usage information and exit. |

---

## Troubleshooting

- **Port already in use (`EADDRINUSE`):** When neither `--port` nor `FEEDBACK_PORT` is set, both `circle-to-fix` and `circle-to-fix-dev` automatically pick the next free port starting from `4545` (and `circle-to-fix-dev` injects the chosen endpoint into your dev server). You will only see `EADDRINUSE` if you explicitly pinned a busy port via `--port` or `FEEDBACK_PORT` — omit the flag to auto-select a free port, or pass another port (e.g. `npx circle-to-fix --port 4546` and `endpoint="http://127.0.0.1:4546/feedback"` when running standalone).
- **401 Missing or invalid feedback token:** By default the receiver persists a per-project token in `.feedback/.token` and prints it on startup so unrelated local pages cannot inject captures or read `/latest`. Use `npx circle-to-fix-dev -- npm run dev` to inject the token into your dev server automatically, pass `<WebFeedbackOverlay token={import.meta.env.VITE_CIRCLE_TO_FIX_TOKEN} />` (or literal `token="..."`), or start with `--no-token`.
- **Testing from a phone on your LAN:** Start the receiver with `--host 0.0.0.0` and set `endpoint="http://<your-lan-ip>:4545/feedback"` on `<WebFeedbackOverlay />`. RFC1918 LAN origins (`10.x`, `172.16-31.x`, `192.168.x`) are allowed by default; for custom domains use `--allow-origin https://my-app.local`.
- **`t3` CLI not found:** Ensure `t3` is on your `PATH` (including `t3.cmd` on Windows) or pass `--t3-bin <path-to-t3>`.
- **Browser blocked automatic clipboard copy (Safari/Firefox):** Click the **Copy prompt** button in the save toast to copy with a direct click gesture.

---

## Known Limitations

- Screenshots are captured client-side using [`modern-screenshot`](https://github.com/qq15725/modern-screenshot) so there is zero browser permission prompt. Cross-origin images without CORS headers, cross-origin iframes, or WebGL `<canvas>` elements without `preserveDrawingBuffer: true` may render blank in the PNG.
- If screenshot capture fails on a page, **Circle to Fix** falls back gracefully and still saves your note, circle bounds, DOM elements, and `appState` to `.feedback/` (with `captureError` recorded in the JSON).
- `WebDeviceFrame` previews your app inside a same-origin `<iframe>`. Apps or hosts that send `X-Frame-Options: DENY` or `Content-Security-Policy: frame-ancestors 'none'` will prevent the device frame from loading; allow same-origin framing (e.g. `X-Frame-Options: SAMEORIGIN` or `frame-ancestors 'self'`) to use Phone/Tablet presets.

---

## Sample `.feedback/latest.json`

```json
{
  "id": "001",
  "createdAt": "2026-12-31T16:10:00.000Z",
  "note": "Increase spacing between the price badge and CTA button",
  "imageFile": ".feedback/001-2026-12-31_17-10-00.png",
  "metaFile": ".feedback/001-2026-12-31_17-10-00.json",
  "bounds": {
    "x": 142,
    "y": 510,
    "width": 124,
    "height": 68
  },
  "strokeCount": 1,
  "elementsUnderCircle": [
    {
      "tag": "button",
      "role": "button",
      "ariaLabel": "Upgrade plan",
      "testId": "upgrade-cta",
      "text": "Upgrade",
      "rect": {
        "x": 148,
        "y": 524,
        "width": 112,
        "height": 40
      }
    }
  ],
  "viewport": {
    "width": 393,
    "height": 852,
    "devicePixelRatio": 2
  },
  "url": "http://localhost:8081/?__deviceFrame=1",
  "appState": {
    "route": "/pricing",
    "theme": "dark"
  }
}
```

## License

[MIT](./LICENSE) © ansorg.dev
