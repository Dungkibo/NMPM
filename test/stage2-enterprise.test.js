import assert from 'node:assert/strict';
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import { once } from 'node:events';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { test } from 'node:test';
import { createS3MediaStore } from '../src/media-store.js';
import { createEventBus } from '../src/event-bus.js';
import { createApp } from '../src/server.js';

function signRs256(privateKeyPem, kid, payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = cryptoSign('RSA-SHA256', Buffer.from(header + '.' + body), createPrivateKey(privateKeyPem)).toString('base64url');
  return header + '.' + body + '.' + sig;
}

test('Giai đoạn 2: Object Storage S3/MinIO (AWS SigV4) lưu, đọc và dọn ảnh qua API nhập PDF', async context => {
  const objects = new Map();
  let lastAuthHeader = '';
  const s3Server = createHttpServer((req, res) => {
    lastAuthHeader = req.headers.authorization ?? '';
    const key = req.url;
    if (req.method === 'PUT') {
      const chunks = [];
      req.on('data', c => chunks.push(c));
      req.on('end', () => {
        objects.set(key, Buffer.concat(chunks));
        res.writeHead(200);
        res.end();
      });
    } else if (req.method === 'GET') {
      const found = objects.get(key);
      if (!found) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'image/jpeg' });
      res.end(found);
    } else if (req.method === 'DELETE') {
      objects.delete(key);
      res.writeHead(204);
      res.end();
    } else {
      res.writeHead(405);
      res.end();
    }
  });
  context.after(() => {
    s3Server.closeAllConnections?.();
    return new Promise(r => s3Server.close(r));
  });
  s3Server.listen(0, '127.0.0.1');
  await once(s3Server, 'listening');
  const s3Endpoint = 'http://127.0.0.1:' + s3Server.address().port;

  const mediaStore = createS3MediaStore({
    endpoint: s3Endpoint,
    bucket: 'nmpm-test',
    region: 'us-east-1',
    accessKeyId: 'AKIA_TEST',
    secretAccessKey: 'SECRET_TEST'
  });

  const app = await createApp({ teacherPassword: 's3-password', mediaStore });
  context.after(app.close);
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const origin = 'http://127.0.0.1:' + app.server.address().port;

  const auth = await fetch(origin + '/api/auth', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 's3-password' })
  });
  const cookie = auth.headers.get('set-cookie').split(';')[0];
  await auth.json();

  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const imp = await fetch(origin + '/api/import/pdf', {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ pages: [{ title: 'S3 Slide', body: 'Nội dung', width: 1600, height: 900, image: jpeg.toString('base64') }] })
  });
  assert.equal(imp.status, 200);
  const { slides } = await imp.json();
  assert.match(lastAuthHeader, /^AWS4-HMAC-SHA256 Credential=AKIA_TEST\/\d{8}\/us-east-1\/s3\/aws4_request/);
  assert.equal(objects.size, 1);

  const fetched = await fetch(origin + '/api/media/' + slides[0].powerPoint.id, { headers: { Cookie: cookie } });
  assert.equal(fetched.status, 200);
  assert.deepEqual(Buffer.from(await fetched.arrayBuffer()), jpeg);
});

test('Giai đoạn 2: Redis Pub/Sub Event Bus đồng bộ sự kiện giữa nhiều tiến trình', async context => {
  const allSockets = new Set();
  const subscribers = new Set();
  const tcp = createTcpServer((socket) => {
    allSockets.add(socket);
    let text = '';
    socket.on('data', (chunk) => {
      text += chunk.toString('utf8');
      while (text.includes('\r\n')) {
        if (text.includes('SUBSCRIBE')) {
          subscribers.add(socket);
          socket.write('*3\r\n$9\r\nsubscribe\r\n$11\r\nnmpm:events\r\n:1\r\n');
          text = '';
        } else if (text.includes('PUBLISH')) {
          const lines = text.split('\r\n');
          const payload = lines.find(line => line.startsWith('{'));
          if (payload) {
            const msg = `*3\r\n$7\r\nmessage\r\n$11\r\nnmpm:events\r\n$${Buffer.byteLength(payload)}\r\n${payload}\r\n`;
            for (const sub of subscribers) sub.write(msg);
          }
          socket.write(':1\r\n');
          text = '';
        } else {
          break;
        }
      }
    });
    socket.on('close', () => { subscribers.delete(socket); allSockets.delete(socket); });
  });
  tcp.listen(0, '127.0.0.1');
  await once(tcp, 'listening');
  const redisUrl = 'redis://127.0.0.1:' + tcp.address().port;

  const receivedByNode2 = Promise.withResolvers();
  const bus1 = createEventBus({ redisUrl, onRoomEvent: () => {} });
  const bus2 = createEventBus({ redisUrl, onRoomEvent: (code) => receivedByNode2.resolve(code) });
  context.after(async () => {
    bus1.close();
    bus2.close();
    for (const s of allSockets) s.destroy();
    await new Promise(r => tcp.close(r));
  });

  await new Promise(r => setTimeout(r, 150));
  bus1.publishRoom('SYNC99');
  const code = await Promise.race([receivedByNode2.promise, new Promise((_, rej) => setTimeout(() => rej(new Error('Redis sync timeout')), 2000))]);
  assert.equal(code, 'SYNC99');
});

