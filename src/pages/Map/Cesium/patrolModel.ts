/**
 * 巡检任务模型（Trajectory 页的数据层）：长江安庆—铜陵段低空航道巡检。
 * 航线沿 Natural Earth 长江中心线（yangtzeReach.ts）顺流而下、偏北岸 600m，
 * 到铜陵掉头沿南岸逆流返回；高度 450m 上下缓起伏（低空巡检直升机/无人机常用高度）。
 * 覆盖质量按「距沿线基站的传播衰减」分好/中/差三档——安庆、铜陵两站之间的
 * 池州江段距两站都在 35km 以上，是真实存在的覆盖弱区，回放里能看到颜色掉档。
 */
import { distanceKm } from '@/utils/MapCompute/geodesy';
import { YANGTZE_REACH } from './yangtzeReach';

export interface PatrolSample {
  lng: number;
  lat: number;
  alt: number;
  /** 覆盖质量 0..1（颜色编码用） */
  quality: number;
}

/** 沿线地面基站（覆盖质量的参考源）：安庆、铜陵城区（GeoNames 坐标） */
export const BASE_STATIONS: { code: string; lng: number; lat: number }[] = [
  { code: 'AQ-01', lng: 117.0472, lat: 30.5137 },
  { code: 'TL-01', lng: 117.7879, lat: 30.9454 },
];

/** Catmull-Rom 插值：过点平滑 */
const catmull = (p0: number, p1: number, p2: number, p3: number, t: number) =>
  0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t ** 2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3);

/** 覆盖质量：到最近基站的距离 → 传播衰减（低空 450m：20km 内良好，35km 外差） */
export const coverageQuality = (lng: number, lat: number) => {
  const nearest = Math.min(...BASE_STATIONS.map((s) => distanceKm([s.lng, s.lat], [lng, lat])));
  return Math.min(1, Math.max(0, (42 - nearest) / 22));
};

export const qualityColor = (quality: number) => (quality > 0.66 ? '#52c41a' : quality > 0.33 ? '#fadb14' : '#f5222d');

/** 折线按弧长等距重采样（count 个点，含首尾） */
const resample = (line: readonly (readonly [number, number])[], count: number): [number, number][] => {
  const cum = [0];
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + distanceKm([...line[i - 1]], [...line[i]]));
  const total = cum[cum.length - 1];
  const out: [number, number][] = [];
  let seg = 0;
  for (let k = 0; k < count; k++) {
    const d = (k / (count - 1)) * total;
    while (seg < line.length - 2 && cum[seg + 1] < d) seg++;
    const t = (d - cum[seg]) / Math.max(1e-9, cum[seg + 1] - cum[seg]);
    out.push([
      line[seg][0] + (line[seg + 1][0] - line[seg][0]) * t,
      line[seg][1] + (line[seg + 1][1] - line[seg][1]) * t,
    ]);
  }
  return out;
};

/** 沿行进方向向左（正）/右（负）平移 offsetKm：往返两趟分走两岸，回放时不重叠 */
const offsetLine = (line: [number, number][], offsetKm: number): [number, number][] =>
  line.map(([lng, lat], i) => {
    const [a, b] = [line[Math.max(0, i - 1)], line[Math.min(line.length - 1, i + 1)]];
    const kx = 111.32 * Math.cos((lat * Math.PI) / 180);
    const [dx, dy] = [(b[0] - a[0]) * kx, (b[1] - a[1]) * 110.57];
    const len = Math.hypot(dx, dy) || 1;
    return [lng + ((-dy / len) * offsetKm) / kx, lat + ((dx / len) * offsetKm) / 110.57];
  });

/** 生成整条闭合巡检线（确定性：无随机成分，刷新不变）：顺流北岸 → 铜陵掉头 → 逆流南岸 */
export const buildPatrolRoute = (samples = 240): PatrolSample[] => {
  const half = Math.floor(samples / 2);
  const down = offsetLine(resample(YANGTZE_REACH, half), 0.6);
  const up = offsetLine(resample([...YANGTZE_REACH].reverse(), samples - half), 0.6);
  return [...down, ...up].map(([lng, lat], k) => {
    const position = k / samples;
    return {
      lng,
      lat,
      alt: 450 + 45 * Math.sin(position * Math.PI * 6) + 20 * Math.sin(position * Math.PI * 17 + 1.2),
      quality: coverageQuality(lng, lat),
    };
  });
};

/** 用户手绘航线 → 采样（与内置任务同一数据结构）；高度与质量同样按位置计算 */
export const sampleRoute = (waypoints: { longitude: number; latitude: number }[], samples = 220): PatrolSample[] => {
  if (waypoints.length < 2) return [];
  const pts = waypoints.map((p) => [p.longitude, p.latitude] as [number, number]);
  const open: [number, number][] = [pts[0], ...pts, pts[pts.length - 1]];
  const out: PatrolSample[] = [];
  const segments = pts.length - 1;
  for (let k = 0; k < samples; k++) {
    const position = k / (samples - 1);
    const seg = Math.min(segments - 1, Math.floor(position * segments));
    const t = position * segments - seg;
    const i = seg + 1;
    const [lng, lat] = [
      catmull(open[i - 1][0], open[i][0], open[i + 1][0], open[i + 2][0], t),
      catmull(open[i - 1][1], open[i][1], open[i + 1][1], open[i + 2][1], t),
    ];
    out.push({ lng, lat, alt: 450 + 40 * Math.sin(position * Math.PI * 3), quality: coverageQuality(lng, lat) });
  }
  return out;
};

/** 回放节奏：每秒推进 2 个采样点（240 点整圈 2 分钟，相对真实航时约 35 倍速） */
export const SAMPLES_PER_SECOND = 2;

/** 巡航地速（km/h）：轻型巡检直升机常用 140–160km/h，「预计时长」按里程 ÷ 地速估算 */
export const CRUISE_KMH = 150;

/** 任务统计（面板直读）：总里程 / 预计时长 / 三档覆盖占比 / 平均质量 */
export const missionStats = (samples: PatrolSample[]) => {
  let lengthKm = 0;
  for (let i = 1; i < samples.length; i++) {
    lengthKm += distanceKm([samples[i - 1].lng, samples[i - 1].lat], [samples[i].lng, samples[i].lat]);
  }
  const good = samples.filter((s) => s.quality > 0.66).length;
  const fair = samples.filter((s) => s.quality > 0.33 && s.quality <= 0.66).length;
  const poor = samples.filter((s) => s.quality <= 0.33).length;
  return {
    lengthKm,
    durationMin: (lengthKm / CRUISE_KMH) * 60,
    good,
    fair,
    poor,
    avgQuality: samples.reduce((s, p) => s + p.quality, 0) / Math.max(1, samples.length),
  };
};

/** 采样点到起点的累计里程（km）序列（高度剖面图的 x 轴） */
export const cumulativeKm = (samples: PatrolSample[]) => {
  const out: number[] = [0];
  for (let i = 1; i < samples.length; i++) {
    out.push(out[i - 1] + distanceKm([samples[i - 1].lng, samples[i - 1].lat], [samples[i].lng, samples[i].lat]));
  }
  return out;
};
