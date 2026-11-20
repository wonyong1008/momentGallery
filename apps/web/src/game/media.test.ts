// 작품의 미디어 유형: YouTube 주소에서 영상 ID 꺼내기, 임베드·썸네일 주소, 플레이어 오류 (packages/shared 의 media.ts)
import { describe, expect, it } from 'vitest';
import {
  fitImage,
  frameRect,
  isYouTubeVideoId,
  parseYouTubeVideoId,
  VIDEO_ASPECT,
  VIDEO_PROBLEM_MESSAGES,
  videoProblemOf,
  YOUTUBE_PLAYER_MIN,
  youtubeEmbedUrl,
  youtubeThumbUrl,
  youtubeWatchUrl,
  FRAME_SIZES,
} from '@gallery-town/shared';

const ID = 'aqz-KE-bpKQ';

describe('YouTube 주소에서 영상 ID 꺼내기', () => {
  it.each([
    `https://www.youtube.com/watch?v=${ID}`,
    `http://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?v=${ID}`,
    `https://m.youtube.com/watch?v=${ID}&feature=youtu.be`,
    `https://music.youtube.com/watch?v=${ID}&list=RDAMVM`,
    `https://www.youtube.com/watch?list=PLx&v=${ID}&index=3&t=1m2s`,
    `https://www.youtube.com/watch/?v=${ID}`,
    `https://youtu.be/${ID}`,
    `https://youtu.be/${ID}?si=AbCdEf123&t=10`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/shorts/${ID}?feature=share`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube-nocookie.com/embed/${ID}?rel=0`,
    `https://www.youtube.com/live/${ID}`,
    `https://www.youtube.com/v/${ID}`,
    `HTTPS://WWW.YOUTUBE.COM/watch?v=${ID}`,
    `www.youtube.com/watch?v=${ID}`,
    `youtu.be/${ID}`,
    `  https://youtu.be/${ID}  `,
    ID,
  ])('%s', (url) => {
    expect(parseYouTubeVideoId(url)).toBe(ID);
  });

  it.each([
    ['빈 값', ''],
    ['공백', '   '],
    ['iframe 코드', `<iframe src="https://www.youtube.com/embed/${ID}"></iframe>`],
    ['HTML 조각이 붙은 주소', `https://www.youtube.com/watch?v=${ID}"><img src=x onerror=alert(1)>`],
    ['javascript:', `javascript:alert(1)//https://youtu.be/${ID}`],
    ['data:', `data:text/html,https://youtu.be/${ID}`],
    ['file:', `file:///youtu.be/${ID}`],
    ['ftp:', `ftp://youtu.be/${ID}`],
    ['다른 사이트', `https://example.com/watch?v=${ID}`],
    ['비슷한 이름의 호스트', `https://youtube.com.example.com/watch?v=${ID}`],
    ['앞에 붙인 호스트', `https://notyoutube.com/watch?v=${ID}`],
    ['하위 도메인 흉내', `https://youtu.be.example.com/${ID}`],
    ['사용자 정보', `https://youtube.com@example.com/watch?v=${ID}`],
    ['비밀번호', `https://user:pass@www.youtube.com/watch?v=${ID}`],
    ['포트', `https://www.youtube.com:444/watch?v=${ID}`],
    ['역슬래시', `https://example.com\\@www.youtube.com/watch?v=${ID}`],
    ['쿼리 속의 주소', `https://example.com/?next=https://www.youtube.com/watch?v=${ID}`],
    ['경로 속의 주소', `https://example.com/https://youtu.be/${ID}`],
    ['조각(#) 속의 ID', `https://www.youtube.com/watch#v=${ID}`],
    ['재생 목록', 'https://www.youtube.com/playlist?list=PL1234567890a'],
    ['채널', 'https://www.youtube.com/@somebody'],
    ['채널 ID', 'https://www.youtube.com/channel/UC1234567890a'],
    ['검색', `https://www.youtube.com/results?search_query=${ID}`],
    ['첫 화면', 'https://www.youtube.com/'],
    ['v 없음', 'https://www.youtube.com/watch'],
    ['짧은 ID', 'https://youtu.be/abcdefghij'],
    ['긴 ID', 'https://youtu.be/abcdefghijkl'],
    ['쓸 수 없는 글자', 'https://youtu.be/abcdefghij!'],
    ['인코딩된 꺾쇠', 'https://www.youtube.com/watch?v=%3Cscript%3Exx'],
    ['경로가 더 긴 것', `https://youtu.be/${ID}/extra`],
    ['embed 뒤에 더 붙은 것', `https://www.youtube.com/embed/${ID}/x`],
    ['앞에 글이 있는 것', `여기 https://youtu.be/${ID}`],
    ['두 주소', `https://youtu.be/${ID} https://youtu.be/${ID}`],
    ['줄바꿈', `https://youtu.be/${ID}\n`.repeat(2)],
    ['너무 긴 주소', `https://www.youtube.com/watch?v=${ID}&x=${'a'.repeat(400)}`],
  ])('거절: %s', (_name, url) => {
    expect(parseYouTubeVideoId(url)).toBeNull();
  });

  it('글자가 아닌 값은 받지 않는다', () => {
    for (const v of [null, undefined, 123, {}, [ID], true]) expect(parseYouTubeVideoId(v)).toBeNull();
    expect(isYouTubeVideoId(ID)).toBe(true);
    expect(isYouTubeVideoId(`${ID}\n`)).toBe(false);
    expect(isYouTubeVideoId(null)).toBe(false);
  });
});