test('Giai đoạn 2: Đăng nhập SSO OIDC (PKCE + JWKS RS256 + lọc tên miền trường)', async context => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
  const jwk = { ...createPublicKey(publicKey).export({ format: 'jwk' }), kid: 'idp-key-1', use: 'sig', alg: 'RS256' };
  const issuer = 'https://idp.truong.edu.vn';
  let nextEmail = 'sinhvien@gmail.com';
  let lastNonce = '';

  const fetcher = async (url, init) => {
    if (url === issuer + '/.well-known/openid-configuration') {
      return Response.json({
        issuer,
        authorization_endpoint: issuer + '/authorize',
        token_endpoint: issuer + '/token',
        jwks_uri: issuer + '/jwks'
      });
    }
    if (url === issuer + '/jwks') return Response.json({ keys: [jwk] });
    if (url === issuer + '/token') {
      const form = new URLSearchParams(init.body);
      assert.ok(form.get('code_verifier'));
      const now = Math.floor(Date.now() / 1000);
      const idToken = signRs256(privateKey, 'idp-key-1', {
        iss: issuer, aud: 'nmpm-client', sub: 'user-' + nextEmail,
        email: nextEmail, email_verified: true, name: 'TS. Trần Minh',
        nonce: lastNonce, iat: now, exp: now + 300
      });
      return Response.json({ id_token: idToken });
    }
    throw new Error('Unexpected fetch: ' + url);
  };

  const app = await createApp({
    sso: { issuer, clientId: 'nmpm-client', clientSecret: 'nmpm-secret', allowedDomains: ['truong.edu.vn'], fetcher }
  });
  context.after(app.close);
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const origin = 'http://127.0.0.1:' + app.server.address().port;

  // Email ngoài tên miền trường -> bị chặn 403
  const start1 = await fetch(origin + '/api/auth/sso/login', { redirect: 'manual' });
  assert.equal(start1.status, 302);
  const authUrl1 = new URL(start1.headers.get('location'));
  lastNonce = authUrl1.searchParams.get('nonce');
  const cb1 = await fetch(`${origin}/api/auth/sso/callback?code=c1&state=${authUrl1.searchParams.get('state')}`, { redirect: 'manual' });
  assert.equal(cb1.status, 403);
  await cb1.json();

  // Email đúng tên miền trường -> 302 /studio kèm cookie đăng nhập
  nextEmail = 'minh.tran@truong.edu.vn';
  const start2 = await fetch(origin + '/api/auth/sso/login', { redirect: 'manual' });
  const authUrl2 = new URL(start2.headers.get('location'));
  lastNonce = authUrl2.searchParams.get('nonce');
  const cb2 = await fetch(`${origin}/api/auth/sso/callback?code=c2&state=${authUrl2.searchParams.get('state')}`, { redirect: 'manual' });
  assert.equal(cb2.status, 302);
  assert.equal(cb2.headers.get('location'), '/studio');
  const cookie = cb2.headers.get('set-cookie').split(';')[0];
  const me = await (await fetch(origin + '/api/auth', { headers: { Cookie: cookie } })).json();
  assert.equal(me.teacher, true);
  assert.equal(me.name, 'TS. Trần Minh');
});

