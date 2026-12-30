import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../src/server.js';

async function startApp(context, options = {}) {
  const app = await createApp(options);
  context.after(app.close);
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const origin = 'http://127.0.0.1:' + app.server.address().port;
  async function req(path, { method, data, cookie, forwardedFor, status = 200 } = {}) {
    const response = await fetch(origin + path, {
      method: method ?? (data !== undefined ? 'POST' : 'GET'),
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(forwardedFor ? { 'X-Forwarded-For': forwardedFor } : {})
      },
      body: data !== undefined ? JSON.stringify(data) : undefined
    });
    const isJson = response.headers.get('content-type')?.startsWith('application/json');
    const payload = isJson ? await response.json() : await response.text();
    assert.equal(response.status, status, typeof payload === 'string' ? payload : JSON.stringify(payload));
    return { payload, cookie: response.headers.get('set-cookie')?.split(';')[0], headers: response.headers };
  }
  return { origin, req };
}

test('Giai đoạn 1: lớp học phần, điểm danh QR xoay vòng + MSSV và tổng hợp chuyên cần CSV', async context => {
  const { origin, req } = await startApp(context);
  await req('/api/auth/register', { data: { name: 'Thầy Khoa', password: 'password-khoa-1' }, status: 201 });
  const { cookie: host } = await req('/api/auth', { data: { name: 'Thầy Khoa', password: 'password-khoa-1' } });

  // Tạo lớp học phần và gắn vào bài giảng
  const { payload: course } = await req('/api/courses', {
    cookie: host, status: 201,
    data: { code: 'int3306-1', name: 'Phát triển Web', term: 'HK1 2026-2027' }
  });
  assert.equal(course.code, 'INT3306-1');

  const { payload: deck } = await req('/api/decks/ticketbox', { cookie: host });
  deck.courseId = course.id;
  await req('/api/decks/' + deck.id, { method: 'PUT', cookie: host, data: deck });

  // Mở phiên học (tự thừa kế courseId)
  const { payload: { code } } = await req('/api/rooms', { cookie: host, data: { deckId: deck.id }, status: 201 });
  const { cookie: sv1 } = await req(`/api/rooms/${code}/join`, { data: { name: 'Nguyễn An' }, status: 201 });
  const { cookie: sv2 } = await req(`/api/rooms/${code}/join`, { data: { name: 'Trần Bình' }, status: 201 });

  // Bật điểm danh QR xoay vòng
  await req(`/api/rooms/${code}/host`, { cookie: host, data: { action: 'attendance-open', interval: 20 } });
  const { payload: hostView } = await req(`/api/rooms/${code}/view?role=host`, { cookie: host });
  const { payload: projView } = await req(`/api/rooms/${code}/view?role=projector`);
  const { payload: svView } = await req(`/api/rooms/${code}/view?role=student`, { cookie: sv1 });
  assert.equal(hostView.attendance.open, true);
  assert.equal(projView.attendance.token, hostView.attendance.token);
  assert.equal(svView.attendance.token, undefined); // Không lộ mã token cho sinh viên

  // Tải ảnh QR điểm danh với token hợp lệ -> PNG 200; sai token -> 404
  const qrOk = await fetch(`${origin}/api/rooms/${code}/attendance-qr?token=${hostView.attendance.token}`);
  assert.equal(qrOk.status, 200);
  assert.equal(qrOk.headers.get('content-type'), 'image/png');
  const qrBad = await fetch(`${origin}/api/rooms/${code}/attendance-qr?token=AAAAAA`);
  assert.equal(qrBad.status, 404);

  // Sai mã -> 409; đúng mã + MSSV -> 200; trùng MSSV trên máy khác -> 409
  await req(`/api/rooms/${code}/student`, {
    cookie: sv1, status: 409,
    data: { action: 'attendance-checkin', studentCode: '22021001', token: 'WRONG1' }
  });
  await req(`/api/rooms/${code}/student`, {
    cookie: sv1,
    data: { action: 'attendance-checkin', studentCode: '22021001', token: hostView.attendance.token }
  });
  await req(`/api/rooms/${code}/student`, {
    cookie: sv2, status: 409,
    data: { action: 'attendance-checkin', studentCode: '22021001', token: hostView.attendance.token }
  });
  await req(`/api/rooms/${code}/student`, {
    cookie: sv2,
    data: { action: 'attendance-checkin', studentCode: '22021002', token: hostView.attendance.token }
  });

  // Kiểm tra báo cáo phiên, tổng hợp lớp học phần và CSV chuyên cần
  const { payload: report } = await req(`/api/rooms/${code}/report`, { cookie: host });
  assert.equal(report.attendance.length, 2);
  assert.equal(report.attendance[0].studentCode, '22021001');

  const { payload: summary } = await req(`/api/courses/${course.id}/summary`, { cookie: host });
  assert.equal(summary.sessions.length, 1);
  assert.equal(summary.roster.length, 2);
  assert.equal(summary.roster[0].rate, 100);

  const { payload: csv } = await req(`/api/courses/${course.id}/attendance-csv`, { cookie: host });
  assert.match(csv, /22021001/);
  assert.match(csv, /22021002/);
});

