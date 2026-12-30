import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../src/server.js';

test('Giai đoạn 3: Multi-tenant, gói cước, webhook thanh toán HMAC, Audit Log, ẩn danh dữ liệu, PWA và PowerPoint Add-in', async context => {
  const webhookSecret = 'billing-secret-key-2026';
  const app = await createApp({ billingWebhookSecret: webhookSecret });
  context.after(app.close);
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const origin = 'http://127.0.0.1:' + app.server.address().port;

  // 1. Kiểm tra tài nguyên PWA & PowerPoint Add-in Manifest
  const manifestRes = await fetch(origin + '/manifest.webmanifest');
  assert.equal(manifestRes.status, 200);
  const manifest = await manifestRes.json();
  assert.equal(manifest.display, 'standalone');
  const swRes = await fetch(origin + '/sw.js');
  assert.equal(swRes.status, 200);
  assert.equal(swRes.headers.get('service-worker-allowed'), '/');
  const iconRes = await fetch(origin + '/icon.svg');
  assert.equal(iconRes.status, 200);
  const addinRes = await fetch(origin + '/api/addin/manifest.xml');
  assert.equal(addinRes.status, 200);
  const addinXml = await addinRes.text();
  assert.match(addinXml, /TaskPaneApp/);
  assert.match(addinXml, new RegExp(origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/studio'));

  // 2. Đăng ký quản trị và đăng nhập
  await fetch(origin + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Quản trị SaaS', password: 'saas-admin-password' })
  });
  const login = await fetch(origin + '/api/auth', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Quản trị SaaS', password: 'saas-admin-password' })
  });
  const adminCookie = login.headers.get('set-cookie').split(';')[0];
  await login.json();

  // 3. Multi-tenant: tạo trường mới và kiểm tra /api/tenant branding
  const createTenant = await fetch(origin + '/api/saas/tenants', {
    method: 'POST', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug: 'dh-cong-nghe', name: 'ĐH Công Nghệ', plan: 'pro', primaryColor: '#0f766e' })
  });
  assert.equal(createTenant.status, 201);
  const brand = await (await fetch(origin + '/api/tenant?slug=dh-cong-nghe')).json();
  assert.equal(brand.name, 'ĐH Công Nghệ');
  assert.equal(brand.primaryColor, '#0f766e');
  assert.equal(brand.plan, 'pro');

  // Kiểm tra giới hạn số lượng giảng viên (seat_limit)
  await fetch(origin + '/api/saas/tenants/default', {
    method: 'PUT', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ plan: 'free', seatLimit: 1 })
  });
  const overSeat = await fetch(origin + '/api/admin/teachers', {
    method: 'POST', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'GV Vượt Gói', password: 'teacher-pass-over' })
  });
  assert.equal(overSeat.status, 409);

  // 4. Tạo đơn nâng cấp gói Pro -> xác nhận qua Webhook ký HMAC-SHA256 -> mở khóa seatLimit lên 30
  const orderRes = await fetch(origin + '/api/billing/checkout', {
    method: 'POST', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ plan: 'pro', months: 12, provider: 'vnpay' })
  });
  assert.equal(orderRes.status, 201);
  const order = await orderRes.json();
  assert.equal(order.status, 'pending');

  const webhookBody = JSON.stringify({ orderId: order.id, status: 'paid', amountVnd: order.amount_vnd });
  // Chữ ký sai -> 401
  const badHook = await fetch(origin + '/api/billing/webhook', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Billing-Signature': 'bad-sig' },
    body: webhookBody
  });
  assert.equal(badHook.status, 401);

  // Chữ ký đúng -> 200 & tự nâng gói lên Pro (30 seats)
  const validSig = createHmac('sha256', webhookSecret).update(webhookBody).digest('hex');
  const okHook = await fetch(origin + '/api/billing/webhook', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Billing-Signature': 'sha256=' + validSig },
    body: webhookBody
  });
  assert.equal(okHook.status, 200);
  const billingState = await (await fetch(origin + '/api/billing/plans', { headers: { Cookie: adminCookie } })).json();
  assert.equal(billingState.tenant.plan, 'pro');
  assert.equal(billingState.tenant.seatLimit, 30);

  // Sau nâng cấp gói, tạo giảng viên thứ 2 thành công
  const createdTeacher = await fetch(origin + '/api/admin/teachers', {
    method: 'POST', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'GV Sau Nâng Cấp', password: 'teacher-pass-ok' })
  });
  assert.equal(createdTeacher.status, 201);

  // 5. Audit Log & Ẩn danh dữ liệu sinh viên cuối học kỳ (NĐ 13/2023/NĐ-CP)
  const { code } = await (await fetch(origin + '/api/rooms', {
    method: 'POST', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ deckId: 'ticketbox' })
  })).json();
  const svJoin = await fetch(`${origin}/api/rooms/${code}/join`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Nguyễn Văn Riêng Tư' })
  });
  const svCookie = svJoin.headers.get('set-cookie').split(';')[0];
  await fetch(`${origin}/api/rooms/${code}/host`, {
    method: 'POST', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'attendance-open' })
  });
  const hostState = await (await fetch(`${origin}/api/rooms/${code}/view?role=host`, { headers: { Cookie: adminCookie } })).json();
  await fetch(`${origin}/api/rooms/${code}/student`, {
    method: 'POST', headers: { Cookie: svCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'attendance-checkin', studentCode: '22029999', token: hostState.attendance.token })
  });
  await fetch(`${origin}/api/rooms/${code}/host`, {
    method: 'POST', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'end' })
  });

  const purgeRes = await fetch(origin + '/api/admin/purge-student-data', {
    method: 'POST', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ olderThanDays: 0 })
  });
  assert.equal(purgeRes.status, 200);
  const purged = await purgeRes.json();
  assert.equal(purged.roomsAffected, 1);
  assert.equal(purged.studentsAnonymized, 1);
  assert.equal(purged.attendanceRemoved, 1);

  const reportAfter = await (await fetch(`${origin}/api/rooms/${code}/report`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(reportAfter.attendance.length, 0);

  const logs = await (await fetch(origin + '/api/admin/audit-logs', { headers: { Cookie: adminCookie } })).json();
  assert.ok(logs.some(l => l.action === 'billing.webhook.paid'));
  assert.ok(logs.some(l => l.action === 'privacy.purge_students'));
  assert.ok(logs.some(l => l.action === 'tenant.create'));
});

