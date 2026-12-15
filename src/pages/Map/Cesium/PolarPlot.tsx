/**
 * 天线方向图（纯 SVG 极坐标）：正北朝上、顺时针，与地图上的覆盖带同一方位约定。
 * 曾用 @ant-design/plots 的 Radar：为一张 210px 的小图把整套 G2（约 1MB、gzip 后 290KB）
 * 拉进三维测向页的首屏包；这里几十行 SVG 画同样的内容，还多了方位刻度和距离环读数。
 */
import { useMemo } from 'react';

export interface PolarSeries {
  key: string;
  label: string;
  color: string;
  /** 各方位的作用距离：azimuthDeg 自正北顺时针 */
  points: { azimuthDeg: number; rangeKm: number }[];
}

const SIZE = 200;
const C = SIZE / 2;
const R = C - 18;

/** 距离环的刻度：取 50/100/200/500 km 一类的整数步长，3–4 圈 */
export const ringStep = (maxKm: number) => {
  const raw = maxKm / 3;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const unit = [1, 2, 5, 10].find((k) => k * pow >= raw) ?? 10;
  return unit * pow;
};

const toXY = (azimuthDeg: number, r: number) => {
  const a = (azimuthDeg * Math.PI) / 180;
  return [C + r * Math.sin(a), C - r * Math.cos(a)] as const;
};

export default function PolarPlot({ series }: { series: PolarSeries[] }) {
  const { step, maxKm } = useMemo(() => {
    const peak = Math.max(1, ...series.flatMap((s) => s.points.map((p) => p.rangeKm)));
    const st = ringStep(peak);
    return { step: st, maxKm: Math.ceil(peak / st) * st };
  }, [series]);
  const rings = Array.from({ length: Math.round(maxKm / step) }, (_, i) => (i + 1) * step);
  const scale = (km: number) => (km / maxKm) * R;

  return (
    <div>
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="block w-full" role="img" aria-label="polar">
        {rings.map((km) => (
          <circle key={km} cx={C} cy={C} r={scale(km)} fill="none" stroke="currentColor" strokeOpacity={0.14} />
        ))}
        {Array.from({ length: 12 }, (_, i) => i * 30).map((deg) => {
          const [x, y] = toXY(deg, R);
          return <line key={deg} x1={C} y1={C} x2={x} y2={y} stroke="currentColor" strokeOpacity={0.1} />;
        })}
        {series.map((s) => (
          <polygon
            key={s.key}
            points={s.points.map((p) => toXY(p.azimuthDeg, scale(p.rangeKm)).join(',')).join(' ')}
            fill={s.color}
            fillOpacity={0.12}
            stroke={s.color}
            strokeWidth={1.4}
            strokeLinejoin="round"
          />
        ))}
        {(['N', 'E', 'S', 'W'] as const).map((label, i) => {
          const [x, y] = toXY(i * 90, R + 10);
          return (
            <text
              key={label}
              x={x}
              y={y}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={9}
              fill="currentColor"
              fillOpacity={0.6}
            >
              {label}
            </text>
          );
        })}
        {rings.map((km) => (
          <text
            key={`t${km}`}
            x={C + 2}
            y={C - scale(km) + 8}
            fontSize={7.5}
            fill="currentColor"
            fillOpacity={0.45}
            className="font-mono"
          >
            {km}
          </text>
        ))}
      </svg>
      <div className="mt-1 flex flex-wrap justify-center gap-x-3 gap-y-0.5 text-[11px]">
        {series.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1 opacity-80">
            <span className="inline-block h-0.5 w-3" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
        <span className="font-mono opacity-50">km</span>
      </div>
    </div>
  );
}
