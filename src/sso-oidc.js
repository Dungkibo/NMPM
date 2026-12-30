import { createHash, createPublicKey, randomBytes, verify as cryptoVerify } from 'node:crypto';
import { AppError } from './decks.js';

const algMap = {
  RS256: 'RSA-SHA256',
  RS384: 'RSA-SHA384',
  RS512: 'RSA-SHA512',
  ES256: 'SHA256',
  ES384: 'SHA384',
  ES512: 'SHA512'
};

export function decodeJwtParts(token) {
  if (typeof token !== 'string') throw new AppError(401, 'Mã xác thực JWT không hợp lệ.');
  const parts = token.split('.');
  if (parts.length !== 3) throw new AppError(401, 'Mã xác thực JWT sai cấu trúc.');
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    const signature = Buffer.from(parts[2], 'base64url');
    return { header, payload, signature, signingInput: Buffer.from(parts[0] + '.' + parts[1]) };
  } catch {
    throw new AppError(401, 'Không giải mã được mã xác thực JWT.');
  }
}

export async function verifyJwtWithJwks(token, jwksUri, { expectedIssuer, expectedAudience, expectedNonce, fetcher = fetch, jwksCache } = {}) {
  const { header, payload, signature, signingInput } = decodeJwtParts(token);
  const nodeAlg = algMap[header.alg];
  if (!nodeAlg) throw new AppError(401, 'Thuật toán ký JWT không được hỗ trợ.');

  async function fetchKeys(force = false) {
    const cached = jwksCache?.get(jwksUri);
    if (!force && cached && cached.expires > Date.now()) return cached.keys;
    const res = await fetcher(jwksUri, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new AppError(502, 'Không tải được khóa công khai JWKS từ nhà cung cấp đăng nhập.');
    const body = await res.json();
    const keys = Array.isArray(body?.keys) ? body.keys : [];
    jwksCache?.set(jwksUri, { keys, expires: Date.now() + 10 * 60_000 });
    return keys;
  }

  let keys = await fetchKeys(false);
  let jwk = keys.find(k => (!header.kid || k.kid === header.kid) && (!k.use || k.use === 'sig'));
  if (!jwk) {
    keys = await fetchKeys(true);
    jwk = keys.find(k => (!header.kid || k.kid === header.kid) && (!k.use || k.use === 'sig'));
  }
  if (!jwk) throw new AppError(401, 'Không tìm thấy khóa công khai phù hợp để xác thực JWT.');

  const key = createPublicKey({ key: jwk, format: 'jwk' });
  const verifyOptions = header.alg.startsWith('ES') ? { key, dsaEncoding: 'ieee-p1363' } : key;
  const ok = cryptoVerify(nodeAlg, signingInput, verifyOptions, signature);
  if (!ok) throw new AppError(401, 'Chữ ký JWT không hợp lệ.');

  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp < now - 60) throw new AppError(401, 'Phiên xác thực đã hết hạn.');
  if (typeof payload.nbf === 'number' && payload.nbf > now + 60) throw new AppError(401, 'Mã xác thực chưa có hiệu lực.');
  if (expectedIssuer && payload.iss !== expectedIssuer) throw new AppError(401, 'Nguồn phát hành (issuer) không khớp.');
  if (expectedAudience) {
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!aud.includes(expectedAudience)) throw new AppError(401, 'Đối tượng ứng dụng (audience) không khớp.');
  }
  if (expectedNonce && payload.nonce !== expectedNonce) throw new AppError(401, 'Nonce xác thực không khớp.');
  return payload;
}

