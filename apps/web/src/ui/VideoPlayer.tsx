// 영상 작품의 플레이어 (D-124). YouTube 의 공식 임베드 플레이어(iframe)를 감상 패널 안에 하나만 만든다.
//
// - 3D 장면에는 플레이어를 두지 않는다. 벽에는 썸네일만 있고, 이 컴포넌트는 감상 패널이 열릴 때 처음 만들어진다.
// - 자동 재생하지 않는다. 재생은 사용자가 플레이어의 재생 버튼을 눌러 시작한다 (전시관에 들어오거나 패널을 열었다고 재생되지 않는다).
// - 플레이어 위에 아무것도 덮지 않는다 (YouTube 의 조작 버튼·로고·광고를 가리지 않는다). 안내는 플레이어 아래에 둔다.
// - 개인정보 보호 강화 모드의 도메인(youtube-nocookie.com)으로 임베드한다.
// - 패널을 닫거나 다른 작품·장면으로 넘어가면 재생을 멈추고 iframe 을 없앤다.
import { useEffect, useRef, useState } from 'react';
import { VIDEO_PROBLEM_MESSAGES, videoProblemOf, youtubeEmbedUrl, youtubeWatchUrl, type VideoProblem } from '@gallery-town/shared';

/** IFrame Player API 에서 쓰는 것만 적어 둔 타입 */
interface YTPlayer {
  stopVideo?: () => void;
  destroy?: () => void;
}
interface YTNamespace {
  Player: new (
    el: HTMLIFrameElement,
    options: { events: { onReady?: () => void; onStateChange?: (e: { data: number }) => void; onError?: (e: { data: number }) => void } },
  ) => YTPlayer;
}
declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const API_SRC = 'https://www.youtube.com/iframe_api';
const API_TIMEOUT_MS = 12_000;
/** YT.PlayerState.PLAYING */
const PLAYING = 1;

let apiLoading: Promise<YTNamespace> | null = null;

/**
 * IFrame Player API 스크립트를 처음 필요할 때 한 번만 불러온다 (영상 패널을 열지 않는 사람은 YouTube 의 스크립트를 받지 않는다).
 * 재생 시작과 오류를 알기 위한 것이고, 이것이 실패해도 iframe 의 플레이어 자체는 그대로 쓸 수 있다.
 */
function loadYouTubeApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiLoading) return apiLoading;
  apiLoading = new Promise<YTNamespace>((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      window.clearTimeout(timer);
      apiLoading = null;
      script.remove();
      reject(new Error('YouTube IFrame API 를 불러오지 못했습니다'));
    };
    const timer = window.setTimeout(fail, API_TIMEOUT_MS);
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      window.clearTimeout(timer);
      if (window.YT?.Player) resolve(window.YT);
      else fail();
    };
    script.src = API_SRC;
    script.async = true;
    script.onerror = fail;
    document.head.appendChild(script);
  });
  return apiLoading;
}

/** 지금 떠 있는 플레이어를 없애는 함수. 한 번에 하나만 둔다 — 새 플레이어를 만들기 전에 앞의 것을 먼저 정리한다 */
let disposeActive: (() => void) | null = null;

/** 개발 모드의 확인용: 지금 문서에 있는 YouTube 플레이어 iframe 의 수 (0 또는 1 이어야 한다) */
export const activeVideoPlayers = (): number => document.querySelectorAll('iframe[data-video-player]').length;

interface Props {
  videoId: string;
  /** iframe 의 제목 (화면 낭독기) */
  title: string;
  /** 플레이어가 처음 재생 상태가 됐을 때 한 번 (사용자가 재생 버튼을 누른 것) */
  onPlay?: () => void;
}

export function VideoPlayer({ videoId, title, onPlay }: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const [problem, setProblem] = useState<VideoProblem | null>(null);
  // 최신 onPlay 를 부르되, 그 함수가 바뀌었다고 플레이어를 다시 만들지 않는다
  const onPlayRef = useRef(onPlay);
  onPlayRef.current = onPlay;

  useEffect(() => {
    const host = stage.current;
    if (!host) return;
    disposeActive?.();
    setProblem(null);

    // iframe 은 React 밖에서 만든다: API 의 destroy() 가 이 노드를 직접 떼어 내므로 React 가 관리하는 자식으로 두지 않는다
    const iframe = document.createElement('iframe');
    iframe.src = youtubeEmbedUrl(videoId, window.location.origin);
    iframe.title = title;
    iframe.dataset.videoPlayer = videoId;
    iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture';
    iframe.allowFullscreen = true;
    // YouTube 는 어느 사이트에서 임베드했는지(Referer)를 요구한다. 출처(origin)만 보낸다
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    host.appendChild(iframe);

    let alive = true;
    let player: YTPlayer | null = null;
    let played = false;
    loadYouTubeApi().then(
      (YT) => {
        if (!alive) return;
        player = new YT.Player(iframe, {
          events: {
            onStateChange: (e) => {
              if (e.data !== PLAYING || played) return;
              played = true;
              onPlayRef.current?.();
            },
            onError: (e) => alive && setProblem(videoProblemOf(e.data)),
          },
        });
      },
      () => alive && setProblem('load_failed'),
    );

    const dispose = () => {
      if (!alive) return;
      alive = false;
      if (disposeActive === dispose) disposeActive = null;
      try {
        player?.stopVideo?.();
        player?.destroy?.();
      } catch {
        // 아래에서 iframe 을 없애므로 재생은 어차피 멈춘다
      }
      // destroy() 가 떼어 내지 못했어도 문서를 비워 소리가 남지 않게 하고 노드를 없앤다
      iframe.src = 'about:blank';
      iframe.remove();
    };
    disposeActive = dispose;
    return dispose;
  }, [videoId, title]);

  return (
    <div className="video-player">
      {/* 플레이어 자리. 최소 200×200 (YouTube 의 요구) 을 CSS 가 지킨다. 이 위에 다른 요소를 올리지 않는다 */}
      <div className="video-stage" ref={stage} />
      {problem && (
        <p className="video-problem" role="alert">
          {VIDEO_PROBLEM_MESSAGES[problem]}{' '}
          <a href={youtubeWatchUrl(videoId)} target="_blank" rel="noopener">
            YouTube 에서 열기 ↗
          </a>
        </p>
      )}
    </div>
  );
}
