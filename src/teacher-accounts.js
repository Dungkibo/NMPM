import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { AppError } from './decks.js';

const derive = promisify(scrypt);
const hashing = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const dummySalt = randomBytes(16);
const dummyHash = Buffer.alloc(32);
const normalize = (value) => typeof value === 'string' ? value.normalize('NFKC').trim().replace(/\s+/gu, ' ') : '';
const forLogin = (name) => name.toLocaleLowerCase('vi');

export function createTeacherAccounts({ db, one, all, run, seedDeck }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS teachers (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, login TEXT NOT NULL UNIQUE,
      salt BLOB NOT NULL, password_hash BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS teacher_sessions (
      id TEXT PRIMARY KEY, teacher_id TEXT REFERENCES teachers(id), expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS teacher_sessions_expires ON teacher_sessions(expires);
  `);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const table of ['decks', 'rooms', 'quiz_library', 'slide_media']) {
      if (!all('PRAGMA table_info(' + table + ')').some(({ name }) => name === 'owner_id')) {
        db.exec('ALTER TABLE ' + table + ' ADD COLUMN owner_id TEXT REFERENCES teachers(id)');
      }
      db.exec('CREATE INDEX IF NOT EXISTS ' + table + '_owner ON ' + table + '(owner_id)');
    }
    if (!all('PRAGMA table_info(teachers)').some(({ name }) => name === 'disabled')) {
      db.exec('ALTER TABLE teachers ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0');
    }
    if (!all('PRAGMA table_info(teachers)').some(({ name }) => name === 'sso_sub')) {
      db.exec('ALTER TABLE teachers ADD COLUMN sso_sub TEXT');
    }
    if (!all('PRAGMA table_info(teachers)').some(({ name }) => name === 'email')) {
      db.exec("ALTER TABLE teachers ADD COLUMN email TEXT NOT NULL DEFAULT ''");
    }
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS teachers_sso_sub ON teachers(sso_sub) WHERE sso_sub IS NOT NULL');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  const hasTeachers = () => Boolean(one('SELECT 1 FROM teachers LIMIT 1'));

  function sameSecret(left, right) {
    const a = Buffer.from(left);
    const b = Buffer.from(right);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  function checkRegistrationLocation(onHostComputer, { allowLanRegister = false, inviteCode = '', suppliedInvite = '' }, first) {
    if (onHostComputer) return;
    if (first) throw new AppError(403, 'Tạo tài khoản đầu tiên trên máy đang chạy NMPM.');
    if (inviteCode) {
      if (typeof suppliedInvite !== 'string' || !sameSecret(suppliedInvite.trim(), inviteCode)) {
        throw new AppError(403, 'Mã mời giảng viên chưa đúng.');
      }
      return;
    }
    if (!allowLanRegister) throw new AppError(403, 'Tạo tài khoản trên máy đang chạy NMPM.');
  }

  async function register(input, onHostComputer, { allowLanRegister = false, inviteCode = '', tenantId = 'default' } = {}) {
    const name = normalize(input.name);
    if (name.length < 2 || name.length > 50 || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._-]*$/u.test(name)) {
      throw new AppError(400, 'Tên đăng nhập cần 2–50 ký tự, gồm chữ, số, dấu cách, dấu chấm, gạch ngang hoặc gạch dưới.');
    }
    if (typeof input.password !== 'string' || input.password.length < 8 || input.password.length > 128 || !input.password.trim()) {
      throw new AppError(400, 'Mật khẩu cần từ 8 đến 128 ký tự.');
    }
    const policy = { allowLanRegister, inviteCode: typeof inviteCode === 'string' ? inviteCode.trim() : '', suppliedInvite: input.inviteCode };
    checkRegistrationLocation(onHostComputer, policy, !hasTeachers());
    const salt = randomBytes(16);
    const hash = await derive(input.password, salt, 32, hashing);
    const id = randomUUID();
    db.exec('BEGIN IMMEDIATE');
    try {
      const first = !hasTeachers();
      checkRegistrationLocation(onHostComputer, policy, first);
      if (!run('INSERT OR IGNORE INTO teachers(id, name, login, salt, password_hash, tenant_id) VALUES (?, ?, ?, ?, ?, ?)',
        id, name, forLogin(name), salt, hash, tenantId || 'default').changes) {
        throw new AppError(409, 'Tên đăng nhập đã có người sử dụng.');
      }
      if (first) {
        for (const table of ['decks', 'rooms', 'quiz_library', 'slide_media']) {
          run('UPDATE ' + table + ' SET owner_id = ? WHERE owner_id IS NULL', id);
        }
        run("INSERT INTO settings(key, value) SELECT ?, value FROM settings WHERE key = 'ai-preferences'", 'ai-preferences:' + id);
        run('DELETE FROM teacher_sessions WHERE teacher_id IS NULL');
      } else seedDeck(id);
      db.exec('COMMIT');
      return { id, name };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  async function authenticate(input) {
    const name = normalize(input.name);
    if (!name || name.length > 50 || typeof input.password !== 'string' || input.password.length > 128) return null;
    const teacher = one('SELECT id, name, salt, password_hash, disabled FROM teachers WHERE login = ?', forLogin(name));
    const supplied = await derive(input.password, teacher?.salt ?? dummySalt, 32, hashing);
    if (!timingSafeEqual(supplied, teacher?.password_hash ?? dummyHash) || !teacher) return null;
    if (teacher.disabled) throw new AppError(403, 'Tài khoản giảng viên đã bị tạm khóa. Liên hệ quản trị trường.');
    return { id: teacher.id, name: teacher.name };
  }

  async function updateAccount(id, { disabled, password }) {
    const primaryId = one('SELECT id FROM teachers ORDER BY rowid ASC LIMIT 1')?.id;
    const target = one('SELECT id, name, disabled FROM teachers WHERE id = ?', id);
    if (!target) throw new AppError(404, 'Không tìm thấy tài khoản giảng viên.');
    if (disabled !== undefined) {
      if (id === primaryId && disabled) throw new AppError(409, 'Không thể khóa tài khoản quản trị chính.');
      run('UPDATE teachers SET disabled = ? WHERE id = ?', Number(Boolean(disabled)), id);
      if (disabled) run('DELETE FROM teacher_sessions WHERE teacher_id = ?', id);
    }
    if (password !== undefined) {
      if (typeof password !== 'string' || password.length < 8 || password.length > 128 || !password.trim()) {
        throw new AppError(400, 'Mật khẩu mới cần từ 8 đến 128 ký tự.');
      }
      const salt = randomBytes(16);
      const hash = await derive(password, salt, 32, hashing);
      run('UPDATE teachers SET salt = ?, password_hash = ? WHERE id = ?', salt, hash, id);
      run('DELETE FROM teacher_sessions WHERE teacher_id = ?', id);
    }
    return one('SELECT id, name, disabled FROM teachers WHERE id = ?', id);
  }

  async function findOrCreateExternal({ subject, issuer, email = '', name }) {
    const key = issuer + '|' + subject;
    const existing = one('SELECT id, name, disabled FROM teachers WHERE sso_sub = ?', key);
    if (existing) {
      if (existing.disabled) throw new AppError(403, 'Tài khoản giảng viên đã bị tạm khóa. Liên hệ quản trị trường.');
      return { id: existing.id, name: existing.name };
    }
    const baseName = normalize(name) || 'Giảng viên SSO';
    const salt = randomBytes(16);
    const hash = await derive(randomBytes(32).toString('hex'), salt, 32, hashing);
    const id = randomUUID();
    db.exec('BEGIN IMMEDIATE');
    try {
      const again = one('SELECT id, name, disabled FROM teachers WHERE sso_sub = ?', key);
      if (again) {
        db.exec('COMMIT');
        if (again.disabled) throw new AppError(403, 'Tài khoản giảng viên đã bị tạm khóa. Liên hệ quản trị trường.');
        return { id: again.id, name: again.name };
      }
      const first = !hasTeachers();
      let candidate = baseName.slice(0, 50);
      if (one('SELECT 1 FROM teachers WHERE login = ?', forLogin(candidate))) {
        candidate = (baseName.slice(0, 42) + ' ' + randomBytes(3).toString('hex')).trim();
      }
      run('INSERT INTO teachers(id, name, login, salt, password_hash, sso_sub, email) VALUES (?, ?, ?, ?, ?, ?, ?)',
        id, candidate, forLogin(candidate), salt, hash, key, email.trim().toLowerCase());
      if (first) {
        for (const table of ['decks', 'rooms', 'quiz_library', 'slide_media']) {
          run('UPDATE ' + table + ' SET owner_id = ? WHERE owner_id IS NULL', id);
        }
        run("INSERT INTO settings(key, value) SELECT ?, value FROM settings WHERE key = 'ai-preferences'", 'ai-preferences:' + id);
        run('DELETE FROM teacher_sessions WHERE teacher_id IS NULL');
      } else seedDeck(id);
      db.exec('COMMIT');
      return { id, name: candidate };
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function openSession(teacherId, lifetime) {
    const id = randomUUID();
    run('INSERT INTO teacher_sessions VALUES (?, ?, ?)', id, teacherId, Date.now() + lifetime);
    return id;
  }

  function session(id) {
    if (!id) return null;
    const row = one(`SELECT t.id, coalesce(t.name, 'Giảng viên') AS name,
      coalesce(t.rowid = (SELECT min(rowid) FROM teachers), 1) AS primary_account
      FROM teacher_sessions s LEFT JOIN teachers t ON s.teacher_id = t.id
      WHERE s.id = ? AND s.expires > ? AND coalesce(t.disabled, 0) = 0
        AND (s.teacher_id IS NOT NULL OR NOT EXISTS (SELECT 1 FROM teachers))`, id, Date.now());
    return row ? { id: row.id, name: row.name, primary: Boolean(row.primary_account), sessionId: id } : null;
  }

  return { hasTeachers, register, authenticate, findOrCreateExternal, updateAccount, openSession, session,
    closeSession: (id) => run('DELETE FROM teacher_sessions WHERE id = ?', id),
    expireSessions: () => run('DELETE FROM teacher_sessions WHERE expires <= ?', Date.now())
  };
}