test('Giai đoạn 2: Tích hợp LMS LTI 1.3 (JWKS, Launch, AGS Grade Sync) và AI Tóm tắt + Credit Quota', async context => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });
  const lmsJwk = { ...createPublicKey(publicKey).export({ format: 'jwk' }), kid: 'moodle-key-1', use: 'sig', alg: 'RS256' };
  const lmsIssuer = 'https://lms.truong.edu.vn';
  const syncedScores = [];

  const ltiFetcher = async (url, init) => {
    if (url === lmsIssuer + '/jwks') return Response.json({ keys: [lmsJwk] });
    if (url === lmsIssuer + '/token') {
      const form = new URLSearchParams(init.body);
      assert.equal(form.get('grant_type'), 'client_credentials');
      assert.ok(form.get('client_assertion'));
      return Response.json({ access_token: 'lms-ags-token-123' });
    }
    if (url === lmsIssuer + '/lineitems/99/scores') {
      assert.equal(init.headers.Authorization, 'Bearer lms-ags-token-123');
      syncedScores.push(JSON.parse(init.body));
      return new Response('', { status: 200 });
    }
    throw new Error('Unexpected LTI fetch: ' + url);
  };

  const aiFetcher = async () => Response.json({
    choices: [{
      message: {
        content: JSON.stringify({
          headline: 'Lớp còn vướng khái niệm đồng bộ hóa.',
          strugglingPoints: ['Slide 1 có nhiều lượt chưa rõ'],
          questionThemes: ['Cách tránh race condition'],
          teachingActions: ['Giải thích lại khóa giao dịch trong 3 phút']
        })
      }
    }]
  });

  const app = await createApp({
    ltiFetcher,
    shareServerAi: true,
    aiMonthlyCredits: 1,
    ai: { provider: 'openai-compatible', baseUrl: 'https://api.openai.com/v1', key: 'school-ai-key', model: 'gpt-school', fetcher: aiFetcher }
  });
  context.after(app.close);
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const origin = 'http://127.0.0.1:' + app.server.address().port;

  // Kiểm tra Public JWKS của NMPM
  const jwks = await (await fetch(origin + '/api/lti/jwks')).json();
  assert.equal(jwks.keys[0].alg, 'RS256');

  // Admin đăng ký và thêm nền tảng Moodle LTI 1.3
  await fetch(origin + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Quản trị LMS', password: 'admin-lms-password' })
  });
  const adminLogin = await fetch(origin + '/api/auth', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Quản trị LMS', password: 'admin-lms-password' })
  });
  const adminCookie = adminLogin.headers.get('set-cookie').split(';')[0];
  await adminLogin.json();

  const added = await fetch(origin + '/api/admin/lti-platforms', {
    method: 'POST',
    headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Moodle Trường',
      issuer: lmsIssuer,
      clientId: 'moodle-client-1',
      authEndpoint: lmsIssuer + '/auth',
      tokenEndpoint: lmsIssuer + '/token',
      jwksUri: lmsIssuer + '/jwks'
    })
  });
  assert.equal(added.status, 201);

  // Luồng LTI 1.3 Login Initiation -> Launch
  const initRes = await fetch(origin + '/api/lti/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ iss: lmsIssuer, login_hint: 'teacher-42', client_id: 'moodle-client-1' }).toString(),
    redirect: 'manual'
  });
  assert.equal(initRes.status, 302);
  const redirect = new URL(initRes.headers.get('location'));
  const now = Math.floor(Date.now() / 1000);
  const launchJwt = signRs256(privateKey, 'moodle-key-1', {
    iss: lmsIssuer, aud: 'moodle-client-1', sub: 'moodle-gv-42',
    name: 'PGS. Lê Hùng', email: 'hung.le@truong.edu.vn',
    nonce: redirect.searchParams.get('nonce'), iat: now, exp: now + 300,
    'https://purl.imsglobal.org/spec/lti/claim/version': '1.3.0',
    'https://purl.imsglobal.org/spec/lti/claim/message_type': 'LtiResourceLinkRequest',
    'https://purl.imsglobal.org/spec/lti/claim/roles': ['http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor'],
    'https://purl.imsglobal.org/spec/lti/claim/context': { id: 'ctx-1', label: 'CS202', title: 'Hệ điều hành' },
    'https://purl.imsglobal.org/spec/lti-ags/claim/endpoint': { lineitem: lmsIssuer + '/lineitems/99' }
  });
  const launchRes = await fetch(origin + '/api/lti/launch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ id_token: launchJwt, state: redirect.searchParams.get('state') }).toString(),
    redirect: 'manual'
  });
  assert.equal(launchRes.status, 302);
  const coursePath = launchRes.headers.get('location');
  assert.match(coursePath, /^\/course\/[0-9a-f-]{36}$/);
  const courseId = coursePath.split('/')[2];
  const gvCookie = launchRes.headers.get('set-cookie').split(';')[0];

  // Mở phiên gắn lớp LTI, điểm danh 1 SV, gửi phản hồi chưa rõ + câu hỏi -> đồng bộ điểm AGS & chạy AI tóm tắt
  const [deck] = await (await fetch(origin + '/api/decks', { headers: { Cookie: gvCookie } })).json();
  const { code } = await (await fetch(origin + '/api/rooms', {
    method: 'POST', headers: { Cookie: gvCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ deckId: deck.id, courseId })
  })).json();
  const svJoin = await fetch(`${origin}/api/rooms/${code}/join`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'SV Hưng' })
  });
  const svCookie = svJoin.headers.get('set-cookie').split(';')[0];
  await fetch(`${origin}/api/rooms/${code}/host`, {
    method: 'POST', headers: { Cookie: gvCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'attendance-open' })
  });
  const hostState = await (await fetch(`${origin}/api/rooms/${code}/view?role=host`, { headers: { Cookie: gvCookie } })).json();
  await fetch(`${origin}/api/rooms/${code}/student`, {
    method: 'POST', headers: { Cookie: svCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'attendance-checkin', studentCode: 'SV001', token: hostState.attendance.token })
  });
  await fetch(`${origin}/api/rooms/${code}/student`, {
    method: 'POST', headers: { Cookie: svCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'reaction', index: 0, kind: 'unclear' })
  });
  await fetch(`${origin}/api/rooms/${code}/student`, {
    method: 'POST', headers: { Cookie: svCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'question', message: 'Làm sao tránh race condition?' })
  });

  // Đồng bộ điểm chuyên cần về Moodle AGS
  const syncRes = await fetch(`${origin}/api/courses/${courseId}/lti-sync`, {
    method: 'POST', headers: { Cookie: gvCookie, 'Content-Type': 'application/json' }, body: '{}'
  });
  assert.equal(syncRes.status, 200);
  const synced = await syncRes.json();
  assert.equal(synced.synced, 1);
  assert.equal(syncedScores[0].userId, 'SV001');
  assert.equal(syncedScores[0].scoreGiven, 100);

  // AI Tóm tắt phản hồi lớp (hạn mức 1 lượt/tháng) -> lần 1 thành công, lần 2 bị chặn 429
  const sum1 = await fetch(`${origin}/api/rooms/${code}/ai-summary`, {
    method: 'POST', headers: { Cookie: gvCookie, 'Content-Type': 'application/json' }, body: '{}'
  });
  assert.equal(sum1.status, 200);
  const sumBody = await sum1.json();
  assert.equal(sumBody.headline, 'Lớp còn vướng khái niệm đồng bộ hóa.');
  assert.equal(sumBody.quota.used, 1);
  assert.equal(sumBody.quota.remaining, 0);

  const sum2 = await fetch(`${origin}/api/rooms/${code}/ai-summary`, {
    method: 'POST', headers: { Cookie: gvCookie, 'Content-Type': 'application/json' }, body: '{}'
  });
  assert.equal(sum2.status, 429);
  await sum2.json();

  // Quản trị tăng hạn mức AI cho giảng viên -> gọi lại thành công 200
  const overview = await (await fetch(origin + '/api/admin/overview', { headers: { Cookie: adminCookie } })).json();
  const gvEntry = overview.teachers.find(t => !t.primary);
  await fetch(origin + '/api/admin/teachers/' + gvEntry.id, {
    method: 'PUT', headers: { Cookie: adminCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ aiMonthlyLimit: 5 })
  });
  const sum3 = await fetch(`${origin}/api/rooms/${code}/ai-summary`, {
    method: 'POST', headers: { Cookie: gvCookie, 'Content-Type': 'application/json' }, body: '{}'
  });
  assert.equal(sum3.status, 200);
  assert.equal((await sum3.json()).quota.remaining, 3);
});
