import { AppError, maxPptxFileBytes, pptxMime, quizDraft, slideMediaLimit, validateDeck } from './decks.js';
import { mediaType } from './authoring.js';

export const backupLimit = 32 * 1024 * 1024;
const format = 'nmpm-backup';
const tables = ['tenants', 'teachers', 'courses', 'decks', 'rooms', 'students', 'rounds', 'answers', 'questions', 'reactions',
  'quiz_library', 'quiz_rounds', 'quiz_answers', 'question_votes', 'waiting_students', 'hands',
  'annotations', 'group_activities', 'group_members', 'group_answers', 'exit_tickets', 'exit_answers',
  'attendance_records', 'live_polls', 'live_poll_responses', 'lti_platforms', 'lti_links', 'ai_usage',
  'billing_orders', 'audit_logs', 'slide_media'];
const optionalTables = new Set(['tenants', 'courses', 'attendance_records', 'live_polls', 'live_poll_responses',
  'lti_platforms', 'lti_links', 'ai_usage', 'billing_orders', 'audit_logs']);
const columnDefaults = {
  'teachers:disabled': 0,
  'teachers:sso_sub': null,
  'teachers:email': '',
  'teachers:ai_monthly_limit': null,
  'teachers:tenant_id': 'default',
  'decks:course_id': null,
  'rooms:course_id': null,
  'rooms:attendance_open': 0,
  'rooms:attendance_secret': '',
  'rooms:attendance_interval': 20,
  'quiz_answers:choices': '',
  'slide_media:created': 0,
  'slide_media:size': 0
};

function validateDocument(table, row) {
  if (table === 'decks' || table === 'rooms') {
    const deck = validateDeck(JSON.parse(row.document));
    if (table === 'rooms' && (!Number.isSafeInteger(row.cursor) || !Number.isSafeInteger(row.revealed) ||
      row.cursor < 0 || row.cursor > row.revealed || row.revealed >= deck.slides.length)) throw new Error('Invalid room cursor');
  } else if (table === 'quiz_library' || table === 'quiz_rounds') {
    const quiz = JSON.parse(row.document);
    if (!quiz || typeof quiz !== 'object' || Array.isArray(quiz)) throw new Error('Invalid quiz');
    quizDraft(quiz, [], { requireSources: false });
  } else if (table === 'annotations') {
    const stroke = JSON.parse(row.document);
    if (!['pen', 'highlight'].includes(stroke?.tool) || !Array.isArray(stroke.points) ||
      stroke.points.length < 2 || stroke.points.length > 120 || stroke.points.some(point =>
        !Array.isArray(point) || point.length !== 2 || point.some(value => !Number.isInteger(value) || value < 0 || value > 1000))) {
      throw new Error('Invalid annotation');
    }
  }
}

