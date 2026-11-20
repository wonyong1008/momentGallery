// YouTube 영상이 있는지, 다른 사이트에서 재생할 수 있는지 확인한다 (D-123).
// 영상 파일·오디오는 받지 않는다 — YouTube 의 oEmbed 응답(제목·채널 이름이 든 작은 JSON)만 읽고, 그 값도 저장하지 않는다.
// 바깥 서비스에 나가는 요청이라 앱에는 함수 하나(VideoLookup)로 넣어 주고 테스트에서는 바꿔 끼운다.
import { isYouTubeVideoId, youtubeWatchUrl, type VideoLookupDto } from '@gallery-town/shared';

export type VideoLookup = (videoId: string) => Promise<VideoLookupDto>;

const TIMEOUT_MS = 4000;
/** 같은 영상을 미리 보기와 등록에서 잇달아 묻는다. 확인한 결과를 잠깐 기억해 두 번 나가지 않게 한다 */
const CACHE_MS = 5 * 60_000;
const CACHE_MAX = 500;

const clip = (value: unknown, max: number): string | undefined => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined);

/**
 * oEmbed 로 확인한다: 200 = 공개되어 있고 퍼갈 수 있음, 404·400 = 없는 영상, 401·403 = 비공개이거나 퍼가기 금지.
 * 그 밖(5xx, 429, 시간 초과, 네트워크 오류)은 "확인하지 못함" — 요청 제한에 걸려도 우회하거나 되풀이하지 않는다.
 * 보내는 것은 영상 ID 뿐이다 (회원·전시관 정보는 넣지 않는다).
 */
export function createYouTubeLookup(fetchImpl: typeof fetch = fetch): VideoLookup {
  const cache = new Map<string, { at: number; value: VideoLookupDto }>();
  return async (videoId) => {
    if (!isYouTubeVideoId(videoId)) return { videoId, status: 'not_found' };
    const hit = cache.get(videoId);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

    let value: VideoLookupDto;
    try {
      const res = await fetchImpl(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(youtubeWatchUrl(videoId))}`, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error',
        headers: { accept: 'application/json' },
      });
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as { title?: unknown; author_name?: unknown } | null;
        value = { videoId, status: 'ok', title: clip(data?.title, 200), channel: clip(data?.author_name, 100) };
      } else if (res.status === 404 || res.status === 400) value = { videoId, status: 'not_found' };
      else if (res.status === 401 || res.status === 403) value = { videoId, status: 'not_embeddable' };
      else value = { videoId, status: 'unknown' };
    } catch {
      value = { videoId, status: 'unknown' };
    }
    // 확인하지 못한 것은 기억하지 않는다 (다음에 다시 물어본다)
    if (value.status !== 'unknown') {
      if (cache.size >= CACHE_MAX) cache.clear();
      cache.set(videoId, { at: Date.now(), value });
    }
    return value;
  };
}