export function createOidcSso({
  issuer = '',
  clientId = '',
  clientSecret = '',
  providerName = 'Tài khoản trường (SSO)',
  allowedDomains = [],
  authorizationEndpoint = '',
  tokenEndpoint = '',
  jwksUri = '',
  fetcher = fetch
} = {}) {
  const cleanIssuer = issuer.trim().replace(/\/+$/, '');
  const domains = allowedDomains.map(d => d.trim().toLowerCase()).filter(Boolean);
  const enabled = Boolean(cleanIssuer && clientId && clientSecret);
  const pending = new Map();
  const jwksCache = new Map();
  let discovered = null;

  async function discover() {
    if (authorizationEndpoint && tokenEndpoint && jwksUri) {
      return { issuer: cleanIssuer, authorization_endpoint: authorizationEndpoint, token_endpoint: tokenEndpoint, jwks_uri: jwksUri };
    }
    if (discovered && discovered.expires > Date.now()) return discovered.data;
    const res = await fetcher(cleanIssuer + '/.well-known/openid-configuration', {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10_000)
    });
    if (!res.ok) throw new AppError(502, 'Không tải được cấu hình OpenID Connect từ nhà cung cấp SSO.');
    const data = await res.json();
    if (!data?.authorization_endpoint || !data?.token_endpoint || !data?.jwks_uri) {
      throw new AppError(502, 'Cấu hình OpenID Connect thiếu thông tin endpoint.');
    }
    discovered = { data, expires: Date.now() + 30 * 60_000 };
    return data;
  }

  function prunePending() {
    const now = Date.now();
    for (const [key, entry] of pending) if (entry.expires < now) pending.delete(key);
  }

  async function startLogin(redirectUri) {
    if (!enabled) throw new AppError(503, 'Đăng nhập SSO chưa được cấu hình trên máy chủ.');
    prunePending();
    if (pending.size > 1000) pending.clear();
    const meta = await discover();
    const state = randomBytes(24).toString('base64url');
    const nonce = randomBytes(24).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    pending.set(state, { nonce, verifier, redirectUri, expires: Date.now() + 10 * 60_000 });
    const url = new URL(meta.authorization_endpoint);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('scope', 'openid email profile');
    url.searchParams.set('state', state);
    url.searchParams.set('nonce', nonce);
    url.searchParams.set('code_challenge', challenge);
    url.searchParams.set('code_challenge_method', 'S256');
    return { url: url.href, state };
  }

  async function handleCallback({ code, state }) {
    if (!enabled) throw new AppError(503, 'Đăng nhập SSO chưa được cấu hình trên máy chủ.');
    const saved = typeof state === 'string' ? pending.get(state) : null;
    if (saved) pending.delete(state);
    if (!saved || saved.expires < Date.now() || typeof code !== 'string' || !code) {
      throw new AppError(400, 'Phiên đăng nhập SSO đã hết hạn hoặc không hợp lệ. Hãy thử lại.');
    }
    const meta = await discover();
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: saved.redirectUri,
      client_id: clientId,
      client_secret: clientSecret,
      code_verifier: saved.verifier
    });
    const tokenRes = await fetcher(meta.token_endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: body.toString(),
      signal: AbortSignal.timeout(15_000)
    });
    if (!tokenRes.ok) throw new AppError(502, 'Nhà cung cấp SSO từ chối mã đăng nhập.');
    const tokens = await tokenRes.json();
    const payload = await verifyJwtWithJwks(tokens.id_token, meta.jwks_uri, {
      expectedIssuer: meta.issuer || cleanIssuer,
      expectedAudience: clientId,
      expectedNonce: saved.nonce,
      fetcher,
      jwksCache
    });
    const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
    if (!email || payload.email_verified === false) {
      throw new AppError(403, 'Tài khoản SSO chưa có email đã xác minh.');
    }
    if (domains.length) {
      const domain = email.split('@')[1] ?? '';
      if (!domains.includes(domain)) {
        throw new AppError(403, 'Chỉ cho phép đăng nhập bằng email thuộc tên miền của trường (' + domains.join(', ') + ').');
      }
    }
    const rawName = (typeof payload.name === 'string' && payload.name.trim()) || email.split('@')[0];
    const safeName = rawName.replace(/[^\p{L}\p{M}\p{N} ._-]/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, 50) || 'Giảng viên SSO';
    return {
      subject: String(payload.sub),
      issuer: payload.iss,
      email,
      name: safeName.length >= 2 ? safeName : 'GV ' + safeName
    };
  }

  return {
    enabled,
    providerName,
    allowedDomains: domains,
    startLogin,
    handleCallback
  };
}