export function classroomBackup({ db, one, all, run, accounts, mediaQuota = slideMediaLimit, readMediaBytes, writeMediaFile, removeMediaFile }) {
  const available = () => !accounts.hasTeachers() &&
    !one('SELECT 1 FROM rooms LIMIT 1') && !one('SELECT 1 FROM quiz_library LIMIT 1') && !one('SELECT 1 FROM slide_media LIMIT 1') &&
    !one("SELECT 1 FROM decks WHERE id != 'ticketbox' OR revision != 1 LIMIT 1");
  const schema = new Map(tables.map(table => [table, all('PRAGMA table_info(' + table + ')')]));
  const preferences = () => all("SELECT key, value FROM settings WHERE key LIKE 'ai-preferences:%'");

  function create() {
    const data = {};
    for (const table of tables) {
      data[table] = all('SELECT * FROM ' + table + ' ORDER BY rowid').map(row => {
        if (table === 'slide_media' && readMediaBytes) {
          const bytes = readMediaBytes(row.id, row.data);
          if (!bytes) throw new AppError(500, 'Thiếu tệp ảnh khi tạo bản sao lưu.');
          row = { ...row, data: bytes, size: bytes.length };
        }
        return Object.fromEntries(Object.entries(row)
          .map(([column, value]) => [column, value instanceof Uint8Array ? Buffer.from(value).toString('base64') : value]));
      });
    }
    const result = JSON.stringify({ format, version: 1, created: new Date().toISOString(), data, preferences: preferences() });
    if (Buffer.byteLength(result) > backupLimit) throw new AppError(409, 'Dữ liệu vượt giới hạn 32 MiB của bản sao lưu JSON. Với máy chủ nhiều giáo viên, hãy sao lưu trực tiếp thư mục data/.');
    return result;
  }

  function restore(snapshot) {
    if (!available()) throw new AppError(409, 'Khôi phục trong một bản NMPM mới giải nén để bảo toàn dữ liệu hiện tại.');
    if (snapshot?.format !== format || snapshot.version !== 1 || !snapshot.data) {
      throw new AppError(400, 'Tệp không phải bản sao lưu NMPM được hỗ trợ.');
    }
    const writtenFiles = [];
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!available()) throw new AppError(409, 'NMPM đã có dữ liệu.');
      db.exec('DELETE FROM teacher_sessions; DELETE FROM decks; DELETE FROM audit_logs; DELETE FROM billing_orders;');
      if (Array.isArray(snapshot.data.tenants) && snapshot.data.tenants.length) {
        db.exec('DELETE FROM tenants;');
      }
      const restoredByOwner = new Map();
      for (const [table, columns] of schema) {
        const rows = snapshot.data[table];
        if (rows === undefined && optionalTables.has(table)) continue;
        if (!Array.isArray(rows) || (table === 'teachers' && !rows.length)) throw new Error('Missing table');
        const names = columns.map(column => column.name);
        const insert = db.prepare('INSERT INTO ' + table + '(' + names.join(', ') + ') VALUES (' + names.map(() => '?').join(',') + ')');
        for (const row of rows) {
          const values = columns.map(({ name, type }) => {
            const defaultKey = table + ':' + name;
            const value = !Object.hasOwn(row, name) && Object.hasOwn(columnDefaults, defaultKey) ? columnDefaults[defaultKey] : row[name];
            if (value === null) return null;
            if (type === 'INTEGER' && Number.isSafeInteger(value)) return value;
            if (type === 'TEXT' && typeof value === 'string') return value;
            if (type === 'BLOB' && typeof value === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(value)) return Buffer.from(value, 'base64');
            throw new Error('Invalid column');
          });
          validateDocument(table, row);
          if (table === 'teachers' && (values[names.indexOf('salt')]?.length !== 16 ||
            values[names.indexOf('password_hash')]?.length !== 32)) throw new Error('Invalid teacher');
          if (table === 'slide_media') {
            if (typeof row.id !== 'string' || !/^[0-9a-f-]{36}$/.test(row.id)) throw new Error('Invalid image');
            const dataIndex = names.indexOf('data');
            const sizeIndex = names.indexOf('size');
            const ownerKey = row.owner_id ?? '__null__';
            const image = values[dataIndex];
            const source = row.mime === pptxMime;
            const sizeLimit = source ? maxPptxFileBytes : 5_000_000;
            const valid = source ? image?.subarray(0, 4).equals(Buffer.from('504b0304', 'hex')) : image && mediaType(image) === row.mime;
            const nextBytes = (restoredByOwner.get(ownerKey) ?? 0) + (image?.length ?? 0);
            restoredByOwner.set(ownerKey, nextBytes);
            if (!valid || image.length > sizeLimit || nextBytes > mediaQuota) throw new Error('Invalid media');
            if (sizeIndex !== -1) values[sizeIndex] = image.length;
            if (writeMediaFile && writeMediaFile(row.id, image)) {
              writtenFiles.push(row.id);
              values[dataIndex] = Buffer.alloc(0);
            }
          }
          insert.run(...values);
        }
      }
      if (one(`SELECT 1 FROM decks AS deck
        WHERE json_extract(deck.document, '$.pptxSource.id') IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM slide_media AS media
          WHERE media.id = json_extract(deck.document, '$.pptxSource.id') AND media.owner_id IS deck.owner_id AND media.mime = ?)`, pptxMime)) {
        throw new Error('Missing original PowerPoint');
      }
      for (const { key, value } of snapshot.preferences ?? []) {
        const id = typeof key === 'string' && key.match(/^ai-preferences:([0-9a-f-]{36})$/i)?.[1];
        if (id && typeof value === 'string' && one('SELECT 1 FROM teachers WHERE id = ?', id)) {
          const { provider, model } = JSON.parse(value);
          if (['server', 'portable', 'ollama', 'ollama-cloud', 'openai', 'openrouter'].includes(provider) && typeof model === 'string') {
            run('INSERT OR REPLACE INTO settings VALUES (?, ?)', key, JSON.stringify({ provider, model }));
          }
        }
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      for (const id of writtenFiles) removeMediaFile?.(id);
      if (error instanceof AppError && error.status === 409) throw error;
      throw new AppError(400, 'Không thể khôi phục. Kiểm tra tệp sao lưu còn nguyên vẹn.');
    }
  }

  return { available, create, restore };
}
