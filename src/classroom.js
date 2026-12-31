import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { dirname, join as joinPath, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AppError, pptxMime, exampleDeck, fields, slideMediaLimit, validateDeck } from './decks.js';
import { createQuizRounds } from './quiz-rounds.js';
import { createActivities } from './activities.js';
import { createTeacherAccounts } from './teacher-accounts.js';
import { createSchoolStage1 } from './school-stage1.js';
import { createLti13 } from './lti-13.js';
import { createAiStage2 } from './ai-stage2.js';
import { createSaasStage3 } from './saas-stage3.js';
import { createDiskMediaStore } from './media-store.js';
import { classroomBackup } from './backup.js';

const codeAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const makeCode = () => Array.from({ length: 6 }, () => codeAlphabet[randomInt(codeAlphabet.length)]).join('');
const visibleSlide = ({ title, body, layout, images, charts, powerPoint }, index) => ({
  title, body, layout, index, images, charts, ...(powerPoint?.show && { powerPoint })
});

export function createClassroom(filename, { mediaDirectory, mediaStore, mediaQuota = slideMediaLimit, ltiFetcher, billingWebhookSecret = '', vnpay } = {}) {
  const mediaDir = mediaDirectory ?? (filename && filename !== ':memory:' ? joinPath(dirname(resolve(filename)), 'media') : null);
  const store = mediaStore ?? createDiskMediaStore(mediaDir);
  const removeMediaFile = (id) => {
    if (store.removeSync) store.removeSync(id);
    else void store.remove(id);
  };
  const readMediaBytes = (id, blob) => {
    if (store.getSync) return store.getSync(id, blob);
    return blob?.length ? blob : null;
  };
  const writeMediaFile = (id, data) => {
    if (store.putSync) return store.putSync(id, data);
    return false;
  };
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS decks (
      id TEXT PRIMARY KEY, document TEXT NOT NULL, updated INTEGER NOT NULL, revision INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS rooms (
      code TEXT PRIMARY KEY, document TEXT NOT NULL, cursor INTEGER NOT NULL DEFAULT 0,
      revealed INTEGER NOT NULL DEFAULT 0, show_qr INTEGER NOT NULL DEFAULT 1,
      ended INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS students (
      room TEXT REFERENCES rooms(code), id TEXT NOT NULL, name TEXT NOT NULL,
      PRIMARY KEY (room, id)
    );
    CREATE TABLE IF NOT EXISTS rounds (
      room TEXT REFERENCES rooms(code), slide_id TEXT NOT NULL,
      phase TEXT NOT NULL CHECK (phase IN ('open', 'closed', 'published')),
      PRIMARY KEY (room, slide_id)
    );
    CREATE TABLE IF NOT EXISTS answers (
      room TEXT NOT NULL, slide_id TEXT NOT NULL, student TEXT NOT NULL, choice INTEGER NOT NULL,
      PRIMARY KEY (room, slide_id, student),
      FOREIGN KEY (room, student) REFERENCES students(room, id),
      FOREIGN KEY (room, slide_id) REFERENCES rounds(room, slide_id)
    );
    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY, room TEXT NOT NULL, student TEXT NOT NULL,
      message TEXT NOT NULL, public INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (room, student) REFERENCES students(room, id)
    );
    CREATE TABLE IF NOT EXISTS reactions (
      room TEXT NOT NULL, student TEXT NOT NULL, slide_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('understood', 'unclear')),
      PRIMARY KEY (room, student, slide_id),
      FOREIGN KEY (room, student) REFERENCES students(room, id)
    );
    CREATE TABLE IF NOT EXISTS exit_tickets (
      room TEXT PRIMARY KEY REFERENCES rooms(code), prompt TEXT NOT NULL, closed INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS exit_answers (
      room TEXT NOT NULL REFERENCES exit_tickets(room), student TEXT NOT NULL, body TEXT NOT NULL,
      PRIMARY KEY (room, student), FOREIGN KEY (room, student) REFERENCES students(room, id)
    );
    CREATE TABLE IF NOT EXISTS slide_media (
      id TEXT PRIMARY KEY, owner_id TEXT REFERENCES teachers(id), mime TEXT NOT NULL, data BLOB NOT NULL,
      created INTEGER NOT NULL DEFAULT 0, size INTEGER NOT NULL DEFAULT 0
    );
  `);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  if (!all('PRAGMA table_info(slide_media)').some(({ name }) => name === 'created')) {
    db.exec('ALTER TABLE slide_media ADD COLUMN created INTEGER NOT NULL DEFAULT 0');
  }
  if (!all('PRAGMA table_info(slide_media)').some(({ name }) => name === 'size')) {
    db.exec('ALTER TABLE slide_media ADD COLUMN size INTEGER NOT NULL DEFAULT 0');
  }
  db.exec('UPDATE slide_media SET size = length(data) WHERE size = 0 AND length(data) > 0');
  const rounds = createQuizRounds({ db, one, all, run });
  const activities = createActivities({ db, one, all, run });

  const pack = (id, deck, owner = null, courseId = null) => run('INSERT INTO decks(id, document, updated, owner_id, course_id) VALUES (?, ?, ?, ?, ?)', id, JSON.stringify(deck), Date.now(), owner, courseId);
  const accounts = createTeacherAccounts({ db, one, all, run, seedDeck: (owner) => pack(randomUUID(), exampleDeck(), owner) });
  const stage1 = createSchoolStage1({ db, one, all, run });
  const lti = createLti13({ db, one, all, run, fetcher: ltiFetcher });
  const aiStage2 = createAiStage2({ db, one, all, run });
  const saas = createSaasStage3({ db, one, all, run, webhookSecret: billingWebhookSecret, vnpay });
  const backup = classroomBackup({ db, one, all, run, accounts, mediaQuota, readMediaBytes, writeMediaFile, removeMediaFile });
  if (!one('SELECT 1 FROM decks LIMIT 1')) pack('ticketbox', exampleDeck());
  run('INSERT OR IGNORE INTO settings VALUES (?, ?)', 'signing-key', randomBytes(32).toString('hex'));
  const secret = one('SELECT value FROM settings WHERE key = ?', 'signing-key').value;

  function getDeck(id, owner = null) {
    const row = one('SELECT * FROM decks WHERE id = ? AND owner_id IS ?', id, owner);
    if (!row) throw new AppError(404, 'Không tìm thấy bài giảng.');
    return { id, revision: row.revision, courseId: row.course_id ?? null, ...JSON.parse(row.document) };
  }

  function saveDeck(id, data, owner = null) {
    const deck = validateDeck(data);
    const courseId = data.courseId === undefined ? undefined : stage1.assertCourseOwner(data.courseId, owner);
    const assets = deck.slides.flatMap(slide => [
      ...(slide.images?.map(image => image.id) ?? []), ...(slide.powerPoint ? [slide.powerPoint.id] : [])
    ]);
    for (const id of new Set(assets)) {
      if (!one('SELECT 1 FROM slide_media WHERE id = ? AND owner_id IS ? AND mime != ?', id, owner, pptxMime)) {
        throw new AppError(400, 'Bài giảng có ảnh không khả dụng.');
      }
    }
    if (deck.pptxSource && !one('SELECT 1 FROM slide_media WHERE id = ? AND owner_id IS ? AND mime = ?', deck.pptxSource.id, owner, pptxMime)) {
      throw new AppError(400, 'Tệp PowerPoint gốc không khả dụng. Hãy nhập lại tệp.');
    }
    if (!id) {
      id = randomUUID();
      pack(id, deck, owner, courseId ?? null);
    } else {
      const existing = getDeck(id, owner);
      if (existing.pptxSource && (deck.pptxSource?.id !== existing.pptxSource.id ||
        existing.pptxSource.slideIds.some((id, index) => id !== deck.slides[index]?.id) ||
        existing.pptxSource.slideIds.length !== deck.slides.length)) {
        throw new AppError(409, 'Bài giảng phải giữ danh sách slide của tệp PowerPoint gốc.');
      }
      const nextCourse = courseId === undefined ? existing.courseId : courseId;
      if (!run('UPDATE decks SET document = ?, updated = ?, course_id = ?, revision = revision + 1 WHERE id = ? AND owner_id IS ? AND revision = ?',
        JSON.stringify(deck), Date.now(), nextCourse, id, owner, Number.isSafeInteger(data.revision) ? data.revision : 0).changes) {
        throw new AppError(409, 'Bài giảng đã được lưu ở tab khác. Tải lại trước khi lưu.');
      }
    }
    pruneUnusedMedia();
    return getDeck(id, owner);
  }

  function roomByCode(code) {
    const row = one('SELECT * FROM rooms WHERE code = ?', code);
    if (!row) throw new AppError(404, 'Không tìm thấy phiên học. Kiểm tra mã tham gia.');
    return { ...row, deck: JSON.parse(row.document) };
  }

  function pruneUnusedMedia(grace = 30 * 60_000) {
    const cutoff = Date.now() - grace;
    if (!one('SELECT 1 FROM slide_media WHERE created < ? LIMIT 1', cutoff)) return;
    const removed = all(`WITH saved_slides(document) AS (
        SELECT slide.value FROM decks, json_each(decks.document, '$.slides') AS slide
        UNION ALL
        SELECT slide.value FROM rooms, json_each(rooms.document, '$.slides') AS slide
      ), media_refs(id) AS (
        SELECT json_extract(document, '$.pptxSource.id') FROM decks
        UNION ALL
        SELECT json_extract(document, '$.powerPoint.id') FROM saved_slides
        UNION ALL
        SELECT json_extract(image.value, '$.id') FROM saved_slides, json_each(saved_slides.document, '$.images') AS image
      )
      DELETE FROM slide_media WHERE created < ? AND NOT EXISTS (SELECT 1 FROM media_refs WHERE id = slide_media.id)
      RETURNING id`, cutoff);
    for (const { id } of removed) removeMediaFile(id);
  }

  function saveMedia(entries, owner) {
    if (!entries.length) return;
    const written = [];
    db.exec('BEGIN IMMEDIATE');
    try {
      const needed = entries.reduce((total, entry) => total + entry.data.length, 0);
      const used = () => one(
        'SELECT coalesce(sum(CASE WHEN size > 0 THEN size ELSE length(data) END), 0) AS bytes FROM slide_media WHERE owner_id IS ?',
        owner
      ).bytes;
      pruneUnusedMedia();
      if (used() + needed > mediaQuota) pruneUnusedMedia(2 * 60_000);
      if (used() + needed > mediaQuota) {
        throw Object.assign(new AppError(409, 'Kho hình ảnh của tài khoản đã đầy. Xóa bớt bài cũ hoặc chọn tệp có ảnh nhẹ hơn.'),
          { code: 'SLIDE_MEDIA_QUOTA' });
      }
      const now = Date.now();
      const insert = db.prepare('INSERT INTO slide_media(id, owner_id, mime, data, created, size) VALUES (?, ?, ?, ?, ?, ?)');
      for (const { id, mime, data } of entries) {
        if (writeMediaFile(id, data)) {
          written.push(id);
          insert.run(id, owner, mime, Buffer.alloc(0), now, data.length);
        } else {
          insert.run(id, owner, mime, data, now, data.length);
        }
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      for (const id of written) removeMediaFile(id);
      throw error;
    }
  }

  async function saveMediaAsync(entries, owner) {
    if (!entries.length) return;
    if (store.putSync || !store.external) return saveMedia(entries, owner);
    const needed = entries.reduce((total, entry) => total + entry.data.length, 0);
    const used = () => one(
      'SELECT coalesce(sum(CASE WHEN size > 0 THEN size ELSE length(data) END), 0) AS bytes FROM slide_media WHERE owner_id IS ?',
      owner
    ).bytes;
    pruneUnusedMedia();
    if (used() + needed > mediaQuota) pruneUnusedMedia(2 * 60_000);
    if (used() + needed > mediaQuota) {
      throw Object.assign(new AppError(409, 'Kho hình ảnh của tài khoản đã đầy. Xóa bớt bài cũ hoặc chọn tệp có ảnh nhẹ hơn.'),
        { code: 'SLIDE_MEDIA_QUOTA' });
    }
    const uploaded = [];
    try {
      for (const { id, mime, data } of entries) {
        await store.put(id, data, mime);
        uploaded.push(id);
      }
      db.exec('BEGIN IMMEDIATE');
      try {
        if (used() + needed > mediaQuota) {
          throw Object.assign(new AppError(409, 'Kho hình ảnh của tài khoản đã đầy. Xóa bớt bài cũ hoặc chọn tệp có ảnh nhẹ hơn.'),
            { code: 'SLIDE_MEDIA_QUOTA' });
        }
        const now = Date.now();
        const insert = db.prepare('INSERT INTO slide_media(id, owner_id, mime, data, created, size) VALUES (?, ?, ?, ?, ?, ?)');
        for (const { id, mime, data } of entries) insert.run(id, owner, mime, Buffer.alloc(0), now, data.length);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    } catch (error) {
      for (const id of uploaded) await store.remove(id);
      throw error;
    }
  }

  function media(id, owner) {
    const entry = one('SELECT mime, data FROM slide_media WHERE id = ? AND owner_id IS ? AND mime != ?', id, owner, pptxMime);
    if (!entry) throw new AppError(404, 'Không tìm thấy ảnh.');
    const data = readMediaBytes(id, entry.data);
    if (!data) throw new AppError(404, 'Không tìm thấy tệp ảnh trên máy chủ.');
    return { mime: entry.mime, data };
  }

  async function mediaAsync(id, owner, source = false) {
    const comparison = source ? '=' : '!=';
    const entry = one('SELECT mime, data FROM slide_media WHERE id = ? AND owner_id IS ? AND mime ' + comparison + ' ?', id, owner, pptxMime);
    const error = source ? 'Không tìm thấy tệp PowerPoint gốc.' : 'Không tìm thấy ảnh trên kho lưu trữ.';
    if (!entry) throw new AppError(404, error);
    const data = await store.get(id, entry.data);
    if (!data) throw new AppError(404, error);
    return { mime: entry.mime, data };
  }

  function roomMedia(code, id, student) {
    const room = roomByCode(code);
    const visible = student ? room.deck.slides.slice(0, room.revealed + 1)
      : room.waiting_enabled ? [] : [room.deck.slides[room.cursor]];
    if (!visible.some(slide => (slide.powerPoint?.show && slide.powerPoint.id === id) ||
      slide.images?.some(image => image.id === id))) throw new AppError(404, 'Không tìm thấy ảnh trên slide đã chiếu.');
    return media(id, room.owner_id);
  }

  async function roomMediaAsync(code, id, student) {
    const room = roomByCode(code);
    const visible = student ? room.deck.slides.slice(0, room.revealed + 1)
      : room.waiting_enabled ? [] : [room.deck.slides[room.cursor]];
    if (!visible.some(slide => (slide.powerPoint?.show && slide.powerPoint.id === id) ||
      slide.images?.some(image => image.id === id))) throw new AppError(404, 'Không tìm thấy ảnh trên slide đã chiếu.');
    return mediaAsync(id, room.owner_id);
  }

  function ownsRoom(code, owner = null) {
    return Boolean(one('SELECT 1 FROM rooms WHERE code = ? AND owner_id IS ?', code, owner));
  }

  function createRoom(id, owner = null, courseId) {
    const { title, slides, courseId: deckCourse } = getDeck(id, owner);
    const resolvedCourse = courseId === undefined ? (deckCourse ?? null) : stage1.assertCourseOwner(courseId, owner);
    let code = makeCode();
    while (one('SELECT 1 FROM rooms WHERE code = ?', code)) code = makeCode();
    run('INSERT INTO rooms(code, document, created, owner_id, course_id) VALUES (?, ?, ?, ?, ?)',
      code, JSON.stringify({ title, slides }), Date.now(), owner, resolvedCourse);
    return code;
  }

  function studentById(code, id) {
    return id ? one('SELECT id, name FROM students WHERE room = ? AND id = ?', code, id) : undefined;
  }

  function activeRoom(code) {
    const room = roomByCode(code);
    if (room.ended) throw new AppError(409, 'Phiên học đã kết thúc.');
    return room;
  }

  function join(code, id, name) {
    const room = activeRoom(code);
    const existing = studentById(code, id);
    if (existing) return { ...existing, state: 'joined' };
    const waiting = activities.waitingFor(code, id);
    if (waiting) return { ...waiting, state: waiting.rejected ? 'rejected' : 'waiting' };
    const student = { id: randomUUID(), name: fields(name, 50, 'tên hiển thị') };
    if (room.waiting_enabled) {
      run('INSERT INTO waiting_students(room, id, name, created) VALUES (?, ?, ?, ?)', code, student.id, student.name, Date.now());
      return { ...student, state: 'waiting' };
    }
    run('INSERT INTO students(room, id, name) VALUES (?, ?, ?)', code, student.id, student.name);
    activities.assignGroup(code, student.id);
    return { ...student, state: 'joined' };
  }

  function membership(code, id) {
    const room = roomByCode(code);
    if (studentById(code, id)) return { joined: true, state: 'joined' };
    const pending = activities.waitingFor(code, id);
    return { joined: false, state: room.ended ? 'ended' : pending ? (pending.rejected ? 'rejected' : 'waiting') : 'new' };
  }

  function prepareBroadcast(code) {
    const room = roomByCode(code);
    const current = room.deck.slides[room.cursor];
    const ticket = one('SELECT prompt, closed FROM exit_tickets WHERE room = ?', code);
    const ticketsReceived = ticket ? new Set(all('SELECT student FROM exit_answers WHERE room = ?', code).map(row => row.student)) : null;
    const now = Date.now();
    const round = rounds.current(code, current);
    const ink = activities.inks(code, current.id);

    const answerByStudent = new Map();
    const quizCounts = round ? round.quiz.options.map(() => 0) : null;
    let quizSubmissions = 0;
    if (round?.id) {
      for (const row of all('SELECT student, choice, choices FROM quiz_answers WHERE round = ?', round.id)) {
        quizSubmissions++;
        const selected = rounds.decodeChoices(row);
        answerByStudent.set(row.student, { choice: row.choice, choices: selected });
        for (const choice of selected) {
          if (choice >= 0 && choice < quizCounts.length) quizCounts[choice]++;
        }
      }
    }

    let hostHistory;
    let publishedHistory;
    const getHostHistory = () => hostHistory ??= rounds.history(code, current.id);
    const getPublishedHistory = () => publishedHistory ??= getHostHistory().filter(({ phase }) => phase === 'published');

    const groupRow = one('SELECT * FROM group_activities WHERE room = ? ORDER BY id DESC LIMIT 1', code);
    let groupBase = null;
    let groupMembersHost = [];
    let groupAnswersHost = [];
    const teamByStudent = new Map();
    const answerByTeam = new Map();
    if (groupRow) {
      const members = all(`SELECT m.student, m.team, s.name FROM group_members m JOIN students s ON s.id = m.student
        WHERE m.activity = ? AND s.room = ? ORDER BY m.team, s.rowid`, groupRow.id, code);
      groupAnswersHost = all('SELECT team, body FROM group_answers WHERE activity = ? ORDER BY team', groupRow.id);
      for (const { student, team, name } of members) {
        teamByStudent.set(student, team);
        groupMembersHost.push({ team, name });
      }
      for (const { team, body } of groupAnswersHost) answerByTeam.set(team, body);
      groupBase = {
        id: groupRow.id, task: groupRow.task, deadline: groupRow.deadline,
        open: Boolean(!groupRow.closed && groupRow.deadline > now),
        submitted: groupAnswersHost.length, teams: groupRow.teams
      };
    }

    const reactions = { understood: 0, unclear: 0 };
    const reactionByStudent = new Map();
    for (const { student, kind } of all('SELECT student, kind FROM reactions WHERE room = ? AND slide_id = ?', code, current.id)) {
      reactions[kind]++;
      reactionByStudent.set(student, kind);
    }

    const handRows = activities.hands(code);
    const handSet = new Set(handRows.map(({ id }) => id));
    const publicQuestion = one('SELECT message FROM questions WHERE room = ? AND public = 1', code)?.message ?? null;
    const publicSlide = visibleSlide(current, room.cursor);
    const revealedSlides = room.deck.slides.slice(0, room.revealed + 1).map(visibleSlide);
    let listedQuestions;
    let voteSet;
    function questionsFor(student) {
      if (!listedQuestions) {
        listedQuestions = activities.questions(code, false);
        const ids = listedQuestions.map(({ id }) => id);
        const votes = ids.length
          ? all('SELECT question, student FROM question_votes WHERE question IN (' + ids.map(() => '?').join(',') + ')', ...ids)
          : [];
        voteSet = new Set(votes.map(({ question, student }) => question + ':' + student));
      }
      return listedQuestions.map((q) => ({ ...q, voted: voteSet.has(q.id + ':' + student.id) ? 1 : 0 }));
    }

    let hostExtras;
    function getHostExtras() {
      if (!hostExtras) {
        hostExtras = {
          slides: room.deck.slides,
          revealed: room.revealed,
          participants: one('SELECT count(*) AS total FROM students WHERE room = ?', code).total,
          reactions,
          questions: activities.questions(code, true),
          waitingEnabled: Boolean(room.waiting_enabled),
          waiting: activities.waitingList(code),
          hands: handRows,
          quizLibrary: rounds.library(room.owner_id)
        };
      }
      return hostExtras;
    }

    function viewFor(role, student) {
      const host = role === 'host';
      const participant = role === 'student';
      let quiz = null;
      if (round && (round.phase !== 'ready' || host)) {
        const { question, options, correctIndex, correctIndices, multiple, explanation } = round.quiz;
        quiz = { id: round.id, number: round.number, phase: round.phase, question, options, ...(multiple ? { multiple: true } : {}) };
        if (host || round.phase === 'published') {
          Object.assign(quiz, { counts: quizCounts, submissions: quizSubmissions, correctIndex, ...(multiple ? { correctIndices } : {}), explanation });
        }
        if (participant) {
          const mine = answerByStudent.get(student.id);
          quiz.myChoice = mine ? mine.choice : null;
          if (multiple) quiz.myChoices = mine ? mine.choices : null;
        }
      }

      let group = null;
      if (groupBase) {
        group = { ...groupBase };
        if (host) {
          group.members = groupMembersHost;
          group.answers = groupAnswersHost;
        } else if (participant) {
          group.team = teamByStudent.get(student.id) ?? null;
          if (group.team) group.answer = answerByTeam.get(group.team) ?? null;
        }
      }

      const attendance = stage1.attendanceSnapshot(room, role, student);
      const poll = stage1.pollSnapshot(code, role, student);
      const result = {
        code, title: room.deck.title, cursor: room.cursor, totalSlides: room.deck.slides.length, ended: Boolean(room.ended),
        showQr: Boolean(room.show_qr), current: publicSlide, quiz,
        quizHistory: host ? getHostHistory() : (quiz?.phase === 'published' ? getPublishedHistory() : []),
        ink, group, ...(attendance ? { attendance } : {}), ...(poll ? { poll } : {})
      };
      if (host) {
        Object.assign(result, getHostExtras());
        if (ticket) result.exitTicket = { prompt: ticket.prompt, open: !ticket.closed, count: ticketsReceived.size };
      } else {
        result.publicQuestion = publicQuestion;
        if (participant) {
          result.slides = revealedSlides;
          result.student = { name: student.name };
          result.questions = questionsFor(student);
          result.handRaised = handSet.has(student.id);
          result.myReaction = reactionByStudent.get(student.id) ?? null;
          if (ticket) result.exitTicket = { prompt: ticket.prompt, open: !ticket.closed, submitted: ticketsReceived.has(student.id) };
        }
      }
      return result;
    }

    return { restricted: Boolean(room.waiting_enabled), view: viewFor };
  }

  function view(code, role, student) {
    return prepareBroadcast(code).view(role, student);
  }

  function hostAction(code, data) {
    const room = activeRoom(code);
    const current = room.deck.slides[room.cursor];
    const round = rounds.current(code, current);
    const phase = round?.phase;
    switch (data.action) {
      case 'navigate': {
        const index = data.index;
        if (!Number.isInteger(index) || index < 0 || index >= room.deck.slides.length) throw new AppError(400, 'Slide không hợp lệ.');
        if (phase === 'open' && index !== room.cursor) throw new AppError(409, 'Đóng quiz trước khi chuyển slide.');
        if (index > room.revealed + 1) throw new AppError(409, 'Hãy trình chiếu các slide theo thứ tự khi công bố lần đầu.');
        run('UPDATE rooms SET cursor = ?, revealed = max(revealed, ?) WHERE code = ?', index, index, code);
        break;
      }
      case 'qr':
        run('UPDATE rooms SET show_qr = ? WHERE code = ?', data.show === true ? 1 : 0, code);
        break;
      case 'open':
      case 'close':
      case 'publish':
        rounds.changePhase(code, current, round, data.action, data.roundId);
        break;
      case 'quiz-select':
        if (data.index !== room.cursor) throw new AppError(409, 'Phiên vừa chuyển sang slide khác.');
        rounds.select(code, current, round, data.libraryId, room.owner_id);
        break;
      case 'quiz-save':
        if (data.index !== room.cursor) throw new AppError(409, 'Phiên vừa chuyển sang slide khác.');
        rounds.save(round?.quiz, room.owner_id);
        break;
      case 'attendance-checkin':
        stage1.checkInAttendance(room, student, data);
        break;
      case 'poll-answer':
        stage1.answerPoll(code, student, data);
        break;
      case 'question': {
        if (data.id !== null && (!Number.isSafeInteger(data.id) || !one('SELECT id FROM questions WHERE room = ? AND id = ?', code, data.id))) {
          throw new AppError(404, 'Không tìm thấy câu hỏi trong phiên.');
        }
        run('UPDATE questions SET public = CASE WHEN id = ? THEN 1 ELSE 0 END WHERE room = ? AND (public = 1 OR id = ?)', data.id, code, data.id);
        break;
      }
      case 'question-status':
      case 'question-list':
        activities.questionAction(code, data);
        break;
      case 'hand-lower':
        if (typeof data.studentId !== 'string') throw new AppError(400, 'Chọn người cần hạ tay.');
        activities.hand(code, data.studentId, false);
        break;
      case 'waiting-toggle':
        run('UPDATE rooms SET waiting_enabled = ? WHERE code = ?', Number(data.enabled === true), code);
        if (data.enabled !== true) activities.finishWaiting(code, null, true);
        break;
      case 'waiting-admit':
      case 'waiting-reject':
        if (typeof data.studentId !== 'string' || !data.studentId) throw new AppError(400, 'Chọn người đang chờ.');
        activities.finishWaiting(code, data.studentId, data.action === 'waiting-admit');
        break;
      case 'waiting-admit-all':
        activities.finishWaiting(code, null, true);
        break;
      case 'ink':
      case 'ink-clear':
      case 'ink-undo':
        if (data.index !== room.cursor) throw new AppError(409, 'Phiên vừa chuyển sang slide khác.');
        activities.annotate(code, current.id, data);
        break;
      case 'group-start':
        activities.startGroup(code, data);
        break;
      case 'group-close':
        activities.closeGroup(code);
        break;
      case 'exit-open':
        if (!run('INSERT OR IGNORE INTO exit_tickets(room, prompt) VALUES (?, ?)', code, fields(data.prompt, 240, 'câu hỏi cuối buổi')).changes) {
          throw new AppError(409, 'Phiên đã có phiếu cuối buổi.');
        }
        break;
      case 'exit-close':
        run('UPDATE exit_tickets SET closed = 1 WHERE room = ?', code);
        break;
      case 'attendance-open':
        stage1.openAttendance(code, data.interval);
        break;
      case 'attendance-close':
        stage1.closeAttendance(code);
        break;
      case 'poll-start':
        stage1.startPoll(code, data);
        break;
      case 'poll-close':
        stage1.closePoll(code);
        break;
      case 'end':
        if (phase === 'open') throw new AppError(409, 'Đóng quiz trước khi kết thúc phiên.');
        activities.closeGroup(code);
        stage1.closeAttendance(code);
        stage1.closePoll(code);
        run('UPDATE exit_tickets SET closed = 1 WHERE room = ?', code);
        run('UPDATE rooms SET ended = 1, show_qr = 0 WHERE code = ?', code);
        break;
      default:
        throw new AppError(400, 'Thao tác không hợp lệ.');
    }
  }

  function studentAction(code, student, data) {
    if (data.action === 'answer' && rounds.received(code, student, data)) return;
    const room = activeRoom(code);
    const current = room.deck.slides[room.cursor];
    switch (data.action) {
      case 'answer':
        rounds.answer(rounds.current(code, current), room.cursor, student, data);
        break;
      case 'question-vote':
        activities.questionAction(code, data, student);
        break;
      case 'hand':
        activities.hand(code, student.id, data.enabled === true);
        break;
      case 'group-answer':
        activities.answerGroup(code, student, data);
        break;
      case 'exit-answer': {
        const body = fields(data.message, 500, 'phản hồi cuối buổi');
        const ticket = one('SELECT closed FROM exit_tickets WHERE room = ?', code);
        if (!ticket || ticket.closed) throw new AppError(409, 'Phiếu cuối buổi đã đóng hoặc chưa mở.');
        if (!run('INSERT OR IGNORE INTO exit_answers VALUES (?, ?, ?)', code, student.id, body).changes) {
          throw new AppError(409, 'Bạn đã gửi phiếu cuối buổi.');
        }
        break;
      }
      case 'attendance-checkin':
        stage1.checkInAttendance(room, student, data);
        break;
      case 'poll-answer':
        stage1.answerPoll(code, student, data);
        break;
      case 'question':
        run('INSERT INTO questions(room, student, message) VALUES (?, ?, ?)', code, student.id, fields(data.message, 400, 'câu hỏi'));
        break;
      case 'reaction':
        if (data.index !== room.cursor) throw new AppError(409, 'Phiên vừa chuyển sang slide khác.');
        if (!['understood', 'unclear'].includes(data.kind)) throw new AppError(400, 'Biểu cảm không hợp lệ.');
        run(`INSERT INTO reactions VALUES (?, ?, ?, ?)
          ON CONFLICT(room, student, slide_id) DO UPDATE SET kind = excluded.kind`, code, student.id, current.id, data.kind);
        break;
      default:
        throw new AppError(400, 'Thao tác không hợp lệ.');
    }
  }

  function report(code) {
    const room = roomByCode(code);
    const quiz = rounds.history(code, undefined, { details: true });
    const ticket = one('SELECT prompt FROM exit_tickets WHERE room = ?', code);
    return {
      code, title: room.deck.title, created: room.created, ended: Boolean(room.ended),
      participants: one('SELECT count(*) AS total FROM students WHERE room = ?', code).total,
      exitTicket: ticket ? {
        prompt: ticket.prompt,
        replies: all('SELECT body FROM exit_answers WHERE room = ? ORDER BY rowid', code).map(row => row.body)
      } : null,
      slides: room.deck.slides.map(({ id, title }, index) => {
        const reactions = { understood: 0, unclear: 0 };
        for (const { kind, total } of all('SELECT kind, count(*) AS total FROM reactions WHERE room = ? AND slide_id = ? GROUP BY kind', code, id)) {
          reactions[kind] = total;
        }
        return { index, title, ...reactions, rounds: quiz.filter(round => round.slideId === id) };
      }),
      openQuestions: all("SELECT message, status FROM questions WHERE room = ? AND status <> 'answered' ORDER BY id", code),
      attendance: stage1.attendanceRecords(code)
    };
  }

  const aiKey = (owner) => owner === null ? 'ai-preferences' : 'ai-preferences:' + owner;

  return {
    secret, accounts, backup, stage1, lti, aiStage2, saas, storageMode: store.mode,
    getDeck, saveDeck, saveMedia, saveMediaAsync, media, mediaAsync, roomMedia, roomMediaAsync, createRoom, ownsRoom, view, prepareBroadcast,
    join, studentById, hostAction, studentAction, membership, report,
    verifyAttendanceToken: (code, token) => stage1.verifyAttendanceToken(roomByCode(code), token),
    aiPreferences: (owner) => JSON.parse(one('SELECT value FROM settings WHERE key = ?', aiKey(owner))?.value ?? 'null'),
    saveAiPreferences: (owner, { provider, model }) => run('INSERT OR REPLACE INTO settings VALUES (?, ?)', aiKey(owner), JSON.stringify({ provider, model })),
    saveQuiz: (deckId, slideId, owner = null) => rounds.save(getDeck(deckId, owner).slides.find(slide => slide.id === slideId)?.quiz, owner),
    expireGroups: activities.expireGroups,
    projectorRestricted: code => Boolean(roomByCode(code).waiting_enabled),
    listDecks: (owner = null) => all('SELECT id, document, updated, course_id FROM decks WHERE owner_id IS ? ORDER BY updated DESC', owner).map(({ id, document, updated, course_id }) => {
      const { title, slides } = JSON.parse(document);
      return { id, title, updated, slides: slides.length, courseId: course_id ?? null };
    }),
    listRooms: (ended = false, owner = null) => all(
      'SELECT code, document FROM rooms WHERE ended = ? AND owner_id IS ? ORDER BY created DESC' + (ended ? '' : ' LIMIT 15'),
      Number(ended), owner
    ).map(({ code, document }) => ({ code, title: JSON.parse(document).title })),
    close: () => db.close()
  };
}
