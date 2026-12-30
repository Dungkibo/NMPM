import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { AppError, fields } from './decks.js';

export const SAAS_PLANS = {
  free: {
    id: 'free',
    name: 'Miễn phí',
    priceVnd: 0,
    seatLimit: 5,
    maxRoomStreams: 120,
    aiMonthlyCredits: 25,
    mediaQuotaMb: 64,
    features: ['Tối đa 5 giảng viên', '120 sinh viên/phòng', '25 lượt AI/tháng', 'Nhập PDF & LaTeX ngoại tuyến']
  },
  pro: {
    id: 'pro',
    name: 'Khoa / Trung tâm (Pro)',
    priceVnd: 490_000,
    seatLimit: 30,
    maxRoomStreams: 300,
    aiMonthlyCredits: 300,
    mediaQuotaMb: 256,
    features: ['Tối đa 30 giảng viên', '300 sinh viên/phòng', '300 lượt AI/tháng', 'Tích hợp LMS LTI 1.3 & AI tóm tắt lớp']
  },
  school: {
    id: 'school',
    name: 'Trường học (Enterprise)',
    priceVnd: 2_490_000,
    seatLimit: 500,
    maxRoomStreams: 1000,
    aiMonthlyCredits: 0,
    mediaQuotaMb: 512,
    features: ['Tối đa 500 giảng viên', '1.000 sinh viên/phòng', 'AI không giới hạn', 'SSO OIDC, LTI 1.3, White-label & Audit Log']
  }
};

function sameSignature(a, b) {
  const left = Buffer.from(String(a ?? ''));
  const right = Buffer.from(String(b ?? ''));
  return left.length === right.length && timingSafeEqual(left, right);
}

function formatVnpDate(date = new Date()) {
  const vn = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return vn.getUTCFullYear() + pad(vn.getUTCMonth() + 1) + pad(vn.getUTCDate()) +
    pad(vn.getUTCHours()) + pad(vn.getUTCMinutes()) + pad(vn.getUTCSeconds());
}

function encodeVnpQuery(params) {
  return Object.keys(params).sort().map(key =>
    encodeURIComponent(key) + '=' + encodeURIComponent(String(params[key])).replace(/%20/g, '+')
  ).join('&');
}

