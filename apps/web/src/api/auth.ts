// 로그인 상태. 세션 자체는 서버의 HttpOnly 쿠키에 있고, 여기에는 화면에 쓸 사용자 정보만 둔다.
import { create } from 'zustand';
import type { AvatarCustomization, UserDto } from '@gallery-town/shared';
import { useGame } from '../store';
import { api, ApiError, setSessionLostHandler } from './client';

interface AuthState {
  user: UserDto | null;
  /** 세션 확인이 끝났는지 (끝나기 전에는 로그인 여부를 알 수 없다) */
  ready: boolean;
  /** API 서버에 닿지 않아 로그인 기능을 쓸 수 없는 상태 */
  offline: boolean;
  /** 로그인해 있었는데 서버가 세션을 더 인정하지 않는 상태 (만료, 다른 기기에서 비밀번호 변경 등) */
  sessionExpired: boolean;
  /** 이 브라우저에서 방금 회원 탈퇴를 마쳤다 (완료 안내를 보인다. 다시 로그인·가입하면 지운다) */
  withdrawn: boolean;
  /** 캐릭터 외형을 계정에 저장한 결과. 실패하면 이 브라우저에만 남아 있다는 것을 화면에 알린다 */
  avatarSync: 'idle' | 'saving' | 'saved' | 'failed';
  setUser: (user: UserDto | null) => void;
}

export const useAuth = create<AuthState>((set) => ({
  user: null,
  ready: false,
  offline: false,
  sessionExpired: false,
  withdrawn: false,
  avatarSync: 'idle',
  setUser: (user) => set({ user }),
}));

// 저장 요청이 401 로 거절되면 로그인이 풀린 것이다. 로그인한 것처럼 보이는 화면을 그대로 두지 않는다.
setSessionLostHandler(() => {
  if (useAuth.getState().user) useAuth.setState({ user: null, sessionExpired: true, avatarSync: 'idle' });
});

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
    // 서버에 닿지 않거나(0) 서버가 처리하지 못하면(5xx, 예: DB 중단) 로그아웃된 것처럼 보이지 않게 "연결 안 됨" 으로 둔다.
    useAuth.setState({ user: null, ready: true, offline: e instanceof ApiError && (e.status === 0 || e.status >= 500) });
  }
}

/** 서버의 최신 사용자 정보를 다시 받는다 (이메일 인증을 마친 뒤 등). 캐릭터 외형은 건드리지 않는다. */
export async function refreshUser(): Promise<UserDto | null> {
  const user = await api.session();
  useAuth.setState({ user });
  return user;
}

/**
 * 끊겼던 서버가 다시 닿았을 때 로그인 상태를 맞춘다.
 * 로그인해 있던 화면은 건드리지 않고(입력하던 내용을 지우지 않는다) 사용자 정보만 새로 받으며,
 * 끊긴 동안 계정에 저장하지 못한 캐릭터 외형이 있으면 서버 값으로 덮어쓰지 않고 다시 저장한다.
 */
export async function resyncAfterReconnect(): Promise<void> {
  const { user, avatarSync } = useAuth.getState();
  if (!user) return loadSession();
  try {
    const fresh = await refreshUser();
    if (!fresh) useAuth.setState({ sessionExpired: true, avatarSync: 'idle' });
    else if (avatarSync === 'failed') saveAvatarToAccount(useGame.getState().avatar);
  } catch {
    // 아직 불안정하다. 다음 주기에 다시 시도한다.
  }
}

export async function signup(input: { email: string; password: string; nickname: string }): Promise<void> {
  // 비회원으로 꾸민 외형을 그대로 계정에 싣는다.
  const user = await api.signup({ ...input, avatar: useGame.getState().avatar });
  useAuth.setState({ user, sessionExpired: false, withdrawn: false, avatarSync: 'idle' });
}

export async function login(input: { email: string; password: string }): Promise<void> {
  const user = await api.login(input);
  adoptAvatar(user);
  useAuth.setState({ user, sessionExpired: false, withdrawn: false, avatarSync: 'idle' });
}

export async function logout(): Promise<void> {
  await api.logout().catch(() => undefined);
  useAuth.setState({ user: null, sessionExpired: false, avatarSync: 'idle' });
}

/**
 * 회원 탈퇴 (D-173). 서버가 계정과 세션을 지우고 쿠키를 지운다. 실패하면(비밀번호 틀림 등) 오류를 그대로 던지고 로그인 상태를 바꾸지 않는다.
 * 성공하면 로그아웃 상태로 바꾼다 — 실시간 연결은 서버가 끊고 브라우저가 손님으로 다시 잇는다
 */
export async function withdrawAccount(password: string): Promise<void> {
  await api.withdraw(password);
  window.clearTimeout(saveTimer);
  useAuth.setState({ user: null, sessionExpired: false, withdrawn: true, avatarSync: 'idle' });
}

let saveTimer: number | undefined;

/** 로그인 중이면 외형 변경을 계정에도 저장한다 (연속으로 바꿀 때는 마지막 것만). */
export function saveAvatarToAccount(avatar: AvatarCustomization): void {
  if (!useAuth.getState().user) return;
  window.clearTimeout(saveTimer);
  useAuth.setState({ avatarSync: 'saving' });
  saveTimer = window.setTimeout(() => {
    api
      .updateMe({ avatar })
      .then((user) => useAuth.setState({ user, avatarSync: 'saved' }))
      // 실패를 숨기지 않는다: 바뀐 모습은 이 브라우저에만 있고 계정에는 없다.
      .catch(() => useAuth.getState().user && useAuth.setState({ avatarSync: 'failed' }));
  }, 600);
}
