#!/usr/bin/env node
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const MAX_BODY_BYTES = 25 * 1024 * 1024; // 25 MB

function printHelp() {
  console.log(`Usage: circle-to-fix [options]

Local HTTP receiver for circle-to-fix annotations.

Options:
  --port <port>           Port to listen on (default: 4545, env: FEEDBACK_PORT)
  --dir <dir>             Output directory (default: ./.feedback, env: FEEDBACK_DIR)
  --t3-thread <threadId>  Forward each capture to a T3 Code thread via \`t3 thread send\`
                          (env: FEEDBACK_T3_THREAD)
  --on-capture <command>  Shell command to run after each capture
                          (env: FEEDBACK_ON_CAPTURE)
                          Receives FEEDBACK_META_FILE, FEEDBACK_IMAGE_FILE,
                          FEEDBACK_ID, FEEDBACK_NOTE, FEEDBACK_PROMPT
  -h, --help              Show this help message`);
}

function parseArgs(argv) {
  const opts = {
    port: process.env.FEEDBACK_PORT || '4545',
    dir: process.env.FEEDBACK_DIR || '',
    t3Thread: process.env.FEEDBACK_T3_THREAD || '',
    onCapture: process.env.FEEDBACK_ON_CAPTURE || '',
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
      continue;
    }

    const eqIdx = arg.indexOf('=');
    const flag = eqIdx !== -1 ? arg.slice(0, eqIdx) : arg;
    const nextValue = () => {
      if (eqIdx !== -1) return arg.slice(eqIdx + 1);
      if (i + 1 >= argv.length) {
        console.error(`[circle-to-fix] Missing value for ${flag}`);
        process.exit(1);
      }
      i += 1;
      return argv[i];
    };

    switch (flag) {
      case '--port':
        opts.port = nextValue();
        break;
      case '--dir':
        opts.dir = nextValue();
        break;
      case '--t3-thread':
        opts.t3Thread = nextValue();
        break;
      case '--on-capture':
        opts.onCapture = nextValue();
        break;
      default:
        console.error(`[circle-to-fix] Unknown option: ${arg}`);
        printHelp();
        process.exit(1);
    }
  }

  return opts;
}

const cli = parseArgs(process.argv.slice(2));
if (cli.help) {
  printHelp();
  process.exit(0);
}

const PORT = Number(cli.port);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error(`[circle-to-fix] Invalid port: ${cli.port}`);
  process.exit(1);
}

const FEEDBACK_DIR = cli.dir
  ? path.resolve(cli.dir)
  : path.join(process.cwd(), '.feedback');
const T3_THREAD = cli.t3Thread.trim();
const ON_CAPTURE = cli.onCapture.trim();

function ensureFeedbackDir() {
  if (!fs.existsSync(FEEDBACK_DIR)) {
    fs.mkdirSync(FEEDBACK_DIR, { recursive: true });
  }
}

function getNextId() {
  ensureFeedbackDir();
  const files = fs.readdirSync(FEEDBACK_DIR);
  let maxNum = 0;
  for (const f of files) {
    const match = /^(\d{3})-/.exec(f);
    if (match) {
      const n = Number(match[1]);
      if (n > maxNum) maxNum = n;
    }
  }
  return String(maxNum + 1).padStart(3, '0');
}

function formatStamp(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-') +
    '_' +
    [pad(date.getHours()), pad(date.getMinutes()), pad(date.getSeconds())].join('-')
  );
}

function formatElementHint(el) {
  if (!el || typeof el !== 'object') return null;
  const tag = typeof el.tag === 'string' ? el.tag : 'element';
  const attrs = [];
  if (el.testId) attrs.push(`data-testid="${el.testId}"`);
  if (el.ariaLabel) attrs.push(`aria-label="${el.ariaLabel}"`);
  if (el.role) attrs.push(`role="${el.role}"`);
  const head = attrs.length > 0 ? `<${tag} ${attrs.join(' ')}>` : `<${tag}>`;
  if (el.text) {
    const clipped = el.text.length > 48 ? `${el.text.slice(0, 47)}…` : el.text;
    return `${head} "${clipped}"`;
  }
  return head;
}

