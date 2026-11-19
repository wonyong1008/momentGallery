// 걸음걸이: 이동 속도에서 걷기 애니메이션의 빠르기와 크기를 정한다 (플레이어·NPC 공통, 순수 함수).
import { LEG_LENGTH } from './characterDims';

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** 뛰는 속도 (m/s). 이 속도에서 걸음이 가장 크다 */
export const RUN_SPEED_REF = 7.5;
/** 다리를 가장 크게 벌렸을 때의 각도(라디안) 범위 */
const SWING_MIN = 0.6;
const SWING_MAX = 0.85;

/** 한 주기(왼발·오른발 한 번씩) 동안 나아가는 거리(m). 빠를수록 보폭이 커진다. */
export function strideLength(speed: number): number {
  return clamp(0.62 + 0.33 * speed, 0.8, 2.8);
}

/** 걷기 위상이 초당 얼마나 진행하는지(라디안/초). 2π 가 한 주기다. */
export function gaitPhaseRate(speed: number): number {
  return (Math.PI * 2 * speed) / strideLength(speed);
}

/** 걸음의 크기 0(천천히 걷기) ~ 1(달리기) */
export function gaitAmount(speed: number): number {
  return clamp((speed - 1.2) / (RUN_SPEED_REF - 1.2), 0, 1);
}

/** 걸음 크기에 따른 다리 흔들림 각도(라디안) */
export function swingAngle(gait: number): number {
  return SWING_MIN + (SWING_MAX - SWING_MIN) * clamp(gait, 0, 1);
}

/**
 * 다리 길이로 실제 디딜 수 있는 한 주기 거리(m).
 * strideLength 보다 짧으면 그만큼 발이 미끄러져 보인다 (짧은 다리로 빠르게 움직일 때).
 */
export function reachPerCycle(gait: number): number {
  return 4 * LEG_LENGTH * Math.sin(swingAngle(gait));
}
