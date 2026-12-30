import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream, statSync } from 'node:fs';
import { mkdir, rename, unlink } from 'node:fs/promises';
import { createServer } from 'node:net';
import { availableParallelism, freemem, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { AppError } from './decks.js';

const runtime = fileURLToPath(new URL('../runtime/llama/llama-server.exe', import.meta.url));
const defaultModels = fileURLToPath(new URL('../data/models/', import.meta.url));
const startupMessage = 'llama.cpp chưa nạp được model. Kiểm tra RAM trống hoặc thử bản Qwen 0.5B.';
const models = [
  { model: 'qwen2.5-0.5b-instruct-q4_k_m', repo: 'Qwen2.5-0.5B-Instruct-GGUF', version: '9217f5db79a29953eb74d5343926648285ec7e67',
    bytes: 491400032, sha256: '74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db', size: '491 MB' },
  { model: 'qwen2.5-1.5b-instruct-q4_k_m', repo: 'Qwen2.5-1.5B-Instruct-GGUF', version: '91cad51170dc346986eccefdc2dd33a9da36ead9',
    bytes: 1117320736, sha256: '6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e', size: '1,12 GB' }
];
const stat = (path) => statSync(path, { throwIfNoEntry: false });
const exists = (path) => stat(path)?.isFile() === true;
const running = (child) => child && child.exitCode === null && child.signalCode === null && !child.killed;
const lookup = (id) => models.find(({ model }) => model === id);

function openPort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

export function createPortableLlama({ executable = runtime, modelDirectory = defaultModels, idleMs = 15 * 60_000 } = {}) {
  const installedPath = (model) => join(modelDirectory, model + '.gguf');
  const installed = (entry) => {
    const info = stat(installedPath(entry.model));
    return info?.isFile() && info.size === entry.bytes;
  };
  const hasRuntime = () => process.platform === 'win32' && process.arch === 'x64' && exists(executable);
  const isConfigured = (model) => hasRuntime() && Boolean(lookup(model) && installed(lookup(model)));
  const stopped = new AbortController();
  let worker;
  let tail = Promise.resolve();
  let jobs = 0;
  let idleTimer;
  let stopRequested = false;
  let busy = false;

  function list() {
    const gib = 1024 ** 3;
    const hardware = { ram: Math.round(totalmem() / gib), freeRam: Math.floor(freemem() / gib), threads: availableParallelism() };
    const preferred = hardware.freeRam >= 4 ? models[1] : models[0];
    const connected = hasRuntime();
    return {
      connected, hardware, installed: models.filter(installed).map(({ model, bytes }) => ({ name: model, size: bytes })),
      recommended: models.map(({ model, size }) => ({ model, size, preferred: model === preferred.model })),
      message: connected ? 'Runtime llama.cpp portable đã sẵn sàng.' : 'Thiếu runtime portable. Mở NMPM từ gói Windows có kèm llama.cpp.'
    };
  }

  async function pull(model) {
    const entry = lookup(model);
    if (!entry) throw new AppError(400, 'Chọn một model GGUF trong danh sách.');
    if (!hasRuntime()) throw new AppError(503, list().message);
    if (installed(entry)) return { model };
    if (busy) throw new AppError(409, 'NMPM đang tải một model khác.');
    busy = true;
    const target = installedPath(model);
    const temp = target + '.' + randomUUID() + '.part';
    try {
      await mkdir(modelDirectory, { recursive: true });
      const source = 'https://huggingface.co/Qwen/' + entry.repo + '/resolve/' + entry.version + '/' + model + '.gguf?download=true';
      const signal = AbortSignal.any([stopped.signal, AbortSignal.timeout(45 * 60 * 1000)]);
      const response = await fetch(source, { signal });
      if (!response.ok || !response.body || new URL(response.url).protocol !== 'https:') {
        throw new AppError(502, 'Hugging Face chưa trả về tệp model. Kiểm tra kết nối Internet rồi thử lại.');
      }
      const hash = createHash('sha256');
      let bytes = 0;
      const verify = new Transform({
        transform(chunk, _, callback) {
          bytes += chunk.length;
          if (bytes > entry.bytes) return callback(new Error('Model larger than expected'));
          hash.update(chunk);
          callback(null, chunk);
        }
      });
      await pipeline(Readable.fromWeb(response.body), verify, createWriteStream(temp, { flags: 'wx' }), { signal });
      if (bytes !== entry.bytes || hash.digest('hex') !== entry.sha256) {
        throw new AppError(502, 'Tệp tải về không khớp checksum của model GGUF.');
      }
      await rename(temp, target);
      return { model };
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(502, 'Tải model chưa hoàn tất. Kiểm tra kết nối Internet và dung lượng trống rồi thử lại.');
    } finally {
      busy = false;
      await unlink(temp).catch(() => {});
    }
  }

  async function start(model) {
    if (worker) {
      stopWorker();
      await worker.done;
    }
    const port = await openPort();
    stopped.signal.throwIfAborted();
    const alias = 'nmpm-' + randomUUID();
    const baseUrl = 'http://127.0.0.1:' + port + '/v1';
    const threads = String(Math.min(6, Math.max(1, availableParallelism() - 1)));
    let child;
    try {
      child = spawn(executable, ['--model', installedPath(model), '--alias', alias, '--host', '127.0.0.1',
        '--port', String(port), '--ctx-size', '16384', '--parallel', '1', '--threads', threads,
        '--n-gpu-layers', '0', '--offline', '--no-webui'], {
        cwd: dirname(executable), windowsHide: true, stdio: ['ignore', 'ignore', 'pipe']
      });
    } catch (error) {
      console.warn('llama.cpp:', error.message);
      throw new AppError(502, startupMessage);
    }
    let failure;
    const done = new Promise((resolve) => {
      child.once('close', resolve);
      child.once('error', (error) => {
        failure = error;
        if (!child.pid) resolve();
      });
    });
    const next = { child, done, model, options: { provider: 'llama.cpp', baseUrl, model: alias }, ready: false };
    worker = next;
    void done.then(() => { if (worker === next) worker = undefined; });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-2500); });
    try {
      const deadline = Date.now() + 50_000;
      while (Date.now() < deadline && running(child) && !failure) {
        try {
          const health = await fetch('http://127.0.0.1:' + port + '/health', {
            signal: AbortSignal.timeout(700), redirect: 'error'
          });
          if (!health.ok) {
            await health.body?.cancel();
            await delay(350, undefined, { signal: stopped.signal });
            continue;
          }
          await health.body?.cancel();
          const response = await fetch(baseUrl + '/models', { signal: AbortSignal.timeout(700), redirect: 'error' });
          if (response.ok && (await response.json()).data?.some(({ id }) => id === alias)) {
            next.ready = true;
            return next.options;
          }
        } catch {
          // llama.cpp is still loading the model.
        }
        await delay(350, undefined, { signal: stopped.signal });
      }
      if (stderr || failure) console.warn('llama.cpp:', failure?.message ?? stderr.slice(-500));
      throw new AppError(502, startupMessage);
    } finally {
      if (!next.ready && running(child)) child.kill();
    }
  }

  async function options(model) {
    if (!isConfigured(model)) throw new AppError(503, 'Chọn model đã tải trong Cài đặt AI để dùng llama.cpp.');
    if (worker?.model === model && worker.ready && running(worker.child)) return worker.options;
    return start(model);
  }

  function stopWorker() {
    clearTimeout(idleTimer);
    stopRequested = false;
    if (running(worker?.child)) worker.child.kill();
  }

  function stop() {
    if (jobs) stopRequested = true;
    else stopWorker();
  }

  async function withModel(model, use) {
    stopped.signal.throwIfAborted();
    clearTimeout(idleTimer);
    stopRequested = false;
    jobs++;
    // The worker accepts one inference at a time, including jobs for different teachers and models.
    const task = tail.then(async () => {
      stopped.signal.throwIfAborted();
      return use(await options(model));
    }).finally(() => {
      if (--jobs === 0) {
        if (stopRequested) stopWorker();
        else if (!stopped.signal.aborted && worker?.ready) idleTimer = setTimeout(stopWorker, idleMs).unref();
      }
    });
    tail = task.catch(() => {});
    return task;
  }

  function close() {
    stopped.abort();
    stopWorker();
  }

  return { list, pull, isConfigured, withModel, stop, close };
}