function buildAgentPrompt(record) {
  const lines = [];
  const headerNote = record.note
    ? `"${record.note}"`
    : 'Fix the circled UI issue.';
  lines.push(`UI feedback #${record.id}: ${headerNote}`);

  if (record.imageFile) {
    lines.push(
      `Inspect annotated screenshot ${record.imageFile} and metadata ${record.metaFile}, then fix the circled issue.`
    );
  } else {
    lines.push(
      `Inspect metadata ${record.metaFile} (screenshot unavailable), then fix the circled issue.`
    );
  }

  const hints = (record.elementsUnderCircle || [])
    .slice(0, 3)
    .map(formatElementHint)
    .filter(Boolean);
  if (hints.length > 0) {
    lines.push(`Circled elements: ${hints.join('; ')}`);
  }

  return lines.join('\n');
}

function forwardToT3Thread(threadId, message, captureId) {
  try {
    const child = spawn('t3', ['thread', 'send', threadId, message], {
      cwd: process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stderr = '';
    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (err) => {
      if (err && err.code === 'ENOENT') {
        console.warn(
          `[circle-to-fix] Could not forward #${captureId} to T3 Code: \`t3\` CLI not found on PATH.`
        );
      } else {
        console.warn(
          `[circle-to-fix] Failed to forward #${captureId} to T3 Code:`,
          err instanceof Error ? err.message : String(err)
        );
      }
    });

    child.on('exit', (code) => {
      if (code === 0) {
        console.log(
          `[circle-to-fix] Forwarded #${captureId} to T3 Code thread ${threadId}`
        );
      } else if (code !== null) {
        const detail = stderr.trim() ? ` (${stderr.trim()})` : '';
        console.warn(
          `[circle-to-fix] \`t3 thread send\` exited with code ${code} for #${captureId}${detail}`
        );
      }
    });
  } catch (err) {
    console.warn(
      `[circle-to-fix] Failed to spawn \`t3\` for #${captureId}:`,
      err instanceof Error ? err.message : String(err)
    );
  }
}

function runOnCaptureHook(command, record, agentPrompt) {
  try {
    const child = spawn(command, {
      cwd: process.cwd(),
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        FEEDBACK_META_FILE: record.metaFile,
        FEEDBACK_IMAGE_FILE: record.imageFile ?? '',
        FEEDBACK_ID: record.id,
        FEEDBACK_NOTE: record.note,
        FEEDBACK_PROMPT: agentPrompt,
      },
    });

    let stderr = '';
    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (err) => {
      console.warn(
        `[circle-to-fix] --on-capture hook failed for #${record.id}:`,
        err instanceof Error ? err.message : String(err)
      );
    });

    child.on('exit', (code) => {
      if (code && code !== 0) {
        const detail = stderr.trim() ? ` (${stderr.trim()})` : '';
        console.warn(
          `[circle-to-fix] --on-capture hook exited with code ${code} for #${record.id}${detail}`
        );
      }
    });
  } catch (err) {
    console.warn(
      `[circle-to-fix] Failed to run --on-capture hook for #${record.id}:`,
      err instanceof Error ? err.message : String(err)
    );
  }
}

