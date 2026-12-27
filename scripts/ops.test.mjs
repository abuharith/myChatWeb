// Tests for the host operation scripts. They run the real bash scripts in a
// temporary folder with small fake `docker`, `git`, `curl`, `tailscale` and
// `df` commands on PATH, so no Docker or real host is touched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function tempRoot(scripts = [], files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'voidlink-ops-'));
  mkdirSync(join(root, 'scripts'), { recursive: true });
  for (const name of scripts) {
    const target = join(root, 'scripts', name);
    copyFileSync(join(repo, 'scripts', name), target);
    chmodSync(target, 0o755);
  }
  for (const [name, body] of Object.entries(files)) {
    const target = join(root, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, body);
  }
  return root;
}

function stub(root, name, body) {
  const bin = join(root, 'bin');
  mkdirSync(bin, { recursive: true });
  const target = join(bin, name);
  writeFileSync(target, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(target, 0o755);
  return target;
}

function writeScript(root, name, body) {
  const target = join(root, 'scripts', name);
  writeFileSync(target, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(target, 0o755);
}

function run(root, script, args = [], env = {}) {
  const log = join(root, 'stub.log');
  rmSync(log, { force: true });
  const result = spawnSync('bash', [join(root, 'scripts', script), ...args], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${join(root, 'bin')}:${process.env.PATH}`,
      STUB_LOG: log,
      ...env,
    },
  });
  const logText = existsSync(log) ? readFileSync(log, 'utf8') : '';
  return { ...result, log: logText };
}

test('backup.sh copies the newest backup to an off-machine folder and prunes both', () => {
  const root = tempRoot(['backup.sh', 'prod-compose.sh'], { '.env.production': 'PUBLIC_HOST=test\n' });
  try {
    stub(root, 'docker', `
echo "docker $*" >> "$STUB_LOG"
case " $* " in
  *" pg_dump "*) echo "FAKE-DUMP"; exit 0 ;;
esac
exit 0`);
    mkdirSync(join(root, 'backups'));
    mkdirSync(join(root, 'offsite'));
    for (const stamp of ['20200101T000000Z', '20200102T000000Z', '20200103T000000Z']) {
      for (const folder of ['backups', 'offsite']) {
        const file = join(root, folder, `voidlink-db-${stamp}.dump`);
        writeFileSync(file, `old-${folder}-${stamp}`);
        const age = stamp === '20200103T000000Z' ? 3 : stamp === '20200102T000000Z' ? 4 : 5;
        const old = new Date(Date.now() - age * 86_400_000);
        // touch through the shell so the test does not depend on utimesSync.
        spawnSync('touch', ['-d', old.toISOString(), file]);
      }
    }

    const result = run(root, 'backup.sh', ['--no-media', '--keep=2', '--offsite=offsite', 'backups']);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /Copying the newest backup to the off-machine folder/);

    const local = readdirSync(join(root, 'backups')).filter((name) => name.startsWith('voidlink-db-'));
    const offsite = readdirSync(join(root, 'offsite')).filter((name) => name.startsWith('voidlink-db-'));
    assert.equal(local.length, 2);
    assert.equal(offsite.length, 2);
    const newest = local.find((name) => !name.startsWith('voidlink-db-2020'));
    assert.ok(newest, 'a new dump was written');
    assert.ok(offsite.includes(newest), 'the new dump was copied off-machine');
    assert.equal(readFileSync(join(root, 'offsite', newest), 'utf8').trim(), 'FAKE-DUMP');
    assert.equal(statSync(join(root, 'offsite', newest)).mode & 0o777, 0o600);
    assert.ok(!local.includes('voidlink-db-20200101T000000Z.dump'), 'oldest local dump pruned');
    assert.ok(!offsite.includes('voidlink-db-20200101T000000Z.dump'), 'oldest off-machine dump pruned');

    const same = run(root, 'backup.sh', ['--no-media', '--offsite=backups', 'backups']);
    assert.equal(same.status, 2);
    assert.match(same.stderr, /must be different from the backup directory/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('status.sh warns when the newest backup is older than 2 days or disk is 85% full', () => {
  const root = tempRoot(['status.sh', 'prod-compose.sh'], { '.env.production': 'PUBLIC_HOST=test\n' });
  try {
    mkdirSync(join(root, 'backups'));
    writeScript(root, 'prod-compose.sh', 'exit 0');
    stub(root, 'docker', 'exit 0');
    stub(root, 'df', `
if printf '%s' "$*" | grep -q -- '-Pk'; then
  echo "Filesystem 1024-blocks Used Available Capacity Mounted on"
  echo "/dev/sda1 100000 90000 10000 \${STUB_DF_PERCENT:-50}% /"
else
  echo "Filesystem Size Used Avail Use% Mounted on"
  echo "/dev/sda1 100G 50G 50G \${STUB_DF_PERCENT:-50}% /"
fi`);

    const oldDump = join(root, 'backups', 'voidlink-db-20261220T031500Z.dump');
    writeFileSync(oldDump, 'old');
    spawnSync('touch', ['-d', '3 days ago', oldDump]);
    const stale = run(root, 'status.sh', [], { STUB_DF_PERCENT: '50' });
    assert.equal(stale.status, 0, stale.stderr);
    assert.match(stale.stdout, /WARNING: the newest local backup is 3 days old \(more than 2 days\)\. Run: scripts\/backup\.sh/);
    assert.doesNotMatch(stale.stdout, /WARNING: the disk is/);

    writeFileSync(oldDump, 'new');
    const full = run(root, 'status.sh', [], { STUB_DF_PERCENT: '90' });
    assert.equal(full.status, 0, full.stderr);
    assert.doesNotMatch(full.stdout, /newest local backup is/);
    assert.match(full.stdout, /WARNING: the disk is 90% full \(warn at 85%\)/);

    const noOffsite = run(root, 'status.sh', [], { STUB_DF_PERCENT: '50', OFFSITE_BACKUP_DIR: 'nowhere' });
    assert.equal(noOffsite.status, 0, noOffsite.stderr);
    assert.match(noOffsite.stdout, /WARNING: no off-machine backup found in nowhere/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('verify-boot.sh prints PASS for a healthy reboot and FAIL when health fails', () => {
  const root = tempRoot(['verify-boot.sh', 'prod-compose.sh'], {
    '.env.production': 'PUBLIC_HOST=host.example.ts.net\nTAILSCALE_IP=100.64.0.1\n',
  });
  try {
    stub(root, 'docker', `
echo "docker $*" >> "$STUB_LOG"
case "$*" in
  *" ps -a --format json"*)
    if [ "\${STUB_STACK_DOWN:-0}" = "1" ]; then echo "[]"; exit 0; fi
    echo '[{"Service":"postgres","State":"running","Health":"healthy"},{"Service":"redis","State":"running","Health":"healthy"},{"Service":"minio","State":"running","Health":"healthy"},{"Service":"api","State":"running","Health":"healthy"},{"Service":"web","State":"running","Health":"healthy"},{"Service":"coturn","State":"running","Health":""},{"Service":"livekit","State":"running","Health":""}]'
    ;;
  *" ps -q"*)
    if [ "\${STUB_STACK_DOWN:-0}" = "1" ]; then exit 0; fi
    printf 'c1\\nc2\\nc3\\nc4\\nc5\\nc6\\nc7\\n'
    ;;
  inspect*)
    for id in c1 c2 c3 c4 c5 c6 c7; do echo "/voidlink-$id unless-stopped"; done
    ;;