test('Hồi quy SaaS: gán giảng viên vào đúng trường mới và sao lưu/khôi phục trọn dữ liệu SaaS', async context => {
  const webhookSecret = 'backup-saas-secret';
  const app = await createApp({ billingWebhookSecret: webhookSecret });
  context.after(app.close);
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const origin = 'http://127.0.0.1:' + app.server.address().port;

  await fetch(origin + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Admin Gốc', password: 'admin-backup-pass' })
  });
  const login = await fetch(origin + '/api/auth', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Admin Gốc', password: 'admin-backup-pass' })
  });
  const adminCookie = login.headers.get('set-cookie').split(';')[0];

  // Tạo trường thứ hai và gán giảng viên mới vào đúng trường đó
  const tenant2 = await (await fetch(origin + '/api/saas/tenants', {
    method: 'POST', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug: 'dh-bach-khoa', name: 'ĐH Bách Khoa', plan: 'pro', primaryColor: '#0369a1' })
  })).json();
  const missingTenant = await fetch(origin + '/api/admin/teachers', {
    method: 'POST', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'GV Sai Trường', password: 'teacher-pass-bad', tenantId: 'khong-ton-tai' })
  });
  assert.equal(missingTenant.status, 404);

  const created = await fetch(origin + '/api/admin/teachers', {
    method: 'POST', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'GV Bách Khoa', password: 'teacher-pass-bk', tenantId: tenant2.id })
  });
  assert.equal(created.status, 201);
  const createdBody = await created.json();
  assert.equal(createdBody.tenantId, tenant2.id);

  const tenantsBefore = await (await fetch(origin + '/api/saas/tenants', { headers: { Cookie: adminCookie } })).json();
  const defaultBefore = tenantsBefore.find(t => t.id === 'default');
  const bkBefore = tenantsBefore.find(t => t.id === tenant2.id);
  assert.equal(defaultBefore.seatsUsed, 1);
  assert.equal(bkBefore.seatsUsed, 1);

  const overview = await (await fetch(origin + '/api/admin/overview', { headers: { Cookie: adminCookie } })).json();
  const bkTeacher = overview.teachers.find(t => t.name === 'GV Bách Khoa');
  assert.equal(bkTeacher.tenantId, tenant2.id);

  // Tạo đơn nâng cấp gói và thanh toán cục bộ để tạo dữ liệu billing_orders + audit_logs
  const order = await (await fetch(origin + '/api/billing/checkout', {
    method: 'POST', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ plan: 'pro', months: 12, provider: 'vnpay' })
  })).json();
  assert.equal(order.paymentMode, 'local');
  assert.equal(order.checkoutUrl, origin + '/billing/pay/' + order.id);
  const paidRes = await fetch(`${origin}/api/billing/orders/${order.id}/complete`, {
    method: 'POST', headers: { Cookie: adminCookie }
  });
  assert.equal(paidRes.status, 200);

  // Xuất bản sao lưu JSON
  const backupRes = await fetch(origin + '/api/backup', { headers: { Cookie: adminCookie } });
  assert.equal(backupRes.status, 200);
  const snapshot = await backupRes.json();
  assert.ok(snapshot.data.tenants.some(t => t.slug === 'dh-bach-khoa'));
  assert.ok(snapshot.data.billing_orders.some(o => o.id === order.id && o.status === 'paid'));
  assert.ok(snapshot.data.audit_logs.some(l => l.action === 'tenant.create'));

  // Khôi phục sang máy chủ mới hoàn toàn
  const restoredApp = await createApp({ billingWebhookSecret: webhookSecret });
  context.after(restoredApp.close);
  restoredApp.server.listen(0, '127.0.0.1');
  await once(restoredApp.server, 'listening');
  const restoredOrigin = 'http://127.0.0.1:' + restoredApp.server.address().port;

  const restoreRes = await fetch(restoredOrigin + '/api/backup/restore', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(snapshot)
  });
  assert.equal(restoreRes.status, 200);

  const restoredLogin = await fetch(restoredOrigin + '/api/auth', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Admin Gốc', password: 'admin-backup-pass' })
  });
  assert.equal(restoredLogin.status, 200);
  const restoredCookie = restoredLogin.headers.get('set-cookie').split(';')[0];

  const tenantsAfter = await (await fetch(restoredOrigin + '/api/saas/tenants', { headers: { Cookie: restoredCookie } })).json();
  const bkAfter = tenantsAfter.find(t => t.slug === 'dh-bach-khoa');
  assert.ok(bkAfter, 'Trường mới phải còn sau khi khôi phục');
  assert.equal(bkAfter.seatsUsed, 1);

  const plansAfter = await (await fetch(restoredOrigin + '/api/billing/plans', { headers: { Cookie: restoredCookie } })).json();
  assert.equal(plansAfter.tenant.plan, 'pro');
  assert.ok(plansAfter.orders.some(o => o.id === order.id && o.status === 'paid'));

  const logsAfter = await (await fetch(restoredOrigin + '/api/admin/audit-logs', { headers: { Cookie: restoredCookie } })).json();
  assert.ok(logsAfter.some(l => l.action === 'tenant.create' && l.target === 'dh-bach-khoa'));
  assert.ok(logsAfter.some(l => l.action === 'billing.local.paid' && l.target === order.reference));

  // Tương thích ngược: bản sao lưu cũ chưa có bảng SaaS vẫn khôi phục bình thường
  const legacySnapshot = structuredClone(snapshot);
  delete legacySnapshot.data.tenants;
  delete legacySnapshot.data.billing_orders;
  delete legacySnapshot.data.audit_logs;
  delete legacySnapshot.data.lti_platforms;
  delete legacySnapshot.data.lti_links;
  delete legacySnapshot.data.ai_usage;
  for (const t of legacySnapshot.data.teachers) delete t.tenant_id;

  const legacyApp = await createApp();
  context.after(legacyApp.close);
  legacyApp.server.listen(0, '127.0.0.1');
  await once(legacyApp.server, 'listening');
  const legacyOrigin = 'http://127.0.0.1:' + legacyApp.server.address().port;
  const legacyRestore = await fetch(legacyOrigin + '/api/backup/restore', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(legacySnapshot)
  });
  assert.equal(legacyRestore.status, 200);
});