function setCors(res, origin) {
  const allowed =
    !origin || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
  if (allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(text));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function readIndex() {
  const indexPath = path.join(FEEDBACK_DIR, 'index.json');
  if (!fs.existsSync(indexPath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

const server = http.createServer(async (req, res) => {
  setCors(res, req.headers.origin);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'GET' && req.url === '/health') {
    ensureFeedbackDir();
    const items = readIndex();
    sendJson(res, 200, {
      ok: true,
      count: items.length,
      t3Thread: T3_THREAD || null,
      hasOnCapture: Boolean(ON_CAPTURE),
    });
    return;
  }

  if (req.method === 'POST' && req.url === '/feedback') {
    try {
      const data = await readJsonBody(req);
      ensureFeedbackDir();

      const id = getNextId();
      const now = new Date();
      const baseName = `${id}-${formatStamp(now)}`;
      const imageFile = `${baseName}.png`;
      const metaFile = `${baseName}.json`;
      const imagePath = path.join(FEEDBACK_DIR, imageFile);
      const metaPath = path.join(FEEDBACK_DIR, metaFile);

      let hasImage = false;
      if (
        typeof data.imageDataUrl === 'string' &&
        data.imageDataUrl.startsWith('data:image/')
      ) {
        const commaIdx = data.imageDataUrl.indexOf(',');
        if (commaIdx !== -1) {
          const base64 = data.imageDataUrl.slice(commaIdx + 1);
          fs.writeFileSync(imagePath, Buffer.from(base64, 'base64'));
          hasImage = true;
        }
      }

      const relDir = path.relative(process.cwd(), FEEDBACK_DIR).replace(/\\/g, '/') || '.feedback';

      const record = {
        id,
        createdAt: now.toISOString(),
        note: typeof data.note === 'string' ? data.note.trim() : '',
        imageFile: hasImage ? `${relDir}/${imageFile}` : null,
        metaFile: `${relDir}/${metaFile}`,
        bounds: data.bounds ?? null,
        strokeCount: typeof data.strokeCount === 'number' ? data.strokeCount : 0,
        elementsUnderCircle: Array.isArray(data.elementsUnderCircle)
          ? data.elementsUnderCircle
          : [],
        viewport: data.viewport ?? null,
        url: typeof data.url === 'string' ? data.url : null,
        appState: data.appState ?? null,
        ...(typeof data.captureError === 'string' && data.captureError
          ? { captureError: data.captureError }
          : {}),
      };

      fs.writeFileSync(metaPath, JSON.stringify(record, null, 2) + '\n', 'utf8');
      fs.writeFileSync(
        path.join(FEEDBACK_DIR, 'latest.json'),
        JSON.stringify(record, null, 2) + '\n',
        'utf8'
      );

      const index = readIndex();
      index.push({
        id: record.id,
        createdAt: record.createdAt,
        note: record.note,
        imageFile: record.imageFile,
        metaFile: record.metaFile,
      });
      fs.writeFileSync(
        path.join(FEEDBACK_DIR, 'index.json'),
        JSON.stringify(index, null, 2) + '\n',
        'utf8'
      );

      const agentPrompt = buildAgentPrompt(record);
      const forwardedToT3 = Boolean(T3_THREAD);

      const notePreview = record.note ? ` — "${record.note}"` : '';
      console.log(
        `[circle-to-fix] Saved #${id} -> ${record.imageFile ?? record.metaFile}${notePreview}`
      );

      if (forwardedToT3) {
        forwardToT3Thread(T3_THREAD, agentPrompt, id);
      }

      if (ON_CAPTURE) {
        runOnCaptureHook(ON_CAPTURE, record, agentPrompt);
      }

      sendJson(res, 200, {
        ok: true,
        id,
        imageFile: record.imageFile,
        metaFile: record.metaFile,
        agentPrompt,
        forwardedToT3,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      console.error('[circle-to-fix] Failed to save feedback:', message);
      sendJson(res, 400, { ok: false, error: message });
    }
    return;
  }

  sendJson(res, 404, { ok: false, error: 'Not found' });
});

server.listen(PORT, '127.0.0.1', () => {
  const extras = [];
  if (T3_THREAD) extras.push(`T3 thread: ${T3_THREAD}`);
  if (ON_CAPTURE) extras.push(`on-capture hook enabled`);
  const suffix = extras.length > 0 ? ` [${extras.join(', ')}]` : '';
  console.log(
    `[circle-to-fix] Listening on http://127.0.0.1:${PORT} (saving to ${FEEDBACK_DIR})${suffix}`
  );
});
