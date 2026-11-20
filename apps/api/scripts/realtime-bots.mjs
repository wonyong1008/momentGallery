// 실시간 Room 부하·동작 확인용 봇: N 개의 연결이 한 Room 에서 걷는다 (걷기 4.6m/s, 초당 10번 전송, 5초 걷고 2초 서기).
// 사용 (저장소 루트에서): npm run rt:bots -- <Room> <봇 수> <초> [세션 쿠키 'gt_session=…' — 첫 봇만 그 회원으로 들어간다]
//   Room: plaza | street:<거리 배정 ID, 예 photo:20261120T12> | gallery:<전시관 ID>
// 봇은 서버에게 실제 접속자(손님)다 — 접속자 수에 들어가므로 확인이 끝나면 멈춘다. 방문 통계는 만들지 않는다(실시간 접속은 이벤트를 남기지 않는다).
// 채팅 부하 (0.16.0): RT_COOKIE_FILE=<파일> 이면 봇 i 가 그 파일의 i 번째 줄('gt_session=…')의 회원으로 들어가고,
//   RT_CHAT_MS=<밀리초> 이면 봇마다 그 간격으로 채팅을 보낸다 (손님은 채팅을 쓸 수 없으므로 회원 쿠키가 필요하다).
import { readFileSync } from 'node:fs';
import WebSocket from 'ws';

const [roomArg = 'plaza', nArg = '1', secArg = '20', cookie = ''] = process.argv.slice(2);
const N = Number(nArg);
const SECONDS = Number(secArg);
const room = roomArg === 'plaza' ? { kind: 'plaza' } : roomArg.startsWith('street:') ? { kind: 'street', assignmentId: roomArg.slice(7) } : { kind: 'gallery', galleryId: roomArg.replace(/^gallery:/, '') };
const AVATARS = [
  { bodyType: 'female', hairStyle: 'long', hairColor: '#ef8fb4', topColor: '#8e5bd0', pantsColor: '#1f2430', shoesColor: '#f4efe6' },
  { bodyType: 'male', hairStyle: 'short', hairColor: '#2b2118', topColor: '#2a9d8f', pantsColor: '#6b7280', shoesColor: '#e4572e' },
  { bodyType: 'female', hairStyle: 'short', hairColor: '#e3c27a', topColor: '#e4572e', pantsColor: '#d8c8a8', shoesColor: '#1f2430' },
  { bodyType: 'male', hairStyle: 'long', hairColor: '#5b4a8a', topColor: '#a9d3ee', pantsColor: '#2f3a5f', shoesColor: '#8a5a3c' },
];
const SPEED = 4.6;

/** 봇 i 가 걸은 거리 d(m)일 때의 자리와 방향. 장면마다 장애물을 피해 도는 길이 다르다 */
function pathOf(i) {
  if (room.kind === 'plaza') {
    // 분수(반지름 3.6)와 가로등·벤치 고리(12.5) 사이, 그리고 그 바깥을 도는 원
    const radius = [6.5, 8.5, 15.5, 18.5][i % 4] + (i % 3) * 0.4;
    const phase = (i / Math.max(N, 1)) * Math.PI * 2;
    const dir = i % 2 ? 1 : -1;
    return (d) => {
      const a = phase + (dir * d) / radius;
      return { x: Math.sin(a) * radius, z: Math.cos(a) * radius, yaw: a + (dir * Math.PI) / 2 };
    };
  }
  if (room.kind === 'street') {
    // 거리를 따라 오가는 길 (x 는 길 안쪽, z 4~62)
    const x = [-4.2, -2.4, -0.8, 0.8, 2.4, 4.2][i % 6];
    const len = 58;
    const offset = (i * 7.3) % (len * 2);
    return (d) => {
      const t = (d + offset) % (len * 2);
      const forward = t < len;
      return { x, z: 4 + (forward ? t : len * 2 - t), yaw: forward ? 0 : Math.PI };
    };
  }
  // 전시관: 가운데 벤치를 둘러 도는 원 (벤치와 벽 사이)
  const radius = 3.6 + (i % 4) * 0.6;
  const phase = (i / Math.max(N, 1)) * Math.PI * 2;
  return (d) => {
    const a = phase + d / radius;
    return { x: Math.sin(a) * Math.min(radius, 5.6), z: -0.3 + Math.cos(a) * (radius + 1.6), yaw: a + Math.PI / 2 };
  };
}

