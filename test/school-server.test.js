import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { createClassroom } from '../src/classroom.js';
import { createApp } from '../src/server.js';

const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jEKsAAAAASUVORK5CYII=', 'base64');
const jpegHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

function makeJpeg(bytes) {
  const buf = Buffer.alloc(bytes);
  jpegHeader.copy(buf);
  return buf;
}

test('máy chủ trường lưu ảnh trên đĩa tách quota từng giảng viên, dọn rác và chống path traversal khi khôi phục', async () => {
  const root = await realpath(tmpdir());
  const dir1 = await mkdtemp(join(root, 'nmpm-school-a-'));
  const dir2 = await mkdtemp(join(root, 'nmpm-school-b-'));
  let classroom;
  let restored;
  try {
    const quota = 4 * 1024 * 1024;
    classroom = createClassroom(join(dir1, 'classroom.sqlite'), { mediaQuota: quota });

    const teacherA = await classroom.accounts.register({ name: 'Cô An', password: 'password-an-123' }, true);
    const teacherB = await classroom.accounts.register({ name: 'Thầy Bình', password: 'password-binh-123' }, true);

    const idA1 = randomUUID();
    const idA2 = randomUUID();
    const idB1 = randomUUID();

    // Giáo viên A lưu 3 MiB ảnh -> lưu ra thư mục media/
    classroom.saveMedia([{ id: idA1, mime: 'image/jpeg', data: makeJpeg(3 * 1024 * 1024) }], teacherA.id);
    assert.equal(existsSync(join(dir1, 'media', idA1)), true);
    assert.equal(classroom.media(idA1, teacherA.id).data.length, 3 * 1024 * 1024);

    // Giáo viên A lưu thêm 2 MiB (tổng 5 > 4 MiB) -> từ chối và không để lại file mồ côi
    assert.throws(() => classroom.saveMedia([{ id: idA2, mime: 'image/jpeg', data: makeJpeg(2 * 1024 * 1024) }], teacherA.id), {
      code: 'SLIDE_MEDIA_QUOTA'
    });
    assert.equal(existsSync(join(dir1, 'media', idA2)), false);

    // Giáo viên B vẫn có hạn mức 4 MiB riêng của mình
    classroom.saveMedia([{ id: idB1, mime: 'image/png', data: tinyPng }], teacherB.id);
    assert.equal(existsSync(join(dir1, 'media', idB1)), true);
    assert.deepEqual(classroom.media(idB1, teacherB.id).data, tinyPng);

    // Gắn ảnh của A và B vào deck để giữ khi sao lưu/khôi phục
    const [deckA] = classroom.listDecks(teacherA.id);
    const fullA = classroom.getDeck(deckA.id, teacherA.id);
    fullA.slides[0].powerPoint = { id: idA1, width: 1600, height: 900, show: true };
    classroom.saveDeck(fullA.id, fullA, teacherA.id);

    const [deckB] = classroom.listDecks(teacherB.id);
    const fullB = classroom.getDeck(deckB.id, teacherB.id);
    fullB.slides[0].images = [{ id: idB1, alt: 'Logo' }];
    classroom.saveDeck(fullB.id, fullB, teacherB.id);

    // Sao lưu JSON và khôi phục sang máy mới
    const snapshot = JSON.parse(classroom.backup.create());
    restored = createClassroom(join(dir2, 'classroom.sqlite'), { mediaQuota: quota });

    // Chống path traversal trong slide_media.id khi khôi phục
    const tampered = structuredClone(snapshot);
    tampered.data.slide_media[0].id = '..\\evil-file';
    assert.throws(() => restored.backup.restore(tampered), { status: 400 });

    // Khôi phục hợp lệ ghi lại file ra thư mục media/ của máy mới
    restored.backup.restore(snapshot);
    assert.equal(existsSync(join(dir2, 'media', idA1)), true);
    assert.equal(existsSync(join(dir2, 'media', idB1)), true);
    assert.equal(restored.media(idA1, teacherA.id).data.length, 3 * 1024 * 1024);
    assert.deepEqual(restored.media(idB1, teacherB.id).data, tinyPng);
  } finally {
    classroom?.close();
    restored?.close();
    for (const folder of [dir1, dir2]) {
      const verified = await realpath(folder).catch(() => null);
      if (verified && dirname(verified) === root && basename(verified).startsWith('nmpm-school-')) {
        await rm(verified, { recursive: true, force: true });
      }
    }
  }
});