esac
exit 0`);
    stub(root, 'tailscale', `
case "$1 $2" in
  "serve status")
    echo "https://host.example.ts.net (tailnet only)"
    echo "https://host.example.ts.net:9443 (tailnet only)"
    echo "https://host.example.ts.net:7443 (tailnet only)"
    ;;
  "funnel status") echo "Funnel is not enabled" ;;
  *) exit 0 ;;
esac`);
    stub(root, 'curl', `
if [ "\${STUB_HEALTH_FAIL:-0}" = "1" ]; then exit 22; fi
echo '{"data":{"status":"ok"}}'`);

    const ok = run(root, 'verify-boot.sh');
    assert.equal(ok.status, 0, ok.stderr + ok.stdout);
    assert.match(ok.stdout, /PASS  All 7 containers are running and healthy/);
    assert.match(ok.stdout, /PASS  All 7 containers restart unless-stopped/);
    assert.match(ok.stdout, /PASS  https:\/\/host\.example\.ts\.net\/v1\/health answered ok/);
    assert.match(ok.stdout, /PASS  Tailscale Serve lists 443, 9443 and 7443/);
    assert.match(ok.stdout, /PASS  Tailscale Funnel is off/);
    assert.match(ok.stdout, /verify-boot: all checks passed\./);

    const failed = run(root, 'verify-boot.sh', [], { STUB_HEALTH_FAIL: '1' });
    assert.equal(failed.status, 1);
    assert.match(failed.stdout, /FAIL  https:\/\/host\.example\.ts\.net\/v1\/health did not answer ok/);
    assert.match(failed.stdout, /verify-boot: 1 check\(s\) failed\./);

    const down = run(root, 'verify-boot.sh', [], { STUB_STACK_DOWN: '1' });
    assert.equal(down.status, 1);
    assert.match(down.stdout, /FAIL  Container health check failed/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('boot.sh starts the stack, waits for health, then restores Tailscale Serve', () => {
  const root = tempRoot(['boot.sh']);
  try {
    writeScript(root, 'prod-compose.sh', 'echo "compose $*" >> "$STUB_LOG"');
    writeScript(root, 'tailscale-serve.sh', 'echo "tailscale-serve" >> "$STUB_LOG"');
    stub(root, 'curl', 'if [ "${STUB_HEALTH_FAIL:-0}" = "1" ]; then exit 22; fi; echo \'{"data":{"status":"ok"}}\'');

    const ok = run(root, 'boot.sh');
    assert.equal(ok.status, 0, ok.stderr + ok.stdout);
    const lines = ok.log.trim().split('\n');
    assert.equal(lines[0], 'compose up -d');
    assert.equal(lines[1], 'tailscale-serve');

    const failed = run(root, 'boot.sh', [], { STUB_HEALTH_FAIL: '1', BOOT_HEALTH_TIMEOUT: '1' });
    assert.equal(failed.status, 1);
    assert.doesNotMatch(failed.log, /tailscale-serve/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

function updateRoot() {
  const root = tempRoot(['update.sh', 'prod-compose.sh'], {
    '.env.production': 'PUBLIC_HOST=host.example.ts.net\nDO_NOT_TOUCH=keep-me\n',
  });
  writeScript(root, 'backup.sh', 'echo "backup" >> "$STUB_LOG"');
  writeScript(root, 'smoke.sh', 'echo "smoke" >> "$STUB_LOG"; if [ "${STUB_SMOKE_FAIL:-0}" = "1" ]; then exit 1; fi');
  stub(root, 'git', `
