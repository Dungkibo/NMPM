import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { createApp } from '../src/server.js';
import { createClassroom } from '../src/classroom.js';

test('nộp lại có biên nhận, phiếu cuối buổi và khôi phục trọn báo cáo', async context => {
  async function start() {
    const app = await createApp();
    context.after(app.close);
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
    const origin = 'http://127.0.0.1:' + app.server.address().port;
    return async function request(path, { data, cookie, status = 200 } = {}) {
      const response = await fetch(origin + '/api' + path, {
        method: data === undefined ? 'GET' : 'POST',
        headers: { ...(data !== undefined && { 'Content-Type': 'application/json' }), ...(cookie && { Cookie: cookie }) },
        body: data === undefined ? undefined : JSON.stringify(data)
      });
      const payload = response.headers.get('content-type').startsWith('application/json') ? await response.json() : await response.text();
      assert.equal(response.status, status, JSON.stringify(payload));
      return { payload, cookie: response.headers.get('set-cookie')?.split(';')[0] };
    };
  }
  const primary = { name: 'Giảng viên thử nghiệm', password: 'fixture-correct' };
  const secondary = { name: 'Giảng viên phụ', password: 'fixture-second' };
  const request = await start();
  await request('/backup', { status: 401 });
  await request('/auth/register', { data: primary, status: 201 });
  await request('/auth/register', { data: secondary, status: 201 });
  const { cookie: host } = await request('/auth', { data: primary });
  const { cookie: other } = await request('/auth', { data: secondary });
  await request('/backup', { cookie: other, status: 403 });
  const { payload: { code } } = await request('/rooms', { data: { deckId: 'ticketbox' }, cookie: host, status: 201 });
  const room = '/rooms/' + code;
  const { cookie: student } = await request(room + '/join', { data: { name: 'Sinh viên' }, status: 201 });
  const control = (action, extra = {}) => request(room + '/host', { cookie: host, data: { action, ...extra } });
  const participate = (data, status = 200) => request(room + '/student', { cookie: student, data, status });
  for (const index of [1, 2, 3]) await control('navigate', { index });
  await control('open');
  const { payload: { quiz } } = await request(room + '/view?role=student', { cookie: student });
  const answer = { action: 'answer', index: 3, roundId: quiz.id, choice: 0 };
  await participate(answer);
  await participate(answer);
  await participate({ ...answer, choice: 1 }, 409);
  await control('close');
  await control('publish');
  await control('navigate', { index: 4 });
  await participate(answer);
  await control('exit-open', { prompt: 'Cần ôn phần nào?' });
  await participate({ action: 'exit-answer', message: 'Điều kiện giữ ghế.' });
  await participate({ action: 'exit-answer', message: 'Lần gửi thứ hai' }, 409);
  const { payload: studentState } = await request(room + '/view?role=student', { cookie: student });
  assert.deepEqual(studentState.exitTicket, { prompt: 'Cần ôn phần nào?', open: true, submitted: true });
  assert.equal((await request(room + '/view?role=projector')).payload.exitTicket, undefined);
  await control('end');
  await participate(answer);
  const report = (await request(room + '/report', { cookie: host })).payload;
  assert.equal(report.slides[3].rounds[0].submissions, 1);
  assert.equal(report.slides[3].rounds[0].commonWrong.count, 1);
  assert.deepEqual(report.exitTicket.replies, ['Điều kiện giữ ghế.']);
  assert.match((await request(room + '/report-csv', { cookie: host })).payload, /Lựa chọn sai phổ biến/);

  const { payload: backup } = await request('/backup', { cookie: host });
  assert.equal(backup.data.teacher_sessions, undefined);
  assert.equal(backup.data.teachers[0].name, primary.name);
  await request('/backup/restore', { data: backup, status: 409 });
  const restored = await start();
  assert.equal((await restored('/auth')).payload.canRestore, true);
  const invalid = structuredClone(backup);
  delete invalid.data.exit_answers;
  await restored('/backup/restore', { data: invalid, status: 400 });
  const movedPastLastSlide = structuredClone(backup);
  movedPastLastSlide.data.rooms[0].cursor = 99;
  await restored('/backup/restore', { data: movedPastLastSlide, status: 400 });
  const invalidQuiz = structuredClone(backup);
  invalidQuiz.data.quiz_rounds[0].document = '{}';
  await restored('/backup/restore', { data: invalidQuiz, status: 400 });
  assert.equal((await restored('/auth')).payload.needsSetup, true);
  await restored('/backup/restore', { data: backup });
  assert.equal((await restored('/auth', { cookie: host })).payload.teacher, false);
  const { cookie: restoredHost } = await restored('/auth', { data: primary });
  assert.deepEqual((await restored(room + '/report', { cookie: restoredHost })).payload, report);
});