test('mã mời giảng viên, chia sẻ AI máy chủ, cài đặt AI từ xa và reverse proxy HTTPS', async context => {
  const aiCalls = [];
  const app = await createApp({
    inviteCode: 'TRUONG-2026',
    shareServerAi: true,
    trustProxy: true,
    maxRoomStreams: 2,
    joinRateLimit: 3,
    ai: {
      provider: 'openai-compatible',
      baseUrl: 'https://api.openai.com/v1',
      key: 'school-shared-key',
      model: 'gpt-school',
      fetcher: async (url, init) => {
        aiCalls.push({ url, auth: init.headers.Authorization, body: JSON.parse(init.body) });
        const sys = JSON.parse(init.body).messages[0].content;
        const reply = sys.includes('"ok"')
          ? { ok: true }
          : { title: 'Bài học chung', slides: [{ title: 'Mở đầu', body: 'Nội dung', notes: 'Ghi chú' }] };
        return Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] });
      }
    }
  });
  context.after(app.close);
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const origin = 'http://127.0.0.1:' + app.server.address().port;

  async function req(path, { method, data, cookie, forwardedFor, forwardedProto, status = 200 } = {}) {
    const headers = {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(forwardedFor ? { 'X-Forwarded-For': forwardedFor } : {}),
      ...(forwardedProto ? { 'X-Forwarded-Proto': forwardedProto } : {})
    };
    const response = await fetch(origin + '/api' + path, {
      method: method ?? (data !== undefined ? 'POST' : 'GET'),
      headers,
      body: data !== undefined ? JSON.stringify(data) : undefined
    });
    const payload = await response.json();
    assert.equal(response.status, status, JSON.stringify(payload));
    return { payload, setCookie: response.headers.get('set-cookie') };
  }

  // Tài khoản đầu tiên không thể tạo từ xa qua proxy
  await req('/auth/register', {
    data: { name: 'Quản trị', password: 'admin-password-1', inviteCode: 'TRUONG-2026' },
    forwardedFor: '10.10.0.5', status: 403
  });
  // Tạo tài khoản đầu tiên trực tiếp trên máy chủ
  await req('/auth/register', { data: { name: 'Quản trị', password: 'admin-password-1' }, status: 201 });

  // Giáo viên thứ 2 truy cập từ laptop trong trường qua proxy HTTPS
  const remoteAuth = await req('/auth', { forwardedFor: '10.10.0.21', forwardedProto: 'https' });
  assert.equal(remoteAuth.payload.inviteRequired, true);
  assert.equal(remoteAuth.payload.canRegister, true);

  // Thiếu hoặc sai mã mời -> 403
  await req('/auth/register', {
    data: { name: 'Giảng viên 2', password: 'teacher-2-password' },
    forwardedFor: '10.10.0.21', status: 403
  });
  await req('/auth/register', {
    data: { name: 'Giảng viên 2', password: 'teacher-2-password', inviteCode: 'SAI-MA' },
    forwardedFor: '10.10.0.21', status: 403
  });

  // Đúng mã mời -> 201 và đăng nhập nhận cookie Secure + AI máy chủ đã chia sẻ
  await req('/auth/register', {
    data: { name: 'Giảng viên 2', password: 'teacher-2-password', inviteCode: 'TRUONG-2026' },
    forwardedFor: '10.10.0.21', status: 201
  });
  const login2 = await req('/auth', {
    data: { name: 'Giảng viên 2', password: 'teacher-2-password' },
    forwardedFor: '10.10.0.21', forwardedProto: 'https'
  });
  assert.match(login2.setCookie, /; Secure/);
  assert.equal(login2.payload.aiConfigured, true);
  assert.equal(login2.payload.canBackup, false);
  const cookie2 = login2.setCookie.split(';')[0];

  // Giáo viên 2 dùng AI chia sẻ từ máy chủ thành công
  const generated = await req('/ai/slides', {
    cookie: cookie2, forwardedFor: '10.10.0.21',
    data: { topic: 'Mạng máy tính', audience: 'Sinh viên', count: 1 }
  });
  assert.equal(generated.payload.title, 'Bài học chung');
  assert.equal(aiCalls.at(-1).auth, 'Bearer school-shared-key');

  // Giáo viên 2 mở Cài đặt AI từ xa: thấy localAvailable=false, bị chặn chọn local/ollama, nhưng đổi sang OpenRouter key riêng được
  const settings2 = await req('/ai/settings', { cookie: cookie2, forwardedFor: '10.10.0.21' });
  assert.equal(settings2.payload.localAvailable, false);
  assert.equal(settings2.payload.serverShared, true);
  await req('/ai/settings', {
    method: 'PUT', cookie: cookie2, forwardedFor: '10.10.0.21',
    data: { provider: 'ollama', model: 'qwen2.5:1.5b-instruct' }, status: 403
  });
  await req('/ai/ollama/models', { cookie: cookie2, forwardedFor: '10.10.0.21', status: 403 });
  const custom = await req('/ai/settings', {
    method: 'PUT', cookie: cookie2, forwardedFor: '10.10.0.21',
    data: { provider: 'openrouter', model: 'openai/gpt-4o-mini', key: 'teacher2-own-key' }
  });
  assert.equal(custom.payload.configured, true);
  await req('/ai/test', { method: 'POST', cookie: cookie2, forwardedFor: '10.10.0.21' });
  assert.equal(aiCalls.at(-1).auth, 'Bearer teacher2-own-key');

  // Kiểm tra joinRateLimit theo IP thật từ X-Forwarded-For (limit = 3)
  const [deck] = (await req('/decks', { cookie: cookie2, forwardedFor: '10.10.0.21' })).payload;
  const { payload: { code } } = await req('/rooms', {
    cookie: cookie2, forwardedFor: '10.10.0.21', data: { deckId: deck.id }, status: 201
  });
  for (let i = 1; i <= 3; i++) {
    await req(`/rooms/${code}/join`, {
      forwardedFor: '10.20.0.10', data: { name: 'SV ' + i }, status: 201
    });
  }
  await req(`/rooms/${code}/join`, {
    forwardedFor: '10.20.0.10', data: { name: 'SV 4' }, status: 429
  });
  // Sinh viên ở IP khác vẫn vào lớp bình thường
  await req(`/rooms/${code}/join`, {
    forwardedFor: '10.20.0.11', data: { name: 'SV IP khác' }, status: 201
  });
});