test('Giai đoạn 1: Word Cloud, Poll nhanh, Quiz nhiều đáp án đúng và KaTeX ngoại tuyến', async context => {
  const { origin, req } = await startApp(context);

  // Kiểm tra phục vụ KaTeX cục bộ và chặn path traversal
  const katexJs = await fetch(origin + '/katex/katex.min.js');
  assert.equal(katexJs.status, 200);
  const katexCss = await fetch(origin + '/katex/katex.min.css');
  assert.equal(katexCss.status, 200);
  const badFont = await fetch(origin + '/katex/fonts/..%2f..%2fpackage.json');
  assert.equal(badFont.status, 404);

  await req('/api/auth/register', { data: { name: 'Cô Lan', password: 'password-lan-123' }, status: 201 });
  const { cookie: host } = await req('/api/auth', { data: { name: 'Cô Lan', password: 'password-lan-123' } });

  // Tạo bài giảng có công thức LaTeX và quiz nhiều đáp án đúng
  const { payload: deck } = await req('/api/decks', {
    cookie: host, status: 201,
    data: {
      title: 'Toán rời rạc',
      slides: [{
        id: 's-math-1',
        layout: 'quiz',
        title: 'Số nguyên tố và $x^2 + 1$',
        body: 'Xét tập số nguyên dương.',
        notes: '',
        quiz: {
          question: 'Chọn tất cả các số nguyên tố trong $S = \\{2, 3, 4\\}$:',
          options: ['2', '3', '4'],
          multiple: true,
          correctIndices: [0, 1],
          explanation: '2 và 3 là số nguyên tố.',
          sourceIds: ['s-math-1'],
          approved: true
        }
      }]
    }
  });
  const { payload: { code } } = await req('/api/rooms', { cookie: host, data: { deckId: deck.id }, status: 201 });
  const { cookie: sv1 } = await req(`/api/rooms/${code}/join`, { data: { name: 'SV 1' }, status: 201 });
  const { cookie: sv2 } = await req(`/api/rooms/${code}/join`, { data: { name: 'SV 2' }, status: 201 });

  // Chạy Quiz nhiều đáp án đúng
  await req(`/api/rooms/${code}/host`, { cookie: host, data: { action: 'open' } });
  const { payload: svQuizView } = await req(`/api/rooms/${code}/view?role=student`, { cookie: sv1 });
  assert.equal(svQuizView.quiz.multiple, true);
  await req(`/api/rooms/${code}/student`, {
    cookie: sv1, data: { action: 'answer', index: 0, roundId: svQuizView.quiz.id, choices: [0, 1] }
  });
  // Gửi lại cùng tập đáp án (idempotent) -> 200; khác tập -> 409
  await req(`/api/rooms/${code}/student`, {
    cookie: sv1, data: { action: 'answer', index: 0, roundId: svQuizView.quiz.id, choices: [1, 0] }
  });
  await req(`/api/rooms/${code}/student`, {
    cookie: sv1, status: 409, data: { action: 'answer', index: 0, roundId: svQuizView.quiz.id, choices: [0] }
  });
  await req(`/api/rooms/${code}/student`, {
    cookie: sv2, data: { action: 'answer', index: 0, roundId: svQuizView.quiz.id, choices: [0, 2] }
  });
  await req(`/api/rooms/${code}/host`, { cookie: host, data: { action: 'close' } });
  await req(`/api/rooms/${code}/host`, { cookie: host, data: { action: 'publish' } });

  const { payload: report } = await req(`/api/rooms/${code}/report`, { cookie: host });
  assert.equal(report.slides[0].rounds[0].submissions, 2);
  assert.equal(report.slides[0].rounds[0].correct, 1);

  // Word Cloud
  await req(`/api/rooms/${code}/host`, {
    cookie: host, data: { action: 'poll-start', kind: 'wordcloud', prompt: 'Một từ ấn tượng hôm nay?' }
  });
  const { payload: wcHost } = await req(`/api/rooms/${code}/view?role=host`, { cookie: host });
  await req(`/api/rooms/${code}/student`, {
    cookie: sv1, data: { action: 'poll-answer', pollId: wcHost.poll.id, text: 'Đồng bộ' }
  });
  await req(`/api/rooms/${code}/student`, {
    cookie: sv2, data: { action: 'poll-answer', pollId: wcHost.poll.id, text: 'đồng   bộ' }
  });
  const { payload: wcProj } = await req(`/api/rooms/${code}/view?role=projector`);
  assert.equal(wcProj.poll.words.length, 1);
  assert.equal(wcProj.poll.words[0].count, 2);
  assert.equal(wcProj.poll.words[0].weight, 5);

  // Poll nhanh
  await req(`/api/rooms/${code}/host`, {
    cookie: host, data: { action: 'poll-start', kind: 'poll', prompt: 'Tốc độ giảng thế nào?', options: ['Vừa phải', 'Hơi nhanh'] }
  });
  const { payload: pollHost } = await req(`/api/rooms/${code}/view?role=host`, { cookie: host });
  await req(`/api/rooms/${code}/student`, {
    cookie: sv1, data: { action: 'poll-answer', pollId: pollHost.poll.id, choice: 0 }
  });
  await req(`/api/rooms/${code}/student`, {
    cookie: sv1, status: 409, data: { action: 'poll-answer', pollId: pollHost.poll.id, choice: 1 }
  });
  const { payload: pollProj } = await req(`/api/rooms/${code}/view?role=projector`);
  assert.deepEqual(pollProj.poll.counts, [1, 0]);
});

