// XZ 평면 위의 단순 2D 충돌. 구현은 packages/shared 에 있다 — 서버가 실시간 이동을 검증할 때 같은 함수를 쓴다 (D-140).
export { cameraClearance, isBlocked, resolveMovement, type Bounds, type Collider, type Point } from '@gallery-town/shared';
