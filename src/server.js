import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import QRCode from 'qrcode';
import { importPptx, mediaType } from './authoring.js';
import { createPptxBuffer, readPptxBuffer } from './pptx-basic.js';
import { exportOriginalPptx, getOriginalPptxText, inspectOriginalPptx } from './pptx-original.js';
import { createAiSettings } from './ai-settings.js';
import { createPortableLlama } from './llama-portable.js';
import { createClassroom } from './classroom.js';
import { AppError, fields, maxPptxFileBytes, pptxMime, slide } from './decks.js';
import { backupLimit } from './backup.js';
import { renderPowerPoint } from './powerpoint-layout.js';
import { createS3MediaStore } from './media-store.js';
import { createEventBus } from './event-bus.js';
import { createOidcSso } from './sso-oidc.js';

const publicDir = new URL('../public/', import.meta.url);
const pdfjsDir = fileURLToPath(new URL('../node_modules/pdfjs-dist/', import.meta.url));
const katexDir = fileURLToPath(new URL('../node_modules/katex/dist/', import.meta.url));
const maxPdfImport = 26 * 1024 * 1024;
const maxPdfMedia = 12 * 1024 * 1024;
const assetTypes = {
  '/app.js': 'text/javascript; charset=utf-8',
  '/activities.js': 'text/javascript; charset=utf-8',
  '/ai-panel.js': 'text/javascript; charset=utf-8',
  '/pdf-import.js': 'text/javascript; charset=utf-8',
  '/math-render.js': 'text/javascript; charset=utf-8',
  '/stage1-views.js': 'text/javascript; charset=utf-8',
  '/styles.css': 'text/css; charset=utf-8',
  '/manifest.webmanifest': 'application/manifest+json; charset=utf-8',
  '/icon.svg': 'image/svg+xml; charset=utf-8',
  '/sw.js': 'text/javascript; charset=utf-8'
};

function katexAsset(pathname) {
  if (pathname === '/katex/katex.min.js') return { path: join(katexDir, 'katex.min.js'), type: 'text/javascript; charset=utf-8' };
  if (pathname === '/katex/katex.min.css') return { path: join(katexDir, 'katex.min.css'), type: 'text/css; charset=utf-8' };
  const font = pathname.match(/^\/katex\/fonts\/([A-Za-z0-9_.-]+\.(?:woff2|woff|ttf))$/);
  if (font) {
    const ext = font[1].split('.').pop();
    const type = ext === 'woff2' ? 'font/woff2' : ext === 'woff' ? 'font/woff' : 'font/ttf';
    return { path: join(katexDir, 'fonts', font[1]), type };
  }
  return null;
}

function pdfjsAsset(pathname) {
  if (pathname === '/pdfjs/pdf.min.mjs') {
    return { path: join(pdfjsDir, 'build', 'pdf.min.mjs'), type: 'text/javascript; charset=utf-8' };
  }
  if (pathname === '/pdfjs/pdf.worker.min.mjs') {
    return { path: join(pdfjsDir, 'build', 'pdf.worker.min.mjs'), type: 'text/javascript; charset=utf-8' };
  }
  const cmap = pathname.match(/^\/pdfjs\/cmaps\/([A-Za-z0-9_.-]+\.bcmap)$/);
  if (cmap) return { path: join(pdfjsDir, 'cmaps', cmap[1]), type: 'application/octet-stream' };
  const font = pathname.match(/^\/pdfjs\/standard_fonts\/([A-Za-z0-9_.-]+\.(?:pfb|ttf|otf))$/);
  if (font) return { path: join(pdfjsDir, 'standard_fonts', font[1]), type: 'application/octet-stream' };
  const wasm = pathname.match(/^\/pdfjs\/wasm\/([A-Za-z0-9_.-]+_nowasm_fallback\.js)$/);
  if (wasm) return { path: join(pdfjsDir, 'wasm', wasm[1]), type: 'text/javascript; charset=utf-8' };
  return null;
}
const ttl = 24 * 60 * 60;
const roleCookie = (code) => 'classroom_' + code;
const equals = (a, b) => {
  const first = Buffer.from(a);
  const second = Buffer.from(b);
  return first.length === second.length && timingSafeEqual(first, second);
};

