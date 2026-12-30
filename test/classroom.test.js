import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../src/server.js';

test('một phiên đồng bộ ba giao diện và giữ đúng quyền, trạng thái quiz', { timeout: 12_000 }, async (context) => {
  const { server, close } = await createApp({ teacherPassword: 'test-secret', publicBaseUrl: 'http://classroom.test:3000' });
  server.listen(0, '127.0.0.1');
  context.after(close);
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  const requests = new AbortController();
  context.after(() => requests.abort());
  const oversized = await fetch(url + '/api/auth', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'a'.repeat(581_000) }), signal: requests.signal
  });
  assert.equal(oversized.status, 413);
  assert.equal(oversized.headers.get('connection'), 'close');
  assert.equal(typeof (await oversized.json()).error, 'string');
  const request = async (path, { cookie, data, method = data ? 'POST' : 'GET', status = 200 } = {}) => {
    const response = await fetch(url + '/api' + path, {
      method, signal: requests.signal,
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(data ? { 'Content-Type': 'application/json' } : {}) },
      body: data ? JSON.stringify(data) : undefined
    });
    const payload = await response.json();
    assert.equal(response.status, status, JSON.stringify(payload));
    return { payload, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  };
  const { cookie: host } = await request('/auth', { data: { password: 'test-secret' } });
  const { payload: deck } = await request('/decks/ticketbox', { cookie: host });
  const { payload: { code } } = await request('/rooms', { cookie: host, data: { deckId: deck.id }, status: 201 });
  const room = '/rooms/' + code;
  const { cookie: student } = await request(room + '/join', { data: { name: 'An' }, status: 201 });
  const { cookie: other } = await request(room + '/join', { data: { name: 'Bình' }, status: 201 });
  assert.notEqual(student, other);
  const qr = await fetch(url + '/api' + room + '/qr');
  assert.equal(qr.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await qr.arrayBuffer()).subarray(1, 4).toString(), 'PNG');
  const view = async (role, cookie) => (await request(room + '/view?role=' + role, { cookie })).payload;
  const control = (data, options = {}) => request(room + '/host', { cookie: host, data, ...options });
  const participate = (data, options = {}) => request(room + '/student', { cookie: student, data, ...options });

  const readers = await Promise.all([['host', host], ['projector'], ['student', student], ['student', other]].map(async ([role, cookie]) => {
    const response = await fetch(url + '/api' + room + '/events?role=' + role, {
      signal: requests.signal, headers: cookie ? { Cookie: cookie } : {}
    });
    assert.equal(response.status, 200);
    const reader = response.body.getReader();
    let buffer = '';
    return async () => {
      while (true) {
        const end = buffer.indexOf('\n\n');
        if (end !== -1) {
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const line = frame.split('\n').find((value) => value.startsWith('data: '));
          if (line) return JSON.parse(line.slice(6));
        } else {
          const { done, value } = await reader.read();
          assert.equal(done, false);
          buffer += Buffer.from(value).toString();
        }
      }
    };
  }));
  try {
    let [teacherView, projectorView, studentView] = await Promise.all(readers.map((frame) => frame()));
    assert.equal(teacherView.slides[0].notes, deck.slides[0].notes);
    assert.equal(projectorView.slides, undefined);
    assert.equal(studentView.slides.length, 1);
    assert.equal(studentView.slides[0].notes, undefined);
    assert.equal(studentView.joinUrl, 'http://classroom.test:3000/join/' + code);
    assert.equal(projectorView.cursor, 0);
    await request(room + '/view?role=host', { cookie: student, status: 401 });
    await control({ action: 'navigate', index: 1 }, { cookie: student, status: 401 });
    await control({ action: 'navigate', index: 2 }, { status: 409 });
    await control({ action: 'navigate', index: 1 });
    [teacherView, projectorView, studentView] = await Promise.all(readers.map((frame) => frame()));
    assert.deepEqual([teacherView.cursor, projectorView.cursor, studentView.cursor], [1, 1, 1]);
    assert.equal(studentView.slides.length, 2);
    assert.equal(studentView.slides[0].title, deck.slides[0].title);
    assert.ok(!JSON.stringify(studentView).includes(deck.slides[2].title));

    await participate({ action: 'reaction', index: 1, kind: 'understood' });
    assert.equal((await readers[0]()).reactions.understood, 1);
    assert.equal((await readers[2]()).myReaction, 'understood');
    await control({ action: 'navigate', index: 2 });
    assert.equal((await readers[3]()).cursor, 2, 'Phản ứng riêng của sinh viên khác không tạo thêm gói SSE.');
    assert.equal((await readers[1]()).cursor, 2);
  } finally {
    requests.abort();
  }
});