export function createSaasStage3({ db, one, all, run, webhookSecret = '', vnpay = {} }) {
  const vnpConfig = {
    tmnCode: typeof vnpay?.tmnCode === 'string' ? vnpay.tmnCode.trim() : '',
    hashSecret: typeof vnpay?.hashSecret === 'string' ? vnpay.hashSecret.trim() : '',
    paymentUrl: typeof vnpay?.paymentUrl === 'string' && vnpay.paymentUrl.trim()
      ? vnpay.paymentUrl.trim() : 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html'
  };
  const vnpayConfigured = Boolean(vnpConfig.tmnCode && vnpConfig.hashSecret);
  db.exec(`
    CREATE TABLE IF NOT EXISTS tenants (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      primary_color TEXT NOT NULL DEFAULT '#1d4ed8',
      plan TEXT NOT NULL DEFAULT 'school',
      seat_limit INTEGER NOT NULL DEFAULT 500,
      ai_credits_limit INTEGER NOT NULL DEFAULT 0,
      media_quota_mb INTEGER NOT NULL DEFAULT 64,
      max_room_streams INTEGER NOT NULL DEFAULT 300,
      active INTEGER NOT NULL DEFAULT 1,
      expires_at INTEGER,
      created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS billing_orders (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL REFERENCES tenants(id),
      plan TEXT NOT NULL,
      months INTEGER NOT NULL,
      amount_vnd INTEGER NOT NULL,
      provider TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'canceled')),
      reference TEXT NOT NULL,
      created INTEGER NOT NULL,
      paid_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS billing_tenant ON billing_orders(tenant_id, created);
    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY,
      tenant_id TEXT NOT NULL DEFAULT 'default',
      actor_id TEXT,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT NOT NULL DEFAULT '',
      ip TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '{}',
      created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS audit_tenant_time ON audit_logs(tenant_id, created);
  `);

  if (!all('PRAGMA table_info(teachers)').some(({ name }) => name === 'tenant_id')) {
    db.exec("ALTER TABLE teachers ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'default'");
  }

  run(`INSERT OR IGNORE INTO tenants(id, slug, name, primary_color, plan, seat_limit, ai_credits_limit, media_quota_mb, max_room_streams, active, created)
    VALUES ('default', 'default', 'Lớp Học Live', '#1d4ed8', 'school', 500, 0, 64, 300, 1, ?)`, Date.now());

  const cleanColor = (value) => typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.trim()) ? value.trim().toLowerCase() : '#1d4ed8';

  function getTenant(idOrSlug = 'default') {
    const key = typeof idOrSlug === 'string' && idOrSlug.trim() ? idOrSlug.trim().toLowerCase() : 'default';
    return one('SELECT * FROM tenants WHERE id = ? OR slug = ?', key, key) ?? one("SELECT * FROM tenants WHERE id = 'default'");
  }

  function getTenantStrict(idOrSlug) {
    const key = typeof idOrSlug === 'string' ? idOrSlug.trim().toLowerCase() : '';
    const found = key ? one('SELECT * FROM tenants WHERE id = ? OR slug = ?', key, key) : null;
    if (!found) throw new AppError(404, 'Không tìm thấy đơn vị/trường đã chọn.');
    return found;
  }

  function listTenants() {
    return all(`SELECT t.*, (SELECT count(*) FROM teachers u WHERE u.tenant_id = t.id) AS seatsUsed
      FROM tenants t ORDER BY t.created ASC`).map(t => ({
      id: t.id, slug: t.slug, name: t.name, primaryColor: t.primary_color, plan: t.plan,
      seatLimit: t.seat_limit, seatsUsed: t.seatsUsed, aiCreditsLimit: t.ai_credits_limit,
      mediaQuotaMb: t.media_quota_mb, maxRoomStreams: t.max_room_streams,
      active: Boolean(t.active), expiresAt: t.expires_at, created: t.created
    }));
  }

  function createTenant(data) {
    const slug = fields(data.slug, 40, 'mã định danh trường (slug)').toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(slug)) {
      throw new AppError(400, 'Mã trường (slug) chỉ gồm chữ thường, số và dấu gạch ngang (2–40 ký tự).');
    }
    const name = fields(data.name, 120, 'tên trường / đơn vị');
    const planKey = Object.hasOwn(SAAS_PLANS, data.plan) ? data.plan : 'free';
    const plan = SAAS_PLANS[planKey];
    const color = cleanColor(data.primaryColor);
    const id = randomUUID();
    try {
      run(`INSERT INTO tenants(id, slug, name, primary_color, plan, seat_limit, ai_credits_limit, media_quota_mb, max_room_streams, active, created)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      id, slug, name, color, plan.id, plan.seatLimit, plan.aiMonthlyCredits, plan.mediaQuotaMb, plan.maxRoomStreams, Date.now());
    } catch {
      throw new AppError(409, 'Mã trường (slug) này đã tồn tại.');
    }
    return getTenant(id);
  }

  function updateTenant(id, data) {
    const existing = one('SELECT * FROM tenants WHERE id = ?', id);
    if (!existing) throw new AppError(404, 'Không tìm thấy đơn vị/trường.');
    const name = data.name !== undefined ? fields(data.name, 120, 'tên trường') : existing.name;
    const primaryColor = data.primaryColor !== undefined ? cleanColor(data.primaryColor) : existing.primary_color;
    const active = data.active !== undefined ? Number(Boolean(data.active)) : existing.active;
    let plan = existing.plan;
    let seatLimit = existing.seat_limit;
    let aiCredits = existing.ai_credits_limit;
    let mediaQuotaMb = existing.media_quota_mb;
    let maxRoomStreams = existing.max_room_streams;
    if (data.plan !== undefined) {
      if (!Object.hasOwn(SAAS_PLANS, data.plan)) throw new AppError(400, 'Gói cước không hợp lệ.');
      const chosen = SAAS_PLANS[data.plan];
      plan = chosen.id;
      seatLimit = chosen.seatLimit;
      aiCredits = chosen.aiMonthlyCredits;
      mediaQuotaMb = chosen.mediaQuotaMb;
      maxRoomStreams = chosen.maxRoomStreams;
    }
    if (Number.isInteger(data.seatLimit) && data.seatLimit >= 1 && data.seatLimit <= 10000) seatLimit = data.seatLimit;
    run(`UPDATE tenants SET name = ?, primary_color = ?, plan = ?, seat_limit = ?, ai_credits_limit = ?, media_quota_mb = ?, max_room_streams = ?, active = ?
      WHERE id = ?`, name, primaryColor, plan, seatLimit, aiCredits, mediaQuotaMb, maxRoomStreams, active, id);
    return getTenant(id);
  }

  function checkSeatAvailable(tenantId = 'default') {
    const tenant = getTenant(tenantId);
    if (!tenant.active) throw new AppError(403, 'Không gian trường học này đang tạm ngưng hoạt động.');
    const used = one('SELECT count(*) AS n FROM teachers WHERE tenant_id = ?', tenant.id).n;
    if (used >= tenant.seat_limit) {
      throw new AppError(409, `Đơn vị đã đạt giới hạn ${tenant.seat_limit} tài khoản giảng viên của gói ${SAAS_PLANS[tenant.plan]?.name ?? tenant.plan}. Hãy nâng cấp gói cước.`);
    }
  }

  // --- Billing & Payment Webhooks ---
  function signWebhookPayload(rawPayload) {
    if (!webhookSecret) return '';
    return createHmac('sha256', webhookSecret).update(rawPayload).digest('hex');
  }

  function createCheckoutOrder(tenantId, { plan: planId, months = 12, provider = 'vnpay' }) {
    const tenant = getTenant(tenantId);
    if (!Object.hasOwn(SAAS_PLANS, planId) || planId === 'free') {
      throw new AppError(400, 'Chọn gói Pro hoặc Enterprise để tạo đơn thanh toán.');
    }
    if (!Number.isInteger(months) || ![1, 3, 6, 12, 24].includes(months)) {
      throw new AppError(400, 'Chu kỳ thanh toán hỗ trợ 1, 3, 6, 12 hoặc 24 tháng.');
    }
    if (!['vnpay', 'momo', 'stripe', 'bank-transfer'].includes(provider)) {
      throw new AppError(400, 'Cổng thanh toán không được hỗ trợ.');
    }
    const plan = SAAS_PLANS[planId];
    const discount = months >= 12 ? 0.85 : 1; // Giảm 15% khi đăng ký từ 1 năm
    const amountVnd = Math.round(plan.priceVnd * months * discount);
    const id = randomUUID();
    const reference = 'NMPM-' + id.slice(0, 8).toUpperCase();
    run(`INSERT INTO billing_orders(id, tenant_id, plan, months, amount_vnd, provider, status, reference, created)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`, id, tenant.id, plan.id, months, amountVnd, provider, reference, Date.now());
    return one('SELECT * FROM billing_orders WHERE id = ?', id);
  }

  function listOrders(tenantId = 'default') {
    return all('SELECT * FROM billing_orders WHERE tenant_id = ? ORDER BY created DESC LIMIT 30', tenantId);
  }

  function getOrder(idOrRef) {
    const order = one('SELECT * FROM billing_orders WHERE id = ? OR reference = ?', idOrRef, idOrRef);
    if (!order) throw new AppError(404, 'Không tìm thấy đơn thanh toán.');
    return order;
  }

  function buildCheckoutUrl(order, { origin, ip = '127.0.0.1' } = {}) {
    if (order.provider === 'vnpay' && vnpayConfigured) {
      const params = {
        vnp_Version: '2.1.0',
        vnp_Command: 'pay',
        vnp_TmnCode: vnpConfig.tmnCode,
        vnp_Locale: 'vn',
        vnp_CurrCode: 'VND',
        vnp_TxnRef: order.reference,
        vnp_OrderInfo: `Nang cap goi ${order.plan.toUpperCase()} ${order.months} thang (${order.reference})`,
        vnp_OrderType: 'other',
        vnp_Amount: order.amount_vnd * 100,
        vnp_ReturnUrl: origin + '/api/billing/vnpay-return',
        vnp_IpAddr: ip || '127.0.0.1',
        vnp_CreateDate: formatVnpDate(new Date(order.created))
      };
      const signData = encodeVnpQuery(params);
      const secureHash = createHmac('sha512', vnpConfig.hashSecret).update(signData).digest('hex');
      return {
        checkoutUrl: `${vnpConfig.paymentUrl}?${signData}&vnp_SecureHash=${secureHash}`,
        paymentMode: 'vnpay'
      };
    }
    return {
      checkoutUrl: origin + '/billing/pay/' + order.id,
      paymentMode: 'local'
    };
  }

  function activatePaidOrder(order) {
    if (order.status === 'paid') return { order, tenant: getTenant(order.tenant_id), alreadyProcessed: true };
    if (order.status === 'canceled') throw new AppError(409, 'Đơn thanh toán này đã bị hủy.');
    const plan = SAAS_PLANS[order.plan];
    const now = Date.now();
    const tenant = getTenant(order.tenant_id);
    const baseExpiry = tenant.expires_at && tenant.expires_at > now ? tenant.expires_at : now;
    const nextExpiry = baseExpiry + order.months * 30 * 24 * 60 * 60 * 1000;
    db.exec('BEGIN IMMEDIATE');
    try {
      run("UPDATE billing_orders SET status = 'paid', paid_at = ? WHERE id = ?", now, order.id);
      run(`UPDATE tenants SET plan = ?, seat_limit = ?, ai_credits_limit = ?, media_quota_mb = ?, max_room_streams = ?, active = 1, expires_at = ?
        WHERE id = ?`, plan.id, plan.seatLimit, plan.aiMonthlyCredits, plan.mediaQuotaMb, plan.maxRoomStreams, nextExpiry, order.tenant_id);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return { order: one('SELECT * FROM billing_orders WHERE id = ?', order.id), tenant: getTenant(order.tenant_id), alreadyProcessed: false };
  }

  function completeOrder(idOrRef) {
    return activatePaidOrder(getOrder(idOrRef));
  }

  function cancelOrder(idOrRef) {
    const order = getOrder(idOrRef);
    if (order.status === 'paid') throw new AppError(409, 'Không thể hủy đơn đã thanh toán.');
    run("UPDATE billing_orders SET status = 'canceled' WHERE id = ?", order.id);
    return one('SELECT * FROM billing_orders WHERE id = ?', order.id);
  }

  function verifyVnpayReturn(searchParams) {
    if (!vnpayConfigured) throw new AppError(503, 'Chưa cấu hình VNPAY_TMN_CODE và VNPAY_HASH_SECRET trên máy chủ.');
    const params = {};
    let suppliedHash = '';
    for (const [key, value] of searchParams.entries()) {
      if (key === 'vnp_SecureHash') suppliedHash = value;
      else if (key !== 'vnp_SecureHashType' && key.startsWith('vnp_')) params[key] = value;
    }
    const expectedHash = createHmac('sha512', vnpConfig.hashSecret).update(encodeVnpQuery(params)).digest('hex');
    if (!suppliedHash || !sameSignature(suppliedHash.toLowerCase(), expectedHash.toLowerCase())) {
      throw new AppError(401, 'Chữ ký phản hồi VNPay không hợp lệ.');
    }
    const order = getOrder(params.vnp_TxnRef ?? '');
    if (Number(params.vnp_Amount) !== order.amount_vnd * 100) {
      throw new AppError(400, 'Số tiền phản hồi VNPay không khớp đơn hàng.');
    }
    if (params.vnp_ResponseCode !== '00') {
      return { paid: false, code: params.vnp_ResponseCode ?? '99', order };
    }
    const activated = activatePaidOrder(order);
    return { paid: true, code: '00', ...activated };
  }

  function processWebhook(rawBody, signatureHeader) {
    if (!webhookSecret) throw new AppError(503, 'Chưa cấu hình BILLING_WEBHOOK_SECRET trên máy chủ.');
    const expected = signWebhookPayload(rawBody);
    const supplied = typeof signatureHeader === 'string' ? signatureHeader.replace(/^sha256=/i, '').trim() : '';
    if (!supplied || !sameSignature(supplied, expected)) {
      throw new AppError(401, 'Chữ ký webhook thanh toán không hợp lệ.');
    }
    let event;
    try { event = JSON.parse(rawBody); } catch { throw new AppError(400, 'Payload webhook không phải JSON hợp lệ.'); }
    const order = getOrder(event.orderId || event.reference || '');
    if (order.status === 'paid') return { order, alreadyProcessed: true };
    if (event.status === 'canceled') {
      return { order: cancelOrder(order.id), alreadyProcessed: false };
    }
    if (event.status !== 'paid') throw new AppError(400, 'Trạng thái thanh toán không hợp lệ.');
    if (event.amountVnd !== undefined && Number(event.amountVnd) !== order.amount_vnd) {
      throw new AppError(400, 'Số tiền thanh toán không khớp với hóa đơn.');
    }
    return activatePaidOrder(order);
  }

  // --- Audit Log & Privacy Compliance (NĐ 13/2023/NĐ-CP) ---
  function logAudit({ tenantId = 'default', actorId = null, actorName = 'system', action, target = '', ip = '', details = {} }) {
    run(`INSERT INTO audit_logs(tenant_id, actor_id, actor_name, action, target, ip, details, created)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    tenantId, actorId, String(actorName).slice(0, 80), String(action).slice(0, 80),
    String(target).slice(0, 120), String(ip).slice(0, 64), JSON.stringify(details).slice(0, 1000), Date.now());
  }

  function listAuditLogs(tenantId = 'default', limit = 100) {
    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 100));
    return all('SELECT id, actor_name AS actorName, action, target, ip, details, created FROM audit_logs WHERE tenant_id = ? ORDER BY id DESC LIMIT ?',
      tenantId, safeLimit);
  }

  function purgeOldStudentData(olderThanDays = 0) {
    const days = Number(olderThanDays);
    if (!Number.isInteger(days) || days < 0 || days > 3650) {
      throw new AppError(400, 'Số ngày lưu trữ phải từ 0 đến 3650.');
    }
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    const oldRooms = all('SELECT code FROM rooms WHERE ended = 1 AND created <= ?', cutoff).map(r => r.code);
    if (!oldRooms.length) return { roomsAffected: 0, studentsAnonymized: 0, attendanceRemoved: 0 };
    let studentsAnonymized = 0;
    let attendanceRemoved = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const code of oldRooms) {
        studentsAnonymized += run("UPDATE students SET name = 'Sinh viên (đã ẩn danh)' WHERE room = ? AND name <> 'Sinh viên (đã ẩn danh)'", code).changes;
        attendanceRemoved += run('DELETE FROM attendance_records WHERE room = ?', code).changes;
        run('DELETE FROM waiting_students WHERE room = ?', code);
        run('DELETE FROM hands WHERE room = ?', code);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return { roomsAffected: oldRooms.length, studentsAnonymized, attendanceRemoved };
  }

  function powerPointAddinManifest(origin) {
    const safeOrigin = new URL(origin).origin;
    return `<?xml version="1.0" encoding="UTF-8"?>
<OfficeApp xmlns="http://schemas.microsoft.com/office/appforoffice/1.1"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xsi:type="TaskPaneApp">
  <Id>8d42e9d0-7218-4f41-9d4e-091f7a3c1b20</Id>
  <Version>1.0.0.0</Version>
  <ProviderName>Lop Hoc Live Edu</ProviderName>
  <DefaultLocale>vi-VN</DefaultLocale>
  <DisplayName DefaultValue="Lớp Học Live · Tương tác lớp học"/>
  <Description DefaultValue="Điều khiển Quiz, Điểm danh QR xoay vòng và Đám mây từ ngay trong PowerPoint."/>
  <IconUrl DefaultValue="${safeOrigin}/icon.svg"/>
  <SupportUrl DefaultValue="${safeOrigin}/"/>
  <AppDomains>
    <AppDomain>${safeOrigin}</AppDomain>
  </AppDomains>
  <Hosts>
    <Host Name="Presentation"/>
  </Hosts>
  <DefaultSettings>
    <SourceLocation DefaultValue="${safeOrigin}/studio"/>
  </DefaultSettings>
  <Permissions>ReadWriteDocument</Permissions>
</OfficeApp>
`;
  }

  return {
    plans: Object.values(SAAS_PLANS),
    vnpayConfigured,
    getTenant, getTenantStrict, listTenants, createTenant, updateTenant, checkSeatAvailable,
    createCheckoutOrder, getOrder, listOrders, buildCheckoutUrl, completeOrder, cancelOrder, verifyVnpayReturn, processWebhook, signWebhookPayload,
    logAudit, listAuditLogs, purgeOldStudentData, powerPointAddinManifest
  };
}
