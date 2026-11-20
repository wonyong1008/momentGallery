// 요청 검증에 함께 쓰는 zod 스키마와 오류 변환.
import { z } from 'zod';
import {
  CATEGORY_SLUGS,
  EXTERIOR_COLORS,
  EXTERIOR_STYLES,
  INTERIOR_THEMES,
  LIMITS,
  VISIBILITIES,
  handleIssue,
  normalizeHandle,
  isValidAvatar,
  normalizeAvatar,
  type AvatarCustomization,
  cleanSingleLine,
  normalizeCommentBody,
} from '@gallery-town/shared';
import { badRequest } from './lib/errors';

z.config(z.locales.ko());

/** zValidator 훅: 검증에 실패하면 첫 번째 문제를 한국어 400 으로 돌려준다. */
export function onInvalid(result: { success: boolean; error?: unknown }): void {
  if (result.success) return;
  const issue = (result.error as z.ZodError | undefined)?.issues[0];
  if (!issue) throw badRequest();
  const field = issue.path.join('.');
  throw badRequest(field ? `${field}: ${issue.message}` : issue.message);
}

export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

export const emailSchema = z
  .string({ error: '이메일을 입력해 주세요.' })
  .transform(normalizeEmail)
  .pipe(z.email({ error: '이메일 형식이 올바르지 않습니다.' }).max(254, { error: '이메일이 너무 깁니다.' }));

export const passwordSchema = z
  .string({ error: '비밀번호를 입력해 주세요.' })
  .min(LIMITS.passwordMin, { error: `비밀번호는 ${LIMITS.passwordMin}자 이상이어야 합니다.` })
  .max(LIMITS.passwordMax, { error: `비밀번호는 ${LIMITS.passwordMax}자 이하여야 합니다.` });

export const nicknameSchema = z
  .string({ error: '닉네임을 입력해 주세요.' })
  .overwrite(cleanSingleLine)
  .trim()
  .min(LIMITS.nicknameMin, { error: `닉네임은 ${LIMITS.nicknameMin}자 이상이어야 합니다.` })
  .max(LIMITS.nicknameMax, { error: `닉네임은 ${LIMITS.nicknameMax}자 이하여야 합니다.` });

/** 공개 사용자 ID: 앞의 @ 와 공백을 떼고 소문자로 맞춘 뒤 규칙(길이·글자·예약어)을 본다 (D-103) */
export const handleSchema = z
  .string({ error: '공개 ID 를 입력해 주세요.' })
  .max(40)
  .transform(normalizeHandle)
  .superRefine((v, ctx) => {
    const issue = handleIssue(v);
    if (issue) ctx.addIssue({ code: 'custom', message: issue });
  });

/** 팔레트에 있는 색과 목록에 있는 체형·헤어스타일만 허용하고, 모르는 필드는 버린다. */
export const avatarSchema = z
  .custom<unknown>(isValidAvatar, { error: '캐릭터 외형은 제공되는 목록에서만 고를 수 있습니다.' })
  .transform((v): AvatarCustomization => normalizeAvatar(v));

export const galleryFields = {
  title: z.string().overwrite(cleanSingleLine).trim().min(1, { error: '전시관 이름을 입력해 주세요.' }).max(LIMITS.galleryTitleMax),
  description: z.string().overwrite(normalizeCommentBody).max(LIMITS.galleryDescriptionMax),
  category: z.enum(CATEGORY_SLUGS),
  interiorTheme: z.enum(INTERIOR_THEMES),
  exterior: z.enum(EXTERIOR_STYLES),
  exteriorColor: z.enum(EXTERIOR_COLORS),
  /** 이전 클라이언트: true = 전체 공개, false = 비공개. visibility 를 함께 보내면 visibility 가 우선이다 */
  isPublic: z.boolean(),
  visibility: z.enum(VISIBILITIES),
};

export const artworkFields = {
  title: z.string().overwrite(cleanSingleLine).trim().min(1, { error: '작품 제목을 입력해 주세요.' }).max(LIMITS.artworkTitleMax),
  description: z.string().overwrite(normalizeCommentBody).max(LIMITS.artworkDescriptionMax),
  slot: z.number().int().min(0).max(LIMITS.frameSlots - 1),
};


/** 전시관·작품 ID 로 쓸 수 있는 문자만 통과시킨다 (그 밖의 값은 조회하지 않고 404). */
export const isIdLike = (value: string): boolean => /^[A-Za-z0-9_-]{1,80}$/.test(value);
