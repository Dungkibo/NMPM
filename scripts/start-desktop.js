import { spawn } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { startClassroom } from '../src/server.js';

const virtual = /vpn|wireguard|tailscale|vethernet|hyper-v|virtualbox|vmware|docker|wsl|bluetooth/i;
const privateAddress = /^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)/;

async function lanAddress(automatic = false) {
  const addresses = Object.entries(networkInterfaces()).flatMap(([name, entries]) =>
    entries.filter(({ family, internal }) => family === 'IPv4' && !internal)
      .map(({ address }) => ({ name, address })));
  const preferred = process.env.LAN_IP?.trim();
  if (preferred) {
    if (addresses.some(({ address }) => address === preferred)) return preferred;
    throw new Error('LAN_IP phải là IPv4 đang hoạt động trên máy này.');
  }
  const available = [...new Set(addresses.filter(({ name, address }) =>
    !virtual.test(name) && privateAddress.test(address)).map(({ address }) => address))];
  if (automatic) return available[0] ?? '127.0.0.1';
  if (available.length === 1) return available[0];
  if (available.length > 1) {
    if (!process.stdin.isTTY) throw new Error('Có nhiều địa chỉ nội mạng. Mở lại bằng nút LAN để chọn địa chỉ.');
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    try {
      console.log('Chọn IP cùng mạng với điện thoại:');
      available.forEach((address, index) => console.log('  ' + (index + 1) + '. ' + address));
      const selected = Number(await prompt.question('Nhập số rồi nhấn Enter: '));
      if (!Number.isInteger(selected) || !available[selected - 1]) throw new Error('Lựa chọn IP không hợp lệ.');
      return available[selected - 1];
    } finally {
      prompt.close();
    }
  }
  throw new Error('Chưa tìm thấy IPv4 nội mạng. Kết nối máy tính vào Wi-Fi hoặc Ethernet rồi mở lại.');
}

function openBrowser(address) {
  if (process.platform !== 'win32' || process.argv.includes('--no-browser') || process.env.NMPM_NO_BROWSER === '1') return;
  const browser = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', address], {
    detached: true, windowsHide: true, stdio: 'ignore'
  });
  browser.on('error', () => console.log('Mở địa chỉ trên bằng trình duyệt của máy giảng viên.'));
  browser.unref();
}

async function existingApp(host, port) {
  for (const address of new Set([host, '127.0.0.1'])) {
    const origin = 'http://' + address + ':' + port;
    try {
      const response = await fetch(origin + '/api/auth', { redirect: 'error', signal: AbortSignal.timeout(700) });
      if (!response.ok) continue;
      const auth = await response.json();
      if (typeof auth.teacher === 'boolean' && typeof auth.aiConfigured === 'boolean') return { origin, managed: auth.managed };
    } catch {
      // Nothing answering as NMPM at this address.
    }
  }
  return null;
}

async function launch() {
  const managed = process.argv.includes('--managed');
  const reports = process.argv.includes('--reports');
  const ai = process.argv.includes('--ai');
  const lan = !reports && !ai && !process.argv.includes('--local');
  const host = lan ? await lanAddress(managed) : '127.0.0.1';
  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT phải từ 1 đến 65535.');
  if (managed) {
    const existing = await existingApp(host, port);
    if (existing?.managed) {
      openBrowser(existing.origin + '/');
      return;
    }
    if (existing) throw new Error('NMPM đang chạy ở chế độ thường. Đóng bản đang chạy trước khi mở bằng Mo-NMPM.cmd.');
  }
  const publicBaseUrl = host !== '127.0.0.1' ? 'http://' + host + ':' + port : '';
  const address = await startClassroom({ host, port, publicBaseUrl, closeAfterSession: managed });
  if (publicBaseUrl) console.log('Điện thoại cùng mạng có thể mở: ' + publicBaseUrl + '/join');
  openBrowser(address + (reports ? '/reports' : ai ? '/studio?ai=1' : '/'));
}

try {
  await launch();
} catch (error) {
  console.error(error.code === 'EADDRINUSE'
    ? 'Cổng NMPM đang được dùng. Đóng cửa sổ NMPM cũ rồi mở nút bạn muốn dùng.'
    : error.message);
  process.exitCode = 1;
}
