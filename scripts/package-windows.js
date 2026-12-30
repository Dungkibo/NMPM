import { constants } from 'node:fs';
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const project = fileURLToPath(new URL('../', import.meta.url));
const packageName = 'NMPM-Windows-x64';
const [license, archive = join(project, 'dist', packageName + '.zip')] = process.argv.slice(2);

if (process.platform !== 'win32' || process.arch !== 'x64' || Number(process.versions.node.split('.')[0]) < 24) {
  throw new Error('Cần Node.js Windows x64 phiên bản 24 trở lên để tạo gói.');
}
if (!license || !(await stat(license)).isFile()) {
  throw new Error('Truyền đường dẫn tệp LICENSE của phiên bản Node.js đang dùng.');
}
if (!(await stat(join(project, 'runtime', 'llama', 'llama-server.exe'), { throwIfNoEntry: false }))?.isFile()) {
  throw new Error('Thiếu llama-server.exe portable trong runtime/llama.');
}

const tempRoot = await realpath(tmpdir());
const staging = await mkdtemp(join(tempRoot, 'nmpm-portable-'));
const root = join(staging, packageName);

async function bundle(relative) {
  const destination = join(root, relative);
  await mkdir(dirname(destination), { recursive: true });
  await cp(join(project, relative), destination, { recursive: true, errorOnExist: true, force: false });
}

async function bundlePdfJs(relative) {
  const parts = [
    'package.json',
    'LICENSE',
    'build/pdf.min.mjs',
    'build/pdf.worker.min.mjs',
    'cmaps',
    'standard_fonts'
  ];
  for (const part of parts) await bundle(join(relative, part));
  const wasmDir = join(project, relative, 'wasm');
  for (const name of await readdir(wasmDir)) {
    if (name.endsWith('_nowasm_fallback.js') || name.startsWith('LICENSE')) {
      await bundle(join(relative, 'wasm', name));
    }
  }
}

async function bundleKatex(relative) {
  for (const part of ['package.json', 'LICENSE', 'dist/katex.min.js', 'dist/katex.min.css']) {
    await bundle(join(relative, part));
  }
  const fontDir = join(project, relative, 'dist', 'fonts');
  for (const name of await readdir(fontDir)) {
    if (name.endsWith('.woff2')) await bundle(join(relative, 'dist', 'fonts', name));
  }
}

try {
  await Promise.all([
    ...['Mo-NMPM.cmd', 'HUONG-DAN-CHAY.md',
      'package.json', 'package-lock.json', 'src', 'public',
      'scripts/open-nmpm.cmd', 'scripts/start-desktop.js', 'scripts/render-powerpoint.py', 'runtime/llama'].map(bundle),
    mkdir(join(root, 'runtime'), { recursive: true })
  ]);
  await Promise.all([
    copyFile(process.execPath, join(root, 'runtime', 'node.exe')),
    copyFile(license, join(root, 'runtime', 'LICENSE-Node.js.txt'))
  ]);
  const lock = JSON.parse(await readFile(join(project, 'package-lock.json'), 'utf8'));
  for (const [relative, expected] of Object.entries(lock.packages)) {
    if (!relative || expected.dev || expected.optional) continue;
    if (!/^node_modules\/(?:@[-\w.]+\/)?[-\w.]+$/.test(relative) || expected.link) {
      throw new Error('Gói có cấu trúc phụ thuộc ngoài danh mục hỗ trợ: ' + relative);
    }
    const actual = JSON.parse(await readFile(join(project, relative, 'package.json'), 'utf8'));
    if (actual.version !== expected.version) throw new Error('Sai phiên bản thư viện: ' + relative);
    if (relative === 'node_modules/pdfjs-dist') await bundlePdfJs(relative);
    else if (relative === 'node_modules/katex') await bundleKatex(relative);
    else await bundle(relative);
  }
  const temporaryZip = join(staging, packageName + '.zip');
  const tar = spawnSync('tar.exe', ['-a', '-cf', temporaryZip, '-C', staging, packageName], { stdio: 'inherit' });
  if (tar.error) throw tar.error;
  if (tar.status !== 0) throw new Error('Không tạo được ZIP.');
  const output = resolve(archive);
  await mkdir(dirname(output), { recursive: true });
  await copyFile(temporaryZip, output, constants.COPYFILE_EXCL);
  console.log('Đã tạo ' + output);
} finally {
  const target = await realpath(staging);
  if (dirname(target) === tempRoot && basename(target).startsWith('nmpm-portable-')) {
    await rm(target, { recursive: true });
  }
}
