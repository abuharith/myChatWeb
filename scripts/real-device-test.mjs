#!/usr/bin/env node
/**
 * Real-device test for a running deployment. Run it from a second device that
 * is signed in to the same tailnet (or from the host against its HTTPS URL):
 *
 *   node scripts/real-device-test.mjs https://your-host.tailnet.ts.net
 *
 * It uses only Node 22 built-ins (fetch, WebSocket, readline), so the device
 * needs Node but no npm install. It creates two throwaway accounts named
 * rd_<time>_a/b, runs the automatic checks, then walks a numbered two-device
 * checklist. Each answer is recorded as PASS, FAIL or NOT RUN and the run is
 * written to docs/KNOWN-GAPS.md under "Real-device run".
 *
 * Options:
 *   --skip-web    skip the web shell check
 *   --no-write    do not edit docs/KNOWN-GAPS.md
 *   --dry-run     print the checklist only; no network calls and no file writes
 *
 * Environment:
 *   VOIDLINK_INVITE_CODE  invite code used to create the two test accounts on an
 *                         invite-only server (it needs at least two uses)
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const GAPS_PATH = resolve(ROOT, 'docs/KNOWN-GAPS.md');

const CHECKLIST = [
  'Both devices signed in on the tailnet: a text message arrives live both ways.',
  'Photo send from the phone: it uploads, the laptop shows it, and tap opens the lightbox.',
  'Video send from the phone: it uploads and the laptop plays it.',
  'Voice-note recording on the phone: record, send, and it plays on the laptop.',
  '1-to-1 audio call: both sides hear each other, mute works, and hang up clears both devices.',
  '1-to-1 video call: both cameras show, mute and camera toggle work, and hang up clears both devices.',
  'Screen share during a video call: the other device sees the shared screen; stopping returns to the camera.',
  'Picture-in-picture during a video call: the PiP button opens the mini player and exiting returns to the call.',
  'Group call with three devices: all see and hear each other; one leaves and the others continue.',
  'Reactions: add and remove an emoji; the other device sees it change.',
  'Edit a message: the new text appears on both devices and the bubble shows it was edited.',
  'Forward a message to another chat: the copy appears in the target chat on both devices.',
  'Pin a message: it shows in the pinned tray on both devices; unpin removes it.',
  'Group invite link: the second device opens /join/<code>, sees the preview and joins the group.',
  'Story: post a photo story; the other account views it and appears in the viewer list.',
  'Push with the phone app closed: allow notifications on HTTPS, close the phone app, send a message from the laptop; the notification arrives and opens that chat.',
  'Admin report-and-ban: report an account from device A, an admin bans it, the banned account is signed out and sign-in is refused with "This account is suspended".',
  'Outside the tailnet: https://<host> is not reachable from a device or phone not signed in to Tailscale.',
];

const args = process.argv.slice(2);
const skipWeb = args.includes('--skip-web');
const noWrite = args.includes('--no-write');
const dryRun = args.includes('--dry-run');
const baseArg =
  args.find((arg) => !arg.startsWith('--')) ??
  process.env.VOIDLINK_URL ??
  (dryRun ? 'https://your-host.tailnet.ts.net' : '');

if (!baseArg) {
  console.error(
    'Usage: node scripts/real-device-test.mjs <https://your-host.tailnet.ts.net> [--skip-web] [--no-write] [--dry-run]',
  );
  process.exit(1);
}
const base = baseArg.replace(/\/+$/, '');
const results = [];
const accounts = [];

function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
}

function printChecklist() {
  CHECKLIST.forEach((text, index) => console.log(`  ${index + 1}. ${text}`));
}

if (dryRun) {
  console.log('Dry run: no requests and no file changes.\n');
  console.log('Two-device checklist:');
  printChecklist();
  console.log(
    '\nA real run prompts for PASS/FAIL/NOT RUN per step and writes the results to docs/KNOWN-GAPS.md under "Real-device run".',
  );
  process.exit(0);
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

async function runAutomatic() {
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
  for (const key of ['a', 'b']) {
    const username = `rd_${suffix}_${key}`;
    try {
      const { response, body } = await jsonRequest('/v1/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          username,
          displayName: `Device Test ${key.toUpperCase()}`,
          email: `${username}@voidlink.test`,
          password,
          ...(process.env.VOIDLINK_INVITE_CODE
            ? { inviteCode: process.env.VOIDLINK_INVITE_CODE }
            : {}),
        }),
      });
      const ok = response.status === 201 && Boolean(body?.data?.accessToken);
      record(`Register ${key.toUpperCase()}`, ok, ok ? `@${username}` : `status ${response.status}`);
      if (ok) {
        users.push({ username, token: body.data.accessToken, id: body.data.user.id });
        accounts.push(`@${username}`);
      }
    } catch (error) {
      record(`Register ${key.toUpperCase()}`, false, error.message);
    }
  }
  if (users.length !== 2) {
    console.log('\nAccounts could not be created; skipping the remaining automatic checks.');
    return;
  }
  const [a, b] = users;
  const auth = (user) => ({ Authorization: `Bearer ${user.token}` });

  let conversationId = '';
  try {
    const created = await jsonRequest('/v1/conversations', {
      method: 'POST',
      headers: auth(a),
      body: JSON.stringify({ type: 'DIRECT', participantId: b.id }),
    });
    conversationId = created.body?.data?.conversation?.id ?? '';
    record('Create direct chat', created.response.status === 201 && Boolean(conversationId));
  } catch (error) {
    record('Create direct chat', false, error.message);
  }
  if (!conversationId) {
    console.log('\nDirect chat could not be created; skipping message checks.');
    return;
  }

  const restBody = `REST delivery ${suffix}`;
  try {
    const sent = await jsonRequest(`/v1/conversations/${conversationId}/messages`, {
      method: 'POST',
      headers: auth(a),
      body: JSON.stringify({ clientId: randomUUID(), type: 'TEXT', body: restBody }),
    });
    record('Send message over HTTPS', sent.response.status === 201, `${sent.response.status}`);

    const page = await jsonRequest(`/v1/conversations/${conversationId}/messages`, {
      headers: auth(b),
    });
    const messages = page.body?.data?.messages ?? [];
    record(
      'Other account reads the message',
      page.response.ok && messages.some((message) => message.body === restBody),
    );
  } catch (error) {
    record('Send message over HTTPS', false, error.message);
    record('Other account reads the message', false, 'skipped');
  }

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
}

async function runChecklist() {
  const answers = CHECKLIST.map((text) => ({ text, status: 'NOT RUN', note: '' }));
  if (!process.stdin.isTTY) {
    console.log('\nTwo-device checklist (no interactive terminal, so every step is recorded as NOT RUN):');
    printChecklist();
    return { devices: '', answers };
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const devices = (
      await rl.question(
        '\nDevices used, for example "iPhone 15 Safari + MacBook Chrome" (optional): ',
      )
    ).trim();
    console.log(
      '\nTwo-device checklist. For each step type p (pass), f (fail), s (skip / not run) or q (quit).',
    );
    let stopped = false;
    for (let index = 0; index < CHECKLIST.length; index += 1) {
      if (stopped) break;
      console.log(`\n${index + 1}. ${CHECKLIST[index]}`);
      let choice = '';
      while (true) {
        const answer = (await rl.question('   Result [p]ass / [f]ail / [s]kip / [q]uit: '))
          .trim()
          .toLowerCase();
        if (answer === 'q' || answer === 'quit') {
          stopped = true;
          choice = 'q';
          break;
        }
        if (answer === '' || answer === 's' || answer === 'skip') {
          choice = 'NOT RUN';
          break;
        }
        if (answer === 'p' || answer === 'pass' || answer === 'y' || answer === 'yes') {
          choice = 'PASS';
          break;
        }
        if (answer === 'f' || answer === 'fail' || answer === 'n' || answer === 'no') {
          choice = 'FAIL';
          break;
        }
        console.log('   Type p, f, s or q.');
      }
      if (choice === 'q') break;
      answers[index].status = choice;
      if (choice === 'FAIL') {
        const note = (await rl.question('   Short note about the failure (optional): ')).trim();
        answers[index].note = note.replace(/\s+/g, ' ');
      }
    }
    return { devices: devices.replace(/\s+/g, ' '), answers };
  } finally {
    rl.close();
  }
}

function writeKnownGaps({ started, devices, automatic, checklist }) {
  if (!existsSync(GAPS_PATH)) {
    console.log(`\n${GAPS_PATH} not found; results were not written.`);
    return;
  }

  const lines = [];
  lines.push('## Real-device run');
  lines.push('');
  lines.push(
    `Run on ${started} against \`${base}\`${devices ? ` on ${devices}` : ''}.`,
  );
  lines.push('');
  lines.push('### Automatic checks');
  lines.push('');
  if (automatic.length === 0) lines.push('- No automatic checks ran.');
  for (const row of automatic) {
    lines.push(
      `- ${row.ok ? 'PASS' : 'FAIL'} — ${row.name}${row.detail ? ` (${row.detail})` : ''}`,
    );
  }
  lines.push('');
  lines.push('### Two-device checklist');
  lines.push('');
  checklist.forEach((row, index) => {
    lines.push(
      `${index + 1}. ${row.status} — ${row.text}${row.note ? ` Note: ${row.note}` : ''}`,
    );
  });
  const section = `${lines.join('\n')}\n`;

  const current = readFileSync(GAPS_PATH, 'utf8');
  const heading = '## Real-device run';
  const marker = `\n${heading}\n`;
  const start = current.indexOf(marker);
  let next;
  if (start === -1) {
    next = `${current}${current.endsWith('\n') ? '\n' : '\n\n'}${section}`;
  } else {
    const contentStart = start + 1;
    const rest = current.slice(contentStart);
    const match = /\n## /.exec(rest.slice(heading.length));
    if (match) {
      const after = contentStart + heading.length + match.index + 1;
      next = `${current.slice(0, contentStart)}${section}\n${current.slice(after)}`;
    } else {
      next = `${current.slice(0, contentStart)}${section}`;
    }
  }
  writeFileSync(GAPS_PATH, next);
  console.log('\nResults written to docs/KNOWN-GAPS.md under "Real-device run".');
}

async function main() {
  const started = new Date().toISOString();
  await runAutomatic();
  const automatic = results.slice();
  const autoFailed = automatic.filter((row) => !row.ok).length;
  console.log(`\n${automatic.length - autoFailed}/${automatic.length} automatic checks passed.`);

  const { devices, answers } = await runChecklist();
  if (noWrite) {
    console.log('\n--no-write: docs/KNOWN-GAPS.md was not changed.');
  } else {
    writeKnownGaps({ started, devices, automatic, checklist: answers });
  }

  if (accounts.length > 0) {
    console.log(`Remove the throwaway accounts in Admin when done: ${accounts.join(', ')}.`);
  }
  const passed = answers.filter((row) => row.status === 'PASS').length;
  const failed = answers.filter((row) => row.status === 'FAIL').length;
  const skipped = answers.length - passed - failed;
  console.log(
    `Checklist: ${passed} passed, ${failed} failed, ${skipped} not run (${answers.length} steps).`,
  );
  process.exitCode = autoFailed === 0 && failed === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