test('Hồi quy VNPay: trả về checkoutUrl có chữ ký HMAC-SHA512 và xử lý vnpay-return', async context => {
  const hashSecret = 'VNPAY_TEST_SECRET_KEY_2026';
  const app = await createApp({
    vnpay: { tmnCode: 'DEMO1234', hashSecret, paymentUrl: 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html' }
  });
  context.after(app.close);
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const origin = 'http://127.0.0.1:' + app.server.address().port;

  await fetch(origin + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Admin VNPay', password: 'vnpay-admin-pass' })
  });
  const login = await fetch(origin + '/api/auth', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Admin VNPay', password: 'vnpay-admin-pass' })
  });
  const adminCookie = login.headers.get('set-cookie').split(';')[0];

  await fetch(origin + '/api/saas/tenants/default', {
    method: 'PUT', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ plan: 'free' })
  });

  const orderRes = await fetch(origin + '/api/billing/checkout', {
    method: 'POST', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ plan: 'pro', months: 12, provider: 'vnpay' })
  });
  assert.equal(orderRes.status, 201);
  const order = await orderRes.json();
  assert.equal(order.paymentMode, 'vnpay');
  const payUrl = new URL(order.checkoutUrl);
  assert.equal(payUrl.origin + payUrl.pathname, 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html');
  assert.equal(payUrl.searchParams.get('vnp_TmnCode'), 'DEMO1234');
  assert.equal(payUrl.searchParams.get('vnp_TxnRef'), order.reference);
  assert.equal(payUrl.searchParams.get('vnp_Amount'), String(order.amount_vnd * 100));
  assert.equal(payUrl.searchParams.get('vnp_ReturnUrl'), origin + '/api/billing/vnpay-return');
  assert.match(payUrl.searchParams.get('vnp_SecureHash') ?? '', /^[0-9a-f]{128}$/);

  // Không cho phép bấm tự xác nhận cục bộ khi đã cấu hình cổng VNPay thật
  const blockedLocal = await fetch(`${origin}/api/billing/orders/${order.id}/complete`, {
    method: 'POST', headers: { Cookie: adminCookie }
  });
  assert.equal(blockedLocal.status, 409);

  // Chữ ký vnpay-return sai -> 401
  const badReturn = await fetch(`${origin}/api/billing/vnpay-return?vnp_TxnRef=${order.reference}&vnp_Amount=${order.amount_vnd * 100}&vnp_ResponseCode=00&vnp_SecureHash=bad`, {
    redirect: 'manual'
  });
  assert.equal(badReturn.status, 401);

  // Chữ ký vnpay-return hợp lệ -> 302 về /billing?paid=... và kích hoạt gói Pro
  const retParams = {
    vnp_Amount: String(order.amount_vnd * 100),
    vnp_BankCode: 'NCB',
    vnp_ResponseCode: '00',
    vnp_TmnCode: 'DEMO1234',
    vnp_TxnRef: order.reference
  };
  const signData = Object.keys(retParams).sort().map(k =>
    encodeURIComponent(k) + '=' + encodeURIComponent(retParams[k]).replace(/%20/g, '+')
  ).join('&');
  const secureHash = createHmac('sha512', hashSecret).update(signData).digest('hex');
  const okReturn = await fetch(`${origin}/api/billing/vnpay-return?${signData}&vnp_SecureHash=${secureHash}`, {
    redirect: 'manual'
  });
  assert.equal(okReturn.status, 302);
  assert.equal(okReturn.headers.get('location'), '/billing?paid=' + encodeURIComponent(order.reference));

  const billingState = await (await fetch(origin + '/api/billing/plans', { headers: { Cookie: adminCookie } })).json();
  assert.equal(billingState.tenant.plan, 'pro');
  assert.equal(billingState.vnpayConfigured, true);
  assert.ok(billingState.orders.some(o => o.id === order.id && o.status === 'paid'));

  // Kiểm tra hủy đơn pending
  const order2 = await (await fetch(origin + '/api/billing/checkout', {
    method: 'POST', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ plan: 'school', months: 1, provider: 'vnpay' })
  })).json();
  const cancelRes = await fetch(`${origin}/api/billing/orders/${order2.id}/cancel`, {
    method: 'POST', headers: { Cookie: adminCookie }
  });
  assert.equal(cancelRes.status, 200);
  const canceledOrder = await (await fetch(`${origin}/api/billing/orders/${order2.id}`, { headers: { Cookie: adminCookie } })).json();
  assert.equal(canceledOrder.status, 'canceled');
});
