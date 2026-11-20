import * as THREE from 'three';
import type { MoveMode } from '@gallery-town/shared';

/** 현재 플레이어 위치. NPC 거리 계산, 건물 LOD, 그림자 조명이 매 프레임 읽는다. */
export const playerPosition = new THREE.Vector3();

/**
 * 내 캐릭터가 향한 방향과 움직임 (0 서 있음 · 1 걷기 · 2 달리기). three/Player 가 매 프레임 적고,
 * 실시간 연결(net/presence)이 정해진 간격으로 읽어 서버에 보낸다 — 프레임마다 보내지 않는다.
 */
export const playerMotion: { yaw: number; mode: MoveMode } = { yaw: 0, mode: 0 };

/**
 * 내 캐릭터를 옮겨 달라는 요청. 장면에 들어선 자리에 다른 사람이 서 있으면 서버가 가까운 빈 자리를 정해 주고(D-138),
 * 실시간 연결(net/presence)이 여기에 적어 두면 three/Player 가 다음 프레임에 그 자리로 옮긴 뒤 비운다.
 */
export const playerWarp: { to: { x: number; z: number } | null } = { to: null };

/**
 * 내 캐릭터가 지금 장면의 시작 자리에 놓였는지. three/Player 가 장면에 들어설 때 켜고 떠날 때 끈다.
 * 실시간 연결은 이것이 켜진 뒤에 Room 에 들어간다 — 그 전에 들어가면 앞 장면의 자리(또는 0,0)를 내 자리로 보내게 된다.
 */
export const playerPlaced = { ready: false };
