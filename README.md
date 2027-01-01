# Circle to Fix

[![npm version](https://img.shields.io/npm/v/circle-to-fix)](https://www.npmjs.com/package/circle-to-fix)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Live Demo](https://img.shields.io/badge/demo-ansorg.dev%2Fcircle--to--fix-FF2D55)](https://ansorg.dev/circle-to-fix)

Hold **Shift** (or **Alt**), circle anything in your running web app, type a short note, and hit **Enter**. **Circle to Fix** captures an annotated PNG screenshot plus the DOM elements under your circle, saves them locally to `.feedback/`, and hands them directly to your AI coding agent (**T3 Code**, Claude Code, Cursor, etc.) so it can see *exactly* what to fix.

**[Try the live interactive demo → ansorg.dev/circle-to-fix](https://ansorg.dev/circle-to-fix)**

<!-- Demo GIF placeholder: drop demo.gif in the repo root (or host it) and replace this comment with:
![Circle to Fix demo — hold Shift, circle UI, type note, Enter, agent edits the file](./demo.gif)
-->

Works out of the box with **Expo / React Native Web** (conditional package exports resolve to zero-overhead no-op stubs on iOS & Android) and **plain React** (Vite, Next.js, etc.).

### What's included

- **`WebFeedbackOverlay`** — Dev-only Shift-to-circle freehand SVG overlay that renders an annotated PNG via `modern-screenshot`, samples DOM elements under your circle (`role`, `aria-label`, `data-testid`, text, bounding rects), POSTs to the local receiver, and copies a ready-to-paste agent prompt to your clipboard.
- **`WebDeviceFrame`** — Optional desktop phone/tablet device frame (iPhone, Compact, Android, Tablet, Full) with portrait/landscape rotation and automatic shortcut forwarding into the framed iframe.
- **`circle-to-fix` CLI (`scripts/feedback-server.mjs`)** — Zero-dependency Node HTTP server on `127.0.0.1:4545` that writes numbered PNG + JSON pairs, `latest.json`, and `index.json` into `.feedback/`, forwards captures directly to a **T3 Code** thread via `--t3-thread`, or triggers any custom script via `--on-capture`.
- **`circle-to-fix-dev` CLI (`scripts/dev-web-feedback.mjs`)** — Optional launcher that runs the feedback receiver alongside your dev server (`npx expo start --web` by default, or any custom command after `--`) and forwards receiver flags cleanly.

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
        getAppState={() => ({
          route: currentRoute,
          theme: currentTheme,
        })}
      />
    </WebDeviceFrame>
  );
}
```

### 3. Start the receiver & circle something

```bash
# Direct handoff to a T3 Code thread (recommended):
npx circle-to-fix --t3-thread <threadId>

# Or T3 Code handoff + your dev server together:
npx circle-to-fix-dev --t3-thread <threadId> -- npm run dev

# Or run the local receiver standalone (auto-copies prompt to clipboard):
npx circle-to-fix
```

In your browser:
1. Hold **Shift** and drag to circle what needs changing (draw multiple strokes if needed).
2. Type a short note in the floating bar and press **Enter** (`Esc` cancels, **Undo** removes the last stroke).
3. Your annotated PNG and JSON metadata are saved to `.feedback/` and sent straight to your T3 Code thread (or copied to your clipboard).

---

## Using with T3 Code

With `--t3-thread`, **Circle to Fix** turns visual UI feedback into a single-step loop: **hold Shift → circle UI → type note → Enter** — the annotated screenshot path, `.feedback/*.json` metadata, your note, and the top circled DOM elements land directly in your active T3 Code thread via `t3 thread send`, and your agent edits the file right away.

```bash
# Alongside an already-running dev server:
npx circle-to-fix --t3-thread <threadId>

# Or launch both the feedback receiver and your dev server in one command:
npx circle-to-fix-dev --t3-thread <threadId> -- npm run dev

# Or Expo Web + T3 Code handoff:
npx circle-to-fix-dev --t3-thread <threadId>
```

You can also configure the thread via `FEEDBACK_T3_THREAD=<threadId>`. When `--t3-thread` is active, the overlay toast confirms `Sent #001 to T3 Code`.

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
| `endpoint` | `string` | `'http://127.0.0.1:4545/feedback'` | Local HTTP receiver URL. |
| `shortcutKey` | `'Shift' \| 'Alt'` | `'Shift'` | Modifier key held while drawing circles. |
| `getAppState` | `() => Record<string, unknown>` | `undefined` | Optional callback returning custom app state to store in `appState`. |
| `onCapture` | `(payload: FeedbackCapturePayload) => void \| Promise<void>` | `undefined` | Optional custom handler called instead of POSTing to `endpoint`. |
| `copyPromptOnSave` | `boolean` | `true` | Copy the agent prompt to the clipboard after saving to `endpoint` (safe no-op if unavailable; ignored when `onCapture` is used or when forwarded to T3 Code). |
| `enabled` | `boolean` | Dev mode only (`__DEV__` / `NODE_ENV !== 'production'`) | Override whether the overlay is active. |

### `WebDeviceFrame`

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `children` | `React.ReactNode` | — | Your app tree. |
| `enabled` | `boolean` | Dev mode only | Override whether the device frame shell is active. |
| `storageKey` | `string` | `'@circle_to_fix_device_frame_v1'` | `localStorage` key for persisting preset & orientation. |

---

## CLI Flags & Environment Variables

Both `circle-to-fix` and `circle-to-fix-dev` (for flags placed before `--`) accept:

| Flag | Env Var | Default | Description |
| --- | --- | --- | --- |
| `--t3-thread <threadId>` | `FEEDBACK_T3_THREAD` | — | Forward each capture to a T3 Code thread via `t3 thread send`. |
| `--on-capture <command>` | `FEEDBACK_ON_CAPTURE` | — | Shell command to run asynchronously after each capture. |
| `--port <port>` | `FEEDBACK_PORT` | `4545` | Port for the local feedback receiver to listen on. |
| `--dir <dir>` | `FEEDBACK_DIR` | `<cwd>/.feedback` | Directory where PNG and JSON captures are written. |
| `-h`, `--help` | — | — | Print CLI usage information and exit. |

---

## Known Limitations

- Screenshots are captured client-side using [`modern-screenshot`](https://github.com/qq15725/modern-screenshot) so there is zero browser permission prompt. Cross-origin images without CORS headers, cross-origin iframes, or WebGL `<canvas>` elements without `preserveDrawingBuffer: true` may render blank in the PNG.
- If screenshot capture fails on a page, **Circle to Fix** falls back gracefully and still saves your note, circle bounds, DOM elements, and `appState` to `.feedback/` (with `captureError` recorded in the JSON).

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
