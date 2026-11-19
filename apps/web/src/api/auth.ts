// 로그인 상태. 세션 자체는 서버의 HttpOnly 쿠키에 있고, 여기에는 화면에 쓸 사용자 정보만 둔다.
import { create } from 'zustand';
import type { AvatarCustomization, UserDto } from '@gallery-town/shared';
import { useGame } from '../store';
import { api, ApiError } from './client';

interface AuthState {
  user: UserDto | null;
  /** 세션 확인이 끝났는지 (끝나기 전에는 로그인 여부를 알 수 없다) */
  ready: boolean;
  /** API 서버에 닿지 않아 로그인 기능을 쓸 수 없는 상태 */
  offline: boolean;
  setUser: (user: UserDto | null) => void;
}

export const useAuth = create<AuthState>((set) => ({
  user: null,
  ready: false,
  offline: false,
  setUser: (user) => set({ user }),
}));

/** 서버가 가진 외형을 이 브라우저에 반영한다 (다른 기기에서 꾸민 모습 복원). */
function adoptAvatar(user: UserDto): void {
  useGame.getState().setAvatar(user.avatar);
}

export async function loadSession(): Promise<void> {
  try {
    const user = await api.session();
    if (user) adoptAvatar(user);
    useAuth.setState({ user, ready: true, offline: false });
  } catch (e) {
    useAuth.setState({ user: null, ready: true, offline: e instanceof ApiError && e.status === 0 });
  }
}

export async function signup(input: { email: string; password: string; nickname: string }): Promise<void> {
  // 비회원으로 꾸민 외형을 그대로 계정에 싣는다.
  const user = await api.signup({ ...input, avatar: useGame.getState().avatar });
  useAuth.setState({ user });
}

export async function login(input: { email: string; password: string }): Promise<void> {
  const user = await api.login(input);
  adoptAvatar(user);
  useAuth.setState({ user });
}

export async function logout(): Promise<void> {
  await api.logout().catch(() => undefined);
  useAuth.setState({ user: null });
}

let saveTimer: number | undefined;

/** 로그인 중이면 외형 변경을 계정에도 저장한다 (연속으로 바꿀 때는 마지막 것만). */
export function saveAvatarToAccount(avatar: AvatarCustomization): void {
  if (!useAuth.getState().user) return;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    api
      .updateMe({ avatar })
      .then((user) => useAuth.setState({ user }))
      .catch(() => undefined);
  }, 600);
}
