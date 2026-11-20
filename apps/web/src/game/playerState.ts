import * as THREE from 'three';
import type { MoveMode } from '@gallery-town/shared';

/** 현재 플레이어 위치. NPC 거리 계산, 건물 LOD, 그림자 조명이 매 프레임 읽는다. */
export const playerPosition = new THREE.Vector3();

/**
 * 내 캐릭터가 향한 방향과 움직임 (0 서 있음 · 1 걷기 · 2 달리기). three/Player 가 매 프레임 적고,
 * 실시간 연결(net/presence)이 정해진 간격으로 읽어 서버에 보낸다 — 프레임마다 보내지 않는다.
 */
export const playerMotion: { yaw: number; mode: MoveMode } = { yaw: 0, mode: 0 };
