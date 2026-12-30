import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { AppError, fields } from './decks.js';

const tokenAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function sameString(a, b) {
  const left = Buffer.from(String(a ?? ''));
  const right = Buffer.from(String(b ?? ''));
  return left.length === right.length && timingSafeEqual(left, right);
}

function makeAttendanceToken(secret, code, bucket) {
  const digest = createHmac('sha256', secret).update(code + ':' + bucket).digest();
  let result = '';
  for (let i = 0; i < 6; i++) result += tokenAlphabet[digest[i] % tokenAlphabet.length];
  return result;
}

export function createSchoolStage1({ db, one, all, run }) {
  const addColumn = (table, column, definition) => {
    if (!all('PRAGMA table_info(' + table + ')').some(({ name }) => name === column)) {
      db.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + column + ' ' + definition);
    }
  };

  db.exec(`
    CREATE TABLE IF NOT EXISTS courses (
      id TEXT PRIMARY KEY,
      owner_id TEXT REFERENCES teachers(id),
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      term TEXT NOT NULL DEFAULT '',
      created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS courses_owner ON courses(owner_id);
    CREATE TABLE IF NOT EXISTS attendance_records (
      room TEXT NOT NULL REFERENCES rooms(code),
      student TEXT NOT NULL,
      student_code TEXT NOT NULL,
      name TEXT NOT NULL,
      checked_at INTEGER NOT NULL,
      PRIMARY KEY (room, student),
      UNIQUE (room, student_code),
      FOREIGN KEY (room, student) REFERENCES students(room, id)
    );
    CREATE INDEX IF NOT EXISTS attendance_room ON attendance_records(room);
    CREATE TABLE IF NOT EXISTS live_polls (
      id INTEGER PRIMARY KEY,
      room TEXT NOT NULL REFERENCES rooms(code),
      kind TEXT NOT NULL CHECK (kind IN ('poll', 'wordcloud')),
      prompt TEXT NOT NULL,
      options TEXT NOT NULL DEFAULT '[]',
      closed INTEGER NOT NULL DEFAULT 0,
      created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS live_polls_room ON live_polls(room, id);
    CREATE TABLE IF NOT EXISTS live_poll_responses (
      poll INTEGER NOT NULL REFERENCES live_polls(id),
      student TEXT NOT NULL,
      value TEXT NOT NULL,
      created INTEGER NOT NULL,
      PRIMARY KEY (poll, student)
    );
  `);

  addColumn('decks', 'course_id', 'TEXT REFERENCES courses(id) ON DELETE SET NULL');
  addColumn('rooms', 'course_id', 'TEXT REFERENCES courses(id) ON DELETE SET NULL');
  addColumn('rooms', 'attendance_open', 'INTEGER NOT NULL DEFAULT 0');
  addColumn('rooms', 'attendance_secret', "TEXT NOT NULL DEFAULT ''");
  addColumn('rooms', 'attendance_interval', 'INTEGER NOT NULL DEFAULT 20');
  addColumn('teachers', 'disabled', 'INTEGER NOT NULL DEFAULT 0');

  const lastBucketByRoom = new Map();

  // --- Courses (Lớp học phần) ---
  function getCourse(id, owner) {
    const row = one('SELECT id, code, name, term, created FROM courses WHERE id = ? AND owner_id IS ?', id, owner);
    if (!row) throw new AppError(404, 'Không tìm thấy lớp học phần.');
    return row;
  }

  function assertCourseOwner(courseId, owner) {
    if (courseId == null || courseId === '') return null;
    if (typeof courseId !== 'string') throw new AppError(400, 'Mã lớp học phần không hợp lệ.');
    getCourse(courseId, owner);
    return courseId;
  }

  function listCourses(owner) {
    return all(`SELECT c.id, c.code, c.name, c.term, c.created,
      (SELECT count(*) FROM decks d WHERE d.course_id = c.id) AS decks,
      (SELECT count(*) FROM rooms r WHERE r.course_id = c.id) AS rooms
      FROM courses c WHERE c.owner_id IS ? ORDER BY c.created DESC`, owner);
  }

  function saveCourse(id, data, owner) {
    const code = fields(data.code, 32, 'mã lớp học phần').toUpperCase();
    const name = fields(data.name, 120, 'tên lớp học phần');
    const term = fields(data.term ?? '', 40, 'học kỳ', { optional: true });
    if (!id) {
      id = randomUUID();
      run('INSERT INTO courses(id, owner_id, code, name, term, created) VALUES (?, ?, ?, ?, ?, ?)',
        id, owner, code, name, term, Date.now());
    } else if (!run('UPDATE courses SET code = ?, name = ?, term = ? WHERE id = ? AND owner_id IS ?',
      code, name, term, id, owner).changes) {
      throw new AppError(404, 'Không tìm thấy lớp học phần.');
    }
    return getCourse(id, owner);
  }

  function deleteCourse(id, owner) {
    getCourse(id, owner);
    db.exec('BEGIN IMMEDIATE');
    try {
      run('UPDATE decks SET course_id = NULL WHERE course_id = ?', id);
      run('UPDATE rooms SET course_id = NULL WHERE course_id = ?', id);
      run('DELETE FROM courses WHERE id = ? AND owner_id IS ?', id, owner);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function courseSummary(id, owner) {
    const course = getCourse(id, owner);
    const rooms = all('SELECT code, document, created, ended, attendance_secret FROM rooms WHERE course_id = ? AND owner_id IS ? ORDER BY created DESC', id, owner);
    const sessions = rooms.map(room => {
      const { title } = JSON.parse(room.document);
      const participants = one('SELECT count(*) AS n FROM students WHERE room = ?', room.code).n;
      const attended = one('SELECT count(*) AS n FROM attendance_records WHERE room = ?', room.code).n;
      const hasAttendance = Boolean(room.attendance_secret || attended > 0);
      return { code: room.code, title, created: room.created, ended: Boolean(room.ended), participants, attended, hasAttendance };
    });
    const attendanceSessions = sessions.filter(s => s.hasAttendance);
    const byStudent = new Map();
    for (const session of attendanceSessions) {
      for (const rec of all('SELECT student_code, name, checked_at FROM attendance_records WHERE room = ? ORDER BY student_code', session.code)) {
        let entry = byStudent.get(rec.student_code);
        if (!entry) {
          entry = { studentCode: rec.student_code, name: rec.name, present: 0, sessions: [] };
          byStudent.set(rec.student_code, entry);
        }
        entry.name = rec.name;
        entry.present++;
        entry.sessions.push({ code: session.code, title: session.title, checkedAt: rec.checked_at });
      }
    }
    const roster = [...byStudent.values()]
      .sort((a, b) => a.studentCode.localeCompare(b.studentCode, 'vi'))
      .map(entry => ({
        ...entry,
        totalSessions: attendanceSessions.length,
        rate: attendanceSessions.length ? Math.round(100 * entry.present / attendanceSessions.length) : 0
      }));
    return { course, sessions, attendanceSessions: attendanceSessions.length, roster };
  }

  // --- Rotating QR Attendance (Điểm danh QR xoay vòng + MSSV) ---
  function openAttendance(code, intervalInput = 20) {
    const interval = Number.isInteger(intervalInput) && intervalInput >= 15 && intervalInput <= 60 ? intervalInput : 20;
    const secret = randomBytes(24).toString('hex');
    run('UPDATE rooms SET attendance_open = 1, attendance_secret = ?, attendance_interval = ? WHERE code = ?', secret, interval, code);
    lastBucketByRoom.set(code, Math.floor(Date.now() / (interval * 1000)));
  }

  function closeAttendance(code) {
    run('UPDATE rooms SET attendance_open = 0 WHERE code = ?', code);
    lastBucketByRoom.delete(code);
  }

  function currentTokenInfo(room) {
    const interval = room.attendance_interval || 20;
    const bucket = Math.floor(Date.now() / (interval * 1000));
    const token = room.attendance_secret ? makeAttendanceToken(room.attendance_secret, room.code, bucket) : '';
    return { interval, bucket, token, expiresAt: (bucket + 1) * interval * 1000 };
  }

  function attendanceRecords(code) {
    return all('SELECT student_code AS studentCode, name, checked_at AS checkedAt FROM attendance_records WHERE room = ? ORDER BY checked_at, rowid', code);
  }

  function attendanceSnapshot(room, role, student) {
    const open = Boolean(room.attendance_open && !room.ended);
    const hasEverOpened = Boolean(room.attendance_secret);
    const records = role === 'host' ? attendanceRecords(room.code) : null;
    const count = records ? records.length : one('SELECT count(*) AS n FROM attendance_records WHERE room = ?', room.code).n;
    if (!open && !hasEverOpened && count === 0) return null;
    const info = open ? currentTokenInfo(room) : null;
    if (role === 'host') {
      return { open, count, records, ...(info ? { token: info.token, expiresAt: info.expiresAt, interval: info.interval } : {}) };
    }
    if (role === 'projector') {
      if (!open) return null;
      return { open: true, count, token: info.token, expiresAt: info.expiresAt, interval: info.interval };
    }
    const mine = student ? one('SELECT student_code AS studentCode, checked_at AS checkedAt FROM attendance_records WHERE room = ? AND student = ?', room.code, student.id) : null;
    return { open, checkedIn: Boolean(mine), studentCode: mine?.studentCode ?? '' };
  }

  function checkInAttendance(room, student, data) {
    if (!room.attendance_open || !room.attendance_secret) {
      throw new AppError(409, 'Điểm danh chưa mở hoặc đã đóng.');
    }
    const studentCode = fields(data.studentCode, 32, 'mã số sinh viên').toUpperCase();
    if (!/^[A-Z0-9._-]{3,32}$/.test(studentCode)) {
      throw new AppError(400, 'MSSV cần 3–32 ký tự gồm chữ không dấu, số, dấu chấm, gạch ngang hoặc gạch dưới.');
    }
    const supplied = typeof data.token === 'string' ? data.token.trim().toUpperCase() : '';
    const { bucket } = currentTokenInfo(room);
    const validNow = makeAttendanceToken(room.attendance_secret, room.code, bucket);
    const validPrev = makeAttendanceToken(room.attendance_secret, room.code, bucket - 1);
    if (!sameString(supplied, validNow) && !sameString(supplied, validPrev)) {
      throw new AppError(409, 'Mã điểm danh đã hết hạn hoặc chưa đúng. Quét lại mã QR mới trên màn hình chiếu.');
    }
    const existingStudent = one('SELECT student_code FROM attendance_records WHERE room = ? AND student = ?', room.code, student.id);
    if (existingStudent) {
      if (existingStudent.student_code === studentCode) return;
      throw new AppError(409, 'Thiết bị này đã điểm danh với MSSV ' + existingStudent.student_code + '.');
    }
    const existingCode = one('SELECT 1 FROM attendance_records WHERE room = ? AND student_code = ?', room.code, studentCode);
    if (existingCode) {
      throw new AppError(409, 'MSSV ' + studentCode + ' đã được điểm danh trong buổi này.');
    }
    run('INSERT INTO attendance_records(room, student, student_code, name, checked_at) VALUES (?, ?, ?, ?, ?)',
      room.code, student.id, studentCode, student.name, Date.now());
  }

  function verifyAttendanceToken(room, token) {
    if (!room.attendance_open || !room.attendance_secret || typeof token !== 'string') return false;
    const { bucket } = currentTokenInfo(room);
    const clean = token.trim().toUpperCase();
    return sameString(clean, makeAttendanceToken(room.attendance_secret, room.code, bucket)) ||
      sameString(clean, makeAttendanceToken(room.attendance_secret, room.code, bucket - 1));
  }

  function rotateAttendanceRooms() {
    const active = all('SELECT code, attendance_interval FROM rooms WHERE ended = 0 AND attendance_open = 1');
    const changed = [];
    const now = Date.now();
    for (const row of active) {
      const interval = row.attendance_interval || 20;
      const bucket = Math.floor(now / (interval * 1000));
      if (lastBucketByRoom.get(row.code) !== bucket) {
        lastBucketByRoom.set(row.code, bucket);
        changed.push(row.code);
      }
    }
    return changed;
  }

  // --- Live Polls & Word Cloud (Bình chọn nhanh & Đám mây từ) ---
  function startPoll(code, data) {
    const kind = data.kind;
    if (!['poll', 'wordcloud'].includes(kind)) throw new AppError(400, 'Loại khảo sát không hợp lệ.');
    const prompt = fields(data.prompt, 240, 'câu hỏi tương tác');
    let options = [];
    if (kind === 'poll') {
      const raw = Array.isArray(data.options) ? data.options : [];
      if (raw.length < 2 || raw.length > 6) throw new AppError(400, 'Bình chọn cần từ 2 đến 6 phương án.');
      options = raw.map(item => fields(item, 160, 'phương án bình chọn'));
      if (new Set(options.map(item => item.toLocaleLowerCase('vi'))).size !== options.length) {
        throw new AppError(400, 'Các phương án bình chọn cần khác nhau.');
      }
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      run('UPDATE live_polls SET closed = 1 WHERE room = ? AND closed = 0', code);
      run('INSERT INTO live_polls(room, kind, prompt, options, closed, created) VALUES (?, ?, ?, ?, 0, ?)',
        code, kind, prompt, JSON.stringify(options), Date.now());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function closePoll(code) {
    run('UPDATE live_polls SET closed = 1 WHERE room = ? AND closed = 0', code);
  }

  function answerPoll(code, student, data) {
    const poll = one('SELECT * FROM live_polls WHERE room = ? ORDER BY id DESC LIMIT 1', code);
    if (!poll || poll.closed || poll.id !== data.pollId) {
      throw new AppError(409, 'Hoạt động bình chọn đã đóng hoặc đã đổi câu mới.');
    }
    let stored;
    if (poll.kind === 'poll') {
      const options = JSON.parse(poll.options);
      if (!Number.isInteger(data.choice) || data.choice < 0 || data.choice >= options.length) {
        throw new AppError(400, 'Phương án bình chọn không hợp lệ.');
      }
      stored = String(data.choice);
    } else {
      const phrase = fields(data.text, 40, 'từ khóa').replace(/\s+/gu, ' ');
      if (phrase.split(' ').length > 5) throw new AppError(400, 'Nhập ngắn gọn tối đa 5 từ cho đám mây từ.');
      stored = phrase;
    }
    if (!run('INSERT OR IGNORE INTO live_poll_responses(poll, student, value, created) VALUES (?, ?, ?, ?)',
      poll.id, student.id, stored, Date.now()).changes) {
      throw new AppError(409, 'Bạn đã gửi phản hồi cho lượt này.');
    }
  }

  function pollSnapshot(code, role, student) {
    const poll = one('SELECT * FROM live_polls WHERE room = ? ORDER BY id DESC LIMIT 1', code);
    if (!poll) return null;
    const rows = all('SELECT student, value FROM live_poll_responses WHERE poll = ?', poll.id);
    const base = {
      id: poll.id,
      kind: poll.kind,
      prompt: poll.prompt,
      open: !poll.closed,
      total: rows.length
    };
    if (poll.kind === 'poll') {
      const options = JSON.parse(poll.options);
      const counts = options.map(() => 0);
      for (const row of rows) {
        const idx = Number(row.value);
        if (Number.isInteger(idx) && idx >= 0 && idx < counts.length) counts[idx]++;
      }
      base.options = options;
      base.counts = counts;
    } else {
      const map = new Map();
      for (const row of rows) {
        const key = row.value.toLocaleLowerCase('vi');
        const entry = map.get(key) ?? { text: row.value, count: 0 };
        entry.count++;
        map.set(key, entry);
      }
      const words = [...map.values()].sort((a, b) => b.count - a.count || a.text.localeCompare(b.text, 'vi')).slice(0, 40);
      const max = words[0]?.count ?? 1;
      base.words = words.map(item => ({
        text: item.text,
        count: item.count,
        weight: max <= 1 ? 3 : Math.max(1, Math.min(5, Math.ceil((item.count / max) * 5)))
      }));
    }
    if (role === 'student' && student) {
      const mine = rows.find(row => row.student === student.id);
      base.myResponse = mine ? (poll.kind === 'poll' ? Number(mine.value) : mine.value) : null;
    }
    return base;
  }

  // --- School Admin (Quản trị trường) ---
  function storedInviteCode() {
    const row = one("SELECT value FROM settings WHERE key = 'school-invite-code'");
    return row ? row.value : null;
  }

  function setStoredInviteCode(code) {
    if (code === null || code === undefined || String(code).trim() === '') {
      run("INSERT OR REPLACE INTO settings VALUES ('school-invite-code', '')");
      return '';
    }
    const clean = fields(String(code), 64, 'mã mời giảng viên');
    run("INSERT OR REPLACE INTO settings VALUES ('school-invite-code', ?)", clean);
    return clean;
  }

  function adminOverview(config) {
    const primaryId = one('SELECT id FROM teachers ORDER BY rowid ASC LIMIT 1')?.id ?? null;
    const teachers = all(`SELECT t.id, t.name, t.disabled, coalesce(t.tenant_id, 'default') AS tenantId,
      (SELECT count(*) FROM decks d WHERE d.owner_id = t.id) AS decks,
      (SELECT count(*) FROM courses c WHERE c.owner_id = t.id) AS courses,
      (SELECT count(*) FROM rooms r WHERE r.owner_id = t.id) AS rooms,
      (SELECT count(*) FROM rooms r WHERE r.owner_id = t.id AND r.ended = 0) AS activeRooms,
      (SELECT coalesce(sum(CASE WHEN size > 0 THEN size ELSE length(data) END), 0) FROM slide_media m WHERE m.owner_id = t.id) AS mediaBytes
      FROM teachers t ORDER BY t.rowid ASC`).map(t => ({
      ...t,
      primary: t.id === primaryId,
      disabled: Boolean(t.disabled)
    }));
    const totals = {
      teachers: teachers.length,
      courses: one('SELECT count(*) AS n FROM courses').n,
      decks: one('SELECT count(*) AS n FROM decks').n,
      activeRooms: one('SELECT count(*) AS n FROM rooms WHERE ended = 0').n,
      endedRooms: one('SELECT count(*) AS n FROM rooms WHERE ended = 1').n,
      mediaBytes: one('SELECT coalesce(sum(CASE WHEN size > 0 THEN size ELSE length(data) END), 0) AS b FROM slide_media').b
    };
    const dbInvite = storedInviteCode();
    const effectiveInvite = dbInvite !== null ? dbInvite : (config.envInviteCode || '');
    return {
      totals,
      teachers,
      settings: {
        inviteCode: effectiveInvite,
        inviteSource: dbInvite !== null ? 'admin' : (config.envInviteCode ? 'env' : 'none'),
        allowLanRegister: config.allowLanRegister,
        shareServerAi: config.shareServerAi,
        mediaQuotaMb: Math.round(config.mediaQuota / (1024 * 1024)),
        maxRoomStreams: config.maxRoomStreams,
        joinRateLimit: config.joinRateLimit
      }
    };
  }

  return {
    getCourse, assertCourseOwner, listCourses, saveCourse, deleteCourse, courseSummary,
    openAttendance, closeAttendance, attendanceRecords, attendanceSnapshot, checkInAttendance, verifyAttendanceToken, rotateAttendanceRooms,
    startPoll, closePoll, answerPoll, pollSnapshot,
    storedInviteCode, setStoredInviteCode, adminOverview
  };
}
