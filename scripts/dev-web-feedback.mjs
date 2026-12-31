#!/usr/bin/env node
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CWD = process.cwd();

// Allow passing a custom dev command after `--`, e.g.:
//   node scripts/dev-web-feedback.mjs -- npm run dev
// Defaults to `npx expo start --web`.
const rawArgs = process.argv.slice(2);
const separatorIndex = rawArgs.indexOf('--');
const customCommand =
  separatorIndex !== -1 ? rawArgs.slice(separatorIndex + 1) : rawArgs;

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
  [path.join(__dirname, 'feedback-server.mjs')],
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
  }
});
