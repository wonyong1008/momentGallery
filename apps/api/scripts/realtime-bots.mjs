// 실시간 Room 부하·동작 확인용 봇: N 개의 연결이 한 전시관에서 원을 그리며 걷는다 (걷기 4.6m/s, 초당 10번 전송).
// 사용 (저장소 루트에서): npm run rt:bots -- <전시관ID> <봇 수> <초> [세션 쿠키 'gt_session=…' — 첫 봇만 그 회원으로 들어간다]
// 실제 사람처럼 보이는 접속을 만든다 — 확인이 끝나면 멈춘다. 방문 통계는 만들지 않는다 (실시간 접속은 이벤트를 남기지 않는다).
import WebSocket from 'ws';
const [gallery, nArg = '1', secArg = '20', cookie = ''] = process.argv.slice(2);
const N = Number(nArg), SECONDS = Number(secArg);
const AVATARS = [
  { bodyType: 'female', hairStyle: 'long', hairColor: '#ef8fb4', topColor: '#8e5bd0', pantsColor: '#1f2430', shoesColor: '#f4efe6' },
  { bodyType: 'male', hairStyle: 'short', hairColor: '#2b2118', topColor: '#2a9d8f', pantsColor: '#6b7280', shoesColor: '#e4572e' },
  { bodyType: 'female', hairStyle: 'short', hairColor: '#e3c27a', topColor: '#e4572e', pantsColor: '#d8c8a8', shoesColor: '#1f2430' },
  { bodyType: 'male', hairStyle: 'long', hairColor: '#5b4a8a', topColor: '#a9d3ee', pantsColor: '#2f3a5f', shoesColor: '#8a5a3c' },
];
let received = 0, receivedBytes = 0, sent = 0, sentBytes = 0, welcomes = 0, closes = [];
const sockets = [];
for (let i = 0; i < N; i++) {
  const ws = new WebSocket(`${process.env.API_WS ?? 'ws://127.0.0.1:8787'}/api/realtime?gallery=${gallery}`, { headers: { origin: process.env.WEB_ORIGIN ?? 'http://localhost:5173', ...(cookie && i === 0 ? { cookie } : {}) } });
  sockets.push(ws);
  const radius = 2 + (i % 4) * 0.9, phase0 = (i / N) * Math.PI * 2, cx = 0, cz = -1 + (i % 3);
  const pos = (t) => { const a = phase0 + (4.6 / radius) * t; return { x: cx + Math.cos(a) * radius, z: cz + Math.sin(a) * radius, yaw: Math.atan2(-Math.sin(a), Math.cos(a)) }; };
  ws.on('open', () => {
    const p = pos(0);
    const hello = JSON.stringify({ t: 'hello', avatar: AVATARS[i % AVATARS.length], x: p.x, z: p.z, yaw: p.yaw, resume: `bot-${process.pid}-${String(i).padStart(4, '0')}-resume` });
    ws.send(hello); sent++; sentBytes += hello.length;
  });
  let timer;
  ws.on('message', (d) => {
    const text = d.toString(); received++; receivedBytes += text.length;
    const msg = JSON.parse(text);
    if (msg.t === 'welcome') {
      welcomes++;
      if (i === 0) console.log('bot0 welcome:', JSON.stringify({ you: { kind: msg.you.kind, name: msg.you.name, handle: msg.you.handle }, others: msg.players.length }));
      const t0 = Date.now();
      timer = setInterval(() => {
        const t = (Date.now() - t0) / 1000;
        // 5초 걷고 2초 서 있기를 되풀이한다
        const walking = t % 7 < 5;
        const p = pos(Math.floor(t / 7) * 5 + Math.min(t % 7, 5));
        const m = JSON.stringify({ t: 'move', x: +p.x.toFixed(3), z: +p.z.toFixed(3), yaw: +p.yaw.toFixed(3), m: walking ? 1 : 0 });
        if (walking || !ws.sentIdle) { ws.send(m); sent++; sentBytes += m.length; }
        ws.sentIdle = !walking;
      }, 100);
    }
  });
  ws.on('close', (code, reason) => { clearInterval(timer); closes.push(`${code}:${reason}`); });
  ws.on('error', (e) => closes.push(`error:${e.message}`));
}
setTimeout(() => {
  console.log(JSON.stringify({ bots: N, seconds: SECONDS, welcomes, sent, sentBytes, received, receivedBytes, perBotInKBps: +(receivedBytes / N / SECONDS / 1024).toFixed(2), perBotOutKBps: +(sentBytes / N / SECONDS / 1024).toFixed(2), earlyCloses: closes }));
  sockets.forEach((s) => s.close());
  setTimeout(() => process.exit(0), 300);
}, SECONDS * 1000);
