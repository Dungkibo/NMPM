import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { createApp } from '../src/server.js';

const argIndex = process.argv.indexOf('--students');
const studentCount = Math.max(10, Math.min(1000, Number(argIndex !== -1 ? process.argv[argIndex + 1] : 150) || 150));

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx].toFixed(2));
}

async function timed(fn) {
  const start = performance.now();
  const res = await fn();
  return { ms: performance.now() - start, res };
}

const app = await createApp({
  database: ':memory:',
  teacherPassword: 'load-test-password',
  maxRoomStreams: Math.max(300, studentCount + 50),
  joinRateLimit: Math.max(1000, studentCount * 2)
});
app.server.listen(0, '127.0.0.1');
await once(app.server, 'listening');
const origin = 'http://127.0.0.1:' + app.server.address().port;

const sseAbort = new AbortController();
try {
  // 1. Giảng viên đăng nhập, mở phòng, chuyển tới slide quiz (index 3), mở quiz và mở điểm danh
  const auth = await fetch(origin + '/api/auth', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: 'load-test-password' })
  });
  const hostCookie = auth.headers.get('set-cookie').split(';')[0];
  await auth.json();

  const { code } = await (await fetch(origin + '/api/rooms', {
    method: 'POST', headers: { Cookie: hostCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ deckId: 'ticketbox' })
  })).json();
  for (const idx of [1, 2, 3]) {
    await fetch(`${origin}/api/rooms/${code}/host`, {
      method: 'POST', headers: { Cookie: hostCookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'navigate', index: idx })
    });
  }
  await fetch(`${origin}/api/rooms/${code}/host`, {
    method: 'POST', headers: { Cookie: hostCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'open' })
  });
  await fetch(`${origin}/api/rooms/${code}/host`, {
    method: 'POST', headers: { Cookie: hostCookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'attendance-open' })
  });
  const hostView = await (await fetch(`${origin}/api/rooms/${code}/view?role=host`, { headers: { Cookie: hostCookie } })).json();
  const roundId = hostView.quiz.id;
  const attToken = hostView.attendance.token;

  // 2. Đồng loạt N sinh viên vào lớp
  const joinStart = performance.now();
  const joined = await Promise.all(Array.from({ length: studentCount }, (_, i) => timed(async () => {
    const r = await fetch(`${origin}/api/rooms/${code}/join`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'SV ' + (i + 1) })
    });
    const cookie = r.headers.get('set-cookie')?.split(';')[0] ?? '';
    await r.json();
    return { status: r.status, cookie, idx: i };
  })));
  const joinTotalMs = performance.now() - joinStart;
  const joinLatencies = joined.map(j => j.ms).sort((a, b) => a - b);
  const joinErrors = joined.filter(j => j.res.status !== 201).length;

  // 3. Đồng loạt mở N kết nối SSE
  const sseConnected = await Promise.all(joined.map(({ res }) => timed(async () => {
    const r = await fetch(`${origin}/api/rooms/${code}/events?role=student`, {
      headers: { Cookie: res.cookie },
      signal: sseAbort.signal
    });
    const reader = r.body.getReader();
    await reader.read(); // Đọc khung trạng thái đầu tiên
    return { status: r.status, reader };
  })));
  const sseErrors = sseConnected.filter(s => s.res.status !== 200).length;

  // 4. Đồng loạt N sinh viên nộp quiz & điểm danh cùng lúc
  const burstStart = performance.now();
  const quizResults = await Promise.all(joined.map(({ res }) => timed(async () => {
    const r = await fetch(`${origin}/api/rooms/${code}/student`, {
      method: 'POST', headers: { Cookie: res.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'answer', index: 3, roundId, choice: res.idx % 2 })
    });
    await r.json();
    return r.status;
  })));
  const quizTotalMs = performance.now() - burstStart;
  const quizLatencies = quizResults.map(q => q.ms).sort((a, b) => a - b);
  const quizErrors = quizResults.filter(q => q.res !== 200).length;

  const attResults = await Promise.all(joined.map(({ res }) => timed(async () => {
    const r = await fetch(`${origin}/api/rooms/${code}/student`, {
      method: 'POST', headers: { Cookie: res.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'attendance-checkin', studentCode: 'SV' + String(res.idx + 1).padStart(4, '0'), token: attToken })
    });
    await r.json();
    return r.status;
  })));
  const attErrors = attResults.filter(a => a.res !== 200).length;

  // 5. Đóng kết nối SSE và đọc báo cáo xác minh tính toàn vẹn dữ liệu
  sseAbort.abort();
  await Promise.allSettled(sseConnected.map(s => s.res.reader?.cancel()));
  const report = await (await fetch(`${origin}/api/rooms/${code}/report`, { headers: { Cookie: hostCookie } })).json();
  const memMb = Math.round(process.memoryUsage().rss / (1024 * 1024));

  console.log(JSON.stringify({
    students: studentCount,
    join: { errors: joinErrors, totalMs: Math.round(joinTotalMs), p50: percentile(joinLatencies, 50), p95: percentile(joinLatencies, 95), p99: percentile(joinLatencies, 99) },
    sse: { activeStreams: studentCount - sseErrors, errors: sseErrors },
    quizBurst: {
      errors: quizErrors,
      recordedSubmissions: report.slides[3].rounds[0].submissions,
      totalMs: Math.round(quizTotalMs),
      rps: Math.round((studentCount / quizTotalMs) * 1000),
      p50: percentile(quizLatencies, 50),
      p95: percentile(quizLatencies, 95),
      p99: percentile(quizLatencies, 99)
    },
    attendance: { errors: attErrors, recorded: report.attendance.length },
    rssMb: memMb
  }, null, 2));

  if (joinErrors || sseErrors || quizErrors || attErrors || report.slides[3].rounds[0].submissions !== studentCount || report.attendance.length !== studentCount) {
    process.exitCode = 1;
  }
} finally {
  sseAbort.abort();
  await app.close();
}
