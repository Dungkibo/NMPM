import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const officeVersion = '26.8.2.2';
const buildId = '9dea406ab7695df6325b11b0e19fdca8db4b7276';
const officeHash = '77c4184320308207e34615025d059024ed7a79ae5ad32d4f460d5ee617f521aa';
const redistVersion = '14.52.37025';
const cabHash = 'fdc1722b704bdd0aa487f00a830bebd8ac698e2406099b424bfb5c873dc39e22';
const windows = process.env.SystemRoot || 'C:\\Windows';
const redistFiles = ['msvcp140.dll', 'msvcp140_1.dll', 'msvcp140_2.dll', 'msvcp140_atomic_wait.dll',
  'msvcp140_codecvt_ids.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'vcruntime140_threads.dll'];

const sha256 = buffer => createHash('sha256').update(buffer).digest('hex');

function findLibreOffice() {
  const roots = [process.env.ProgramW6432, process.env.ProgramFiles, join(dirname(windows), 'Program Files')];
  return roots.filter(Boolean).map(path => join(path, 'LibreOffice'))
    .find(path => existsSync(join(path, 'program', 'soffice.exe')));
}

async function findRedistCab() {
  const cache = join(process.env.ProgramData || join(dirname(windows), 'ProgramData'), 'Package Cache');
  const entries = await readdir(cache).catch(() => []);
  return entries.filter(name => name.endsWith('v' + redistVersion))
    .map(name => join(cache, name, 'packages', 'vcRuntimeMinimum_amd64', 'cab1.cab')).find(existsSync);
}

function verifyX64(bytes, name) {
  const pointer = bytes.length >= 64 ? bytes.readUInt32LE(0x3c) : 0;
  if (bytes.toString('ascii', 0, 2) !== 'MZ' || !pointer || pointer + 6 > bytes.length ||
    bytes.readUInt32LE(pointer) !== 0x4550 || bytes.readUInt16LE(pointer + 4) !== 0x8664) {
    throw new Error(name + ' không phải tệp Windows x64.');
  }
}

export async function bundlePowerPoint({ destination, temporary, officePath, cabPath }) {
  const office = officePath ? resolve(officePath) : findLibreOffice();
  const cab = cabPath ? resolve(cabPath) : await findRedistCab();
  if (!office || !cab) throw new Error('Thiếu nguồn đóng gói PowerPoint. Xem mục Tạo gói Windows trong README.');

  const program = join(office, 'program');
  const version = await readFile(join(program, 'version.ini'), 'utf8');
  const executable = await readFile(join(program, 'soffice.exe'));
  verifyX64(executable, 'soffice.exe');
  verifyX64(await readFile(join(program, 'python.exe')), 'python.exe');
  if (!version.split(/\r?\n/).includes('buildid=' + buildId) || sha256(executable) !== officeHash) {
    throw new Error('Nguồn LibreOffice không khớp bản Windows x64 ' + officeVersion + ' của dự án.');
  }
  if (sha256(await readFile(cab)) !== cabHash) {
    throw new Error('Tệp CAB Microsoft Visual C++ x64 không khớp phiên bản ' + redistVersion + ' đã xác minh.');
  }

  await mkdir(destination, { recursive: true });
  for (const relative of ['program', 'share', 'presets', 'readmes', 'CREDITS.fodt', 'LICENSE.html', 'license.txt', 'NOTICE']) {
    await cp(join(office, relative), join(destination, relative), { recursive: true, errorOnExist: true, force: false });
  }
  const redist = join(temporary, 'vc-runtime-x64');
  await mkdir(redist);
  const extraction = spawnSync(join(windows, 'System32', 'expand.exe'), ['-F:*', cab, redist], { windowsHide: true });
  if (extraction.error) throw extraction.error;
  if (extraction.status !== 0) throw new Error('Không giải nén được các DLL Visual C++ từ tệp CAB.');
  for (const name of redistFiles) {
    const file = join(redist, name + '_amd64');
    verifyX64(await readFile(file), name);
    await copyFile(file, join(destination, 'program', name));
  }
  await writeFile(join(destination, 'SOURCES.txt'), [
    'LibreOffice ' + officeVersion + ' for Windows x64, The Document Foundation.',
    'Upstream build: ' + buildId,
    'License texts and third-party notices: LICENSE.html, license.txt and NOTICE in this directory.',
    'LibreOffice is available in source form under the MPL 2.0. See the included licenses for components under other terms.',
    'Corresponding core source: https://download.documentfoundation.org/libreoffice/src/26.8.2/libreoffice-26.8.2.2.tar.xz',
    'Corresponding build revision: https://git.libreoffice.org/core/+/' + buildId,
    'Matching translations and dictionaries: https://download.documentfoundation.org/libreoffice/src/26.8.2/',
    'Upstream dependency sources: https://dev-www.libreoffice.org/src/',
    '',
    'Microsoft Visual C++ Runtime x64 ' + redistVersion + ' is deployed alongside the renderer.',
    'Microsoft redistributable information: https://learn.microsoft.com/en-us/cpp/windows/redistributing-visual-cpp-files',
    ''
  ].join('\r\n'), 'utf8');
}
