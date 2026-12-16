import { readBuildGlobal } from '@/utils/buildGlobals';
import type { CellDataset } from '../Shared/cellData';
import type { TrackingArea } from '../Shared/tacData';

/** 高德版和开放底图版共用的地图接口：页面只管数据和状态，底图换谁都一样 */
/** 高德 Key 放在这个轻量模块里：页面判断用哪张底图时不必加载高德版的代码 */
export const hasAmapKey = () => Boolean(readBuildGlobal('AMAP_KEY'));

export interface TacMapProps {
  /** 小区数据还没到时为空：底图先建起来拉瓦片，数据到了再叠跟踪区 */
  ds?: CellDataset;
  tacs: TrackingArea[];
  selected?: TrackingArea;
  hoveredKey?: string;
  dark: boolean;
  onSelect: (key: string | undefined) => void;
  onHover: (key: string | undefined) => void;
  /** 地图出了第一帧：用来关加载遮罩、给 ?perf=1 计时 */
  onReady?: () => void;
  onError?: (reason: string) => void;
}

const R = 6378137;
/** 墨卡托米坐标转回经纬度（高德接口要经纬度） */
export const toLngLat = ([x, y]: [number, number]): [number, number] => [
  (x / R) * (180 / Math.PI),
  (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * (180 / Math.PI),
];
