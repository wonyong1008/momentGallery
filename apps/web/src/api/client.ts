// 백엔드(apps/api) 호출. 개발 서버가 /api 를 API 서버로 넘겨주므로 브라우저에는 같은 출처로 보이고,
// 로그인 세션은 HttpOnly 쿠키로 오간다 (자바스크립트에서 토큰을 다루지 않는다).
import type { ArtworkDto, AvatarCustomization, CategoryId, ExteriorStyle, GalleryDto, GalleryLayoutData, InteriorTheme, UserDto } from '@gallery-town/shared';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const isForm = body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : undefined,
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'NETWORK', '서버에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.');
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  if (!res.ok) {
    // 개발 서버의 프록시는 API 서버가 꺼져 있으면 (우리 형식이 아닌) 5xx 를 돌려준다.
    const offline = res.status >= 500 && !data?.error;
    throw new ApiError(offline ? 0 : res.status, offline ? 'NETWORK' : (data?.error?.code ?? 'ERROR'), data?.error?.message ?? (offline ? '서버에 연결할 수 없습니다.' : '요청을 처리하지 못했습니다.'));
  }
  return data as T;
}

/** 응답이 { user } 또는 사용자 객체 그대로인 두 경우를 모두 받는다. */
const unwrapUser = (r: { user: UserDto } | UserDto): UserDto => ('user' in r ? r.user : r);
const unwrapList = (r: { galleries: GalleryDto[] } | GalleryDto[]): GalleryDto[] => (Array.isArray(r) ? r : r.galleries);

export interface GalleryInput {
  title: string;
  description: string;
  category: CategoryId;
  interiorTheme: InteriorTheme;
  exterior: ExteriorStyle;
  exteriorColor: string;
  isPublic: boolean;
}

export const api = {
  session: () => request<{ user: UserDto | null }>('GET', '/auth/session').then((r) => r.user),
  signup: (input: { email: string; password: string; nickname: string; avatar: AvatarCustomization }) =>
    request<{ user: UserDto } | UserDto>('POST', '/auth/signup', input).then(unwrapUser),
  login: (input: { email: string; password: string }) => request<{ user: UserDto } | UserDto>('POST', '/auth/login', input).then(unwrapUser),
  logout: () => request<void>('POST', '/auth/logout'),
  updateMe: (input: { nickname?: string; avatar?: AvatarCustomization }) => request<{ user: UserDto } | UserDto>('PATCH', '/me', input).then(unwrapUser),
  changePassword: (input: { currentPassword: string; newPassword: string }) => request<void>('POST', '/me/password', input),
  requestPasswordReset: (email: string) => request<void>('POST', '/auth/password-reset/request', { email }),
  confirmPasswordReset: (token: string, newPassword: string) => request<void>('POST', '/auth/password-reset/confirm', { token, newPassword }),

  galleries: () => request<{ galleries: GalleryDto[] } | GalleryDto[]>('GET', '/galleries').then(unwrapList),
  gallery: (id: string) => request<GalleryDto>('GET', `/galleries/${encodeURIComponent(id)}`),
  myGalleries: () => request<{ galleries: GalleryDto[] } | GalleryDto[]>('GET', '/me/galleries').then(unwrapList),
  createGallery: (input: GalleryInput) => request<GalleryDto>('POST', '/galleries', input),
  updateGallery: (id: string, input: Partial<GalleryInput>) => request<GalleryDto>('PATCH', `/galleries/${encodeURIComponent(id)}`, input),
  deleteGallery: (id: string) => request<void>('DELETE', `/galleries/${encodeURIComponent(id)}`),
  saveLayout: (id: string, layout: Pick<GalleryLayoutData, 'slots' | 'frameStyle'>) => request<unknown>('PUT', `/galleries/${encodeURIComponent(id)}/layout`, layout),

  uploadArtwork: (galleryId: string, input: { image: File; title: string; description: string }) => {
    const form = new FormData();
    form.append('image', input.image);
    form.append('title', input.title);
    form.append('description', input.description);
    return request<ArtworkDto>('POST', `/galleries/${encodeURIComponent(galleryId)}/artworks`, form);
  },
  updateArtwork: (id: string, input: { title?: string; description?: string; slot?: number }) => request<ArtworkDto>('PATCH', `/artworks/${encodeURIComponent(id)}`, input),
  deleteArtwork: (id: string) => request<void>('DELETE', `/artworks/${encodeURIComponent(id)}`),
};
