import { randomUUID } from 'node:crypto';
import { AppError, quizDraft } from './decks.js';

export function createQuizRounds({ db, one, all, run }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS quiz_library (
      id TEXT PRIMARY KEY, document TEXT NOT NULL, created INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS quiz_rounds (
      id TEXT PRIMARY KEY, room TEXT NOT NULL REFERENCES rooms(code), slide_id TEXT NOT NULL,
      number INTEGER NOT NULL, document TEXT NOT NULL, phase TEXT NOT NULL,
      UNIQUE (room, slide_id, number)
    );
    CREATE TABLE IF NOT EXISTS quiz_answers (
      round TEXT NOT NULL REFERENCES quiz_rounds(id), student TEXT NOT NULL, choice INTEGER NOT NULL,
      PRIMARY KEY (round, student)
    );
    BEGIN IMMEDIATE;
    INSERT OR IGNORE INTO quiz_rounds (id, room, slide_id, number, document, phase)
      SELECT old.room || ':' || old.slide_id, old.room, old.slide_id, 1,
        json_extract(slide.value, '$.quiz'), old.phase
      FROM rounds old JOIN rooms r ON r.code = old.room
        JOIN json_each(r.document, '$.slides') slide
      WHERE json_extract(slide.value, '$.id') = old.slide_id
        AND json_type(slide.value, '$.quiz') = 'object'
        AND NOT EXISTS (SELECT 1 FROM settings WHERE key = 'quiz-rounds-migrated');
    INSERT OR IGNORE INTO quiz_answers(round, student, choice)
      SELECT q.id, a.student, a.choice
      FROM answers a JOIN quiz_rounds q ON q.id = a.room || ':' || a.slide_id
      WHERE NOT EXISTS (SELECT 1 FROM settings WHERE key = 'quiz-rounds-migrated');
    INSERT OR IGNORE INTO settings VALUES ('quiz-rounds-migrated', '1');
    COMMIT;
  `);
  if (!all('PRAGMA table_info(quiz_answers)').some(({ name }) => name === 'choices')) {
    db.exec("ALTER TABLE quiz_answers ADD COLUMN choices TEXT NOT NULL DEFAULT ''");
  }

  function decodeChoices(row) {
    if (row.choices) {
      try {
        const parsed = JSON.parse(row.choices);
        if (Array.isArray(parsed) && parsed.length) return parsed;
      } catch {}
    }
    return [row.choice];
  }

  function sameSelection(a, b) {
    return a.length === b.length && a.every((v, i) => v === b[i]);
  }

  function expectedChoices(quiz) {
    return quiz.multiple && Array.isArray(quiz.correctIndices) && quiz.correctIndices.length
      ? quiz.correctIndices : [quiz.correctIndex];
  }

  function normalizeSubmission(quiz, data) {
    if (quiz.multiple) {
      const raw = Array.isArray(data.choices) ? data.choices : (Number.isInteger(data.choice) ? [data.choice] : null);
      if (!raw || !raw.length || raw.some(n => !Number.isInteger(n) || n < 0 || n >= quiz.options.length)) {
        throw new AppError(400, 'Chọn ít nhất một phương án hợp lệ.');
      }
      const list = [...new Set(raw)].sort((a, b) => a - b);
      return { choice: list[0], choices: list, serialized: JSON.stringify(list) };
    }
    if (!Number.isInteger(data.choice) || data.choice < 0 || data.choice >= quiz.options.length) {
      throw new AppError(400, 'Lựa chọn không hợp lệ.');
    }
    return { choice: data.choice, choices: [data.choice], serialized: '' };
  }

  function current(code, slide) {
    const row = one('SELECT * FROM quiz_rounds WHERE room = ? AND slide_id = ? ORDER BY number DESC LIMIT 1', code, slide.id);
    if (row) return { id: row.id, number: row.number, phase: row.phase, quiz: JSON.parse(row.document) };
    return slide.quiz?.approved ? { id: null, number: 1, phase: 'ready', quiz: slide.quiz } : null;
  }

  function stats(id, quiz) {
    const totals = quiz.options.map(() => 0);
    const expected = expectedChoices(quiz);
    let submissions = 0;
    let correct = 0;
    if (id) {
      for (const row of all('SELECT choice, choices FROM quiz_answers WHERE round = ?', id)) {
        submissions++;
        const selected = decodeChoices(row);
        for (const idx of selected) {
          if (idx >= 0 && idx < totals.length) totals[idx]++;
        }
        if (sameSelection(selected, expected)) correct++;
      }
    }
    return { totals, submissions, correct };
  }

  function history(code, slideId, { details = false } = {}) {
    const rows = slideId
      ? all('SELECT * FROM quiz_rounds WHERE room = ? AND slide_id = ? ORDER BY number', code, slideId)
      : all('SELECT * FROM quiz_rounds WHERE room = ? ORDER BY slide_id, number', code);
    return rows.filter(({ phase }) => phase !== 'ready').map(row => {
      const quiz = JSON.parse(row.document);
      const { totals, submissions, correct } = stats(row.id, quiz);
      const correctSet = new Set(expectedChoices(quiz));
      const result = { slideId: row.slide_id, number: row.number, phase: row.phase, question: quiz.question,
        submissions, correct };
      if (details) {
        const index = totals.reduce((best, total, i) =>
          !correctSet.has(i) && total > (totals[best] ?? 0) ? i : best, -1);
        result.commonWrong = index === -1 ? null : { option: quiz.options[index], count: totals[index] };
      }
      return result;
    });
  }

  function insert(code, slide, number, quiz, phase) {
    run('INSERT INTO quiz_rounds VALUES (?, ?, ?, ?, ?, ?)', randomUUID(), code, slide.id, number, JSON.stringify(quiz), phase);
  }

  function select(code, slide, round, libraryId, owner) {
    if (round && ['open', 'closed'].includes(round.phase)) throw new AppError(409, 'Công bố lượt hiện tại trước khi chọn câu hỏi mới.');
    if (round?.phase === 'published' && round.number >= 30) throw new AppError(409, 'Slide đã có tối đa 30 lượt quiz trong phiên.');
    let quiz = round?.quiz;
    if (libraryId) {
      if (typeof libraryId !== 'string') throw new AppError(400, 'Mã câu hỏi không hợp lệ.');
      const item = one('SELECT document FROM quiz_library WHERE id = ? AND owner_id IS ?', libraryId, owner);
      if (!item) throw new AppError(404, 'Không tìm thấy câu hỏi trong ngân hàng.');
      quiz = JSON.parse(item.document);
    }
    if (!quiz) throw new AppError(409, 'Chọn một câu hỏi đã duyệt.');
    if (round?.id && round.phase === 'ready') {
      run('UPDATE quiz_rounds SET document = ? WHERE id = ?', JSON.stringify(quiz), round.id);
    } else {
      insert(code, slide, round?.phase === 'published' ? round.number + 1 : 1, quiz, 'ready');
    }
  }

  function save(quiz, owner) {
    if (quiz?.approved !== true || !Array.isArray(quiz.sourceIds)) throw new AppError(400, 'Chỉ lưu quiz đã duyệt vào ngân hàng.');
    const item = { ...quizDraft(quiz, quiz.sourceIds), approved: true };
    const document = JSON.stringify(item);
    const existing = one('SELECT id FROM quiz_library WHERE document = ? AND owner_id IS ?', document, owner);
    if (existing) return existing.id;
    if (one('SELECT count(*) AS total FROM quiz_library WHERE owner_id IS ?', owner).total >= 200) throw new AppError(409, 'Ngân hàng đã có tối đa 200 câu.');
    const id = randomUUID();
    run('INSERT INTO quiz_library(id, document, created, owner_id) VALUES (?, ?, ?, ?)', id, document, Date.now(), owner);
    return id;
  }

  function changePhase(code, slide, round, action, roundId) {
    if ((roundId !== undefined && roundId !== (round?.id ?? null)) || (round?.number > 1 && roundId === undefined)) {
      throw new AppError(409, 'Lượt quiz đã thay đổi.');
    }
    if (action === 'open' && round?.phase === 'ready') {
      if (!round.id) insert(code, slide, 1, round.quiz, 'open');
      else run("UPDATE quiz_rounds SET phase = 'open' WHERE id = ?", round.id);
    } else if (action === 'close' && round?.phase === 'open') {
      run("UPDATE quiz_rounds SET phase = 'closed' WHERE id = ?", round.id);
    } else if (action === 'publish' && round?.phase === 'closed') {
      run("UPDATE quiz_rounds SET phase = 'published' WHERE id = ?", round.id);
    } else {
      throw new AppError(409, 'Cần một quiz đã duyệt và thực hiện theo thứ tự mở, đóng, công bố.');
    }
  }

  function answer(round, cursor, student, data) {
    if (data.index !== cursor || round?.phase !== 'open' ||
        (data.roundId !== undefined && data.roundId !== round.id) || (round.number > 1 && data.roundId !== round.id)) {
      throw new AppError(409, 'Quiz này đã đóng, chưa mở hoặc đã đổi lượt.');
    }
    const { choice, serialized } = normalizeSubmission(round.quiz, data);
    if (!run('INSERT OR IGNORE INTO quiz_answers(round, student, choice, choices) VALUES (?, ?, ?, ?)',
      round.id, student.id, choice, serialized).changes) {
      throw new AppError(409, 'Bạn đã nộp đáp án cho lượt này.');
    }
  }

  function received(code, student, data) {
    if (typeof data.roundId !== 'string') return false;
    const row = one(`SELECT a.choice, a.choices, r.document FROM quiz_answers a JOIN quiz_rounds r ON r.id = a.round
      WHERE r.room = ? AND a.round = ? AND a.student = ?`, code, data.roundId, student.id);
    if (!row) return false;
    const quiz = JSON.parse(row.document);
    const previous = decodeChoices(row);
    const supplied = quiz.multiple && Array.isArray(data.choices)
      ? [...new Set(data.choices)].sort((a, b) => a - b)
      : [data.choice];
    if (!sameSelection(previous, supplied)) throw new AppError(409, 'Bạn đã nộp một đáp án khác cho lượt này.');
    return true;
  }

  return { current, history, select, save, changePhase, answer, received, decodeChoices,
    library: (owner) => all('SELECT id, document FROM quiz_library WHERE owner_id IS ? ORDER BY created DESC', owner)
      .map(({ id, document }) => ({ id, question: JSON.parse(document).question })) };
}
