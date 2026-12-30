import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const script = fileURLToPath(new URL('../scripts/render-powerpoint.py', import.meta.url));
const runtime = fileURLToPath(new URL('../runtime/', import.meta.url));
const bundled = join(runtime, 'powerpoint', 'program');
const windows = process.env.SystemRoot || 'C:\\Windows';

function findProgram() {
  if (process.platform !== 'win32') return undefined;
  const available = path => existsSync(join(path, 'soffice.com')) && existsSync(join(path, 'python.exe'));
  if (available(bundled)) return bundled;
  const roots = ['ProgramW6432', 'ProgramFiles', 'ProgramFiles(x86)'].map(name => process.env[name]);
  roots.push(join(dirname(windows), 'Program Files'), join(dirname(windows), 'Program Files (x86)'));
  return roots.filter(Boolean).map(path => join(path, 'LibreOffice', 'program')).find(available);
}

const program = findProgram();

const previewLimit = 12 * 1024 * 1024;
const stopDelay = 1200;
let queue = Promise.resolve();

function terminateTree(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  return run(join(windows, 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'],
    { windowsHide: true, timeout: 5000 }).catch(() => { child.kill(); });
}

function runExport(pipe, input, folder, count, signal) {
  signal?.throwIfAborted();
  const python = spawn(join(program, 'python.exe'), [script, pipe, input, folder, String(count)], {
    cwd: folder, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']
  });
  let stopped;
  let failure;
  const stop = (error) => {
    failure ??= error;
    stopped ??= terminateTree(python);
  };
  const abort = () => stop(signal.reason);
  const deadline = setTimeout(() => stop(Object.assign(new Error('Renderer timeout'), { code: 'ETIMEDOUT' })), 65_000).unref();
  signal?.addEventListener('abort', abort, { once: true });
  return new Promise((resolve, reject) => {
    const chunks = [];
    let length = 0;
    python.stdout.on('data', (chunk) => {
      length += chunk.length;
      if (length <= 32_768) chunks.push(chunk);
      else stop(new Error('Renderer output exceeds the limit'));
    });
    python.once('error', error => { failure ??= error; });
    python.once('close', async (code) => {
      clearTimeout(deadline);
      signal?.removeEventListener('abort', abort);
      await stopped;
      if (failure) reject(failure);
      else if (code !== 0) reject(Object.assign(new Error('Renderer exited'), { code: 'EXIT_' + code }));
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
  });
}

async function renderOnce(buffer, count, signal) {
  if (signal?.aborted) return null;
  let folder;
  let tempRoot;
  let office;
  let stopped;
  let stopping;
  const killOffice = () => stopping ??= terminateTree(office);
  const abort = () => { void killOffice(); };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    tempRoot = await realpath(tmpdir());
    folder = await mkdtemp(join(tempRoot, 'nmpm-powerpoint-'));
    const input = join(folder, 'slides.pptx');
    await writeFile(input, buffer, { signal });
    signal?.throwIfAborted();
    const pipe = 'nmpm_' + randomUUID().replaceAll('-', '');
    const profile = pathToFileURL(join(folder, 'profile')).href;
    office = spawn(join(program, 'soffice.com'), [
      '-env:UserInstallation=' + profile, '--headless', '--nologo', '--nodefault', '--norestore',
      '--accept=pipe,name=' + pipe + ';urp;StarOffice.ComponentContext'
    ], { windowsHide: true, cwd: folder, stdio: 'ignore' });
    stopped = new Promise(resolve => {
      office.once('error', error => {
        if (!signal?.aborted) console.warn('powerpoint: LibreOffice startup failed (' + (error.code ?? error.name) + ')');
        resolve(false);
      });
      office.once('close', () => resolve(true));
    });
    if (!office.pid) return null;
    const stdout = await runExport(pipe, input, folder, count, signal);
    const pages = JSON.parse(stdout);
    if (!Array.isArray(pages) || pages.length !== count) return null;
    const previews = [];
    let total = 0;
    for (const [index, { width, height }] of pages.entries()) {
      signal?.throwIfAborted();
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || width > 1600 || height < 1 || height > 1200) return null;
      const path = join(folder, String(index + 1) + '.jpg');
      const info = await stat(path);
      total += info.size;
      if (!info.isFile() || info.size > 5_000_000 || total > previewLimit) return null;
      const data = await readFile(path, { signal });
      if (!data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return null;
      previews.push({ data, width, height });
    }
    return previews;
  } catch (error) {
    if (!signal?.aborted) console.warn('powerpoint: render failed (' + (error.code ?? error.name ?? 'unknown') + ')');
    return null;
  } finally {
    signal?.removeEventListener('abort', abort);
    try {
      if (office?.pid && !(await Promise.race([stopped, delay(stopDelay, false, { ref: false })]))) {
        await killOffice();
        await Promise.race([stopped, delay(stopDelay, false, { ref: false })]);
      }
      if (stopping) await stopping;
      if (folder) {
        const verified = await realpath(folder);
        if (dirname(verified) === tempRoot && basename(verified).startsWith('nmpm-powerpoint-')) {
          await rm(verified, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        }
      }
    } catch {
      console.warn('Chưa dọn được thư mục tạm của bộ hiển thị PowerPoint.');
    }
  }
}

export function renderPowerPoint(buffer, count, { signal } = {}) {
  if (!program || signal?.aborted) return Promise.resolve(null);
  const task = queue.then(() => renderOnce(buffer, count, signal));
  queue = task.catch(() => {});
  return task;
}