echo "git $*" >> "$STUB_LOG"
case "$1" in
  status) if [ "\${STUB_DIRTY:-0}" = "1" ]; then echo " M apps/server/src/index.ts"; fi; exit 0 ;;
  pull) exit 0 ;;
esac
exit 0`);
  stub(root, 'docker', `
echo "docker $*" >> "$STUB_LOG"
case "$*" in
  *" images -q api"*) echo "old-api-id" ;;
  *" images -q web"*) echo "old-web-id" ;;
esac
exit 0`);
  stub(root, 'curl', `
if [ "\${STUB_HEALTH_FAIL:-0}" = "1" ]; then exit 22; fi
echo '{"data":{"status":"ok"}}'`);
  return root;
}

test('update.sh backs up, pulls fast-forward, rebuilds, waits, smoke tests and keeps secrets', () => {
  const root = updateRoot();
  try {
    const before = readFileSync(join(root, '.env.production'), 'utf8');
    const result = run(root, 'update.sh', [], { VOIDLINK_HEALTH_TIMEOUT: '1' });
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.equal(readFileSync(join(root, '.env.production'), 'utf8'), before);
    assert.match(result.stdout, /Backing up the database and media first/);
    assert.match(result.stdout, /Pulling the newest code \(fast-forward only\)/);
    assert.match(result.stdout, /Rebuilding the images and restarting the stack/);
    assert.match(result.stdout, /Update finished\./);
    const log = result.log;
    const order = ['backup', 'git pull --ff-only', 'up -d --build', 'smoke'];
    let last = -1;
    for (const needle of order) {
      const at = log.indexOf(needle);
      assert.ok(at > last, `${needle} should come after the previous step`);
      last = at;
    }
    assert.match(log, /docker tag old-api-id voidlink-api:rollback-/);
    assert.match(log, /docker tag old-web-id voidlink-web:rollback-/);
    assert.doesNotMatch(log, /generate-secrets/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('update.sh rolls back to the previous images when smoke fails', () => {
  const root = updateRoot();
  try {
    const result = run(root, 'update.sh', [], {
      VOIDLINK_HEALTH_TIMEOUT: '1',
      STUB_SMOKE_FAIL: '1',
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Update failed: The smoke checks failed/);
    assert.match(result.stdout, /Rolling back to the previous images/);
    assert.match(result.stdout, /Rolled back\. The old images are running again\./);
    assert.match(result.log, /docker tag voidlink-api:rollback-\S+ voidlink-api:latest/);
    assert.match(result.log, /docker tag voidlink-web:rollback-\S+ voidlink-web:latest/);
    assert.match(result.log, /up -d --no-build/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('update.sh stops before backup when tracked files have uncommitted changes', () => {
  const root = updateRoot();
  try {
    const result = run(root, 'update.sh', [], { STUB_DIRTY: '1' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /uncommitted changes to tracked files/);
    assert.doesNotMatch(result.log, /backup/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