test('quiz từ chối nộp trùng, giữ kết quả kín đến khi công bố và kiểm soát câu hỏi', { timeout: 12_000 }, async (context) => {
  const { server, close } = await createApp({ teacherPassword: 'test-secret' });
  server.listen(0, '127.0.0.1');
  context.after(close);
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function call(path, { cookie, data, status = 200, method = data ? 'POST' : 'GET' } = {}) {
    const response = await fetch(origin + '/api' + path, {
      method,
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(data ? { 'Content-Type': 'application/json' } : {}) },
      body: data ? JSON.stringify(data) : undefined
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return { result, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  const { cookie: host } = await call('/auth', { data: { password: 'test-secret' } });
  const { result: { code } } = await call('/rooms', { cookie: host, data: { deckId: 'ticketbox' }, status: 201 });
  const room = '/rooms/' + code;
  const join = async (name) => (await call(room + '/join', { data: { name }, status: 201 })).cookie;
  const [an, binh, chi] = await Promise.all(['An', 'Bình', 'Chi'].map(join));
  const hostAction = (data, status) => call(room + '/host', { cookie: host, data, status });
  const studentAction = (cookie, data, status) => call(room + '/student', { cookie, data, status });
  const view = async (role, cookie) => (await call(room + '/view?role=' + role, { cookie })).result;

  for (const index of [1, 2, 3]) await hostAction({ action: 'navigate', index });
  await hostAction({ action: 'open' });
  const vote = { action: 'answer', index: 3, choice: 1 };
  await studentAction(an, vote);
  await studentAction(an, vote, 409);
  await studentAction(binh, { ...vote, choice: 0 });
  assert.deepEqual((await view('host', host)).quiz.counts, [1, 1]);
  const during = (await view('student', an)).quiz;
  assert.equal(during.myChoice, 1);
  assert.ok(!Object.hasOwn(during, 'counts') && !Object.hasOwn(during, 'correctIndex'));
  assert.ok(!Object.hasOwn((await view('projector')).quiz, 'counts'));
  await hostAction({ action: 'publish' }, 409);
  await hostAction({ action: 'close' });
  await studentAction(chi, vote, 409);
  assert.ok(!Object.hasOwn((await view('projector')).quiz, 'counts'));
  await hostAction({ action: 'publish' });
  assert.deepEqual((await view('projector')).quiz.counts, [1, 1]);
  assert.equal((await view('student', binh)).quiz.correctIndex, 1);

  await studentAction(an, { action: 'reaction', index: 3, kind: 'unclear' });
  await studentAction(binh, { action: 'reaction', index: 3, kind: 'understood' });
  await studentAction(an, { action: 'reaction', index: 3, kind: 'understood' });
  await studentAction(an, { action: 'question', message: 'Có thể giải thích thêm?' });
  const feedback = await view('host', host);
  assert.deepEqual(feedback.reactions, { understood: 2, unclear: 0 });
  assert.equal((await view('projector')).publicQuestion, null);
  await hostAction({ action: 'question', id: feedback.questions[0].id });
  assert.equal((await view('projector')).publicQuestion, 'Có thể giải thích thêm?');
  await hostAction({ action: 'navigate', index: 0 });
  assert.equal((await view('student', an)).slides.length, 4);
  assert.equal((await view('student', chi)).cursor, 0);
  await hostAction({ action: 'end' });
  await studentAction(an, { action: 'question', message: 'Phiên đã đóng?' }, 409);
});
