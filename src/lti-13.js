import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, randomUUID, sign as cryptoSign } from 'node:crypto';
import { AppError, fields } from './decks.js';
import { verifyJwtWithJwks } from './sso-oidc.js';

const CLAIM_MSG_TYPE = 'https://purl.imsglobal.org/spec/lti/claim/message_type';
const CLAIM_VERSION = 'https://purl.imsglobal.org/spec/lti/claim/version';
const CLAIM_ROLES = 'https://purl.imsglobal.org/spec/lti/claim/roles';
const CLAIM_CONTEXT = 'https://purl.imsglobal.org/spec/lti/claim/context';
const CLAIM_AGS = 'https://purl.imsglobal.org/spec/lti-ags/claim/endpoint';

function signRs256Jwt(privateKeyPem, kid, payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const input = Buffer.from(header + '.' + body);
  const sig = cryptoSign('RSA-SHA256', input, createPrivateKey(privateKeyPem)).toString('base64url');
  return header + '.' + body + '.' + sig;
}

export function createLti13({ db, one, all, run, fetcher = fetch }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS lti_platforms (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      issuer TEXT NOT NULL,
      client_id TEXT NOT NULL,
      auth_endpoint TEXT NOT NULL,
      token_endpoint TEXT NOT NULL DEFAULT '',
      jwks_uri TEXT NOT NULL,
      deployment_id TEXT NOT NULL DEFAULT '',
      created INTEGER NOT NULL,
      UNIQUE (issuer, client_id)
    );
    CREATE TABLE IF NOT EXISTS lti_links (
      course_id TEXT PRIMARY KEY REFERENCES courses(id) ON DELETE CASCADE,
      platform_id TEXT NOT NULL REFERENCES lti_platforms(id) ON DELETE CASCADE,
      context_id TEXT NOT NULL,
      lineitem_url TEXT NOT NULL DEFAULT '',
      updated INTEGER NOT NULL
    );
  `);

  function ensureToolKeys() {
    const existing = one("SELECT value FROM settings WHERE key = 'lti-tool-keypair'");
    if (existing) return JSON.parse(existing.value);
    const { privateKey, publicKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    });
    const kid = 'nmpm-lti-' + randomBytes(6).toString('hex');
    const pair = { kid, privateKey, publicKey };
    run("INSERT OR REPLACE INTO settings VALUES ('lti-tool-keypair', ?)", JSON.stringify(pair));
    return pair;
  }

  const pendingLogins = new Map();
  const jwksCache = new Map();

  function toolJwks() {
    const { kid, publicKey } = ensureToolKeys();
    const jwk = createPublicKey(publicKey).export({ format: 'jwk' });
    return { keys: [{ ...jwk, kid, alg: 'RS256', use: 'sig' }] };
  }

  function listPlatforms() {
    return all('SELECT id, name, issuer, client_id AS clientId, auth_endpoint AS authEndpoint, token_endpoint AS tokenEndpoint, jwks_uri AS jwksUri, deployment_id AS deploymentId, created FROM lti_platforms ORDER BY created DESC');
  }

  function validateHttpUrl(value, label, { optional = false } = {}) {
    if (optional && (!value || !String(value).trim())) return '';
    const clean = fields(value, 500, label);
    let url;
    try { url = new URL(clean); } catch { throw new AppError(400, label + ' phải là URL hợp lệ.'); }
    if (!['http:', 'https:'].includes(url.protocol)) throw new AppError(400, label + ' phải dùng HTTP hoặc HTTPS.');
    return url.href;
  }

  function savePlatform(data) {
    const name = fields(data.name, 100, 'tên hệ thống LMS');
    const issuer = validateHttpUrl(data.issuer, 'Issuer URL').replace(/\/+$/, '');
    const clientId = fields(data.clientId, 160, 'Client ID');
    const authEndpoint = validateHttpUrl(data.authEndpoint, 'Authorization Endpoint');
    const tokenEndpoint = validateHttpUrl(data.tokenEndpoint ?? '', 'Token Endpoint', { optional: true });
    const jwksUri = validateHttpUrl(data.jwksUri, 'JWKS URI');
    const deploymentId = fields(data.deploymentId ?? '', 120, 'Deployment ID', { optional: true });
    const id = randomUUID();
    try {
      run(`INSERT INTO lti_platforms(id, name, issuer, client_id, auth_endpoint, token_endpoint, jwks_uri, deployment_id, created)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, name, issuer, clientId, authEndpoint, tokenEndpoint, jwksUri, deploymentId, Date.now());
    } catch {
      throw new AppError(409, 'Nền tảng LMS với Issuer và Client ID này đã tồn tại.');
    }
    return one('SELECT id, name, issuer, client_id AS clientId, auth_endpoint AS authEndpoint, token_endpoint AS tokenEndpoint, jwks_uri AS jwksUri, deployment_id AS deploymentId, created FROM lti_platforms WHERE id = ?', id);
  }

  function deletePlatform(id) {
    if (!run('DELETE FROM lti_platforms WHERE id = ?', id).changes) {
      throw new AppError(404, 'Không tìm thấy cấu hình LMS.');
    }
  }

  function loginInitiation({ iss, login_hint, target_link_uri, lti_message_hint, client_id }, launchUri) {
    const cleanIss = typeof iss === 'string' ? iss.trim().replace(/\/+$/, '') : '';
    const platform = client_id
      ? one('SELECT * FROM lti_platforms WHERE issuer = ? AND client_id = ?', cleanIss, client_id)
      : one('SELECT * FROM lti_platforms WHERE issuer = ? ORDER BY created DESC LIMIT 1', cleanIss);
    if (!platform) throw new AppError(404, 'Hệ thống LMS chưa được đăng ký trên NMPM.');
    if (typeof login_hint !== 'string' || !login_hint) throw new AppError(400, 'Thiếu login_hint từ LMS.');

    const now = Date.now();
    for (const [key, entry] of pendingLogins) if (entry.expires < now) pendingLogins.delete(key);
    const state = randomBytes(24).toString('base64url');
    const nonce = randomBytes(24).toString('base64url');
    pendingLogins.set(state, { platformId: platform.id, nonce, expires: now + 10 * 60_000 });

    const redirect = new URL(platform.auth_endpoint);
    redirect.searchParams.set('scope', 'openid');
    redirect.searchParams.set('response_type', 'id_token');
    redirect.searchParams.set('response_mode', 'form_post');
    redirect.searchParams.set('prompt', 'none');
    redirect.searchParams.set('client_id', platform.client_id);
    redirect.searchParams.set('redirect_uri', target_link_uri || launchUri);
    redirect.searchParams.set('login_hint', login_hint);
    if (lti_message_hint) redirect.searchParams.set('lti_message_hint', lti_message_hint);
    redirect.searchParams.set('state', state);
    redirect.searchParams.set('nonce', nonce);
    return { redirectUrl: redirect.href, state };
  }

  async function verifyLaunch({ id_token, state }) {
    const saved = typeof state === 'string' ? pendingLogins.get(state) : null;
    if (saved) pendingLogins.delete(state);
    if (!saved || saved.expires < Date.now()) throw new AppError(400, 'Phiên khởi chạy LTI đã hết hạn.');
    const platform = one('SELECT * FROM lti_platforms WHERE id = ?', saved.platformId);
    if (!platform) throw new AppError(404, 'Không tìm thấy cấu hình LMS.');

    const payload = await verifyJwtWithJwks(id_token, platform.jwks_uri, {
      expectedIssuer: platform.issuer,
      expectedAudience: platform.client_id,
      expectedNonce: saved.nonce,
      fetcher,
      jwksCache
    });
    if (payload[CLAIM_VERSION] !== '1.3.0' || payload[CLAIM_MSG_TYPE] !== 'LtiResourceLinkRequest') {
      throw new AppError(400, 'Thông điệp LTI 1.3 không được hỗ trợ.');
    }
    const roles = Array.isArray(payload[CLAIM_ROLES]) ? payload[CLAIM_ROLES] : [];
    const isInstructor = roles.some(r => /Instructor|Administrator|ContentDeveloper|TeachingAssistant/i.test(String(r)));
    const context = payload[CLAIM_CONTEXT] ?? {};
    const ags = payload[CLAIM_AGS] ?? {};
    return {
      platform,
      isInstructor,
      subject: String(payload.sub),
      email: typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '',
      name: (typeof payload.name === 'string' && payload.name.trim()) || 'Người dùng LMS',
      contextId: String(context.id ?? ''),
      courseCode: String(context.label ?? context.id ?? 'LMS').slice(0, 32),
      courseName: String(context.title ?? context.label ?? 'Lớp học LMS').slice(0, 120),
      lineitemUrl: typeof ags.lineitem === 'string' ? ags.lineitem : ''
    };
  }

  function linkCourse({ courseId, platformId, contextId, lineitemUrl }) {
    run(`INSERT OR REPLACE INTO lti_links(course_id, platform_id, context_id, lineitem_url, updated)
      VALUES (?, ?, ?, ?, ?)`, courseId, platformId, contextId, lineitemUrl || '', Date.now());
  }

  function getCourseLink(courseId) {
    return one(`SELECT l.course_id AS courseId, l.platform_id AS platformId, l.context_id AS contextId, l.lineitem_url AS lineitemUrl,
      p.name AS platformName, p.issuer, p.client_id AS clientId, p.token_endpoint AS tokenEndpoint
      FROM lti_links l JOIN lti_platforms p ON p.id = l.platform_id WHERE l.course_id = ?`, courseId);
  }

  async function syncGrades(courseId, scores) {
    const link = getCourseLink(courseId);
    if (!link) throw new AppError(404, 'Lớp học phần này chưa liên kết với Moodle/Canvas qua LTI 1.3.');
    if (!link.lineitemUrl || !link.tokenEndpoint) {
      throw new AppError(409, 'Liên kết LTI 1.3 chưa có URL sổ điểm (AGS lineitem) hoặc Token Endpoint.');
    }
    const { kid, privateKey } = ensureToolKeys();
    const now = Math.floor(Date.now() / 1000);
    const assertion = signRs256Jwt(privateKey, kid, {
      iss: link.clientId,
      sub: link.clientId,
      aud: link.tokenEndpoint,
      iat: now,
      exp: now + 300,
      jti: randomUUID()
    });
    const tokenRes = await fetcher(link.tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
        client_assertion: assertion,
        scope: 'https://purl.imsglobal.org/spec/lti-ags/scope/score'
      }).toString(),
      signal: AbortSignal.timeout(15_000)
    });
    if (!tokenRes.ok) throw new AppError(502, 'LMS từ chối cấp quyền đồng bộ điểm LTI AGS.');
    const { access_token: accessToken } = await tokenRes.json();
    if (!accessToken) throw new AppError(502, 'Không nhận được access_token từ LMS.');

    const endpoint = link.lineitemUrl.replace(/\/+$/, '') + '/scores';
    let synced = 0;
    const timestamp = new Date().toISOString();
    for (const item of scores) {
      const res = await fetcher(endpoint, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + accessToken,
          'Content-Type': 'application/vnd.ims.lis.v1.score+json'
        },
        body: JSON.stringify({
          userId: item.userId,
          scoreGiven: item.score,
          scoreMaximum: 100,
          comment: item.comment ?? 'Đồng bộ chuyên cần từ Lớp Học Live',
          timestamp,
          activityProgress: 'Completed',
          gradingProgress: 'FullyGraded'
        }),
        signal: AbortSignal.timeout(15_000)
      });
      if (!res.ok) throw new AppError(502, 'Đồng bộ điểm về LMS gặp lỗi (HTTP ' + res.status + ').');
      synced++;
    }
    return { synced, platform: link.platformName };
  }

  return { toolJwks, listPlatforms, savePlatform, deletePlatform, loginInitiation, verifyLaunch, linkCourse, getCourseLink, syncGrades };
}
