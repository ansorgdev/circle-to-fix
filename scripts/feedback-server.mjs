#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const FEEDBACK_DIR = process.env.FEEDBACK_DIR
  ? path.resolve(process.env.FEEDBACK_DIR)
  : path.join(process.cwd(), '.feedback');
const PORT = Number(process.env.FEEDBACK_PORT || 4545);
const MAX_BODY_BYTES = 25 * 1024 * 1024; // 25 MB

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
    sendJson(res, 200, { ok: true, count: items.length });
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

      const notePreview = record.note ? ` — "${record.note}"` : '';
      console.log(
        `[circle-to-fix] Saved #${id} -> ${record.imageFile ?? record.metaFile}${notePreview}`
      );

      sendJson(res, 200, {
        ok: true,
        id,
        imageFile: record.imageFile,
        metaFile: record.metaFile,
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
  console.log(
    `[circle-to-fix] Listening on http://127.0.0.1:${PORT} (saving to ${FEEDBACK_DIR})`
  );
});
