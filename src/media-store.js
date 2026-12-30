import { createHash, createHmac } from 'node:crypto';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppError } from './decks.js';

const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();

function assertUuid(id) {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) {
    throw new AppError(400, 'Mã ảnh không hợp lệ.');
  }
}

export function createDiskMediaStore(mediaDir) {
  if (mediaDir) mkdirSync(mediaDir, { recursive: true });
  const filePath = (id) => {
    assertUuid(id);
    return join(mediaDir, id);
  };
  return {
    mode: mediaDir ? 'disk' : 'sqlite',
    external: Boolean(mediaDir),
    async put(id, data) {
      if (!mediaDir) return false;
      writeFileSync(filePath(id), data);
      return true;
    },
    putSync(id, data) {
      if (!mediaDir) return false;
      writeFileSync(filePath(id), data);
      return true;
    },
    async get(id, blob) {
      if (blob?.length) return blob;
      if (!mediaDir) return blob;
      try { return readFileSync(filePath(id)); } catch { return null; }
    },
    getSync(id, blob) {
      if (blob?.length) return blob;
      if (!mediaDir) return blob;
      try { return readFileSync(filePath(id)); } catch { return null; }
    },
    async remove(id) {
      if (!mediaDir) return;
      try { unlinkSync(filePath(id)); } catch (error) { if (error.code !== 'ENOENT') console.warn('media:', error.message); }
    },
    removeSync(id) {
      if (!mediaDir) return;
      try { unlinkSync(filePath(id)); } catch (error) { if (error.code !== 'ENOENT') console.warn('media:', error.message); }
    }
  };
}

export function createS3MediaStore({
  endpoint,
  bucket,
  region = 'auto',
  accessKeyId,
  secretAccessKey,
  prefix = 'media/',
  fetcher = fetch
}) {
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error('S3 media store requires S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY.');
  }
  const baseUrl = new URL(endpoint);
  if (!['http:', 'https:'].includes(baseUrl.protocol)) throw new Error('S3_ENDPOINT must use HTTP or HTTPS.');
  const cleanPrefix = prefix.replace(/^\/+/, '');

  function objectUrl(id) {
    assertUuid(id);
    const url = new URL(baseUrl.href);
    const basePath = url.pathname.replace(/\/+$/, '');
    url.pathname = `${basePath}/${encodeURIComponent(bucket)}/${cleanPrefix}${id}`;
    return url;
  }

  function signHeaders(method, url, payload, contentType) {
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = sha256Hex(payload ?? Buffer.alloc(0));
    const headers = {
      host: url.host,
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      ...(contentType ? { 'content-type': contentType } : {})
    };
    const sortedKeys = Object.keys(headers).sort();
    const canonicalHeaders = sortedKeys.map(k => `${k}:${headers[k]}\n`).join('');
    const signedHeaders = sortedKeys.join(';');
    const canonicalRequest = [method, url.pathname, url.searchParams.toString(), canonicalHeaders, signedHeaders, payloadHash].join('\n');
    const scope = `${dateStamp}/${region}/s3/aws4_request`;
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n');
    const kDate = hmac('AWS4' + secretAccessKey, dateStamp);
    const kRegion = hmac(kDate, region);
    const kService = hmac(kRegion, 's3');
    const kSigning = hmac(kService, 'aws4_request');
    const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');
    return {
      ...headers,
      Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
    };
  }

  return {
    mode: 's3',
    external: true,
    async put(id, data, mime = 'application/octet-stream') {
      const url = objectUrl(id);
      const headers = signHeaders('PUT', url, data, mime);
      const response = await fetcher(url.href, { method: 'PUT', headers, body: data, signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new AppError(502, 'Không thể lưu ảnh lên Object Storage (S3/MinIO).');
      return true;
    },
    async get(id, blob) {
      if (blob?.length) return blob;
      const url = objectUrl(id);
      const headers = signHeaders('GET', url, Buffer.alloc(0));
      const response = await fetcher(url.href, { method: 'GET', headers, signal: AbortSignal.timeout(20_000) });
      if (response.status === 404) return null;
      if (!response.ok) throw new AppError(502, 'Không thể tải ảnh từ Object Storage (S3/MinIO).');
      return Buffer.from(await response.arrayBuffer());
    },
    async remove(id) {
      const url = objectUrl(id);
      const headers = signHeaders('DELETE', url, Buffer.alloc(0));
      await fetcher(url.href, { method: 'DELETE', headers, signal: AbortSignal.timeout(10_000) }).catch(() => {});
    }
  };
}