test('Giai đoạn 1: Trang Quản trị trường tạo/khóa giảng viên và đổi mã mời động', async context => {
  const { req } = await startApp(context, { trustProxy: true });
  await req('/api/auth/register', { data: { name: 'Quản trị trường', password: 'admin-password-99' }, status: 201 });
  const { cookie: admin } = await req('/api/auth', { data: { name: 'Quản trị trường', password: 'admin-password-99' } });

  // Quản trị đổi mã mời động ngay trên giao diện
  await req('/api/admin/settings', { method: 'PUT', cookie: admin, data: { inviteCode: 'MOI-2026' } });

  // Giảng viên 2 đăng ký từ xa bằng mã mời mới
  await req('/api/auth/register', {
    forwardedFor: '10.10.1.50', status: 403,
    data: { name: 'GV Từ Xa', password: 'teacher-pass-2', inviteCode: 'SAI' }
  });
  await req('/api/auth/register', {
    forwardedFor: '10.10.1.50', status: 201,
    data: { name: 'GV Từ Xa', password: 'teacher-pass-2', inviteCode: 'MOI-2026' }
  });
  const { cookie: teacher2 } = await req('/api/auth', {
    forwardedFor: '10.10.1.50', data: { name: 'GV Từ Xa', password: 'teacher-pass-2' }
  });

  // Giảng viên thường bị chặn 403 vào /api/admin/*
  await req('/api/admin/overview', { cookie: teacher2, status: 403 });

  // Quản trị xem tổng quan, khóa tài khoản giảng viên 2 -> phiên bị đăng xuất ngay và đăng nhập lại bị 403
  const { payload: overview } = await req('/api/admin/overview', { cookie: admin });
  assert.equal(overview.totals.teachers, 2);
  assert.equal(overview.settings.inviteCode, 'MOI-2026');
  const t2 = overview.teachers.find(t => !t.primary);
  await req('/api/admin/teachers/' + t2.id, { method: 'PUT', cookie: admin, data: { disabled: true } });
  await req('/api/decks', { cookie: teacher2, status: 401 });
  await req('/api/auth', { data: { name: 'GV Từ Xa', password: 'teacher-pass-2' }, status: 403 });

  // Mở khóa và đặt lại mật khẩu
  await req('/api/admin/teachers/' + t2.id, {
    method: 'PUT', cookie: admin, data: { disabled: false, password: 'new-reset-password' }
  });
  await req('/api/auth', { data: { name: 'GV Từ Xa', password: 'new-reset-password' }, status: 200 });
});
