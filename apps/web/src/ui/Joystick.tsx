import { useEffect, useRef, useState } from 'react';
import { input } from '../game/input';

const RADIUS = 46;

/** 모바일용 가상 조이스틱. 위로 밀면 앞으로 걷는다. */
export function Joystick() {
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const pointer = useRef<number | null>(null);
  const base = useRef<HTMLDivElement>(null);

  const update = (clientX: number, clientY: number) => {
    const rect = base.current!.getBoundingClientRect();
    let dx = clientX - (rect.left + rect.width / 2);
    let dy = clientY - (rect.top + rect.height / 2);
    const len = Math.hypot(dx, dy);
    if (len > RADIUS) {
      dx = (dx / len) * RADIUS;
      dy = (dy / len) * RADIUS;
    }
    setKnob({ x: dx, y: dy });
    input.joyX = dx / RADIUS;
    input.joyY = -dy / RADIUS;
  };
  const release = () => {
    pointer.current = null;
    setKnob({ x: 0, y: 0 });
    input.joyX = 0;
    input.joyY = 0;
  };
  useEffect(() => release, []);

  return (
    <div
      ref={base}
      className="joystick"
      aria-label="이동 조이스틱"
      onPointerDown={(e) => {
        pointer.current = e.pointerId;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // 일부 브라우저·입력 장치에서는 캡처가 실패할 수 있다. 캡처 없이도 조작은 된다.
        }
        update(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (e.pointerId === pointer.current) update(e.clientX, e.clientY);
      }}
      onPointerUp={release}
      onPointerCancel={release}
    >
      <div className="joystick-knob" style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }} />
    </div>
  );
}
