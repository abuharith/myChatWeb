#!/usr/bin/env node
/**
 * Real-device smoke test for a running deployment. Run it from a second device
 * that is signed in to the same tailnet (or from the host against its HTTPS URL):
 *
 *   node scripts/real-device-test.mjs https://your-host.tailnet.ts.net
 *
 * It uses only Node 22 built-ins (fetch + WebSocket), so the device needs Node
 * but no npm install. It creates two throwaway accounts named rd_<time>_a/b.
 * Calls, camera/microphone and push notifications still need a manual check;
 * the script prints that checklist at the end.
 */
import { randomUUID } from 'node:crypto';

const args = process.argv.slice(2);
const skipWeb = args.includes('--skip-web');
const baseArg = args.find((arg) => !arg.startsWith('--')) ?? process.env.VOIDLINK_URL;
if (!baseArg) {
  console.error('Usage: node scripts/real-device-test.mjs <https://your-host.tailnet.ts.net> [--skip-web]');
  process.exit(1);
}
const base = baseArg.replace(/\/+$/, '');
const results = [];

function record(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

async function jsonRequest(path, options = {}) {
  const response = await fetch(`${base}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers ?? {}) },
  });
  const body = await response.json().catch(() => null);
  return { response, body };
}

/** Minimal Socket.IO v4 client over the built-in WebSocket (namespace /chat). */
function openChatSocket(token, timeoutMs = 10_000) {
  const url = new URL(base);
  const wsUrl = `${url.protocol === 'https:' ? 'wss:' : 'ws:'}//${url.host}/socket.io/?EIO=4&transport=websocket`;
  const ws = new WebSocket(wsUrl);
  const listeners = new Map();
  let nextId = 1;
  const acks = new Map();
  let connectedResolve;
  let connectedReject;
  const connected = new Promise((resolve, reject) => {
    connectedResolve = resolve;
    connectedReject = reject;
  });
  const timer = setTimeout(() => connectedReject(new Error('Socket connect timed out')), timeoutMs);
  timer.unref?.();

  ws.addEventListener('message', (event) => {
    const text = typeof event.data === 'string' ? event.data : String(event.data);
    if (text === '2') {
      ws.send('3');
      return;
    }
    if (text.startsWith('0')) {
      ws.send(`40/chat,${JSON.stringify({ token })}`);
      return;
    }
    if (text.startsWith('44/chat,')) {
      clearTimeout(timer);
      connectedReject(new Error(`Socket refused: ${text.slice(text.indexOf(',') + 1)}`));
      return;
    }
    if (text.startsWith('40/chat,')) {
      clearTimeout(timer);
      connectedResolve();
      return;
    }
    if (text.startsWith('42/chat,')) {
      const payload = JSON.parse(text.slice('42/chat,'.length));
      const [name, data] = payload;
      for (const handler of listeners.get(name) ?? []) handler(data);
      return;
    }
    if (text.startsWith('43/chat,')) {
      // Ack packets carry the id directly before the JSON array: 43/chat,1[...]
      const rest = text.slice('43/chat,'.length);
      const match = /^(\d+)(.*)$/.exec(rest);
      if (!match) return;
      const resolve = acks.get(Number(match[1]));
      if (resolve) {
        acks.delete(Number(match[1]));
        const parsed = JSON.parse(match[2]);
        // Socket.IO packs ack arguments in an array; callbacks receive them spread.
        resolve(Array.isArray(parsed) ? parsed[0] : parsed);
      }
    }
  });
  ws.addEventListener('error', () => {
    clearTimeout(timer);
    connectedReject(new Error('Socket connection error'));
  });

  return {
    connected,
    emit(name, data) {
      ws.send(`42/chat,${JSON.stringify([name, data])}`);
    },
    emitAck(name, data) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const ackTimer = setTimeout(() => reject(new Error(`${name} ack timed out`)), timeoutMs);
        acks.set(id, (payload) => {
          clearTimeout(ackTimer);
          resolve(payload);
        });
        ws.send(`42/chat,${id}${JSON.stringify([name, data])}`);
      });
    },
    next(name, predicate = () => true, ms = timeoutMs) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const list = listeners.get(name) ?? [];
          listeners.set(name, list.filter((entry) => entry !== handler));
          reject(new Error(`${name} event timed out`));
        }, ms);
        const handler = (data) => {
          if (!predicate(data)) return;
          clearTimeout(timer);
          const list = listeners.get(name) ?? [];
          listeners.set(name, list.filter((entry) => entry !== handler));
          resolve(data);
        };
        listeners.set(name, [...(listeners.get(name) ?? []), handler]);
      });
    },
    close() {
      ws.close();
    },
  };
}

