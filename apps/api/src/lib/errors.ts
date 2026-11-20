import type { ApiErrorBody } from '@gallery-town/shared';

export type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 413 | 415 | 422 | 429 | 500;

/** 클라이언트에 그대로 내려가는 오류. message 는 사용자에게 보여 줄 한국어 문장이다. */
export class ApiError extends Error {
  constructor(
    readonly status: ErrorStatus,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const errorBody = (code: string, message: string): ApiErrorBody => ({ error: { code, message } });

export const badRequest = (message = '요청 내용이 올바르지 않습니다.') => new ApiError(400, 'BAD_REQUEST', message);
export const unauthorized = (message = '로그인이 필요합니다.') => new ApiError(401, 'UNAUTHORIZED', message);
export const forbidden = (message = '이 작업을 할 권한이 없습니다.') => new ApiError(403, 'FORBIDDEN', message);
export const emailNotVerified = () => new ApiError(403, 'EMAIL_NOT_VERIFIED', '이메일 인증을 마친 뒤에 이용할 수 있습니다. 가입할 때 받은 메일의 링크를 눌러 주세요.');
export const notFound = (message = '찾을 수 없습니다.') => new ApiError(404, 'NOT_FOUND', message);
export const conflict = (code: string, message: string) => new ApiError(409, code, message);
export const payloadTooLarge = (message: string) => new ApiError(413, 'PAYLOAD_TOO_LARGE', message);
export const unsupportedMediaType = (message: string) => new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', message);
export const rateLimited = () => new ApiError(429, 'RATE_LIMITED', '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.');

/** PostgreSQL unique 제약 위반인지 확인한다 (drizzle 이 감싼 오류도 본다). */
export function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err, depth = 0; e && depth < 4; e = (e as { cause?: unknown }).cause, depth++) {
    if ((e as { code?: unknown }).code === '23505') return true;
  }
  return false;
}