const COOKIES = process.env.RT_COOKIE_FILE ? readFileSync(process.env.RT_COOKIE_FILE, 'utf8').split('\n').filter(Boolean) : [];
const CHAT_MS = Number(process.env.RT_CHAT_MS ?? 0);
const chat = { sent: 0, received: 0, echoed: 0, errors: {} };
let received = 0;
let receivedBytes = 0;
let sent = 0;
let sentBytes = 0;
let welcomes = 0;
const closes = [];
const denied = [];
const sockets = [];
for (let i = 0; i < N; i++) {
  const own = COOKIES[i] ?? (cookie && i === 0 ? cookie : '');
  const ws = new WebSocket(`${process.env.API_WS ?? 'ws://127.0.0.1:8787'}/api/realtime`, { headers: { origin: process.env.WEB_ORIGIN ?? 'http://localhost:5173', ...(own ? { cookie: own } : {}) } });
  sockets.push(ws);
  const at = pathOf(i);
  const say = (msg) => {
    const data = JSON.stringify(msg);
    ws.send(data);
    sent++;
    sentBytes += data.length;
  };
  ws.on('open', () => say({ t: 'enter', seq: 1, room, avatar: AVATARS[i % AVATARS.length], ...round(at(0)), resume: `bot-${process.pid}-${String(i).padStart(4, '0')}-resume` }));
  let timer;
  let chatTimer;
  let idleSent = false;
  ws.on('message', (d) => {
    const text = d.toString();
    received++;
    receivedBytes += text.length;
    const msg = JSON.parse(text);
    if (msg.t === 'denied') denied.push(msg.reason);
    if (msg.t === 'chat') msg.cid === undefined ? chat.received++ : chat.echoed++;
    if (msg.t === 'chatError') chat.errors[msg.code] = (chat.errors[msg.code] ?? 0) + 1;
    if (msg.t !== 'welcome') return;
    welcomes++;
    if (i === 0) console.log('bot0 welcome:', JSON.stringify({ room: msg.room, instance: msg.instance, you: { kind: msg.you.kind, name: msg.you.name, handle: msg.you.handle }, others: msg.players.length }));
    const t0 = Date.now();
    timer = setInterval(() => {
      const t = (Date.now() - t0) / 1000;
      const walking = t % 7 < 5;
      const p = at((Math.floor(t / 7) * 5 + Math.min(t % 7, 5)) * SPEED);
      if (walking || !idleSent) say({ t: 'move', ...round(p), m: walking ? 1 : 0 });
      idleSent = !walking;
    }, 100);
    if (CHAT_MS > 0) {
      let n = 0;
      // 봇마다 시작을 흩뜨린다 (모두 같은 순간에 보내지 않게)
      setTimeout(() => {
        chatTimer = setInterval(() => {
          chat.sent++;
          say({ t: 'chat', cid: ++n, text: `봇 ${i} 의 ${n}번째 글 — 부하 확인` });
        }, CHAT_MS);
      }, (i * CHAT_MS) / Math.max(N, 1));
    }
  });
  ws.on('close', (code, reason) => {
    clearInterval(timer);
    clearInterval(chatTimer);
    closes.push(`${code}:${reason}`);
  });
  ws.on('error', (e) => closes.push(`error:${e.message}`));
}

function round(p) {
  return { x: +p.x.toFixed(3), z: +p.z.toFixed(3), yaw: +Math.atan2(Math.sin(p.yaw), Math.cos(p.yaw)).toFixed(3) };
}

setTimeout(() => {
  console.log(
    JSON.stringify({ room: roomArg, bots: N, seconds: SECONDS, welcomes, denied, sent, sentBytes, received, receivedBytes, perBotInKBps: +(receivedBytes / N / SECONDS / 1024).toFixed(2), perBotOutKBps: +(sentBytes / N / SECONDS / 1024).toFixed(2), chat, earlyCloses: closes }),
  );
  sockets.forEach((s) => s.close());
  setTimeout(() => process.exit(0), 300);
}, SECONDS * 1000);
