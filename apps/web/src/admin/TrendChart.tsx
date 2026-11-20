// 날짜별 막대 차트 (한 지표만). 막대 위에 올리면 그날의 값을 보여 주고, 표로도 볼 수 있다.
// 한 차트에 한 지표만 그린다 — 크기가 다른 지표(방문·검색 등)를 한 축에 섞지 않고 위에서 지표를 고른다.
import { useMemo, useState } from 'react';

export interface TrendDatum {
  day: string;
  value: number;
}

const W = 640;
const H = 200;
const PAD = { top: 12, right: 8, bottom: 26, left: 34 };
const GAP = 2;

/** 0 부터 시작하는 보기 좋은 최대값 (1·2·5 단위) */
function niceMax(v: number): number {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

const md = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;

export function TrendChart({ data, label, unit = '' }: { data: TrendDatum[]; label: string; unit?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const max = useMemo(() => niceMax(Math.max(0, ...data.map((d) => d.value))), [data]);
  const total = data.reduce((n, d) => n + d.value, 0);
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const step = plotW / Math.max(data.length, 1);
  const barW = Math.max(2, step - GAP);
  const y = (v: number) => PAD.top + plotH - (v / max) * plotH;
  const ticks = [0, max / 2, max];
  // 날짜 표시는 처음·가운데·끝 (7일이면 모두)
  const labelEvery = data.length <= 7 ? 1 : Math.ceil(data.length / 6);
  const hovered = hover === null ? null : data[hover];

  return (
    <figure className="trend">
      <figcaption>
        <span>
          {label} <b>{total.toLocaleString('ko-KR')}</b>
          {unit}
        </span>
        <button type="button" className="link" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable}>
          {asTable ? '차트로 보기' : '표로 보기'}
        </button>
      </figcaption>
      {asTable ? (
        <div className="table-scroll">
          <table className="mini-table">
            <thead>
              <tr>
                <th>날짜</th>
                <th>{label}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.day}>
                  <td>{d.day}</td>
                  <td className="num">{d.value.toLocaleString('ko-KR')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="trend-plot" onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label} 날짜별 막대 차트, 합계 ${total}`}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} className="grid" />
                <text x={PAD.left - 6} y={y(t)} className="axis" textAnchor="end" dominantBaseline="middle">
                  {Number.isInteger(t) ? t.toLocaleString('ko-KR') : t.toFixed(1)}
                </text>
              </g>
            ))}
            {data.map((d, i) => {
              const x = PAD.left + i * step + GAP / 2;
              const h = Math.max(0, y(0) - y(d.value));
              const r = Math.min(4, barW / 2, h);
              const top = y(0) - h;
              // 위쪽 모서리만 둥글고 아래는 기준선에 붙는다
              const path = h > 0 ? `M${x},${y(0)} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${y(0)} Z` : '';
              return (
                <g key={d.day}>
                  {path && <path d={path} className={hover === i ? 'bar on' : 'bar'} />}
                  {i % labelEvery === 0 || i === data.length - 1 ? (
                    <text x={x + barW / 2} y={H - 8} className="axis" textAnchor="middle">
                      {md(d.day)}
                    </text>
                  ) : null}
                  {/* 막대보다 넓은 감지 영역 */}
                  <rect x={PAD.left + i * step} y={PAD.top} width={step} height={plotH} fill="transparent" onMouseEnter={() => setHover(i)} onTouchStart={() => setHover(i)} />
                </g>
              );
            })}
          </svg>
          {hovered && hover !== null && (
            <div className="trend-tip" style={{ left: `${((PAD.left + (hover + 0.5) * step) / W) * 100}%` }} role="status">
              <span>{hovered.day}</span>
              <b>
                {hovered.value.toLocaleString('ko-KR')}
                {unit}
              </b>
            </div>
          )}
        </div>
      )}
    </figure>
  );
}
