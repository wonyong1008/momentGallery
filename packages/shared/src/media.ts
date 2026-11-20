// 작품의 미디어 유형 (D-121~D-127). 사진(올린 이미지)과 YouTube 영상(임베드)을 함께 전시한다.
// 웹(등록 화면·3D 액자·감상 패널)과 API(검증·저장)가 같은 규칙을 쓴다.
//
// YouTube 영상은 파일을 받지 않고 **영상 ID 만** 저장한다. 재생은 YouTube 의 공식 임베드 플레이어가 하고,
// 3D 액자에는 YouTube 가 제공하는 썸네일 주소를 그대로 불러 보여 준다 (서버에 복사해 두지 않는다).

/** 작품 유형. 새 유형을 더할 때는 여기와 DB 의 `artworks_kind_check`, API 의 등록 라우트, 웹의 표시를 함께 더한다 */
export const ARTWORK_KINDS = ['photo', 'youtube'] as const;
export type ArtworkKind = (typeof ARTWORK_KINDS)[number];
export const ARTWORK_KIND_NAMES: Record<ArtworkKind, string> = { photo: '사진', youtube: 'YouTube 영상' };

/** 영상 작품의 원본 정보 (ArtworkDto.video). provider 는 지금 youtube 하나다 */
export interface ArtworkVideo {
  provider: 'youtube';
  videoId: string;
}

// ── YouTube 주소 ────────────────────────────────────────
/** YouTube 영상 ID: 영문·숫자·`-`·`_` 11자 */
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
export const isYouTubeVideoId = (value: unknown): value is string => typeof value === 'string' && YOUTUBE_ID.test(value);

/** 입력으로 받는 주소의 최대 길이 (재생 목록·시간 같은 쿼리가 붙어도 넉넉한 값) */
export const YOUTUBE_URL_MAX = 300;

const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com']);
/** 경로의 첫 마디가 이것이면 그다음 마디가 영상 ID 다 */
const PATH_KINDS = new Set(['shorts', 'embed', 'live', 'v']);

/**
 * 사용자가 붙여 넣은 YouTube 주소에서 영상 ID 를 꺼낸다. 지원하지 않는 모양이면 null.
 *
 * 받는 것: `youtube.com/watch?v=ID`, `youtu.be/ID`, `youtube.com/shorts/ID`, `youtube.com/embed/ID`, `youtube.com/live/ID`
 * (앞의 `https://`·`www.`·`m.` 과 뒤의 `&t=30s`·`?si=…` 같은 쿼리는 있어도 된다), 그리고 영상 ID 11자 그대로.
 *
 * 받지 않는 것: 입력 **전체가** 주소 하나가 아닌 것(`<iframe …>` 같은 HTML, 앞뒤에 다른 글이 붙은 것),
 * http·https 가 아닌 스킴(`javascript:` 등), YouTube 가 아닌 호스트(`youtube.com.evil.example`, `evil.example/?u=youtube.com/…`),
 * 사용자 정보·포트가 든 주소, 채널·재생 목록처럼 영상 하나가 아닌 주소.
 * 주소 안에서 ID 처럼 보이는 조각을 찾아내지 않는다 — 정해진 자리의 값만 본다.
 */