async function main() {
  // 1. Health and web shell.
  try {
    const { response, body } = await jsonRequest('/v1/health');
    record('API health over HTTPS', response.ok && body?.data?.status === 'ok', `${response.status}`);
  } catch (error) {
    record('API health over HTTPS', false, error.message);
  }

  if (!skipWeb) {
    try {
      const response = await fetch(`${base}/`);
      const html = await response.text();
      record('Web app served', response.ok && html.includes('<div id="root"'), `${response.status}`);
    } catch (error) {
      record('Web app served', false, error.message);
    }
  }

  // 2. Two accounts, a direct chat and a stored message.
  const suffix = Date.now().toString(36);
  const password = 'voidlink-rd-test-pass';
  const users = [];
  let failed = results.some((row) => !row.ok);
  for (const key of ['a', 'b']) {
    const username = `rd_${suffix}_${key}`;
    const { response, body } = await jsonRequest('/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        username,
        displayName: `Device Test ${key.toUpperCase()}`,
        email: `${username}@voidlink.test`,
        password,
      }),
    });
    const ok = response.status === 201 && Boolean(body?.data?.accessToken);
    record(`Register ${key.toUpperCase()}`, ok, ok ? `@${username}` : `status ${response.status}`);
    if (ok) users.push({ username, token: body.data.accessToken, id: body.data.user.id });
    else failed = true;
  }
  if (failed || users.length !== 2) {
    finish();
    return;
  }
  const [a, b] = users;
  const auth = (user) => ({ Authorization: `Bearer ${user.token}` });

  const created = await jsonRequest('/v1/conversations', {
    method: 'POST',
    headers: auth(a),
    body: JSON.stringify({ type: 'DIRECT', participantId: b.id }),
  });
  const conversationId = created.body?.data?.conversation?.id;
  record('Create direct chat', created.response.status === 201 && Boolean(conversationId));
  if (!conversationId) {
    finish();
    return;
  }

  const restBody = `REST delivery ${suffix}`;
  const sent = await jsonRequest(`/v1/conversations/${conversationId}/messages`, {
    method: 'POST',
    headers: auth(a),
    body: JSON.stringify({ clientId: randomUUID(), type: 'TEXT', body: restBody }),
  });
  record('Send message over HTTPS', sent.response.status === 201);

  const page = await jsonRequest(`/v1/conversations/${conversationId}/messages`, {
    headers: auth(b),
  });
  const messages = page.body?.data?.messages ?? [];
  record(
    'Other account reads the message',
    page.response.ok && messages.some((message) => message.body === restBody),
  );

  // 3. Live WebSocket delivery and client send ack.
  let socketA = null;
  let socketB = null;
  try {
    socketA = openChatSocket(a.token);
    socketB = openChatSocket(b.token);
    await Promise.all([socketA.connected, socketB.connected]);
    record('Chat socket connects over WebSocket', true, base.startsWith('https') ? 'wss' : 'ws');
  } catch (error) {
    record('Chat socket connects over WebSocket', false, error.message);
  }
  if (socketA && socketB) {
    try {
      socketA.emit('conversation:join', { conversationId });
      socketB.emit('conversation:join', { conversationId });
      await new Promise((resolve) => setTimeout(resolve, 200));

      const liveBody = `Live socket delivery ${suffix}`;
      const incoming = socketB.next('message:new', (message) => message?.body === liveBody);
      const ack = await socketA.emitAck('message:send', {
        conversationId,
        clientId: randomUUID(),
        type: 'TEXT',
        body: liveBody,
        encrypted: false,
        attachmentIds: [],
        viewOnce: false,
      });
      record('Socket send acknowledged', ack?.ok === true, ack?.error ?? '');
      const delivered = await incoming.catch(() => null);
      record('Live message reaches the other device', delivered?.body === liveBody);
    } catch (error) {
      record('Socket send acknowledged', false, error.message);
      record('Live message reaches the other device', false, 'skipped');
    } finally {
      socketA.close();
      socketB.close();
    }
  } else {
    record('Socket send acknowledged', false, 'skipped');
    record('Live message reaches the other device', false, 'skipped');
  }

  // 4. Upload presign points at an HTTPS endpoint the browser can reach.
  try {
    const presigned = await jsonRequest('/v1/uploads/presign', {
      method: 'POST',
      headers: auth(a),
      body: JSON.stringify({ kind: 'IMAGE', mimeType: 'image/png', sizeBytes: 256 }),
    });
    const url = presigned.body?.data?.url ?? '';
    const parsed = url ? new URL(url) : null;
    const secure = base.startsWith('https:') ? parsed?.protocol === 'https:' : Boolean(parsed);
    record(
      'Media upload presign',
      presigned.response.ok && Boolean(parsed) && secure,
      parsed ? parsed.origin : `status ${presigned.response.status}`,
    );
  } catch (error) {
    record('Media upload presign', false, error.message);
  }

  finish();
}

function finish() {
  console.log('\nManual check on two real devices signed in to the tailnet:');
  console.log('  [ ] Sign in on phone and laptop; messages arrive live both ways.');
  console.log('  [ ] Photo upload, voice note and view-once burn work.');
  console.log('  [ ] 1-to-1 audio and video call connect; mute, camera and hang up work.');
  console.log('  [ ] Group call with three devices connects (needs LiveKit TLS, see docs/DEPLOYMENT.md).');
  console.log('  [ ] Push checklist in docs/DEPLOYMENT.md passes over the HTTPS origin.');
  console.log('  [ ] https://<host> is not reachable from a device outside the tailnet.');
  const failed = results.filter((row) => !row.ok).length;
  console.log(`\n${results.length - failed}/${results.length} automated checks passed.`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