test('ảnh chỉ hiển thị đúng quyền, tồn tại khi sao lưu và khôi phục', async context => {
  const original = createClassroom(':memory:');
  context.after(original.close);
  const { id: teacher } = await original.accounts.register({ name: 'Người soạn', password: 'fixture-original' }, true);
  const other = await original.accounts.register({ name: 'Người khác', password: 'fixture-other' }, true);
  const id = randomUUID();
  const layoutId = randomUUID();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jEKsAAAAASUVORK5CYII=', 'base64');
  original.saveMedia([{ id, mime: 'image/png', data: png }, { id: layoutId, mime: 'image/png', data: png }], teacher);
  const draft = original.getDeck('ticketbox', teacher);
  draft.slides[1].images = [{ id, alt: 'Hình minh họa' }];
  draft.slides[1].powerPoint = { id: layoutId, width: 1600, height: 900, show: true };
  original.saveDeck(draft.id, draft, teacher);
  assert.throws(() => original.saveDeck(null, draft, other.id), { status: 400 });
  const code = original.createRoom(draft.id, teacher);
  const student = original.join(code, null, 'Sinh viên');
  assert.throws(() => original.roomMedia(code, id, student), { status: 404 });
  assert.throws(() => original.roomMedia(code, layoutId, student), { status: 404 });
  assert.equal(original.view(code, 'student', student).slides.length, 1);
  original.hostAction(code, { action: 'navigate', index: 1 });
  assert.deepEqual(Buffer.from(original.roomMedia(code, id, student).data), png);
  assert.equal(original.view(code, 'student', student).current.powerPoint.id, layoutId);
  assert.deepEqual(Buffer.from(original.roomMedia(code, layoutId, student).data), png);
  original.hostAction(code, { action: 'waiting-toggle', enabled: true });
  assert.throws(() => original.roomMedia(code, id), { status: 404 });
  const restored = createClassroom(':memory:');
  context.after(restored.close);
  const legacyBackup = JSON.parse(original.backup.create());
  for (const entry of legacyBackup.data.slide_media) delete entry.created;
  restored.backup.restore(legacyBackup);
  assert.deepEqual(Buffer.from(restored.media(id, teacher).data), png);
  assert.deepEqual(restored.getDeck(draft.id, teacher).slides[1].powerPoint, draft.slides[1].powerPoint);
  const editable = restored.getDeck(draft.id, teacher);
  editable.slides[1].powerPoint.show = false;
  restored.saveDeck(draft.id, editable, teacher);
  const newCode = restored.createRoom(draft.id, teacher);
  restored.hostAction(newCode, { action: 'navigate', index: 1 });
  assert.equal(restored.view(newCode, 'projector').current.powerPoint, undefined);
  assert.throws(() => restored.roomMedia(newCode, layoutId), { status: 404 });
});

test('kho ảnh dọn bản nháp quá hạn nhưng giữ ảnh bài đã lưu và ảnh trong phiên cũ', context => {
  context.mock.timers.enable({ apis: ['Date'], now: 10_000_000 });
  const classroom = createClassroom(':memory:');
  context.after(classroom.close);
  const sizedImage = size => ({ id: randomUUID(), mime: 'image/png', data: Buffer.alloc(size * 1024 * 1024) });
  const deckImage = sizedImage(3);
  const roomImage = sizedImage(2);
  const abandoned = [sizedImage(4), sizedImage(4), sizedImage(4)];
  classroom.saveMedia([deckImage, roomImage, ...abandoned], null);
  const draft = classroom.getDeck('ticketbox');
  draft.slides[0].images = [{ id: deckImage.id, alt: 'Ảnh bài giảng' }];
  draft.slides[0].powerPoint = { id: roomImage.id, width: 1600, height: 900, show: true };
  const saved = classroom.saveDeck(draft.id, draft);
  const code = classroom.createRoom(saved.id);
  classroom.hostAction(code, { action: 'end' });
  delete saved.slides[0].powerPoint;
  classroom.saveDeck(saved.id, saved);

  assert.throws(() => classroom.saveMedia([sizedImage(2)], null), { code: 'SLIDE_MEDIA_QUOTA' });
  context.mock.timers.tick(121_000);
  const imported = sizedImage(2);
  classroom.saveMedia([imported], null);
  for (const entry of abandoned) assert.throws(() => classroom.media(entry.id, null), { status: 404 });
  assert.equal(classroom.media(deckImage.id, null).data.length, deckImage.data.length);
  assert.equal(classroom.roomMedia(code, roomImage.id).data.length, roomImage.data.length);
  assert.equal(classroom.media(imported.id, null).data.length, imported.data.length);
  context.mock.timers.tick(31 * 60_000);
  classroom.saveDeck(saved.id, classroom.getDeck(saved.id));
  assert.throws(() => classroom.media(imported.id, null), { status: 404 });
});
