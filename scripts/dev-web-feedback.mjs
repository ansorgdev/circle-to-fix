#!/usr/bin/env node
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CWD = process.cwd();

const SERVER_VALUE_FLAGS = new Set([
  '--port',
  '--dir',
  '--t3-thread',
  '--on-capture',
]);

function printHelp() {
  console.log(`Usage: circle-to-fix-dev [server-options] [-- <dev-command...>]

Runs the circle-to-fix feedback receiver alongside your dev server
(defaults to \`npx expo start --web\`).

Server options (forwarded to circle-to-fix):
  --port <port>           Port to listen on (default: 4545, env: FEEDBACK_PORT)
  --dir <dir>             Output directory (default: ./.feedback, env: FEEDBACK_DIR)
  --t3-thread <threadId>  Forward each capture to a T3 Code thread via \`t3 thread send\`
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
    if (arg === '--help' || arg === '-h') {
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

const feedbackServer = spawn(
  process.execPath,
  [path.join(__dirname, 'feedback-server.mjs'), ...serverArgs],
  {
    cwd: CWD,
    stdio: 'inherit',
  }
);

const devProcess = spawn(devCmd, devArgs, {
  cwd: CWD,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

let shuttingDown = false;
function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (!feedbackServer.killed) feedbackServer.kill('SIGTERM');
  if (!devProcess.killed) devProcess.kill('SIGTERM');
  process.exit(code);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

devProcess.on('exit', (code) => {
  shutdown(code ?? 0);
});

feedbackServer.on('exit', (code) => {
  if (!shuttingDown && code && code !== 0) {
    console.error(`[circle-to-fix] Server exited unexpectedly with code ${code}`);
    shutdown(code);
  }
});
