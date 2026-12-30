import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createClassroom } from '../src/classroom.js';
import { createApp } from '../src/server.js';

test('phiên học mở rộng giữ đúng quyền và lịch sử các lượt', { timeout: 15_000 }, async context => {
  const { server, close } = await createApp({ teacherPassword: 'test-secret' });
  context.after(close);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function api(path, { cookie, data, status = 200 } = {}) {
    const response = await fetch(origin + '/api' + path, {
      method: data ? 'POST' : 'GET',
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(data ? { 'Content-Type': 'application/json' } : {}) },
      body: data ? JSON.stringify(data) : undefined
    });
    const payload = await response.json();
    assert.equal(response.status, status, JSON.stringify(payload));
    return { payload, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }

  const { cookie: host } = await api('/auth', { data: { password: 'test-secret' } });
  const { payload: deck } = await api('/decks/ticketbox', { cookie: host });
  const { payload: { id: bank } } = await api('/quiz-library', {
    cookie: host, data: { deckId: deck.id, slideId: deck.slides[3].id }, status: 201
  });
  const { payload: { code } } = await api('/rooms', { cookie: host, data: { deckId: deck.id }, status: 201 });
  const room = '/rooms/' + code;
  const control = (data, status) => api(room + '/host', { cookie: host, data, status });
  const student = (cookie, data, status) => api(room + '/student', { cookie, data, status });
  const view = async (role, cookie, status) => (await api(room + '/view?role=' + role, { cookie, status })).payload;
  const enter = name => api(room + '/join', { data: { name }, status: 201 });

  await control({ action: 'waiting-toggle', enabled: true });
  const [an, binh, stranger] = await Promise.all(['An', 'Bình', 'Khách'].map(enter));
  assert.equal(an.payload.state, 'waiting');
  await view('student', an.cookie, 401);
  await view('projector', undefined, 401);
  await view('projector', host);
  const pending = (await view('host', host)).waiting;
  await control({ action: 'waiting-reject', studentId: pending.find(item => item.name === 'Khách').id });
  await control({ action: 'waiting-admit-all' });
  assert.equal((await api(room + '/membership', { cookie: stranger.cookie })).payload.state, 'rejected');
  assert.equal((await api(room + '/membership', { cookie: an.cookie })).payload.joined, true);

  await student(an.cookie, { action: 'hand', enabled: true });
  await student(binh.cookie, { action: 'hand', enabled: true });
  const hands = (await view('host', host)).hands;
  assert.deepEqual(hands.map(({ name }) => name), ['An', 'Bình']);
  await control({ action: 'hand-lower', studentId: hands[0].id });
  assert.equal((await view('student', an.cookie)).handRaised, false);

  await student(an.cookie, { action: 'question', message: '=Câu hỏi riêng' });
  assert.deepEqual((await view('student', binh.cookie)).questions, []);
  const { id: question } = (await view('host', host)).questions[0];
  await student(binh.cookie, { action: 'question-vote', id: question, enabled: true }, 404);
  await control({ action: 'question-list', id: question, enabled: true });
  await student(binh.cookie, { action: 'question-vote', id: question, enabled: true });
  await student(binh.cookie, { action: 'question-vote', id: question, enabled: true });
  await control({ action: 'question-status', id: question, status: 'later' });
  assert.deepEqual((await view('student', binh.cookie)).questions, [
    { id: question, message: '=Câu hỏi riêng', status: 'later', votes: 1, voted: 1 }
  ]);
  assert.equal((await view('projector', host)).publicQuestion, null);
  await control({ action: 'question', id: question });
  assert.equal((await view('projector', host)).publicQuestion, '=Câu hỏi riêng');

  const points = [[10, 10], [200, 250]];
  await control({ action: 'ink', index: 0, tool: 'pen', points });
  assert.deepEqual((await view('student', an.cookie)).ink, [{ tool: 'pen', points }]);
  await control({ action: 'ink-undo', index: 0 });
  assert.deepEqual((await view('projector', host)).ink, []);
  await control({ action: 'ink', index: 0, tool: 'highlight', points });
  await control({ action: 'navigate', index: 1 });
  assert.deepEqual((await view('projector', host)).ink, []);
  await control({ action: 'navigate', index: 0 });
  assert.equal((await view('projector', host)).ink[0].tool, 'highlight');
  await control({ action: 'ink-clear', index: 0 });
  assert.deepEqual((await view('projector', host)).ink, []);

  await control({ action: 'group-start', task: 'Vì sao chỉ giữ được một ghế?', teams: 2, seconds: 90 });
  const firstGroup = (await view('student', an.cookie)).group;
  const secondGroup = (await view('student', binh.cookie)).group;
  assert.notEqual(firstGroup.team, secondGroup.team);
  const reply = { action: 'group-answer', id: firstGroup.id, message: 'Máy chủ xác nhận giữ ghế.' };
  await student(an.cookie, reply);
  await student(an.cookie, reply, 409);
  assert.equal((await view('student', binh.cookie)).group.answer, null);
  assert.equal((await view('host', host)).group.answers.length, 1);
  await control({ action: 'group-close' });
  await student(binh.cookie, reply, 409);

  for (const index of [1, 2, 3]) await control({ action: 'navigate', index });
  await control({ action: 'open', roundId: null });
  const first = (await view('host', host)).quiz;
  await student(an.cookie, { action: 'answer', index: 3, choice: 0, roundId: first.id });
  await control({ action: 'close', roundId: first.id });
  await control({ action: 'publish', roundId: first.id });
  await control({ action: 'quiz-select', index: 3, libraryId: bank });
  const next = (await view('host', host)).quiz;
  assert.equal(next.number, 2);
  assert.equal((await view('student', an.cookie)).quiz, null);
  await control({ action: 'open', roundId: next.id });
  await student(an.cookie, { action: 'answer', index: 3, choice: 1, roundId: first.id }, 409);
  await student(an.cookie, { action: 'answer', index: 3, choice: 1, roundId: next.id });
  await control({ action: 'close', roundId: next.id });
  await control({ action: 'publish', roundId: next.id });
  assert.deepEqual((await view('projector', host)).quizHistory.map(round => round.correct), [0, 1]);
  await control({ action: 'end' });

  await api(room + '/report', { cookie: an.cookie, status: 401 });
  assert.equal((await api('/rooms?ended=1', { cookie: host })).payload[0].code, code);
  const { payload: report } = await api(room + '/report', { cookie: host });
  assert.equal(report.participants, 2);
  assert.equal(report.slides[3].rounds.length, 2);
  assert.equal(report.openQuestions[0].status, 'later');
  const csv = await fetch(origin + '/api' + room + '/report-csv', { headers: { Cookie: host } });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /^text\/csv/);
  assert.match(await csv.text(), /"'=Câu hỏi riêng"/);
});

