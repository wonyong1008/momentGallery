// 공개 사용자 ID (@handle) 규칙 (D-103). 웹(입력 안내)과 API(저장할 때 검증)가 같은 함수를 쓴다.
// 이메일과 별개의 공개 이름이다. 친구가 @아이디로 찾아 그 사람의 전체 공개 전시관을 볼 수 있다.

export const HANDLE_MIN = 3;
export const HANDLE_MAX = 20;
/** 영문 소문자로 시작하고 소문자·숫자·밑줄만 */
export const HANDLE_PATTERN = /^[a-z][a-z0-9_]*$/;

/** 운영·시스템과 헷갈리거나 주소에 쓰이는 이름은 쓸 수 없다 */
export const RESERVED_HANDLES: readonly string[] = [
  'admin',
  'administrator',
  'root',
  'system',
  'operator',
  'official',
  'staff',
  'support',
  'help',
  'moderator',
  'curator',
  'npc',
  'gallerytown',
  'atel',
  'ateul',
  'gallery_town',
  'gallery',
  'galleries',
  'street',
  'plaza',
  'api',
  'me',
  'u',
  'user',
  'users',
  'null',
  'undefined',
];

/** 입력을 저장 형태로: 앞뒤 공백과 맨 앞의 @ 를 떼고 소문자로 */
export function normalizeHandle(input: string): string {
  return input.trim().replace(/^@+/, '').toLowerCase();
}

/** 저장할 수 없는 이유 (사용자에게 보여 주는 문장). 쓸 수 있으면 null. 정리한 값(normalizeHandle)을 넣는다 */
export function handleIssue(handle: string): string | null {
  if (handle.length < HANDLE_MIN || handle.length > HANDLE_MAX) return `공개 ID 는 ${HANDLE_MIN}~${HANDLE_MAX}자입니다.`;
  if (!HANDLE_PATTERN.test(handle)) return '공개 ID 는 영문 소문자로 시작하고 영문 소문자·숫자·밑줄(_)만 쓸 수 있습니다.';
  if (RESERVED_HANDLES.includes(handle)) return '쓸 수 없는 공개 ID 입니다. 다른 ID 를 골라 주세요.';
  return null;
}

/** 검색어를 @아이디 앞부분으로 정리한다. 검색할 수 없는 글자가 있으면 null */
export function handleQuery(input: string): string | null {
  const q = normalizeHandle(input);
  return q.length >= 1 && q.length <= HANDLE_MAX && /^[a-z0-9_]+$/.test(q) ? q : null;
}
