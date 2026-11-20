#!/usr/bin/env node
// 같은 Wi-Fi 의 휴대폰·다른 컴퓨터로 확인할 때 웹 개발 서버를 이 컴퓨터의 사설 IP 에도 연다 (docs/DEVICE_TESTING.md).
//
//   npm run dev:lan            → 사설 IP 를 찾아 주소를 알려 주고 웹 개발 서버(5173)를 모든 인터페이스에 연다
//   npm run dev:lan -- --check → 설정만 확인한다 (서버를 띄우지 않음)
//
// API 서버(8787)와 DB(5432)·Mailpit(8025)은 그대로 127.0.0.1 에만 있다 — 기기는 웹 개발 서버의 /api 프록시로만 들어온다.
// API 는 Origin 허용 목록으로 상태 변경 요청과 WebSocket 을 거르므로, 그 기기에서 쓰는 주소를 .env 의 WEB_ORIGIN 에 더해야 한다.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const port = Number(process.env.PORT ?? 5173);
const checkOnly = process.argv.includes('--check');

/** 사설 IPv4 (10/8, 172.16/12, 192.168/16, 통신사·VPN 공용 100.64/10) — 공인 IP 에는 열지 않는다는 것을 확인하려고 이것만 고른다 */
function privateAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const [x, y] = a.address.split('.').map(Number);
      const isPrivate = x === 10 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 100 && y >= 64 && y <= 127);
      out.push({ name, address: a.address, isPrivate });
    }
  }
  return out;
}

function webOrigins() {
  try {
    const env = readFileSync(`${root}.env`, 'utf8');
    const line = env.split('\n').find((l) => l.startsWith('WEB_ORIGIN='));
    return line ? line.slice('WEB_ORIGIN='.length).split(',').map((s) => s.trim().replace(/\/+$/, '')) : [];
  } catch {
    return [];
  }
}

const addrs = privateAddresses();
const lan = addrs.filter((a) => a.isPrivate);
const publicOnes = addrs.filter((a) => !a.isPrivate);
if (publicOnes.length) {
  console.error(`이 컴퓨터에 사설망이 아닌 IPv4 주소가 있습니다: ${publicOnes.map((a) => `${a.address}(${a.name})`).join(', ')}`);
  console.error('공인 IP 에 개발 서버를 열지 않도록 멈춥니다. 공유기 뒤의 Wi-Fi 에 연결한 뒤 다시 실행하세요.');
  process.exit(1);
}
if (!lan.length) {
  console.error('사설 네트워크 주소를 찾지 못했습니다. Wi-Fi 에 연결되어 있는지 확인하세요.');
  process.exit(1);
}

const origins = webOrigins();
const urls = lan.map((a) => `http://${a.address}:${port}`);
const missing = urls.filter((u) => !origins.includes(u));
console.log('\n같은 Wi-Fi 의 기기에서 열 주소:');
for (const u of urls) console.log(`  ${u}${missing.includes(u) ? '   ← .env 의 WEB_ORIGIN 에 없음' : ''}`);
if (missing.length) {
  console.log('\n이 주소로 로그인·저장·실시간 연결을 하려면 .env 의 WEB_ORIGIN 끝에 더하고 API 서버(npm run dev:api)를 다시 켜세요:');
  console.log(`  WEB_ORIGIN=${[...origins, ...missing].join(',')}`);
  console.log('(더하지 않으면 읽기만 되고, 쓰기 요청은 403 "허용되지 않은 출처", 실시간 연결은 거절됩니다)');
}
console.log('\n주의: 개발 서버는 같은 네트워크의 누구나 열 수 있습니다. 집·사무실처럼 믿을 수 있는 Wi-Fi 에서만, 확인이 끝나면 끄세요.\n');
if (checkOnly) process.exit(missing.length ? 2 : 0);

const child = spawn('npm', ['run', 'dev', '-w', '@gallery-town/web', '--', '--port', String(port), '--strictPort'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, DEV_HOST: '0.0.0.0' },
  shell: process.platform === 'win32',
});
child.on('exit', (code) => process.exit(code ?? 0));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