async function bytes(req, limit) {
  if (Number(req.headers['content-length']) > limit) throw new AppError(413, 'Dữ liệu gửi lên quá lớn.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) throw new AppError(413, 'Dữ liệu gửi lên quá lớn.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJson(req, limit = 580_000) {
  if (!req.headers['content-type']?.toLowerCase().startsWith('application/json')) throw new AppError(415, 'Dữ liệu cần ở dạng JSON.');
  const buffer = await bytes(req, limit);
  try {
    const data = JSON.parse(buffer.toString('utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Expected object');
    return data;
  } catch {
    throw new AppError(400, 'Dữ liệu JSON không hợp lệ.');
  }
}

async function readForm(req, limit = 64_000) {
  const buffer = await bytes(req, limit);
  const type = (req.headers['content-type'] ?? '').toLowerCase();
  if (type.startsWith('application/json')) {
    try { return JSON.parse(buffer.toString('utf8')); } catch { throw new AppError(400, 'Dữ liệu JSON không hợp lệ.'); }
  }
  return Object.fromEntries(new URLSearchParams(buffer.toString('utf8')).entries());
}

function readCookie(req, name) {
  return (req.headers.cookie ?? '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith(name + '='))?.slice(name.length + 1);
}

function json(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function sendMedia(req, res, id, { mime, data }) {
  const etag = '"' + id + '"';
  const cache = { ETag: etag, 'Cache-Control': 'private, no-cache', Vary: 'Cookie' };
  if (req.headers['if-none-match']?.split(',').some(value => {
    const tag = value.trim();
    return tag === '*' || tag === etag || tag === 'W/' + etag;
  })) {
    res.writeHead(304, cache);
    return res.end();
  }
  res.writeHead(200, { ...cache, 'Content-Type': mime, 'Content-Length': data.length });
  res.end(data);
}

function rejectOversized(req, res, message) {
  const body = JSON.stringify({ error: message });
  res.writeHead(413, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    Connection: 'close'
  });
  if (req.readableEnded) return res.end(body);
  res.write(body);
  // Give Windows a bounded interval to drain the upload before closing the socket.
  const deadline = setTimeout(() => res.end(), 1000).unref();
  const finish = () => {
    clearTimeout(deadline);
    res.end();
  };
  req.once('end', finish);
  res.once('close', () => {
    clearTimeout(deadline);
    req.off('end', finish);
  });
  req.resume();
}

function reportCsv(report) {
  const rows = [['Loại', 'Slide', 'Tiêu đề slide', 'Lượt quiz', 'Nội dung', 'Lượt nộp',
    'Trả lời đúng', 'Tỷ lệ đúng (%)', 'Em hiểu', 'Em chưa rõ', 'Trạng thái', 'Lựa chọn sai phổ biến']];
  rows.push(['Phiên', '', '', '', report.title, report.participants, '', '', '', '', report.ended ? 'Đã kết thúc' : 'Đang chạy']);
  for (const slide of report.slides) {
    rows.push(['Slide', slide.index + 1, slide.title, '', '', '', '', '', slide.understood, slide.unclear, '']);
    for (const round of slide.rounds) {
      const percent = round.submissions ? Math.round(100 * round.correct / round.submissions) : '';
      rows.push(['Quiz', slide.index + 1, slide.title, round.number, round.question, round.submissions,
        round.correct, percent, '', '', { open: 'Đang mở', closed: 'Đã đóng', published: 'Đã công bố' }[round.phase],
        round.commonWrong ? round.commonWrong.option + ' (' + round.commonWrong.count + ')' : '']);
    }
  }
  for (const question of report.openQuestions) {
    rows.push(['Câu hỏi', '', '', '', question.message, '', '', '', '', '',
      question.status === 'later' ? 'Để cuối buổi' : 'Chưa trả lời']);
  }
  if (report.exitTicket) {
    for (const answer of report.exitTicket.replies) {
      rows.push(['Phiếu cuối buổi', '', '', '', answer, '', '', '', '', '', '']);
    }
  }
  if (report.attendance?.length) {
    for (const rec of report.attendance) {
      rows.push(['Điểm danh', '', '', '', rec.studentCode + ' — ' + rec.name, '', '', '', '', '', new Date(rec.checkedAt).toLocaleString('vi-VN')]);
    }
  }
  return '\ufeff' + rows.map(row => rows[0].map((_, index) => row[index] ?? '').map(value => {
    let cell = String(value);
    if (/^[\s\u0000-\u001f]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(cell)) cell = "'" + cell;
    return '"' + cell.replaceAll('"', '""') + '"';
  }).join(',')).join('\r\n') + '\r\n';
}

function courseAttendanceCsv(summary) {
  const rows = [['MSSV', 'Họ tên', 'Số buổi có mặt', 'Tổng buổi điểm danh', 'Tỷ lệ chuyên cần (%)']];
  for (const row of summary.roster) {
    rows.push([row.studentCode, row.name, row.present, row.totalSessions, row.rate]);
  }
  return '\ufeff' + rows.map(row => row.map(value => {
    let cell = String(value ?? '');
    if (/^[\s\u0000-\u001f]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(cell)) cell = "'" + cell;
    return '"' + cell.replaceAll('"', '""') + '"';
  }).join(',')).join('\r\n') + '\r\n';
}

export async function createApp({
  database = ':memory:',
  teacherPassword,
  publicBaseUrl,
  ai,
  ollamaBaseUrl,
  portableLlama,
  renderSlides = renderPowerPoint,
  closeAfterSession = false,
  allowLanRegister = false,
  inviteCode = '',
  shareServerAi = false,
  trustProxy = false,
  mediaQuota,
  mediaStore,
  redisUrl = '',
  sso,
  ltiFetcher,
  billingWebhookSecret = '',
  vnpay,
  aiMonthlyCredits = 0,
  maxRoomStreams = 300,
  joinRateLimit = 120
} = {}) {
  const publicOrigin = publicBaseUrl ? new URL(publicBaseUrl).origin : '';
  if (publicOrigin && !/^https?:\/\//.test(publicOrigin)) throw new Error('PUBLIC_BASE_URL must use HTTP or HTTPS.');
  if (database !== ':memory:') await mkdir(dirname(resolve(database)), { recursive: true });
  const readAsset = (name) => readFile(new URL(name.slice(1), publicDir));
  const classroom = createClassroom(database, {
    ...(mediaQuota ? { mediaQuota } : {}),
    ...(mediaStore ? { mediaStore } : {}),
    ...(ltiFetcher ? { ltiFetcher } : {}),
    billingWebhookSecret,
    vnpay
  });
  const oidc = createOidcSso(sso);
  const effectiveMediaQuota = mediaQuota ?? 18 * 1024 * 1024;
  const teacherInvite = typeof inviteCode === 'string' ? inviteCode.trim() : '';
  const currentInviteCode = () => {
    const stored = classroom.stage1.storedInviteCode();
    return stored !== null ? stored : teacherInvite;
  };
  const portable = portableLlama ?? createPortableLlama({
    modelDirectory: database === ':memory:' ? undefined : join(dirname(resolve(database)), 'models')
  });
  const accounts = classroom.accounts;
  const aiByTeacher = new Map();
  const streams = new Map();
  const attempts = new Map();
  const qrCache = new Map();
  const startedRooms = new Set();
  const shutdownSignal = new AbortController();
  let shutdownTimer;
  let shutdownRequested = false;
  let closing;

  function trackRoom(code) {
    if (!closeAfterSession) return;
    startedRooms.add(code);
    clearTimeout(shutdownTimer);
  }

  function settingsFor(teacher) {
    if (!aiByTeacher.has(teacher.id)) {
      const initial = teacher.primary || shareServerAi ? ai : { fetcher: ai?.fetcher };
      aiByTeacher.set(teacher.id, createAiSettings({
        initial, ollamaBaseUrl, previous: classroom.aiPreferences(teacher.id), portable,
        save: (preferences) => classroom.saveAiPreferences(teacher.id, preferences)
      }));
    }
    return aiByTeacher.get(teacher.id);
  }

  function stamp(scope, value) {
    return createHmac('sha256', classroom.secret).update(scope + ':' + value).digest('base64url');
  }

  function sign(scope, id) {
    const value = id + '.' + (Math.floor(Date.now() / 1000) + ttl);
    return value + '.' + stamp(scope, value);
  }

  function identify(req, name, scope) {
    const token = readCookie(req, name);
    const parts = token?.split('.');
    if (parts?.length !== 3) return null;
    const [id, expiry, signature] = parts;
    if (!/^\d+$/.test(expiry) || Number(expiry) <= Date.now() / 1000 || !equals(signature, stamp(scope, id + '.' + expiry))) return null;
    return id;
  }

  const currentTeacher = (req) => accounts.session(identify(req, 'classroom_host', 'host'));
  function requireHost(req) {
    const teacher = currentTeacher(req);
    if (!teacher) throw new AppError(401, 'Đăng nhập giảng viên để tiếp tục.');
    return teacher;
  }

  function requireRoomOwner(req, code) {
    const teacher = requireHost(req);
    if (!classroom.ownsRoom(code, teacher.id)) throw new AppError(404, 'Không tìm thấy phiên học trong tài khoản của bạn.');
    return teacher;
  }

  const normalizeIp = (ip) => ip?.replace(/^::ffff:/, '').trim() ?? '';
  const isLoopback = (ip) => ['127.0.0.1', '::1'].includes(ip);

  function clientIp(req) {
    const remote = normalizeIp(req.socket.remoteAddress);
    if (trustProxy && isLoopback(remote)) {
      const forwarded = req.headers['x-forwarded-for']?.split(',')[0]?.trim();
      if (forwarded) return normalizeIp(forwarded);
    }
    return remote;
  }

  function onHostComputer(req) {
    const remote = normalizeIp(req.socket.remoteAddress);
    const local = normalizeIp(req.socket.localAddress);
    if (trustProxy && isLoopback(remote) && req.headers['x-forwarded-for']) {
      return isLoopback(clientIp(req));
    }
    return Boolean(remote && ['127.0.0.1', '::1', local].includes(remote));
  }

  function isSecureRequest(req, url) {
    const remote = normalizeIp(req.socket.remoteAddress);
    const forwardedHttps = trustProxy && isLoopback(remote) &&
      req.headers['x-forwarded-proto']?.split(',')[0]?.trim().toLowerCase() === 'https';
    return Boolean(req.socket.encrypted || forwardedHttps || publicOrigin === 'https://' + url.host);
  }

  function canRequestShutdown(req, teacher) {
    return closeAfterSession && (teacher.primary || onHostComputer(req));
  }

  function throttleKey(key, limit) {
    const previous = attempts.get(key);
    const entry = previous?.until > Date.now() ? previous : { count: 0, until: Date.now() + 60_000 };
    if (entry.count >= limit) throw new AppError(429, 'Thử lại sau một phút.');
    entry.count++;
    attempts.set(key, entry);
    return key;
  }

  function throttle(req, action, limit) {
    return throttleKey(action + ':' + clientIp(req), limit);
  }

  function canUseAi(req, teacher, settings) {
    return teacher.primary || onHostComputer(req) || !settings.isLocal();
  }

  function requireAdmin(req) {
    const teacher = requireHost(req);
    if (!teacher.id || !teacher.primary) throw new AppError(403, 'Chỉ tài khoản quản trị trường mới truy cập được mục này.');
    return teacher;
  }

  function authView(req, teacher = currentTeacher(req)) {
    const settings = teacher && settingsFor(teacher);
    const onHost = onHostComputer(req);
    const hasTeachers = accounts.hasTeachers();
    const activeInvite = currentInviteCode();
    return {
      teacher: Boolean(teacher), name: teacher?.name ?? '', needsSetup: !hasTeachers,
      isAdmin: Boolean(teacher?.id && teacher.primary),
      aiConfigured: Boolean(settings && canUseAi(req, teacher, settings) && settings.view().configured),
      aiQuota: teacher ? classroom.aiStage2.quota(teacher.id, aiMonthlyCredits) : null,
      sso: oidc.enabled ? { name: oidc.providerName } : null,
      canBackup: Boolean(teacher?.id && teacher.primary && onHost),
      canRestore: onHost && classroom.backup.available(),
      canRegister: Boolean(onHost || (hasTeachers && (allowLanRegister || activeInvite))),
      inviteRequired: Boolean(!onHost && hasTeachers && activeInvite),
      managed: closeAfterSession
    };
  }

  function disconnectSessions(matches) {
    for (const [code, peers] of streams) {
      for (const peer of peers) if (peer.sessionId && matches(peer.sessionId)) closePeer(code, peer);
    }
  }
  const studentId = (req, code) => identify(req, roleCookie(code), 'student:' + code);
  const requireStudent = (req, code) => {
    const student = classroom.studentById(code, studentId(req, code));
    if (!student) throw new AppError(401, 'Tham gia phiên học để tiếp tục.');
    return student;
  };
  const setCookie = (req, res, url, name, token, age = ttl) => {
    const secure = isSecureRequest(req, url);
    res.setHeader('Set-Cookie', name + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age + (secure ? '; Secure' : ''));
  };

  function snapshot(peer, code, state = classroom.view(code, peer.role, peer.student)) {
    return {
      ...state,
      ...(peer.role === 'host' ? { closeAfterSession: peer.canRequestShutdown } : {}),
      joinUrl: peer.origin + '/join/' + code
    };
  }

  function removePeer(code, peer) {
    clearTimeout(peer.expiration);
    const peers = streams.get(code);
    if (peers?.delete(peer) && !peers.size) streams.delete(code);
  }

  function closePeer(code, peer, destroy = false) {
    removePeer(code, peer);
    if (peer.res.destroyed) return;
    if (destroy) peer.res.destroy();
    else if (!peer.res.writableEnded) peer.res.end();
  }

  function writePeer(code, peer, payload) {
    const { res } = peer;
    if (res.destroyed || res.writableEnded || res.writableFinished || res.writableLength > 900_000) {
      closePeer(code, peer, true);
      return false;
    }
    try {
      res.write(payload);
      return true;
    } catch {
      closePeer(code, peer, true);
      return false;
    }
  }

  function localBroadcast(code) {
    const peers = streams.get(code);
    if (!peers) return;
    const batch = classroom.prepareBroadcast(code);
    for (const peer of peers) {
      if (batch.restricted && peer.role === 'projector' && !peer.teacher) {
        closePeer(code, peer, true);
        continue;
      }
      const state = snapshot(peer, code, batch.view(peer.role, peer.student));
      const payload = JSON.stringify(state);
      if (payload !== peer.lastPayload && writePeer(code, peer, 'event: state\ndata: ' + payload + '\n\n')) {
        peer.lastPayload = payload;
      }
      if (state.ended) closePeer(code, peer);
    }
  }

  const eventBus = createEventBus({ redisUrl, onRoomEvent: localBroadcast });
  const broadcast = (code) => eventBus.publishRoom(code);

  const groupTimer = setInterval(() => {
    for (const code of classroom.expireGroups()) broadcast(code);
    for (const code of classroom.stage1.rotateAttendanceRooms()) broadcast(code);
  }, 1000).unref();

  const heartbeat = setInterval(() => {
    for (const [code, peers] of streams) {
      for (const peer of peers) writePeer(code, peer, ': heartbeat\n\n');
    }
    const time = Date.now();
    for (const [ip, entry] of attempts) if (entry.until < time) attempts.delete(ip);
    accounts.expireSessions();
  }, 20_000).unref();

  async function route(req, res) {
    const forwardedProto = trustProxy && isLoopback(normalizeIp(req.socket.remoteAddress))
      ? req.headers['x-forwarded-proto']?.split(',')[0]?.trim().toLowerCase() : '';
    const scheme = req.socket.encrypted || forwardedProto === 'https' ? 'https://' : 'http://';
    const url = new URL(req.url, scheme + (req.headers.host ?? 'localhost'));
    const { pathname } = url;
    const method = req.method;
    const origin = publicOrigin || url.origin;
    const isExternalSignedPost = method === 'POST' && ['/api/lti/login', '/api/lti/launch', '/api/billing/webhook'].includes(pathname);
    if (!isExternalSignedPost && ['POST', 'PUT', 'DELETE'].includes(method) && (req.headers['sec-fetch-site'] === 'cross-site' ||
        (req.headers.origin && req.headers.origin !== url.origin && req.headers.origin !== publicOrigin))) {
      throw new AppError(403, 'Yêu cầu phải xuất phát từ ứng dụng.');
    }

    // --- Stage 3: Tenant branding, PowerPoint Add-in manifest, Billing & Webhook ---
    if (pathname === '/api/tenant' && method === 'GET') {
      const slug = url.searchParams.get('slug') || req.headers['x-tenant'] || 'default';
      const t = classroom.saas.getTenant(slug);
      return json(res, { id: t.id, slug: t.slug, name: t.name, primaryColor: t.primary_color, plan: t.plan });
    }
    if (pathname === '/api/addin/manifest.xml' && method === 'GET') {
      const xml = classroom.saas.powerPointAddinManifest(origin);
      res.writeHead(200, {
        'Content-Type': 'application/xml; charset=utf-8',
        'Content-Disposition': 'attachment; filename="nmpm-powerpoint-addin-manifest.xml"'
      });
      return res.end(xml);
    }
    if (pathname === '/api/billing/webhook' && method === 'POST') {
      const rawBody = (await bytes(req, 64_000)).toString('utf8');
      const result = classroom.saas.processWebhook(rawBody, req.headers['x-billing-signature']);
      classroom.saas.logAudit({
        tenantId: result.order.tenant_id,
        actorName: 'billing-webhook',
        action: 'billing.webhook.' + result.order.status,
        target: result.order.reference,
        ip: clientIp(req),
        details: { plan: result.order.plan, amountVnd: result.order.amount_vnd, alreadyProcessed: result.alreadyProcessed }
      });
      return json(res, { ok: true, status: result.order.status, plan: result.order.plan });
    }
    if (pathname === '/api/billing/plans' && method === 'GET') {
      requireAdmin(req);
      const tenant = classroom.saas.getTenant('default');
      const orders = classroom.saas.listOrders(tenant.id).map(order => ({
        ...order,
        ...(order.status === 'pending' ? classroom.saas.buildCheckoutUrl(order, { origin, ip: clientIp(req) }) : {})
      }));
      return json(res, {
        tenant: { id: tenant.id, name: tenant.name, plan: tenant.plan, seatLimit: tenant.seat_limit, expiresAt: tenant.expires_at },
        vnpayConfigured: classroom.saas.vnpayConfigured,
        plans: classroom.saas.plans,
        orders
      });
    }
    if (pathname === '/api/billing/checkout' && method === 'POST') {
      const admin = requireAdmin(req);
      const order = classroom.saas.createCheckoutOrder('default', await readJson(req));
      const payment = classroom.saas.buildCheckoutUrl(order, { origin, ip: clientIp(req) });
      classroom.saas.logAudit({
        actorId: admin.id, actorName: admin.name, action: 'billing.checkout',
        target: order.reference, ip: clientIp(req),
        details: { plan: order.plan, months: order.months, amountVnd: order.amount_vnd, paymentMode: payment.paymentMode }
      });
      return json(res, { ...order, ...payment }, 201);
    }
    if (pathname === '/api/billing/vnpay-return' && method === 'GET') {
      const result = classroom.saas.verifyVnpayReturn(url.searchParams);
      classroom.saas.logAudit({
        tenantId: result.order.tenant_id, actorName: 'vnpay-return',
        action: result.paid ? 'billing.vnpay.paid' : 'billing.vnpay.failed',
        target: result.order.reference, ip: clientIp(req), details: { code: result.code }
      });
      res.writeHead(302, { Location: `/billing?${result.paid ? 'paid' : 'failed'}=${encodeURIComponent(result.order.reference)}` });
      return res.end();
    }
    const billingOrderMatch = pathname.match(/^\/api\/billing\/orders\/([0-9a-f-]{36})(?:\/(complete|cancel))?$/);
    if (billingOrderMatch) {
      const admin = requireAdmin(req);
      const [, orderId, action] = billingOrderMatch;
      if (!action && method === 'GET') {
        const order = classroom.saas.getOrder(orderId);
        return json(res, {
          ...order,
          vnpayConfigured: classroom.saas.vnpayConfigured,
          ...(order.status === 'pending' ? classroom.saas.buildCheckoutUrl(order, { origin, ip: clientIp(req) }) : {})
        });
      }
      if (action === 'complete' && method === 'POST') {
        if (classroom.saas.vnpayConfigured) {
          throw new AppError(409, 'Máy chủ đang dùng cổng VNPay thật. Hoàn tất thanh toán trên trang VNPay.');
        }
        const result = classroom.saas.completeOrder(orderId);
        classroom.saas.logAudit({
          actorId: admin.id, actorName: admin.name, action: 'billing.local.paid',
          target: result.order.reference, ip: clientIp(req), details: { plan: result.order.plan }
        });
        return json(res, { ok: true, order: result.order, plan: result.order.plan });
      }
      if (action === 'cancel' && method === 'POST') {
        const order = classroom.saas.cancelOrder(orderId);
        classroom.saas.logAudit({
          actorId: admin.id, actorName: admin.name, action: 'billing.order.canceled',
          target: order.reference, ip: clientIp(req)
        });
        return json(res, { ok: true, order });
      }
    }
    if (pathname === '/api/saas/tenants') {
      const admin = requireAdmin(req);
      if (method === 'GET') return json(res, classroom.saas.listTenants());
      if (method === 'POST') {
        const created = classroom.saas.createTenant(await readJson(req));
        classroom.saas.logAudit({ actorId: admin.id, actorName: admin.name, action: 'tenant.create', target: created.slug, ip: clientIp(req) });
        return json(res, created, 201);
      }
    }
    const tenantMatch = pathname.match(/^\/api\/saas\/tenants\/([a-z0-9-]+)$/);
    if (tenantMatch && method === 'PUT') {
      const admin = requireAdmin(req);
      const updated = classroom.saas.updateTenant(tenantMatch[1], await readJson(req));
      classroom.saas.logAudit({ actorId: admin.id, actorName: admin.name, action: 'tenant.update', target: updated.slug, ip: clientIp(req) });
      return json(res, updated);
    }
    if (pathname === '/api/admin/audit-logs' && method === 'GET') {
      requireAdmin(req);
      return json(res, classroom.saas.listAuditLogs('default', url.searchParams.get('limit')));
    }
    if (pathname === '/api/admin/purge-student-data' && method === 'POST') {
      const admin = requireAdmin(req);
      const data = await readJson(req);
      const purged = classroom.saas.purgeOldStudentData(data.olderThanDays ?? 0);
      classroom.saas.logAudit({
        actorId: admin.id, actorName: admin.name, action: 'privacy.purge_students',
        target: 'olderThanDays=' + (data.olderThanDays ?? 0), ip: clientIp(req), details: purged
      });
      return json(res, purged);
    }

    // --- OIDC SSO ---
    if (pathname === '/api/auth/sso/login' && method === 'GET') {
      throttle(req, 'sso-login', 20);
      const { url: redirectUrl } = await oidc.startLogin(origin + '/api/auth/sso/callback');
      res.writeHead(302, { Location: redirectUrl });
      return res.end();
    }
    if (pathname === '/api/auth/sso/callback' && method === 'GET') {
      throttle(req, 'sso-callback', 20);
      const identity = await oidc.handleCallback({
        code: url.searchParams.get('code') ?? '',
        state: url.searchParams.get('state') ?? ''
      });
      const teacher = await accounts.findOrCreateExternal(identity);
      const session = accounts.openSession(teacher.id, ttl * 1000);
      setCookie(req, res, url, 'classroom_host', sign('host', session));
      res.writeHead(302, { Location: '/studio' });
      return res.end();
    }

    // --- LTI 1.3 LMS Integration ---
    if (pathname === '/api/lti/jwks' && method === 'GET') {
      return json(res, classroom.lti.toolJwks());
    }
    if (pathname === '/api/lti/login' && ['GET', 'POST'].includes(method)) {
      const params = method === 'GET' ? Object.fromEntries(url.searchParams.entries()) : await readForm(req);
      const { redirectUrl } = classroom.lti.loginInitiation(params, origin + '/api/lti/launch');
      res.writeHead(302, { Location: redirectUrl });
      return res.end();
    }
    if (pathname === '/api/lti/launch' && method === 'POST') {
      const params = await readForm(req);
      const launch = await classroom.lti.verifyLaunch(params);
      if (!launch.isInstructor) {
        res.writeHead(302, { Location: '/join' });
        return res.end();
      }
      const teacher = await accounts.findOrCreateExternal({
        subject: launch.subject, issuer: launch.platform.issuer, email: launch.email, name: launch.name
      });
      let linkedCourse = classroom.stage1.listCourses(teacher.id).find(c => c.code === launch.courseCode.toUpperCase());
      if (!linkedCourse) {
        linkedCourse = classroom.stage1.saveCourse(null, { code: launch.courseCode, name: launch.courseName, term: 'LMS LTI 1.3' }, teacher.id);
      }
      classroom.lti.linkCourse({
        courseId: linkedCourse.id,
        platformId: launch.platform.id,
        contextId: launch.contextId,
        lineitemUrl: launch.lineitemUrl
      });
      const session = accounts.openSession(teacher.id, ttl * 1000);
      setCookie(req, res, url, 'classroom_host', sign('host', session));
      res.writeHead(302, { Location: '/course/' + linkedCourse.id });
      return res.end();
    }

    if (pathname === '/api/auth/register' && method === 'POST') {
      throttle(req, 'register', 5);
      classroom.saas.checkSeatAvailable('default');
      const { name } = await accounts.register(await readJson(req), onHostComputer(req), {
        allowLanRegister, inviteCode: currentInviteCode()
      });
      aiByTeacher.delete(null);
      disconnectSessions((session) => !accounts.session(session));
      classroom.saas.logAudit({ actorName: name, action: 'teacher.register', target: name, ip: clientIp(req) });
      return json(res, { name }, 201);
    }

    if (pathname === '/api/courses') {
      const { id } = requireHost(req);
      if (method === 'GET') return json(res, classroom.stage1.listCourses(id));
      if (method === 'POST') return json(res, classroom.stage1.saveCourse(null, await readJson(req), id), 201);
    }
    const courseMatch = pathname.match(/^\/api\/courses\/([0-9a-f-]{36})(?:\/(summary|attendance-csv|lti-sync))?$/);
    if (courseMatch) {
      const { id: owner } = requireHost(req);
      const [, courseId, sub] = courseMatch;
      if (!sub && method === 'PUT') return json(res, classroom.stage1.saveCourse(courseId, await readJson(req), owner));
      if (!sub && method === 'DELETE') {
        classroom.stage1.deleteCourse(courseId, owner);
        return json(res, { ok: true });
      }
      if (sub === 'summary' && method === 'GET') {
        const summary = classroom.stage1.courseSummary(courseId, owner);
        const ltiLink = classroom.lti.getCourseLink(courseId);
        return json(res, { ...summary, lti: ltiLink ? { platformName: ltiLink.platformName, canSyncGrades: Boolean(ltiLink.lineitemUrl && ltiLink.tokenEndpoint) } : null });
      }
      if (sub === 'lti-sync' && method === 'POST') {
        const summary = classroom.stage1.courseSummary(courseId, owner);
        const scores = summary.roster.map(r => ({ userId: r.studentCode, score: r.rate, comment: `Chuyên cần ${r.present}/${r.totalSessions} buổi` }));
        if (!scores.length) throw new AppError(400, 'Chưa có dữ liệu điểm danh sinh viên để đồng bộ sang LMS.');
        return json(res, await classroom.lti.syncGrades(courseId, scores));
      }
      if (sub === 'attendance-csv' && method === 'GET') {
        const summary = classroom.stage1.courseSummary(courseId, owner);
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="chuyen-can-' + summary.course.code.replace(/[^A-Za-z0-9_-]/g, '_') + '.csv"'
        });
        return res.end(courseAttendanceCsv(summary));
      }
    }

    if (pathname === '/api/admin/overview' && method === 'GET') {
      requireAdmin(req);
      const overview = classroom.stage1.adminOverview({
        mediaQuota: effectiveMediaQuota, maxRoomStreams, joinRateLimit, allowLanRegister, shareServerAi, envInviteCode: teacherInvite
      });
      return json(res, {
        ...overview,
        teachers: overview.teachers.map(t => ({ ...t, aiQuota: classroom.aiStage2.quota(t.id, aiMonthlyCredits) })),
        ltiPlatforms: classroom.lti.listPlatforms(),
        infrastructure: {
          storageMode: classroom.storageMode,
          eventBusMode: eventBus.mode,
          ssoEnabled: oidc.enabled,
          ssoProvider: oidc.providerName,
          aiMonthlyCredits
        }
      });
    }
    if (pathname === '/api/admin/lti-platforms') {
      requireAdmin(req);
      if (method === 'GET') return json(res, classroom.lti.listPlatforms());
      if (method === 'POST') return json(res, classroom.lti.savePlatform(await readJson(req)), 201);
    }
    const adminLtiMatch = pathname.match(/^\/api\/admin\/lti-platforms\/([0-9a-f-]{36})$/);
    if (adminLtiMatch && method === 'DELETE') {
      requireAdmin(req);
      classroom.lti.deletePlatform(adminLtiMatch[1]);
      return json(res, { ok: true });
    }
    if (pathname === '/api/admin/teachers' && method === 'POST') {
      const admin = requireAdmin(req);
      const body = await readJson(req);
      const tenant = body.tenantId ? classroom.saas.getTenantStrict(body.tenantId) : classroom.saas.getTenant('default');
      classroom.saas.checkSeatAvailable(tenant.id);
      const { id, name } = await accounts.register(body, true, { tenantId: tenant.id });
      classroom.saas.logAudit({
        actorId: admin.id, actorName: admin.name, action: 'admin.teacher.create',
        target: name, ip: clientIp(req), details: { tenant: tenant.slug }
      });
      return json(res, { id, name, tenantId: tenant.id }, 201);
    }
    const adminTeacherMatch = pathname.match(/^\/api\/admin\/teachers\/([0-9a-f-]{36})$/);
    if (adminTeacherMatch && method === 'PUT') {
      const admin = requireAdmin(req);
      const body = await readJson(req);
      const updated = await accounts.updateAccount(adminTeacherMatch[1], body);
      if (body.aiMonthlyLimit !== undefined) classroom.aiStage2.setTeacherLimit(adminTeacherMatch[1], body.aiMonthlyLimit);
      disconnectSessions((session) => !accounts.session(session));
      classroom.saas.logAudit({
        actorId: admin.id, actorName: admin.name, action: 'admin.teacher.update',
        target: updated.name, ip: clientIp(req),
        details: { disabled: Boolean(updated.disabled), resetPassword: body.password !== undefined, aiMonthlyLimit: body.aiMonthlyLimit }
      });
      return json(res, {
        id: updated.id, name: updated.name, disabled: Boolean(updated.disabled),
        aiQuota: classroom.aiStage2.quota(updated.id, aiMonthlyCredits)
      });
    }
    if (pathname === '/api/admin/settings' && method === 'PUT') {
      const admin = requireAdmin(req);
      const data = await readJson(req);
      const invite = classroom.stage1.setStoredInviteCode(data.inviteCode);
      classroom.saas.logAudit({ actorId: admin.id, actorName: admin.name, action: 'admin.invite.update', target: invite ? 'set' : 'cleared', ip: clientIp(req) });
      return json(res, { inviteCode: invite });
    }

    if (pathname === '/api/backup' && method === 'GET') {
      const teacher = requireHost(req);
      if (!onHostComputer(req) || !teacher.id || !teacher.primary) throw new AppError(403, 'Sao lưu bằng tài khoản chính trên máy chủ.');
      const archive = classroom.backup.create();
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="NMPM-SaoLuu-' + new Date().toISOString().slice(0, 10) + '.json"'
      });
      return res.end(archive);
    }
    if (pathname === '/api/backup/restore' && method === 'POST') {
      if (!onHostComputer(req)) throw new AppError(403, 'Khôi phục trên máy đang chạy NMPM.');
      if (!classroom.backup.available()) throw new AppError(409, 'Mở một bản NMPM mới giải nén để khôi phục.');
      throttle(req, 'restore', 4);
      classroom.backup.restore(await readJson(req, backupLimit));
      aiByTeacher.clear();
      disconnectSessions((session) => !accounts.session(session));
      return json(res, { ok: true });
    }

    if (pathname === '/api/auth') {
      if (method === 'GET') return json(res, authView(req));
      if (method === 'POST') {
        const attempt = throttle(req, 'login', 12);
        const data = await readJson(req);
        const legacy = data.name === undefined && !accounts.hasTeachers() && typeof teacherPassword === 'string' &&
          teacherPassword.length > 0 && typeof data.password === 'string' && equals(data.password, teacherPassword);
        const teacher = legacy ? { id: null } : await accounts.authenticate(data);
        if (!teacher) throw new AppError(401, 'Tên đăng nhập hoặc mật khẩu chưa đúng.');
        attempts.delete(attempt);
        const session = accounts.openSession(teacher.id, ttl * 1000);
        setCookie(req, res, url, 'classroom_host', sign('host', session));
        return json(res, authView(req, accounts.session(session)));
      }
      if (method === 'DELETE') {
        const teacher = currentTeacher(req);
        if (teacher) {
          accounts.closeSession(teacher.sessionId);
          disconnectSessions((session) => session === teacher.sessionId);
        }
        setCookie(req, res, url, 'classroom_host', '', 0);
        return json(res, { ok: true });
      }
    }

    if (pathname === '/api/decks') {
      const { id } = requireHost(req);
      if (method === 'GET') return json(res, classroom.listDecks(id));
      if (method === 'POST') return json(res, classroom.saveDeck(null, await readJson(req), id), 201);
    }
    const deckMatch = pathname.match(/^\/api\/decks\/([a-z0-9-]+)$/);
    if (deckMatch) {
      const { id } = requireHost(req);
      if (method === 'GET') return json(res, classroom.getDeck(deckMatch[1], id));
      if (method === 'PUT') return json(res, classroom.saveDeck(deckMatch[1], await readJson(req), id));
    }
    const pptxTextMatch = pathname.match(/^\/api\/pptx-source\/([0-9a-f-]{36})\/slides\/([0-9]{1,2})$/);
    if (pptxTextMatch && method === 'GET') {
      const { id } = requireHost(req);
      const source = await classroom.mediaAsync(pptxTextMatch[1], id, true);
      return json(res, await getOriginalPptxText(source.data, Number(pptxTextMatch[2])));
    }
    const deckPptxMatch = pathname.match(/^\/api\/decks\/([a-z0-9-]+)\/pptx$/);
    if (deckPptxMatch && method === 'GET') {
      const teacher = requireHost(req);
      const deck = classroom.getDeck(deckPptxMatch[1], teacher.id);
      const source = deck.pptxSource && await classroom.mediaAsync(deck.pptxSource.id, teacher.id, true);
      const buffer = source ? await exportOriginalPptx(source.data, deck.slides) : createPptxBuffer({
        title: deck.title,
        author: teacher.name ?? '',
        slides: deck.slides.map(({ layout, title, body, notes }) => ({
          layout: layout === 'title' ? 'title' : 'content',
          title,
          body,
          notes
        }))
      });
      const safeName = (deck.title || 'bai-giang')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'bai-giang';
      res.writeHead(200, {
        'Content-Type': pptxMime,
        'Content-Disposition': `attachment; filename="${safeName}.pptx"`,
        'Content-Length': buffer.length
      });
      return res.end(buffer);
    }
    if (pathname === '/api/quiz-library' && method === 'POST') {
      const { id } = requireHost(req);
      const data = await readJson(req);
      return json(res, { id: classroom.saveQuiz(fields(data.deckId, 64, 'mã bài giảng'),
        fields(data.slideId, 64, 'mã slide'), id) }, 201);
    }

    if (pathname === '/api/import/pptx' && method === 'POST') {
      const { id: owner } = requireHost(req);
      if (req.headers['content-type'] !== pptxMime) {
        throw new AppError(415, 'Chọn một tệp .pptx.');
      }
      const buffer = await bytes(req, maxPptxFileBytes);
      const entries = [];
      const slides = await importPptx(buffer, {
        addImage(mime, data) {
          const id = randomUUID();
          entries.push({ id, mime, data });
          return id;
        }
      });
      let pptxSource;
      try {
        const notes = await inspectOriginalPptx(buffer);
        if (notes.length !== slides.length) throw new Error('Unexpected PowerPoint slide count');
        slides.forEach((item, index) => { item.notes = notes[index].slice(0, 3000).trim(); });
        pptxSource = { id: randomUUID(), slideIds: slides.map(item => item.id) };
        entries.push({ id: pptxSource.id, mime: pptxMime, data: buffer });
      } catch {
        // Legacy imports can still provide editable text when the original package cannot be retained.
        const basic = await readPptxBuffer(buffer).catch(() => null);
        if (basic) slides.forEach((item, index) => { item.notes = basic.slides[index]?.notes.slice(0, 3000) ?? item.notes; });
      }
      if (res.destroyed) return;
      const disconnect = new AbortController();
      const cancel = () => disconnect.abort();
      const signal = AbortSignal.any([shutdownSignal.signal, disconnect.signal]);
      if (signal.aborted) throw new AppError(503, 'Máy chủ đang đóng. Hãy mở lại NMPM để nhập PowerPoint.');
      res.once('close', cancel);
      let previews;
      try {
        previews = await renderSlides(buffer, slides.length, { signal });
      } finally {
        res.off('close', cancel);
      }
      if (res.destroyed || disconnect.signal.aborted) return;
      if (shutdownSignal.signal.aborted) throw new AppError(503, 'Máy chủ đang đóng. Hãy mở lại NMPM để nhập PowerPoint.');
      let layoutReason = 'renderer';
      if (previews) {
        const layouts = previews.map(({ data, width, height }) => ({ id: randomUUID(), mime: 'image/jpeg', data, width, height }));
        try {
          await classroom.saveMediaAsync([...entries, ...layouts], owner);
          for (const [index, { id, width, height }] of layouts.entries()) {
            slides[index].powerPoint = { id, width, height, show: true };
          }
          return json(res, { slides, originalLayout: true, ...(pptxSource && { pptxSource }) });
        } catch (error) {
          if (error.code !== 'SLIDE_MEDIA_QUOTA') throw error;
          layoutReason = 'quota';
        }
      }
      await classroom.saveMediaAsync(entries, owner);
      return json(res, { slides, originalLayout: false, layoutReason, ...(pptxSource && { pptxSource }) });
    }
    if (pathname === '/api/import/pdf' && method === 'POST') {
      const { id: owner } = requireHost(req);
      const data = await readJson(req, maxPdfImport);
      if (!Array.isArray(data.pages) || data.pages.length < 1 || data.pages.length > 40) {
        throw new AppError(400, 'Tệp PDF cần có từ 1 đến 40 trang.');
      }
      const entries = [];
      const slides = [];
      let totalBytes = 0;
      for (const [index, page] of data.pages.entries()) {
        if (!page || typeof page !== 'object' ||
          !Number.isInteger(page.width) || page.width < 1 || page.width > 1600 ||
          !Number.isInteger(page.height) || page.height < 1 || page.height > 1200 ||
          typeof page.image !== 'string' || !page.image || page.image.length > 7_000_000 ||
          !/^[A-Za-z0-9+/]+={0,2}$/.test(page.image)) {
          throw new AppError(400, 'Dữ liệu trang PDF không hợp lệ.');
        }
        const image = Buffer.from(page.image, 'base64');
        totalBytes += image.length;
        if (image.length > 5_000_000 || mediaType(image) !== 'image/jpeg') {
          throw new AppError(400, 'Ảnh trang PDF không hợp lệ.');
        }
        if (totalBytes > maxPdfMedia) {
          throw new AppError(413, 'Ảnh các trang PDF vượt giới hạn 12 MiB.');
        }
        const id = randomUUID();
        entries.push({ id, mime: 'image/jpeg', data: image });
        const rawTitle = typeof page.title === 'string' ? page.title.trim().slice(0, 180) : '';
        const rawBody = typeof page.body === 'string' ? page.body.trim().slice(0, 3000) : '';
        slides.push(slide({
          layout: index === 0 ? 'title' : 'content',
          title: fields(rawTitle || 'Slide ' + (index + 1), 180, 'tiêu đề trang PDF'),
          body: fields(rawBody, 3000, 'nội dung trang PDF', { optional: true }),
          powerPoint: { id, width: page.width, height: page.height, show: true }
        }));
      }
      await classroom.saveMediaAsync(entries, owner);
      return json(res, { slides, originalLayout: true });
    }
    const deckMedia = pathname.match(/^\/api\/media\/([0-9a-f-]{36})$/);
    if (method === 'GET' && deckMedia) {
      const [, id] = deckMedia;
      return sendMedia(req, res, id, await classroom.mediaAsync(id, requireHost(req).id));
    }
    const roomMedia = pathname.match(/^\/api\/rooms\/([A-Z2-9]{6})\/media\/([0-9a-f-]{36})$/);
    if (method === 'GET' && roomMedia) {
      const [, code, id] = roomMedia;
      const teacher = currentTeacher(req);
      const asset = teacher && classroom.ownsRoom(code, teacher.id) ? await classroom.mediaAsync(id, teacher.id)
        : await classroom.roomMediaAsync(code, id, classroom.studentById(code, studentId(req, code)));
      return sendMedia(req, res, id, asset);
    }
    if (pathname.startsWith('/api/ai/')) {
      const teacher = requireHost(req);
      const aiSettings = settingsFor(teacher);
      const action = pathname.slice('/api/ai/'.length);
      if (method === 'POST' && ['slides', 'quiz', 'rewrite'].includes(action)) {
        const data = await readJson(req);
        if (!canUseAi(req, teacher, aiSettings)) {
          throw new AppError(403, 'Dùng AI local trên máy đang chạy NMPM hoặc bằng tài khoản giảng viên chính.');
        }
        const quotaState = classroom.aiStage2.quota(teacher.id, aiMonthlyCredits);
        if (quotaState.limit > 0 && quotaState.used >= quotaState.limit) {
          throw new AppError(429, `Tài khoản đã dùng hết hạn mức ${quotaState.limit} lượt AI trong tháng ${quotaState.month}. Liên hệ quản trị trường để tăng hạn mức.`);
        }
        const result = await aiSettings.authoring((authoring) => {
          const generate = { slides: authoring.generateSlides, quiz: authoring.generateQuiz, rewrite: authoring.rewrite };
          return generate[action](data);
        });
        classroom.aiStage2.checkAndRecord(teacher.id, action, aiMonthlyCredits);
        return json(res, result);
      }
      const onHost = onHostComputer(req);
      const settingsPayload = (view) => onHost ? view : { ...view, localAvailable: false, serverShared: Boolean(teacher.primary || shareServerAi) };
      if (action === 'settings' && method === 'GET') {
        return json(res, settingsPayload(aiSettings.view()));
      }
      if (action === 'settings' && method === 'PUT') {
        const body = await readJson(req);
        if (!onHost && ['portable', 'ollama'].includes(body.provider)) {
          throw new AppError(403, 'Chỉ cấu hình AI local trên máy đang chạy NMPM.');
        }
        return json(res, settingsPayload(await aiSettings.select(body)));
      }
      if (action === 'test' && method === 'POST') {
        if (!canUseAi(req, teacher, aiSettings)) {
          throw new AppError(403, 'Dùng AI local trên máy đang chạy NMPM hoặc bằng tài khoản giảng viên chính.');
        }
        return json(res, await aiSettings.test());
      }
      if (!onHost) throw new AppError(403, 'Mở Cài đặt AI local trên máy đang chạy NMPM.');
      if (action === 'ollama/models' && method === 'GET') return json(res, await aiSettings.models());
      if (action === 'ollama/pull' && method === 'POST') return json(res, await aiSettings.pull(await readJson(req)));
      if (action === 'llama/models' && method === 'GET') return json(res, portable.list());
      if (action === 'llama/pull' && method === 'POST') return json(res, await portable.pull((await readJson(req)).model));
    }

    if (pathname === '/api/rooms') {
      const { id } = requireHost(req);
      if (method === 'GET') return json(res, classroom.listRooms(url.searchParams.get('ended') === '1', id));
      if (method === 'POST') {
        const data = await readJson(req);
        const code = classroom.createRoom(fields(data.deckId, 64, 'mã bài giảng'), id, data.courseId);
        trackRoom(code);
        return json(res, { code }, 201);
      }
    }
    const roomMatch = pathname.match(/^\/api\/rooms\/([A-Z2-9]{6})\/(view|events|join|host|student|qr|attendance-qr|membership|report|report-csv|ai-summary)$/);
    if (roomMatch) {
      const [, code, operation] = roomMatch;
      if (method === 'POST' && operation === 'ai-summary') {
        const teacher = requireRoomOwner(req, code);
        const aiSettings = settingsFor(teacher);
        if (!canUseAi(req, teacher, aiSettings)) {
          throw new AppError(403, 'Dùng AI local trên máy đang chạy NMPM hoặc bằng tài khoản giảng viên chính.');
        }
        const quotaState = classroom.aiStage2.quota(teacher.id, aiMonthlyCredits);
        if (quotaState.limit > 0 && quotaState.used >= quotaState.limit) {
          throw new AppError(429, `Tài khoản đã dùng hết hạn mức ${quotaState.limit} lượt AI trong tháng ${quotaState.month}.`);
        }
        const summary = await aiSettings.withOptions((options) => classroom.aiStage2.summarizeFeedback(options, classroom.report(code)));
        const quota = classroom.aiStage2.checkAndRecord(teacher.id, 'ai-summary', aiMonthlyCredits);
        return json(res, { ...summary, quota });
      }
      if (method === 'GET' && operation === 'membership') {
        return json(res, classroom.membership(code, studentId(req, code)));
      }
      if (method === 'GET' && ['report', 'report-csv'].includes(operation)) {
        requireRoomOwner(req, code);
        const report = classroom.report(code);
        if (operation === 'report') return json(res, report);
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="lop-hoc-' + code + '.csv"'
        });
        return res.end(reportCsv(report));
      }
      if (method === 'POST' && operation === 'join') {
        throttle(req, 'join:' + code, joinRateLimit);
        const data = await readJson(req);
        const student = classroom.join(code, studentId(req, code), data.name);
        setCookie(req, res, url, roleCookie(code), sign('student:' + code, student.id));
        broadcast(code);
        return json(res, { name: student.name, state: student.state }, 201);
      }
      if (method === 'POST' && operation === 'host') {
        const teacher = requireRoomOwner(req, code);
        const data = await readJson(req);
        classroom.hostAction(code, data);
        broadcast(code);
        if (data.action === 'end') {
          const wasTracked = startedRooms.delete(code);
          if (wasTracked && canRequestShutdown(req, teacher)) shutdownRequested = true;
          if (shutdownRequested && startedRooms.size === 0) {
            res.once('finish', () => {
              if (startedRooms.size) return;
              clearTimeout(shutdownTimer);
              shutdownTimer = setTimeout(() => {
                if (startedRooms.size === 0) close();
              }, 1200);
            });
          }
        } else trackRoom(code);
        return json(res, { ok: true });
      }
      if (method === 'POST' && operation === 'student') {
        const student = requireStudent(req, code);
        throttleKey('student:' + code + ':' + student.id, 60);
        const data = await readJson(req);
        if (data.action === 'question') throttleKey('question:' + code + ':' + student.id, 6);
        classroom.studentAction(code, student, data);
        broadcast(code);
        return json(res, { ok: true });
      }
      if (method === 'GET' && operation === 'attendance-qr') {
        throttle(req, 'qr', 120);
        const token = url.searchParams.get('token') ?? '';
        if (!classroom.verifyAttendanceToken(code, token)) throw new AppError(404, 'Mã QR điểm danh đã hết hạn.');
        const target = origin + '/join/' + code + '?att=' + encodeURIComponent(token.trim().toUpperCase());
        const png = await QRCode.toBuffer(target, { width: 320, margin: 2, errorCorrectionLevel: 'M' });
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
        return res.end(png);
      }
      if (method === 'GET' && operation === 'qr') {
        throttle(req, 'qr', 60);
        classroom.membership(code, null);
        const target = origin + '/join/' + code;
        let pending = qrCache.get(target);
        if (!pending) {
          if (qrCache.size >= 100) qrCache.delete(qrCache.keys().next().value);
          pending = QRCode.toBuffer(target, { width: 350, margin: 3, errorCorrectionLevel: 'M' });
          qrCache.set(target, pending);
        }
        const png = await pending.catch((error) => {
          if (qrCache.get(target) === pending) qrCache.delete(target);
          throw error;
        });
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return res.end(png);
      }
      if (method === 'GET' && ['view', 'events'].includes(operation)) {
        const role = url.searchParams.get('role');
        if (!['host', 'student', 'projector'].includes(role)) throw new AppError(400, 'Giao diện không hợp lệ.');
        const account = role !== 'student' ? currentTeacher(req) : null;
        const teacher = Boolean(account && classroom.ownsRoom(code, account.id));
        if (role === 'host' || (role === 'projector' && classroom.projectorRestricted(code))) requireRoomOwner(req, code);
        const student = role === 'student' ? requireStudent(req, code) : null;
        const peer = {
          role, student, teacher, sessionId: teacher ? account.sessionId : null,
          canRequestShutdown: role === 'host' && canRequestShutdown(req, account), origin, res
        };
        const state = snapshot(peer, code);
        if (role === 'host' && !state.ended) trackRoom(code);
        if (operation === 'view') return json(res, state);
        let group = streams.get(code);
        if (!group) streams.set(code, group = new Set());
        if (group.size >= maxRoomStreams) throw new AppError(503, 'Phiên đã đạt giới hạn kết nối.');
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Accel-Buffering': 'no'
        });
        group.add(peer);
        const expiresIn = role === 'projector' && !teacher ? 0 : Math.max(1000,
          Number(readCookie(req, teacher ? 'classroom_host' : roleCookie(code)).split('.')[1]) * 1000 - Date.now());
        peer.expiration = expiresIn ? setTimeout(() => closePeer(code, peer), expiresIn).unref() : null;
        res.on('close', () => removePeer(code, peer));
        res.on('error', () => closePeer(code, peer, true));
        peer.lastPayload = JSON.stringify(state);
        writePeer(code, peer, 'retry: 1500\nevent: state\ndata: ' + peer.lastPayload + '\n\n');
        return;
      }
    }

    if (method === 'GET' && pathname.startsWith('/pdfjs/')) {
      const asset = pdfjsAsset(pathname);
      if (asset) {
        try {
          const content = await readFile(asset.path);
          res.writeHead(200, { 'Content-Type': asset.type, 'Cache-Control': 'private, max-age=3600' });
          return res.end(content);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
    }

    if (method === 'GET' && pathname.startsWith('/katex/')) {
      const asset = katexAsset(pathname);
      if (asset) {
        try {
          const content = await readFile(asset.path);
          res.writeHead(200, { 'Content-Type': asset.type, 'Cache-Control': 'private, max-age=86400' });
          return res.end(content);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
    }

    if (method === 'GET' && (Object.hasOwn(assetTypes, pathname) || /^\/(?:login|register|studio|reports|courses|admin|billing(?:\/pay\/[0-9a-f-]{36})?|course\/[0-9a-f-]{36}|(?:host|project|report)\/[A-Z2-9]{6}|join(?:\/[A-Z2-9]{6})?)?$/.test(pathname))) {
      const content = await readAsset(Object.hasOwn(assetTypes, pathname) ? pathname : '/index.html');
      const extraHeaders = pathname === '/sw.js' ? { 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' } : {};
      res.writeHead(200, { 'Content-Type': assetTypes[pathname] ?? 'text/html; charset=utf-8', ...extraHeaders });
      return res.end(content);
    }
    throw new AppError(404, 'Không tìm thấy trang.');
  }

  const server = createServer({ requestTimeout: 60_000, headersTimeout: 15_000 }, (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; style-src-elem 'self'; style-src-attr 'unsafe-inline'; font-src 'self'; img-src 'self' blob:; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    route(req, res).catch((error) => {
      if (res.destroyed || res.headersSent) return res.destroy();
      if (!(error instanceof AppError)) console.error(error);
      const status = error.status ?? 500;
      const message = error instanceof AppError ? error.message : 'Máy chủ gặp lỗi. Thử lại sau.';
      if (status === 413) return rejectOversized(req, res, message);
      json(res, { error: message }, status);
      if (!req.destroyed) req.resume();
    });
  });
  server.on('close', () => {
    shutdownSignal.abort();
    clearTimeout(shutdownTimer);
    clearInterval(heartbeat);
    clearInterval(groupTimer);
    eventBus.close();
    if (!closing) portable.close();
    classroom.close();
  });
  function close() {
    if (closing) return closing;
    closing = new Promise((done) => {
      clearTimeout(shutdownTimer);
      shutdownSignal.abort();
      portable.close();
      for (const [code, peers] of streams) for (const peer of peers) closePeer(code, peer);
      const deadline = setTimeout(() => server.closeAllConnections(), 3500).unref();
      server.close(() => { clearTimeout(deadline); done(); });
    });
    return closing;
  }
  return { server, close };
}

function parseLimit(raw, fallback, min, max) {
  const value = Number(raw);
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

export async function startClassroom({
  host = process.env.HOST || '127.0.0.1',
  port = Number(process.env.PORT || 3000),
  publicBaseUrl = process.env.PUBLIC_BASE_URL,
  closeAfterSession = false
} = {}) {
  const mediaQuotaMb = parseLimit(process.env.MEDIA_QUOTA_MB, 64, 18, 1024);
  const mediaStore = process.env.MEDIA_STORAGE === 's3' ? createS3MediaStore({
    endpoint: process.env.S3_ENDPOINT,
    bucket: process.env.S3_BUCKET,
    region: process.env.S3_REGION || 'auto',
    accessKeyId: process.env.S3_ACCESS_KEY_ID,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
    prefix: process.env.S3_PREFIX || 'media/'
  }) : undefined;
  const app = await createApp({
    database: process.env.DATABASE_PATH || fileURLToPath(new URL('../data/classroom.sqlite', import.meta.url)),
    publicBaseUrl,
    closeAfterSession,
    allowLanRegister: process.env.ALLOW_LAN_REGISTER === '1',
    inviteCode: process.env.TEACHER_INVITE_CODE || '',
    shareServerAi: process.env.SHARE_SERVER_AI === '1',
    trustProxy: process.env.TRUST_PROXY === '1',
    mediaQuota: mediaQuotaMb * 1024 * 1024,
    mediaStore,
    redisUrl: process.env.REDIS_URL || '',
    billingWebhookSecret: process.env.BILLING_WEBHOOK_SECRET || '',
    vnpay: {
      tmnCode: process.env.VNPAY_TMN_CODE || '',
      hashSecret: process.env.VNPAY_HASH_SECRET || '',
      paymentUrl: process.env.VNPAY_URL || ''
    },
    aiMonthlyCredits: parseLimit(process.env.AI_MONTHLY_CREDITS, 0, 0, 100_000),
    sso: {
      issuer: process.env.SSO_ISSUER || '',
      clientId: process.env.SSO_CLIENT_ID || '',
      clientSecret: process.env.SSO_CLIENT_SECRET || '',
      providerName: process.env.SSO_PROVIDER_NAME || 'Tài khoản trường (SSO)',
      allowedDomains: (process.env.SSO_ALLOWED_DOMAINS || '').split(',')
    },
    maxRoomStreams: parseLimit(process.env.MAX_ROOM_STREAMS, 300, 10, 2000),
    joinRateLimit: parseLimit(process.env.JOIN_RATE_LIMIT, 120, 5, 1000),
    ollamaBaseUrl: process.env.OLLAMA_BASE_URL || undefined,
    ai: {
      provider: process.env.AI_PROVIDER || undefined,
      key: process.env.AI_API_KEY,
      model: process.env.AI_MODEL,
      baseUrl: process.env.AI_BASE_URL || undefined
    }
  });
  try {
    await new Promise((ready, reject) => {
      app.server.once('error', reject);
      app.server.listen(port, host, () => {
        app.server.removeListener('error', reject);
        ready();
      });
    });
  } catch (error) {
    await app.close();
    throw error;
  }
  const address = 'http://' + (host === '0.0.0.0' ? 'localhost' : host) + ':' + app.server.address().port;
  console.log('Lớp Học Live · ' + address);
  console.log('Giảng viên đăng ký hoặc đăng nhập trên trang web.');
  if (publicBaseUrl) console.log('URL tham gia: ' + publicBaseUrl);
  process.once('SIGINT', () => app.close());
  process.once('SIGTERM', () => app.close());
  return address;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await startClassroom();
}
