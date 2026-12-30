import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createApp } from '../src/server.js';

async function start(database, closeAfterSession) {
  const app = await createApp({ database, closeAfterSession });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  return { ...app, origin: 'http://127.0.0.1:' + app.server.address().port };
}

test('chế độ một lệnh lưu báo cáo và chỉ tự tắt sau phiên cuối', { timeout: 15_000 }, async () => {
  const parent = await realpath(tmpdir());
  const directory = await mkdtemp(join(parent, 'nmpm-session-launcher-'));
  const database = join(directory, 'classroom.sqlite');
  let app;
  let reader;
  let cookie = '';
  async function request(path, method = 'GET', data, status = 200) {
    const response = await fetch(app.origin + '/api' + path, {
      method,
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(data ? { 'Content-Type': 'application/json' } : {}) },
      body: data ? JSON.stringify(data) : undefined
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return { result, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  try {
    app = await start(database, true);
    const credentials = { name: 'Demo tự đóng', password: 'fixture-auto-close' };
    await request('/auth/register', 'POST', credentials, 201);
    ({ cookie } = await request('/auth', 'POST', credentials));
    assert.equal((await request('/auth')).result.managed, true);
    const first = (await request('/rooms', 'POST', { deckId: 'ticketbox' }, 201)).result.code;
    const second = (await request('/rooms', 'POST', { deckId: 'ticketbox' }, 201)).result.code;
    assert.equal((await request('/rooms/' + first + '/view?role=host')).result.closeAfterSession, true);
    const stream = await fetch(app.origin + '/api/rooms/' + second + '/events?role=projector');
    assert.equal(stream.status, 200);
    reader = stream.body.getReader();
    await request('/rooms/' + first + '/host', 'POST', { action: 'end' });
    await delay(1400);
    assert.equal(app.server.listening, true);

    const closed = once(app.server, 'close', { signal: AbortSignal.timeout(6500) });
    await request('/rooms/' + second + '/host', 'POST', { action: 'end' });
    let received = '';
    const decoder = new TextDecoder();
    while (!received.includes('"ended":true')) {
      const frame = await reader.read();
      assert.equal(frame.done, false, 'Ứng dụng cần thông báo kết thúc trước khi ngắt luồng.');
      received += decoder.decode(frame.value, { stream: true });
    }
    await closed;
    assert.equal(app.server.listening, false);
    app = await start(database, false);
    assert.equal((await request('/rooms/' + first + '/report')).result.ended, true);
    assert.equal((await request('/rooms/' + second + '/report')).result.ended, true);
  } finally {
    if (reader) await reader.cancel().catch(() => {});
    if (app) await app.close();
    const target = await realpath(directory);
    if (dirname(target) === parent && basename(target).startsWith('nmpm-session-launcher-')) await rm(target, { recursive: true });
  }
});

test('giảng viên từ LAN không tự tắt máy chủ và phòng của họ giữ máy chủ chạy', { timeout: 15_000 }, async (context) => {
  const model = 'fixture-local-model';
  const portableLlama = {
    list: () => ({ installed: [{ name: model }] }),
    isConfigured: (name) => name === model,
    close: () => {}
  };
  async function managed(options) {
    const app = await createApp({ closeAfterSession: true, portableLlama, ...options });
    context.after(app.close);
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
    async function call(path, { lan, data, cookie, status = 200 } = {}) {
      const result = await new Promise((resolve, reject) => {
        const body = data === undefined ? undefined : JSON.stringify(data);
        const request = httpRequest({
          host: '127.0.0.1', port: app.server.address().port, path: '/api' + path,
          localAddress: lan ? '127.0.0.2' : '127.0.0.1', method: body ? 'POST' : 'GET',
          headers: { ...(cookie && { Cookie: cookie }), ...(body && { 'Content-Type': 'application/json' }) }
        }, async (response) => {
          try {
            const chunks = [];
            for await (const chunk of response) chunks.push(chunk);
            resolve({
              status: response.statusCode, payload: JSON.parse(Buffer.concat(chunks).toString('utf8')),
              cookie: response.headers['set-cookie']?.[0].split(';')[0]
            });
          } catch (error) {
            reject(error);
          }
        });
        request.on('error', reject);
        request.end(body);
      });
      assert.equal(result.status, status, JSON.stringify(result.payload));
      return result;
    }
    return { ...app, call };
  }
  const primary = { name: 'Giảng viên chính', password: 'fixture-primary' };
  const secondary = { name: 'Giảng viên LAN', password: 'fixture-secondary' };
  const defaults = await managed();
  try {
    await defaults.call('/auth', { lan: true });
  } catch (error) {
    if (error.code !== 'EADDRNOTAVAIL') throw error;
    return context.skip('Máy kiểm thử chỉ hỗ trợ địa chỉ nguồn loopback 127.0.0.1.');
  }
  await defaults.call('/auth/register', { data: primary, status: 201 });
  await defaults.call('/auth/register', { lan: true, data: secondary, status: 403 });
  await defaults.close();

  const app = await managed({
    allowLanRegister: true,
    ai: { provider: 'openai-compatible', model: 'fixture-server-model', key: 'fixture-server-key' }
  });
  const { call } = app;
  await call('/auth/register', { lan: true, data: primary, status: 403 });
  await call('/auth/register', { data: primary, status: 201 });
  await call('/auth/register', { lan: true, data: secondary, status: 201 });
  const { cookie: first, payload: primaryAuth } = await call('/auth', { lan: true, data: primary });
  const { cookie: second, payload: secondaryAuth } = await call('/auth', { lan: true, data: secondary });
  assert.equal(primaryAuth.aiConfigured, true);
  assert.equal(secondaryAuth.aiConfigured, false);
  assert.equal((await call('/auth', { cookie: second })).payload.aiConfigured, true);
  const settings = (await call('/ai/settings', { cookie: second })).payload;
  assert.deepEqual(settings, { provider: 'portable', model, keySet: false, configured: true });
  await call('/ai/rewrite', { lan: true, cookie: second, data: { mode: 'shorten', title: 'Mẫu', body: 'Nội dung' }, status: 403 });

  async function room(cookie, lan) {
    const { payload: [deck] } = await call('/decks', { cookie, lan });
    const { payload } = await call('/rooms', { cookie, lan, data: { deckId: deck.id }, status: 201 });
    return '/rooms/' + payload.code;
  }
  const end = (path, cookie) => call(path + '/host', { lan: true, cookie, data: { action: 'end' } });
  const hostedThenEndedFromLan = await room(second, false);
  assert.equal((await call(hostedThenEndedFromLan + '/view?role=host', { lan: true, cookie: second })).payload.closeAfterSession, false);
  await end(hostedThenEndedFromLan, second);
  await delay(1400);
  assert.equal(app.server.listening, true);

  const fromLan = await room(second, true);
  const mainRoom = await room(first, true);
  assert.equal((await call(mainRoom + '/view?role=host', { lan: true, cookie: first })).payload.closeAfterSession, true);
  await end(mainRoom, first);
  await delay(1400);
  assert.equal(app.server.listening, true);
  const closed = once(app.server, 'close', { signal: AbortSignal.timeout(6000) });
  await end(fromLan, second);
  await closed;
});
