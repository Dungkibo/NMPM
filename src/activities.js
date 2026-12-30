import { AppError, fields } from './decks.js';

export function createActivities({ db, one, all, run }) {
  const addColumn = (table, column, type) => {
    if (!all('PRAGMA table_info(' + table + ')').some(({ name }) => name === column)) {
      db.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + column + ' ' + type);
    }
  };
  addColumn('rooms', 'waiting_enabled', 'INTEGER NOT NULL DEFAULT 0');
  addColumn('questions', 'listed', 'INTEGER NOT NULL DEFAULT 0');
  addColumn('questions', 'status', "TEXT NOT NULL DEFAULT 'pending'");
  db.exec(`
    CREATE TABLE IF NOT EXISTS question_votes (
      question INTEGER NOT NULL REFERENCES questions(id), student TEXT NOT NULL,
      PRIMARY KEY (question, student)
    );
    CREATE TABLE IF NOT EXISTS waiting_students (
      room TEXT NOT NULL REFERENCES rooms(code), id TEXT NOT NULL, name TEXT NOT NULL,
      rejected INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, PRIMARY KEY (room, id)
    );
    CREATE TABLE IF NOT EXISTS hands (
      room TEXT NOT NULL, student TEXT NOT NULL, raised INTEGER NOT NULL, PRIMARY KEY (room, student),
      FOREIGN KEY (room, student) REFERENCES students(room, id)
    );
    CREATE TABLE IF NOT EXISTS annotations (
      id INTEGER PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms(code), slide TEXT NOT NULL, document TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS annotation_slide ON annotations(room, slide);
    CREATE TABLE IF NOT EXISTS group_activities (
      id INTEGER PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms(code), task TEXT NOT NULL,
      teams INTEGER NOT NULL, deadline INTEGER NOT NULL, closed INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS group_room ON group_activities(room, id);
    CREATE INDEX IF NOT EXISTS group_deadline ON group_activities(closed, deadline);
    CREATE TABLE IF NOT EXISTS group_members (
      activity INTEGER NOT NULL REFERENCES group_activities(id), student TEXT NOT NULL,
      team INTEGER NOT NULL, PRIMARY KEY (activity, student)
    );
    CREATE TABLE IF NOT EXISTS group_answers (
      activity INTEGER NOT NULL REFERENCES group_activities(id), team INTEGER NOT NULL,
      student TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY (activity, team)
    );
  `);

  function questions(code, host, studentId) {
    const rows = all(`SELECT q.id, q.message, q.public, q.listed, q.status, s.name,
      (SELECT count(*) FROM question_votes v WHERE v.question = q.id) AS votes,
      EXISTS(SELECT 1 FROM question_votes v WHERE v.question = q.id AND v.student = ?) AS voted
      FROM questions q JOIN students s ON s.room = q.room AND s.id = q.student
      WHERE q.room = ? AND (? = 1 OR q.listed = 1) ORDER BY q.id DESC LIMIT 150`,
    studentId ?? null, code, Number(host));
    return host ? rows : rows.map(({ id, message, status, votes, voted }) => ({ id, message, status, votes, voted }));
  }

  function questionAction(code, data, student) {
    const question = Number.isSafeInteger(data.id) && one('SELECT listed FROM questions WHERE room = ? AND id = ?', code, data.id);
    if (!question || (student && !question.listed)) throw new AppError(404, 'Không tìm thấy câu hỏi trong phiên.');
    if (data.action === 'question-status') {
      if (!['pending', 'later', 'answered'].includes(data.status)) throw new AppError(400, 'Trạng thái câu hỏi không hợp lệ.');
      run('UPDATE questions SET status = ? WHERE id = ?', data.status, data.id);
    } else if (data.action === 'question-list') {
      run('UPDATE questions SET listed = ? WHERE id = ?', Number(data.enabled === true), data.id);
    } else if (data.enabled === true) {
      run('INSERT OR IGNORE INTO question_votes VALUES (?, ?)', data.id, student.id);
    } else {
      run('DELETE FROM question_votes WHERE question = ? AND student = ?', data.id, student.id);
    }
  }

  function waitingFor(code, id) {
    return id ? one('SELECT id, name, rejected FROM waiting_students WHERE room = ? AND id = ?', code, id) : undefined;
  }

  function waitingList(code) {
    return all('SELECT id, name FROM waiting_students WHERE room = ? AND rejected = 0 ORDER BY created, rowid', code);
  }

  function finishWaiting(code, id, admit) {
    const entries = id ? [waitingFor(code, id)].filter(entry => entry && !entry.rejected) : waitingList(code);
    if (id && !entries.length) throw new AppError(404, 'Người này không còn trong phòng chờ.');
    for (const entry of entries) {
      if (admit) {
        run('INSERT INTO students(room, id, name) VALUES (?, ?, ?)', code, entry.id, entry.name);
        run('DELETE FROM waiting_students WHERE room = ? AND id = ?', code, entry.id);
        assignGroup(code, entry.id);
      } else run('UPDATE waiting_students SET rejected = 1 WHERE room = ? AND id = ?', code, entry.id);
    }
  }

  function latestGroup(code) {
    return one('SELECT * FROM group_activities WHERE room = ? ORDER BY id DESC LIMIT 1', code);
  }

  const isOpen = group => group && !group.closed && group.deadline > Date.now();

  function assignGroup(code, id) {
    const group = latestGroup(code);
    if (!isOpen(group)) return;
    const team = one('SELECT count(*) AS total FROM group_members WHERE activity = ?', group.id).total % group.teams + 1;
    run('INSERT OR IGNORE INTO group_members VALUES (?, ?, ?)', group.id, id, team);
  }

  function startGroup(code, data) {
    if (isOpen(latestGroup(code))) throw new AppError(409, 'Hoạt động nhóm đang diễn ra.');
    const task = fields(data.task, 450, 'đề bài nhóm');
    const { teams, seconds } = data;
    const students = all('SELECT id FROM students WHERE room = ? ORDER BY rowid', code);
    if (!Number.isInteger(teams) || teams < 2 || teams > 12 || teams > students.length ||
        !Number.isInteger(seconds) || seconds < 10 || seconds > 1800) {
      throw new AppError(400, 'Chọn 2–12 nhóm, không vượt số người tham gia, và thời gian từ 10 đến 1800 giây.');
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      const { lastInsertRowid } = run('INSERT INTO group_activities(room, task, teams, deadline) VALUES (?, ?, ?, ?)',
        code, task, teams, Date.now() + seconds * 1000);
      students.forEach(({ id }, index) => run('INSERT INTO group_members VALUES (?, ?, ?)', lastInsertRowid, id, index % teams + 1));
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function answerGroup(code, student, data) {
    const group = latestGroup(code);
    if (!isOpen(group) || group.id !== data.id) throw new AppError(409, 'Hoạt động nhóm đã đóng hoặc đã thay đổi.');
    const member = one('SELECT team FROM group_members WHERE activity = ? AND student = ?', group.id, student.id);
    if (!member) throw new AppError(403, 'Bạn chưa được phân nhóm.');
    const body = fields(data.message, 600, 'câu trả lời nhóm');
    if (!run('INSERT OR IGNORE INTO group_answers VALUES (?, ?, ?, ?)', group.id, member.team, student.id, body).changes) {
      throw new AppError(409, 'Nhóm đã nộp câu trả lời.');
    }
  }

  function annotate(code, slide, data) {
    if (data.action === 'ink-clear') {
      run('DELETE FROM annotations WHERE room = ? AND slide = ?', code, slide);
    } else if (data.action === 'ink-undo') {
      run('DELETE FROM annotations WHERE id = (SELECT max(id) FROM annotations WHERE room = ? AND slide = ?)', code, slide);
    } else {
      if (!['pen', 'highlight'].includes(data.tool) || !Array.isArray(data.points) || data.points.length < 2 || data.points.length > 120 ||
          data.points.some(point => !Array.isArray(point) || point.length !== 2 ||
            point.some(n => !Number.isInteger(n) || n < 0 || n > 1000))) throw new AppError(400, 'Nét vẽ không hợp lệ.');
      if (one('SELECT count(*) AS total FROM annotations WHERE room = ? AND slide = ?', code, slide).total >= 48) {
        throw new AppError(409, 'Slide đã có tối đa 48 nét vẽ. Xóa bớt trước khi vẽ tiếp.');
      }
      run('INSERT INTO annotations(room, slide, document) VALUES (?, ?, ?)', code, slide,
        JSON.stringify({ tool: data.tool, points: data.points }));
    }
  }

  function inks(code, slide) {
    return all('SELECT document FROM annotations WHERE room = ? AND slide = ? ORDER BY id', code, slide)
      .map(({ document }) => JSON.parse(document));
  }

  function hands(code) {
    return all(`SELECT h.student AS id, s.name FROM hands h JOIN students s ON s.room = h.room AND s.id = h.student
      WHERE h.room = ? ORDER BY h.raised, h.rowid`, code);
  }

  function hand(code, id, enabled) {
    if (enabled) run('INSERT OR IGNORE INTO hands VALUES (?, ?, ?)', code, id, Date.now());
    else run('DELETE FROM hands WHERE room = ? AND student = ?', code, id);
  }

  function closeGroup(code) {
    run('UPDATE group_activities SET closed = 1 WHERE room = ? AND closed = 0', code);
  }

  return { questions, questionAction, waitingFor, waitingList, finishWaiting, assignGroup, startGroup, closeGroup,
    answerGroup, annotate, inks, hands, hand,
    expireGroups: () => [...new Set(all('UPDATE group_activities SET closed = 1 WHERE closed = 0 AND deadline <= ? RETURNING room', Date.now()).map(row => row.room))] };
}