test('mở tệp SQLite cũ giữ lại đáp án và lượt quiz đã công bố', async context => {
  const dir = await mkdtemp(join(tmpdir(), 'nmpm-migration-'));
  context.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'fixture.sqlite');
  const initial = createClassroom(path);
  const id = initial.getDeck('ticketbox').slides[3].id;
  const code = initial.createRoom('ticketbox');
  const { id: student } = initial.join(code, null, 'An');
  initial.close();
  const old = new DatabaseSync(path);
  old.prepare("DELETE FROM settings WHERE key = 'quiz-rounds-migrated'").run();
  old.prepare('UPDATE rooms SET cursor = 3, revealed = 3 WHERE code = ?').run(code);
  old.prepare("INSERT INTO rounds VALUES (?, ?, 'published')").run(code, id);
  old.prepare('INSERT INTO answers VALUES (?, ?, ?, 1)').run(code, id, student);
  old.close();
  for (let restart = 0; restart < 2; restart++) {
    const classroom = createClassroom(path);
    try {
      assert.deepEqual(classroom.view(code, 'projector').quiz.counts, [0, 1]);
      assert.equal(classroom.report(code).slides[3].rounds[0].correct, 1);
    } finally { classroom.close(); }
  }
});

test('hoạt động nhóm tự đóng đúng hạn và không nhận thêm bài', context => {
  context.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  const classroom = createClassroom(':memory:');
  context.after(() => classroom.close());
  const code = classroom.createRoom('ticketbox');
  const an = classroom.join(code, null, 'An');
  classroom.join(code, null, 'Bình');
  classroom.hostAction(code, { action: 'group-start', task: 'Giải thích', teams: 2, seconds: 10 });
  const group = classroom.view(code, 'student', an).group;
  assert.equal(group.open, true);
  context.mock.timers.tick(9_999);
  assert.deepEqual(classroom.expireGroups(), []);
  context.mock.timers.tick(1);
  assert.deepEqual(classroom.expireGroups(), [code]);
  assert.equal(classroom.view(code, 'student', an).group.open, false);
  assert.throws(() => classroom.studentAction(code, an, { action: 'group-answer', id: group.id, message: 'Nộp trễ' }), { status: 409 });
  assert.deepEqual(classroom.expireGroups(), []);
});

test('báo cáo hiển thị cả những phiên đã kết thúc ngoài 15 phiên mới nhất', context => {
  context.mock.timers.enable({ apis: ['Date'], now: 100_000 });
  const classroom = createClassroom(':memory:');
  context.after(() => classroom.close());
  const finished = [];
  const active = [];
  for (let i = 0; i < 17; i++) {
    const code = classroom.createRoom('ticketbox');
    classroom.hostAction(code, { action: 'end' });
    finished.unshift(code);
    active.unshift(classroom.createRoom('ticketbox'));
    context.mock.timers.tick(1);
  }
  assert.deepEqual(classroom.listRooms(true).map(({ code }) => code), finished);
  assert.deepEqual(classroom.listRooms().map(({ code }) => code), active.slice(0, 15));
});