export function parseYouTubeVideoId(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const text = input.trim();
  if (!text || text.length > YOUTUBE_URL_MAX) return null;
  if (isYouTubeVideoId(text)) return text;
  // 주소에 쓸 수 없는 글자(공백, 꺾쇠, 따옴표, 역슬래시, 제어 문자)가 있으면 주소가 아니다
  // eslint-disable-next-line no-control-regex
  if (/[\s<>"'`\\\u0000-\u001f\u007f]/.test(text)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split('/').filter(Boolean);
  let id: string | null | undefined;
  if (host === 'youtu.be') id = parts.length === 1 ? parts[0] : null;
  else if (YOUTUBE_HOSTS.has(host)) {
    if (parts.length === 1 && parts[0] === 'watch') id = url.searchParams.get('v');
    else if (parts.length === 2 && PATH_KINDS.has(parts[0]!)) id = parts[1];
  }
  return isYouTubeVideoId(id) ? id : null;
}

/** 영상 원본 페이지 (YouTube 에서 보기) */
export const youtubeWatchUrl = (videoId: string): string => `https://www.youtube.com/watch?v=${videoId}`;

/**
 * 임베드 플레이어 주소. 개인정보 보호 강화 모드의 도메인(youtube-nocookie.com)을 쓴다 — 재생하기 전에는 시청 기록에 쓰이는 쿠키를 심지 않는다.
 * - `enablejsapi=1`·`origin`: IFrame Player API 로 재생 시작과 오류를 알기 위해
 * - `playsinline=1`: 휴대폰에서 화면 안에서 재생 (전체 화면은 플레이어의 버튼으로)
 * - `rel=0`: 끝난 뒤의 추천을 같은 채널의 것으로
 * 자동 재생(`autoplay`)은 넣지 않는다 — 재생은 사용자가 플레이어를 눌러 시작한다.
 */
export function youtubeEmbedUrl(videoId: string, origin: string): string {
  const params = new URLSearchParams({ enablejsapi: '1', playsinline: '1', rel: '0', origin });
  return `https://www.youtube-nocookie.com/embed/${videoId}?${params}`;
}

/**
 * YouTube 가 제공하는 썸네일 주소. 둘 다 16:9 라 바꿔 끼워도 그림의 구도가 같다.
 * - thumb: 320×180 (모든 영상에 있다) — 목록, 멀리 있는 액자
 * - full: 1280×720 (없는 영상이 있다 — 그때는 404 와 함께 120×90 의 빈 그림이 온다. 받는 쪽이 폭을 보고 버린다) — 가까이 있는 액자
 * (4:3 인 `hqdefault`·`sddefault` 는 위아래에 검은 띠가 있어 쓰지 않는다)
 */
export type VideoThumbVariant = 'thumb' | 'full';
const THUMB_FILE: Record<VideoThumbVariant, string> = { thumb: 'mqdefault', full: 'maxresdefault' };
/** full 썸네일이 진짜인지 가르는 최소 폭(px). 없는 영상의 빈 그림은 120px 이다 */
export const VIDEO_THUMB_MIN_WIDTH = 320;
export const youtubeThumbUrl = (videoId: string, variant: VideoThumbVariant = 'thumb'): string => `https://i.ytimg.com/vi/${videoId}/${THUMB_FILE[variant]}.jpg`;

/** 영상 액자의 그림 비율. 세로 영상(Shorts)도 3D 액자와 플레이어에서는 16:9 틀 안에 보인다 */
export const VIDEO_ASPECT = 16 / 9;

/** YouTube 임베드 플레이어의 최소 크기(px). 이보다 작게 그리지 않는다 (YouTube API 정책의 Required Minimum Functionality) */
export const YOUTUBE_PLAYER_MIN = { width: 200, height: 200 } as const;

// ── 영상 확인 (등록할 때) ───────────────────────────────
/**
 * 등록하기 전에 YouTube 에 물어본 결과.
 * - ok: 공개되어 있고 다른 사이트에서 재생할 수 있다
 * - not_found: 없는 영상 (지워졌거나 ID 가 틀림)
 * - not_embeddable: 있지만 다른 사이트에서 재생할 수 없다 (비공개, 임베드 금지 등)
 * - unknown: 확인하지 못했다 (YouTube 에 닿지 않음). 등록은 받고, 재생할 때 플레이어가 알려 준다
 */
export const VIDEO_CHECK_STATUSES = ['ok', 'not_found', 'not_embeddable', 'unknown'] as const;
export type VideoCheckStatus = (typeof VIDEO_CHECK_STATUSES)[number];

export interface VideoLookupDto {
  videoId: string;
  status: VideoCheckStatus;
  /** YouTube 가 알려 준 영상 제목과 채널 이름 (ok 일 때). 화면에 미리 보여 주기만 하고 저장하지 않는다 */
  title?: string;
  channel?: string;
}

export const VIDEO_CHECK_MESSAGES: Record<Exclude<VideoCheckStatus, 'ok'>, string> = {
  not_found: 'YouTube 에서 이 영상을 찾을 수 없습니다. 주소를 다시 확인해 주세요.',
  not_embeddable: '이 영상은 다른 사이트에서 재생할 수 없게 설정되어 있습니다 (비공개이거나 퍼가기가 꺼져 있습니다). 다른 영상을 골라 주세요.',
  unknown: '지금은 YouTube 에서 영상을 확인하지 못했습니다. 등록은 할 수 있지만, 재생되지 않는 영상이면 감상 화면에 안내가 나옵니다.',
};

// ── 플레이어 오류 ───────────────────────────────────────
/** 감상 패널이 보여 주는 재생 문제의 종류 */
export type VideoProblem = 'unavailable' | 'embed_blocked' | 'invalid' | 'playback' | 'config' | 'load_failed';

/** IFrame Player API 의 onError 코드 → 문제의 종류. 모르는 코드는 재생 오류로 본다 */
export function videoProblemOf(code: number): VideoProblem {
  if (code === 100) return 'unavailable';
  if (code === 101 || code === 150) return 'embed_blocked';
  if (code === 2) return 'invalid';
  if (code === 153) return 'config';
  return 'playback';
}

export const VIDEO_PROBLEM_MESSAGES: Record<VideoProblem, string> = {
  unavailable: '이 영상은 YouTube 에서 삭제되었거나 비공개로 바뀌어 재생할 수 없습니다.',
  // 플레이어는 지워진·비공개 영상에도 이 코드(101·150)를 주는 일이 있어, 두 경우를 함께 안내한다
  embed_blocked: '이 영상은 여기서 재생할 수 없습니다. 올린 사람이 다른 사이트에서의 재생을 막아 두었거나, 영상이 삭제·비공개로 바뀌었을 수 있습니다. YouTube 에서 확인해 보세요.',
  invalid: '영상 주소가 올바르지 않아 재생할 수 없습니다.',
  playback: '영상을 재생하지 못했습니다. 잠시 후 다시 시도하거나 YouTube 에서 열어 보세요.',
  config: '이 브라우저 설정에서는 여기서 재생할 수 없습니다. YouTube 에서 열어 보세요.',
  load_failed: 'YouTube 플레이어를 불러오지 못했습니다. 네트워크나 차단 설정을 확인하거나 YouTube 에서 열어 보세요.',
};
