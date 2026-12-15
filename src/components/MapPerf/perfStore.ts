/**
 * 地图页性能测量（?perf=1 打开）。不开时只有 perfEnabled() 一次字符串判断，地图引擎不挂任何监听。
 *
 * 量的东西与方案里的基线表一一对应：
 * - 首帧：从路由切换（或冷启动的导航起点）到地图引擎第一次出帧的毫秒数
 * - 浏览器帧率：requestAnimationFrame 间隔换算，取中位数和最低 5%（卡顿看后者）
 * - 地图出帧：引擎每秒真正渲染的帧数（Cesium 按需渲染时静止应接近 0）
 * - 长任务：主线程超过 50ms 的任务数与最长一次
 * - JS 堆：Chrome 的 performance.memory（其他浏览器没有则留空）
 */

export type MapEngine = 'cesium' | 'openlayers' | 'amap';

const PERF_KEY = 'map:perf';

/** ?perf=1 打开、?perf=0 关闭；打开后记在本标签页的 sessionStorage 里，点菜单换页（查询串丢失）照样生效 */
export const perfEnabled = (): boolean => {
  if (typeof window === 'undefined') return false;
  const flag = new URLSearchParams(window.location.search).get('perf');
  try {
    if (flag === '1') sessionStorage.setItem(PERF_KEY, '1');
    if (flag === '0') sessionStorage.removeItem(PERF_KEY);
    return sessionStorage.getItem(PERF_KEY) === '1';
  } catch {
    return flag === '1';
  }
};

type PerfState = {
  path: string;
  routeStart: number;
  firstFrame?: { engine: MapEngine; ms: number };
  renders: number[];
};

const state: PerfState = { path: '', routeStart: 0, renders: [] };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

export const subscribePerf = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getPerfState = (): Readonly<PerfState> => state;

/** 路由切换时调用：之后的首帧、长任务都从这一刻算起 */
export const markRouteStart = (path: string, at = performance.now()) => {
  state.path = path;
  state.routeStart = at;
  state.firstFrame = undefined;
  state.renders = [];
  emit();
};

/** 引擎每出一帧调用一次（只在 perfEnabled() 时由各页挂上） */
export const markMapRender = (engine: MapEngine, at = performance.now()) => {
  if (!state.firstFrame) {
    state.firstFrame = { engine, ms: Math.max(0, at - state.routeStart) };
    emit();
  }
  state.renders.push(at);
  // 只留最近 10 秒
  const cutoff = at - 10_000;
  let drop = 0;
  while (drop < state.renders.length && state.renders[drop] < cutoff) drop += 1;
  if (drop) state.renders.splice(0, drop);
};

/** 最近 windowMs 内引擎平均每秒出帧数 */
export const mapRenderRate = (now = performance.now(), windowMs = 2_000) => {
  const from = now - windowMs;
  let count = 0;
  for (let i = state.renders.length - 1; i >= 0 && state.renders[i] >= from; i -= 1) count += 1;
  return (count * 1000) / windowMs;
};

const quantile = (sorted: number[], q: number) => {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};

/** 帧间隔（毫秒）→ 帧率中位数与最低 5%（即间隔的第 95 百分位换算） */
export const summarizeFrameIntervals = (intervals: number[]) => {
  const valid = intervals.filter((ms) => ms > 0 && Number.isFinite(ms)).sort((a, b) => a - b);
  if (!valid.length) return { median: NaN, low5: NaN, frames: 0 };
  return {
    median: 1000 / quantile(valid, 0.5),
    low5: 1000 / quantile(valid, 0.95),
    frames: valid.length,
  };
};

export type PerfSample = {
  path: string;
  firstFrameMs: number | null;
  fpsMedian: number;
  fpsLow5: number;
  mapFps: number;
  longTasks: number;
  longestTaskMs: number;
  heapMb: number | null;
  takenAt: string;
};

const fixed = (value: number | null, digits = 0) =>
  value === null || !Number.isFinite(value) ? '' : value.toFixed(digits);

/** 表头由调用方按语言传入（与 sampleRow 列序一致，共 9 列） */
export const SAMPLE_COLUMN_KEYS = [
  'page',
  'firstFrame',
  'fpsMedian',
  'fpsLow5',
  'mapFps',
  'longTasks',
  'longestTask',
  'heap',
  'time',
] as const;

export const sampleRow = (sample: PerfSample) => [
  sample.path,
  fixed(sample.firstFrameMs),
  fixed(sample.fpsMedian, 1),
  fixed(sample.fpsLow5, 1),
  fixed(sample.mapFps, 1),
  String(sample.longTasks),
  fixed(sample.longestTaskMs),
  fixed(sample.heapMb, 1),
  sample.takenAt,
];

const csvCell = (cell: string) => (/[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell);

export const samplesToTsv = (samples: PerfSample[], header: readonly string[]) =>
  [header, ...samples.map(sampleRow)].map((row) => row.join('\t')).join('\n');

export const samplesToCsv = (samples: PerfSample[], header: readonly string[]) =>
  [header, ...samples.map(sampleRow)].map((row) => row.map(csvCell).join(',')).join('\n');
