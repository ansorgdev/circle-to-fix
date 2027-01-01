#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  buildFeedbackEndpoint,
  parseArgs,
  resolveSessionToken,
} from './feedback-server.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CWD = process.cwd();

const SERVER_VALUE_FLAGS = new Set([
  '--port',
  '--host',
  '--dir',
  '--token',
  '--allow-origin',
  '--max-captures',
  '--t3-thread',
  '--t3-bin',
  '--on-capture',
]);

const SERVER_BOOL_FLAGS = new Set(['--help', '-h', '--no-token']);

function printHelp() {
  console.log(`Usage: circle-to-fix-dev [server-options] [-- <dev-command...>]

Runs the circle-to-fix feedback receiver alongside your dev server
(defaults to \`npx expo start --web\`).

Server options (forwarded to circle-to-fix):
  --port <port>           Port to listen on (default: auto from 4545, env: FEEDBACK_PORT)
  --host <host>           Host/interface to bind (default: 127.0.0.1, env: FEEDBACK_HOST)
  --dir <dir>             Output directory (default: ./.feedback, env: FEEDBACK_DIR)
  --token <token>         Require X-Feedback-Token / ?token= auth
  --no-token              Disable token auth (local-only dev convenience)
  --allow-origin <origin> Additional allowed Origin (repeatable or comma-separated)
  --max-captures <n>      Max captures to retain in output dir (default: 50, 0 = unlimited)
  --t3-thread <threadId>  Forward each capture to a T3 Code thread via \`t3 thread send\`
  --t3-bin <path>         Path to the \`t3\` executable (default: t3)
  --on-capture <command>  Shell command to run after each capture
  -h, --help              Show this help message

Examples:
  npx circle-to-fix-dev --t3-thread <threadId> -- npm run dev
  npx circle-to-fix-dev --port 4546 -- npx vite`);
}

function splitArgs(rawArgs) {
  const separatorIndex = rawArgs.indexOf('--');
  if (separatorIndex !== -1) {
    return {
      serverArgs: rawArgs.slice(0, separatorIndex),
      customCommand: rawArgs.slice(separatorIndex + 1),
    };
  }

  // Without `--`, consume leading known server flags and treat the rest as a custom dev command.
  const serverArgs = [];
  let i = 0;
  while (i < rawArgs.length) {
    const arg = rawArgs[i];
    if (SERVER_BOOL_FLAGS.has(arg)) {
      serverArgs.push(arg);
      i += 1;
      continue;
    }
    const eqIdx = arg.indexOf('=');
    const flag = eqIdx !== -1 ? arg.slice(0, eqIdx) : arg;
    if (SERVER_VALUE_FLAGS.has(flag)) {
      serverArgs.push(arg);
      i += 1;
      if (eqIdx === -1 && i < rawArgs.length) {
        serverArgs.push(rawArgs[i]);
        i += 1;
      }
      continue;
    }
    break;
  }

  return {
    serverArgs,
    customCommand: rawArgs.slice(i),
  };
}

export function buildDevEnv(baseEnv, { endpoint, token } = {}) {
  const nextEnv = { ...baseEnv };
  if (endpoint) {
    nextEnv.VITE_CIRCLE_TO_FIX_ENDPOINT =
      baseEnv.VITE_CIRCLE_TO_FIX_ENDPOINT || endpoint;
    nextEnv.NEXT_PUBLIC_CIRCLE_TO_FIX_ENDPOINT =
      baseEnv.NEXT_PUBLIC_CIRCLE_TO_FIX_ENDPOINT || endpoint;
    nextEnv.EXPO_PUBLIC_CIRCLE_TO_FIX_ENDPOINT =
      baseEnv.EXPO_PUBLIC_CIRCLE_TO_FIX_ENDPOINT || endpoint;
    nextEnv.REACT_APP_CIRCLE_TO_FIX_ENDPOINT =
      baseEnv.REACT_APP_CIRCLE_TO_FIX_ENDPOINT || endpoint;
  }
  if (token) {
    nextEnv.VITE_CIRCLE_TO_FIX_TOKEN =
      baseEnv.VITE_CIRCLE_TO_FIX_TOKEN || token;
    nextEnv.NEXT_PUBLIC_CIRCLE_TO_FIX_TOKEN =
      baseEnv.NEXT_PUBLIC_CIRCLE_TO_FIX_TOKEN || token;
    nextEnv.EXPO_PUBLIC_CIRCLE_TO_FIX_TOKEN =
      baseEnv.EXPO_PUBLIC_CIRCLE_TO_FIX_TOKEN || token;
    nextEnv.REACT_APP_CIRCLE_TO_FIX_TOKEN =
      baseEnv.REACT_APP_CIRCLE_TO_FIX_TOKEN || token;
  }
  return nextEnv;
}

