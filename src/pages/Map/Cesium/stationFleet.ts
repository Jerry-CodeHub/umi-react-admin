/**
 * 全国站网（GeoHash 页的「全国」数据源）：不再用省级簇高斯散布合成，
 * 而是取 Natural Earth 中国大陆建成区多边形、按 5km 网格布站（urbanStations.ts，由
 * scripts/build-map-data.mjs 生成）。监测站网密度跟着城镇化走，胡焕庸线两侧的落差
 * 是数据自己长出来的，不是手调的权重。
 */
import { URBAN_STATIONS } from './urbanStations';

export type HuSide = 'east' | 'west';

export interface FleetStation {
  lng: number;
  lat: number;
  /** 位于胡焕庸线哪一侧 */
  side: HuSide;
}

/** 胡焕庸线：黑河 → 腾冲（地理学上的人口密度分界线，1935） */
export const HU_LINE: [number, number][] = [
  [127.49, 50.25],
  [98.49, 25.02],
];

const unit = (lng: number, lat: number): [number, number, number] => {
  const [a, b] = [(lng * Math.PI) / 180, (lat * Math.PI) / 180];
  return [Math.cos(b) * Math.cos(a), Math.cos(b) * Math.sin(a), Math.sin(b)];
};
const [HU_A, HU_B] = HU_LINE.map(([lng, lat]) => unit(lng, lat));
/** 大圆平面法向量（黑河 × 腾冲）：点与法向量点积为正即在东南侧 */
const HU_NORMAL: [number, number, number] = [
  HU_A[1] * HU_B[2] - HU_A[2] * HU_B[1],
  HU_A[2] * HU_B[0] - HU_A[0] * HU_B[2],
  HU_A[0] * HU_B[1] - HU_A[1] * HU_B[0],
];

/** 点在胡焕庸线东南（east）还是西北（west）。按大圆判定（地图上画的也是测地线），
 *  而不是经纬度平面直线——后者会把太原、石家庄一带错划到西北 */
export const huSide = (lng: number, lat: number): HuSide => {
  const p = unit(lng, lat);
  return p[0] * HU_NORMAL[0] + p[1] * HU_NORMAL[1] + p[2] * HU_NORMAL[2] > 0 ? 'east' : 'west';
};

export const toFleetStation = (lng: number, lat: number): FleetStation => ({ lng, lat, side: huSide(lng, lat) });

let cache: FleetStation[] | undefined;

/** 全国建成区站网（约 4.6k 站，确定性、只算一次） */
export const buildStationFleet = (): FleetStation[] => {
  if (!cache) {
    cache = [];
    for (let i = 0; i < URBAN_STATIONS.length; i += 2)
      cache.push(toFleetStation(URBAN_STATIONS[i], URBAN_STATIONS[i + 1]));
  }
  return cache;
};

/** 胡焕庸线两侧的站数占比 */
export const huShare = (stations: readonly FleetStation[]) => {
  const east = stations.filter((s) => s.side === 'east').length;
  return { east, west: stations.length - east, eastRatio: stations.length ? east / stations.length : 0 };
};
