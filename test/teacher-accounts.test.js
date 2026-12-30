import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server.js';

async function start(options) {
  const app = await createApp(options);
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const origin = 'http://127.0.0.1:' + app.server.address().port;
  async function request(path, { cookie, data, method = data ? 'POST' : 'GET', status = 200 } = {}) {
    const response = await fetch(origin + '/api' + path, {
      method, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(data ? { 'Content-Type': 'application/json' } : {}) },
      body: data ? JSON.stringify(data) : undefined
    });
    const payload = await response.json();
    assert.equal(response.status, status, JSON.stringify(payload));
    return { payload, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  return { ...app, request, origin };
}

test('đăng ký và đăng nhập tách biệt, giữ dữ liệu cũ cho tài khoản đầu tiên và cô lập từng giảng viên', async (context) => {
  const app = await start({ teacherPassword: 'setup-fixture' });
  context.after(app.close);
  const { request } = app;
  assert.equal((await request('/auth')).payload.needsSetup, true);
  const { cookie: legacy } = await request('/auth', { data: { password: 'setup-fixture' } });
  const { payload: oldDeck } = await request('/decks/ticketbox', { cookie: legacy });
  const { payload: oldQuiz } = await request('/quiz-library', {
    cookie: legacy, data: { deckId: oldDeck.id, slideId: oldDeck.slides.find(({ quiz }) => quiz?.approved).id }, status: 201
  });
  const { payload: oldRoom } = await request('/rooms', { cookie: legacy, data: { deckId: oldDeck.id }, status: 201 });
  const an = { name: 'Cô Ánh', password: 'test-secret-an' };
  const bao = { name: 'Thầy Bảo', password: 'test-secret-bao' };
  const created = await request('/auth/register', { data: an, status: 201 });
  assert.deepEqual(created.payload, { name: an.name });
  assert.equal(created.cookie, undefined);
  await request('/decks', { status: 401 });
  await request('/decks', { cookie: legacy, status: 401 });
  await request('/auth', { data: { password: 'setup-fixture' }, status: 401 });
  await request('/auth/register', { data: { ...an, name: '  CÔ   ÁNH  ' }, status: 409 });
  await request('/auth/register', { data: { name: 'Tên hợp lệ', password: 'short' }, status: 400 });
  await request('/auth/register', { data: bao, status: 201 });
  await request('/auth', { data: { ...an, password: bao.password }, status: 401 });
  const first = await request('/auth', { data: { ...an, name: 'cô ánh' } });
  const second = await request('/auth', { data: bao });
  assert.equal(first.payload.name, an.name);
  assert.equal(second.payload.name, bao.name);
  assert.equal(first.payload.needsSetup, false);
  const draft = structuredClone(oldDeck);
  const draftQuiz = draft.slides.find(({ quiz }) => quiz?.approved);
  draftQuiz.quiz.sourceIds = [];
  await request('/decks/' + draft.id, { cookie: first.cookie, data: draft, method: 'PUT', status: 400 });
  draftQuiz.quiz.approved = false;
  const saved = await request('/decks/' + draft.id, { cookie: first.cookie, data: draft, method: 'PUT' });
  assert.deepEqual(saved.payload.slides.find(({ id }) => id === draftQuiz.id).quiz.sourceIds, []);
  await request('/quiz-library', {
    cookie: first.cookie, data: { deckId: draft.id, slideId: draftQuiz.id }, status: 400
  });
  assert.equal((await request('/decks', { cookie: first.cookie })).payload[0].id, oldDeck.id);
  assert.notEqual((await request('/decks', { cookie: second.cookie })).payload[0].id, oldDeck.id);
  await request('/decks/' + oldDeck.id, { cookie: second.cookie, status: 404 });
  await request('/decks/' + oldDeck.id, { cookie: second.cookie, data: oldDeck, method: 'PUT', status: 404 });
  await request('/rooms', { cookie: second.cookie, data: { deckId: oldDeck.id }, status: 404 });
  assert.deepEqual((await request('/rooms', { cookie: second.cookie })).payload, []);
  const room = '/rooms/' + oldRoom.code;
  await request(room + '/view?role=host', { cookie: second.cookie, status: 404 });
  await request(room + '/events?role=host', { cookie: second.cookie, status: 404 });
  await request(room + '/host', { cookie: second.cookie, data: { action: 'end' }, status: 404 });
  await request(room + '/report', { cookie: second.cookie, status: 404 });
  await request(room + '/report-csv', { cookie: second.cookie, status: 404 });
  const firstView = (await request(room + '/view?role=host', { cookie: first.cookie })).payload;
  assert.equal(firstView.quizLibrary[0].id, oldQuiz.id);
  const [secondDeck] = (await request('/decks', { cookie: second.cookie })).payload;
  const { payload: secondRoom } = await request('/rooms', { cookie: second.cookie, data: { deckId: secondDeck.id }, status: 201 });
  assert.deepEqual((await request('/rooms/' + secondRoom.code + '/view?role=host', { cookie: second.cookie })).payload.quizLibrary, []);
  await request('/rooms/' + secondRoom.code + '/host', {
    cookie: second.cookie, data: { action: 'quiz-select', index: 0, libraryId: oldQuiz.id }, status: 404
  });

  await request(room + '/view?role=projector');
  await request(room + '/join', { data: { name: 'Khách dự lớp' }, status: 201 });
  await request(room + '/host', { cookie: first.cookie, data: { action: 'waiting-toggle', enabled: true } });
  await request(room + '/view?role=projector', { cookie: second.cookie, status: 404 });
  await request(room + '/view?role=projector', { cookie: first.cookie });
  await request('/auth', { cookie: first.cookie, method: 'DELETE' });
  await request('/decks', { cookie: first.cookie, status: 401 });
  assert.equal((await request('/auth', { cookie: second.cookie })).payload.teacher, true);
});

test('tài khoản và phiên đăng nhập tồn tại sau khi mở lại cơ sở dữ liệu', async () => {
  const root = await realpath(tmpdir());
  const folder = await mkdtemp(join(root, 'nmpm-accounts-'));
  const database = join(folder, 'accounts.sqlite');
  let app;
  try {
    app = await start({ database });
    assert.equal((await fetch(app.origin + '/register')).status, 200);
    assert.equal((await fetch(app.origin + '/login')).status, 200);
    const data = { name: 'Giảng viên lưu trữ', password: 'storage-fixture' };
    await app.request('/auth/register', { data, status: 201 });
    const { cookie } = await app.request('/auth', { data });
    await app.close();
    app = null;
    app = await start({ database });
    assert.equal((await app.request('/auth', { cookie })).payload.name, data.name);
    assert.equal((await app.request('/auth', { data })).payload.teacher, true);
    await app.request('/auth', { data: { ...data, password: 'incorrect-password' }, status: 401 });
  } finally {
    if (app) await app.close();
    const target = await realpath(folder);
    if (dirname(target) === root && basename(target).startsWith('nmpm-accounts-')) await rm(target, { recursive: true });
  }
});