export function buildWindowsShellCommand(cmd, args = []) {
  const quote = (value) => {
    const str = String(value);
    if (str === '') return '""';
    if (!/[\s"&|<>^%]/.test(str)) return str;
    return `"${str.replace(/"/g, '""')}"`;
  };
  return [cmd, ...args].map(quote).join(' ');
}

function killProcessTree(child) {
  if (!child || child.killed || typeof child.pid !== 'number') return;
  if (process.platform === 'win32') {
    try {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
      });
    } catch {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
    return;
  }
  try {
    // Kill entire POSIX process group when spawned detached
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
}

async function runCli() {
  const { serverArgs, customCommand } = splitArgs(process.argv.slice(2));

  if (serverArgs.includes('--help') || serverArgs.includes('-h')) {
    printHelp();
    process.exit(0);
  }

  const defaultCommand = [
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    'expo',
    'start',
    '--web',
  ];
  const [devCmd, ...devArgs] =
    customCommand.length > 0 ? customCommand : defaultCommand;

  // Resolve & persist the shared session token so the dev server receives it via env automatically.
  let sharedToken = null;
  try {
    const parsed = parseArgs(serverArgs, process.env);
    const feedbackDir = parsed.dir
      ? path.resolve(CWD, parsed.dir)
      : path.join(CWD, '.feedback');
    sharedToken = resolveSessionToken({
      host: parsed.host,
      token: parsed.token,
      noToken: parsed.noToken,
      feedbackDir,
    });
  } catch {
    // Let feedback-server.mjs report any invalid CLI flag cleanly.
  }

  const serverEnv = sharedToken
    ? { ...process.env, FEEDBACK_TOKEN: sharedToken }
    : process.env;

  let devProcess = null;
  let shuttingDown = false;

  const feedbackServer = spawn(
    process.execPath,
    [path.join(__dirname, 'feedback-server.mjs'), ...serverArgs],
    {
      cwd: CWD,
      stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
      env: serverEnv,
    }
  );

  function shutdown(code = 0) {
    if (shuttingDown) return;
    shuttingDown = true;
    killProcessTree(feedbackServer);
    killProcessTree(devProcess);
    process.exit(code);
  }

  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));

  let listenInfo;
  try {
    listenInfo = await new Promise((resolve, reject) => {
      const cleanup = () => {
        feedbackServer.off('message', onMessage);
        feedbackServer.off('exit', onExit);
        feedbackServer.off('error', onError);
      };
      const onMessage = (msg) => {
        if (msg && typeof msg === 'object' && msg.type === 'listening') {
          cleanup();
          resolve(msg);
        }
      };
      const onExit = (code) => {
        cleanup();
        const err = new Error(`Server exited during startup with code ${code ?? 1}`);
        err.exitCode = code ?? 1;
        reject(err);
      };
      const onError = (err) => {
        cleanup();
        reject(err);
      };
      feedbackServer.on('message', onMessage);
      feedbackServer.once('exit', onExit);
      feedbackServer.once('error', onError);
    });
  } catch (err) {
    if (shuttingDown) return;
    if (err && typeof err.exitCode === 'number') {
      process.exit(err.exitCode);
    }
    console.error(
      `[circle-to-fix] Failed to start feedback server: ${err instanceof Error ? err.message : String(err)}`
    );
    shutdown(1);
    return;
  }

  if (feedbackServer.connected) {
    feedbackServer.disconnect();
  }

  feedbackServer.on('exit', (code) => {
    if (!shuttingDown && code && code !== 0) {
      console.error(`[circle-to-fix] Server exited unexpectedly with code ${code}`);
      shutdown(code);
    }
  });

  const feedbackEndpoint = buildFeedbackEndpoint(listenInfo.host, listenInfo.port);
  const devEnv = buildDevEnv(process.env, {
    endpoint: feedbackEndpoint,
    token: sharedToken,
  });

  if (process.platform === 'win32') {
    devProcess = spawn(buildWindowsShellCommand(devCmd, devArgs), {
      cwd: CWD,
      stdio: 'inherit',
      env: devEnv,
      shell: true,
    });
  } else {
    devProcess = spawn(devCmd, devArgs, {
      cwd: CWD,
      stdio: 'inherit',
      env: devEnv,
      detached: true,
    });
  }

  devProcess.on('exit', (code) => {
    shutdown(code ?? 0);
  });
}

function isDirectEntry(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return (
      metaUrl === pathToFileURL(fs.realpathSync(process.argv[1])).href ||
      metaUrl === pathToFileURL(path.resolve(process.argv[1])).href
    );
  } catch {
    return metaUrl === pathToFileURL(path.resolve(process.argv[1])).href;
  }
}

if (isDirectEntry(import.meta.url)) {
  runCli().catch((err) => {
    console.error(
      `[circle-to-fix] ${err instanceof Error ? err.message : String(err)}`
    );
    process.exit(1);
  });
}
