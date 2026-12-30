import { randomUUID } from 'node:crypto';
import { createConnection } from 'node:net';
import { connect as createTlsConnection } from 'node:tls';

function encodeResp(args) {
  const parts = [`*${args.length}\r\n`];
  for (const arg of args) {
    const str = String(arg);
    parts.push(`$${Buffer.byteLength(str)}\r\n${str}\r\n`);
  }
  return parts.join('');
}

function createRespParser(onValue) {
  let buffer = Buffer.alloc(0);
  function parseAt(offset) {
    if (offset >= buffer.length) return null;
    const prefix = buffer[offset];
    const crlf = buffer.indexOf('\r\n', offset);
    if (crlf === -1) return null;
    if (prefix === 43 || prefix === 45 || prefix === 58) { // +, -, :
      const text = buffer.toString('utf8', offset + 1, crlf);
      return { value: prefix === 58 ? Number(text) : text, next: crlf + 2 };
    }
    if (prefix === 36) { // $
      const len = Number(buffer.toString('utf8', offset + 1, crlf));
      if (len === -1) return { value: null, next: crlf + 2 };
      const end = crlf + 2 + len;
      if (end + 2 > buffer.length) return null;
      return { value: buffer.toString('utf8', crlf + 2, end), next: end + 2 };
    }
    if (prefix === 42) { // *
      const count = Number(buffer.toString('utf8', offset + 1, crlf));
      if (count === -1) return { value: null, next: crlf + 2 };
      const items = [];
      let pos = crlf + 2;
      for (let i = 0; i < count; i++) {
        const parsed = parseAt(pos);
        if (!parsed) return null;
        items.push(parsed.value);
        pos = parsed.next;
      }
      return { value: items, next: pos };
    }
    return { value: null, next: crlf + 2 };
  }
  return (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length) {
      const parsed = parseAt(0);
      if (!parsed) break;
      buffer = buffer.subarray(parsed.next);
      onValue(parsed.value);
    }
  };
}

export function createEventBus({ redisUrl, channel = 'nmpm:events', onRoomEvent } = {}) {
  const instanceId = randomUUID();
  if (!redisUrl) {
    return {
      mode: 'local',
      instanceId,
      publishRoom(code) { onRoomEvent?.(code); },
      close() {}
    };
  }

  const parsed = new URL(redisUrl);
  const useTls = parsed.protocol === 'rediss:';
  const host = parsed.hostname || '127.0.0.1';
  const port = Number(parsed.port || 6379);
  const password = parsed.password ? decodeURIComponent(parsed.password) : '';
  const username = parsed.username ? decodeURIComponent(parsed.username) : '';
  let closed = false;
  let pubSocket = null;
  let subSocket = null;
  let reconnectTimer = null;

  function openSocket(onMessage) {
    const socket = useTls ? createTlsConnection({ host, port, servername: host }) : createConnection({ host, port });
    socket.setKeepAlive(true, 15_000);
    const feed = createRespParser(onMessage);
    socket.on('data', feed);
    socket.on('connect', () => {
      if (password) {
        socket.write(encodeResp(username ? ['AUTH', username, password] : ['AUTH', password]));
      }
    });
    socket.on('error', () => {});
    return socket;
  }

  function ensureSubscriber() {
    if (closed || subSocket) return;
    const sock = openSocket((value) => {
      if (Array.isArray(value) && value[0] === 'message' && value[1] === channel) {
        try {
          const msg = JSON.parse(value[2]);
          if (msg.origin !== instanceId && typeof msg.code === 'string') onRoomEvent?.(msg.code);
        } catch {}
      }
    });
    subSocket = sock;
    sock.once('connect', () => {
      sock.write(encodeResp(['SUBSCRIBE', channel]));
    });
    sock.once('close', () => {
      if (subSocket === sock) subSocket = null;
      if (!closed) {
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(ensureSubscriber, 2000).unref();
      }
    });
  }

  function ensurePublisher() {
    if (closed || pubSocket) return pubSocket;
    const sock = openSocket(() => {});
    pubSocket = sock;
    sock.once('close', () => { if (pubSocket === sock) pubSocket = null; });
    return sock;
  }

  ensureSubscriber();
  ensurePublisher();

  return {
    mode: 'redis',
    instanceId,
    publishRoom(code) {
      onRoomEvent?.(code);
      if (closed) return;
      const sock = ensurePublisher();
      if (sock && !sock.destroyed) {
        sock.write(encodeResp(['PUBLISH', channel, JSON.stringify({ origin: instanceId, code })]));
      }
    },
    close() {
      closed = true;
      clearTimeout(reconnectTimer);
      pubSocket?.destroy();
      subSocket?.destroy();
      pubSocket = null;
      subSocket = null;
    }
  };
}
