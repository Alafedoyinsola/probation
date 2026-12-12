// Local cell: runs the warden in a fresh temp folder on this machine. The tap
// still seals network and process access in-process, but there is no OS-level
// isolation — use it for development and for the bundled demo suspects only.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cellFiles } from './files.js';

export const name = 'local';

export async function openCell({ onLog = () => {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'probation-cell-'));
  onLog({ stage: 'cell', detail: `local folder ${path.basename(root)} (no OS isolation: dev only)` });
  return {
    backend: 'local',
    id: path.basename(root),
    provider: 'this machine',
    root,
    async writeFiles(files) {
      for (const [rel, content] of Object.entries(files)) {
        const p = path.join(root, rel);
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, content);
      }
    },
    path: (rel) => path.join(root, rel),
    exec(cmdArgs, { onStdout = () => {}, timeoutMs = 300000 } = {}) {
      return new Promise((resolve) => {
        const child = spawn(process.execPath, cmdArgs.map((a) => (a.startsWith('cell:') ? path.join(root, a.slice(5)) : a)), { cwd: root, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: os.tmpdir(), TMP: os.tmpdir(), TMPDIR: os.tmpdir() } });
        const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
        let stderr = '';
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', onStdout);
        child.stderr.on('data', (d) => { stderr += d; });
        child.on('close', (code) => { clearTimeout(timer); resolve({ exitCode: code, stderr }); });
      });
    },
    async close() { try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* ignore */ } },
  };
}

export { cellFiles };