describe('주소 만들기', () => {
  it('원본·썸네일·임베드 주소는 영상 ID 만으로 만든다', () => {
    expect(youtubeWatchUrl(ID)).toBe(`https://www.youtube.com/watch?v=${ID}`);
    expect(youtubeThumbUrl(ID)).toBe(`https://i.ytimg.com/vi/${ID}/mqdefault.jpg`);
    expect(youtubeThumbUrl(ID, 'full')).toBe(`https://i.ytimg.com/vi/${ID}/maxresdefault.jpg`);
  });

  it('임베드는 개인정보 보호 강화 도메인을 쓰고 자동 재생하지 않는다', () => {
    const url = new URL(youtubeEmbedUrl(ID, 'http://localhost:5173'));
    expect(url.origin).toBe('https://www.youtube-nocookie.com');
    expect(url.pathname).toBe(`/embed/${ID}`);
    expect(Object.fromEntries(url.searchParams)).toEqual({ enablejsapi: '1', playsinline: '1', rel: '0', origin: 'http://localhost:5173' });
    expect(url.searchParams.has('autoplay')).toBe(false);
    // 플레이어의 조작 버튼·전체 화면·로고를 끄는 매개변수를 넣지 않는다
    for (const key of ['controls', 'fs', 'modestbranding', 'mute']) expect(url.searchParams.has(key)).toBe(false);
  });

  it('플레이어의 최소 크기는 200×200', () => {
    expect(YOUTUBE_PLAYER_MIN).toEqual({ width: 200, height: 200 });
  });
});

describe('플레이어 오류', () => {
  it('오류 코드마다 안내가 있다', () => {
    expect(videoProblemOf(100)).toBe('unavailable');
    expect(videoProblemOf(101)).toBe('embed_blocked');
    expect(videoProblemOf(150)).toBe('embed_blocked');
    expect(videoProblemOf(2)).toBe('invalid');
    expect(videoProblemOf(5)).toBe('playback');
    expect(videoProblemOf(153)).toBe('config');
    expect(videoProblemOf(999)).toBe('playback');
    for (const text of Object.values(VIDEO_PROBLEM_MESSAGES)) expect(text.length).toBeGreaterThan(10);
    // 퍼가기가 막힌 영상·사라진 영상은 YouTube 에서 볼 수 있다는 것까지 알려 준다
    expect(VIDEO_PROBLEM_MESSAGES.embed_blocked).toContain('YouTube 에서 확인');
    expect(VIDEO_PROBLEM_MESSAGES.unavailable).toContain('삭제되었거나 비공개');
  });
});

describe('영상 액자의 크기', () => {
  it('크기 4종 모두 16:9 그대로 그림 상자 안에 들어간다 (늘이지 않는다)', () => {
    for (const size of FRAME_SIZES) {
      // 비율을 모르는 자리(상자 전체)에 걸어도, 16:9 로 잡은 자리에 걸어도
      for (const aspect of [undefined, Math.round(VIDEO_ASPECT * 1000) / 1000]) {
        const box = fitImage({ size, aspect }, undefined);
        const { w, h } = fitImage({ size, aspect }, VIDEO_ASPECT);
        expect(w / h).toBeCloseTo(VIDEO_ASPECT, 2);
        expect(w).toBeLessThanOrEqual(box.w + 1e-9);
        expect(h).toBeLessThanOrEqual(box.h + 1e-9);
        // 폭이나 높이 중 하나는 상자를 꽉 채운다 (쓸데없이 작게 그리지 않는다)
        expect(Math.max(w / box.w, h / box.h)).toBeGreaterThan(0.98);
      }
      // 16:9 로 잡은 자리는 상자 전체로 잡은 자리보다 넓지 않다
      const wide = frameRect({ wallId: 'left', size, position: { x: 0, y: 2.6 }, rotation: 0 });
      const video = frameRect({ wallId: 'left', size, position: { x: 0, y: 2.6 }, rotation: 0, aspect: 1.778 });
      expect(video.u1 - video.u0).toBeLessThanOrEqual(wide.u1 - wide.u0 + 1e-9);
    }
  });
});
