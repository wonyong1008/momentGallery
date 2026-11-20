// YouTube 영상 미리 확인 (D-123). 등록 화면이 주소를 넣자마자 "걸 수 있는 영상인지"와 제목·채널을 보여 주는 데 쓴다.
import { zValidator } from '@hono/zod-validator';
import { Hono } from 'hono';
import { z } from 'zod';
import { parseYouTubeVideoId, YOUTUBE_URL_MAX, type VideoLookupDto } from '@gallery-town/shared';
import { ApiError } from '../lib/errors';
import { rateLimit } from '../lib/rateLimit';
import type { VideoLookup } from '../lib/youtube';
import { currentUser, requireVerified, type AppEnv } from '../session';
import { onInvalid } from '../validation';
import { INVALID_VIDEO_URL_MESSAGE, VIDEO_LOOKUPS_PER_MINUTE } from './galleries';

export function videoRoutes(deps: { videos: VideoLookup }) {
  const app = new Hono<AppEnv>();

  /**
   * GET /api/videos/youtube/lookup?url= — 주소에서 영상 ID 를 꺼내고 YouTube 에 있는지·퍼갈 수 있는지 알려 준다.
   * 작품을 올릴 수 있는 회원(이메일 인증)만, 분당 횟수 제한. 받은 주소로 요청을 보내지 않는다 — 꺼낸 영상 ID 로 YouTube 에만 묻는다 (SSRF 없음).
   * 제목·채널은 화면에 보여 주기만 하고 저장하지 않는다.
   */
  app.get('/youtube/lookup', requireVerified, zValidator('query', z.object({ url: z.string().max(YOUTUBE_URL_MAX) }), onInvalid), async (c) => {
    const videoId = parseYouTubeVideoId(c.req.valid('query').url);
    if (!videoId) throw new ApiError(400, 'INVALID_VIDEO_URL', INVALID_VIDEO_URL_MESSAGE);
    rateLimit.hit(`video-lookup:${currentUser(c).id}`, VIDEO_LOOKUPS_PER_MINUTE);
    const result: VideoLookupDto = await deps.videos(videoId);
    return c.json(result);
  });

  return app;
}
