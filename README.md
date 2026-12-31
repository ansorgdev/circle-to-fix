# Circle to Fix

Hold **Shift** (or **Alt**), circle anything in your running web app, type a short note, and hit **Enter**. **Circle to Fix** captures an annotated PNG screenshot plus the DOM elements under your circle and saves them locally to `.feedback/` so your AI coding agent (T3 Code, Claude Code, Cursor, etc.) can see *exactly* what to fix.

Works out of the box with **Expo / React Native Web** (with native `.tsx` no-op stubs so iOS & Android builds stay untouched) and **plain React** (Vite, Next.js, etc.).

### What's included

- **`WebFeedbackOverlay`** — Dev-only Shift-to-circle freehand SVG overlay that renders an annotated PNG via `modern-screenshot`, samples DOM elements under your circle (`role`, `aria-label`, `data-testid`, text, bounding rects), and POSTs to the local receiver.
- **`WebDeviceFrame`** — Optional desktop phone/tablet device frame (iPhone, Compact, Android, Tablet, Full) with portrait/landscape rotation and automatic shortcut forwarding into the framed iframe.
- **`scripts/feedback-server.mjs`** — Zero-dependency Node HTTP server on `127.0.0.1:4545` that writes numbered PNG + JSON pairs, `latest.json`, and `index.json` into `.feedback/`.
- **`scripts/dev-web-feedback.mjs`** — Optional launcher that runs the feedback receiver alongside your dev server (`npx expo start --web` by default, or any custom command after `--`).

---

## 3-Step Quickstart

### 1. Copy the files & install `modern-screenshot`

Copy `src/` (into e.g. `src/components/dev/`) and `scripts/` into your project, then install the single browser dependency:

```bash
npm install -D modern-screenshot
```

Add `.feedback/` to your `.gitignore` so local captures stay out of git.

### 2. Mount the overlay (and optional device frame) at your app root

**Expo / React Native Web** (Metro automatically picks `.web.tsx` on web and the no-op `.tsx` on native):

```tsx
import { WebDeviceFrame } from './components/dev/WebDeviceFrame';
import { WebFeedbackOverlay } from './components/dev/WebFeedbackOverlay';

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

> **Plain React (Vite / Next.js):** Import directly from `./WebDeviceFrame.web` and `./WebFeedbackOverlay.web`.

### 3. Start the receiver & circle something

Run the feedback server alongside your app:

```bash
# Expo Web + feedback receiver together:
node scripts/dev-web-feedback.mjs

# Or with Vite / Next.js / any custom dev command:
node scripts/dev-web-feedback.mjs -- npm run dev

# Or run the feedback receiver on its own:
node scripts/feedback-server.mjs
```

In your browser:
1. Hold **Shift** and drag to circle what needs changing (draw multiple strokes if needed).
2. Type a short note in the floating bar and press **Enter** (`Esc` cancels, **Undo** removes the last stroke).
3. Your annotated PNG and JSON metadata are saved to `.feedback/`.

---

## Using with AI Coding Agents

Once you save a capture, point your coding agent (T3 Code, Claude Code, Cursor, etc.) at `.feedback/latest.json`:

> "Read `.feedback/latest.json` and inspect its annotated PNG screenshot, then fix the circled issue."

Because `.feedback/latest.json` includes your note, the annotated screenshot path, the circle's bounding box, the DOM elements directly under the circle (`data-testid`, `aria-label`, `role`, text, rects), and any custom `appState` you returned from `getAppState`, agents can locate the exact component and fix visual or layout bugs in one shot.

To batch multiple fixes, circle several issues in a row and tell your agent to process `.feedback/index.json`.

---

## Component Props

### `WebFeedbackOverlay`

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `endpoint` | `string` | `'http://127.0.0.1:4545/feedback'` | Local HTTP receiver URL. |
| `shortcutKey` | `'Shift' \| 'Alt'` | `'Shift'` | Modifier key held while drawing circles. |
| `getAppState` | `() => Record<string, unknown>` | `undefined` | Optional callback returning custom app state to store in `appState`. |
| `enabled` | `boolean` | Dev mode only (`__DEV__` / `NODE_ENV !== 'production'`) | Override whether the overlay is active. |

### `WebDeviceFrame`

| Prop | Type | Default | Description |
| --- | --- | --- | --- |
| `children` | `React.ReactNode` | — | Your app tree. |
| `enabled` | `boolean` | Dev mode only | Override whether the device frame shell is active. |
| `storageKey` | `string` | `'@circle_to_fix_device_frame_v1'` | `localStorage` key for persisting preset & orientation. |

### Environment Variables (`scripts/feedback-server.mjs`)

- `FEEDBACK_PORT` — Port to listen on (default: `4545`).
- `FEEDBACK_DIR` — Output directory (default: `<cwd>/.feedback`).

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
