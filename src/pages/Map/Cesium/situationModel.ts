/**
 * 海域综合态势模型（Situation 页数据层）：纯 TS、确定性种子随机、不依赖 Cesium。
 * 三个关注区（核心/警戒/监视）+ 六类编成模板（巡查船队 / 空中巡查 / 商船航线 /
 * 渔船群 / 慢速徘徊嫌疑船 / 过境航班），按模板生成 60+ 目标：
 * 每个目标带军标所需的维度与归属（2525C SIDC 在 symbols.ts 组装）、AIS/航班元数据、
 * 往返航线与航速；越界事件由 simulateEvents 用同一条采样轨道离线算出，
 * 页面按回放时刻推送进事件流。
 *
 * 真实性口径（2026-12 重做）：
 * - 商船航线连接真实港口（Natural Earth ports + 公开港口坐标）：洋山—釜山、青岛—洋山、
 *   连云港—群山、宁波舟山—长崎；航路点逐段用 Natural Earth 1:10m 陆地面校验过不穿岛
 * - 过境航班走真实城市对（浦东—仁川 / 福冈、胶东—仁川、萧山—济州），呼号用航司 ICAO 三字码
 *   + 虚构航班号；巡航高度 FL320–FL370
 * - MMSI 前三位（MID）对应船旗：中国 412/413/414、巴拿马 351–357、利比里亚 636、马绍尔 538、
 *   香港 477、韩国 440/441、日本 431；呼号前缀同样按船旗（B / 3E,H9 / A8,D5 / V7 / VR / DS / 7J）
 * - 渔船按舟山渔场拖网作业（3–5 节，AIS 船名用「省简称拼音 + 港 + YU + 编号」的真实写法）
 * - 「暗船」（徘徊嫌疑 / 违规）不发 AIS，没有 MMSI——雷达跟踪目标只有批号
 */
import { distanceKm } from '@/utils/MapCompute/geodesy';

/* ------------------------------ 确定性随机 ------------------------------ */

/** mulberry32：小而快的种子 PRNG，同种子同序列（刷新不变，演示可复现） */
const mulberry32 = (initial: number) => {
  let seed = initial | 0;
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/* ------------------------------ 关注区 ------------------------------ */

export type ZoneId = 'core' | 'warning' | 'watch';

export interface Zone {
  id: ZoneId;
  polygon: [number, number][];
  /** 墙体/填充 css（palette.ACCENT_CSS.zone 族） */
  css: string;
  peakAlpha: number;
}

const WATCH: [number, number][] = [
  [122.1, 36.6],
  [126.2, 36.3],
  [126.6, 30.4],
  [122.5, 29.9],
];

/** 多边形向质心收缩（层间同心感）：k=1 原样，k=0 全部塌到质心 */
const shrink = (polygon: [number, number][], k: number): [number, number][] => {
  const c = polygon.reduce((acc, p) => [acc[0] + p[0] / polygon.length, acc[1] + p[1] / polygon.length], [0, 0]);
  return polygon.map((p) => [c[0] + (p[0] - c[0]) * k, c[1] + (p[1] - c[1]) * k] as [number, number]);
};

export const ZONES: Zone[] = [
  { id: 'watch', polygon: WATCH, css: '#1e90ff', peakAlpha: 0.1 },
  { id: 'warning', polygon: shrink(WATCH, 0.78), css: '#faad14', peakAlpha: 0.14 },
  { id: 'core', polygon: shrink(WATCH, 0.52), css: '#ff4d4f', peakAlpha: 0.18 },
];

/* ------------------------------ 编成模板 ------------------------------ */

export type Affiliation = 'friend' | 'neutral' | 'unknown' | 'suspect' | 'hostile';
export type TrackKind = 'ship' | 'aircraft';
export type GroupKey = 'escort' | 'patrol' | 'merchant' | 'fisher' | 'loiter' | 'transit';

export interface TargetGroup {
  key: GroupKey;
  kind: TrackKind;
  affiliation: Affiliation;
}

export const GROUPS: Record<GroupKey, TargetGroup> = {
  escort: { key: 'escort', kind: 'ship', affiliation: 'friend' },
  patrol: { key: 'patrol', kind: 'aircraft', affiliation: 'friend' },
  merchant: { key: 'merchant', kind: 'ship', affiliation: 'neutral' },
  fisher: { key: 'fisher', kind: 'ship', affiliation: 'neutral' },
  loiter: { key: 'loiter', kind: 'ship', affiliation: 'suspect' },
  transit: { key: 'transit', kind: 'aircraft', affiliation: 'unknown' },
};

const VESSEL_TYPES = ['Container', 'Bulk Carrier', 'Tanker', 'General Cargo', 'Ro-Ro'];

/** 船旗 → MID 候选与呼号前缀（ITU 分配；权重按东海航线上常见船旗的大致比例） */
const FLAGS: { flag: string; mids: number[]; callsign: string[]; weight: number }[] = [
  { flag: 'CN', mids: [412, 413, 414], callsign: ['B'], weight: 5 },
  {
    flag: 'PA',
    mids: [351, 352, 353, 354, 355, 356, 357, 370, 371, 372, 373],
    callsign: ['3E', 'H9', 'HO'],
    weight: 4,
  },
  { flag: 'LR', mids: [636], callsign: ['A8', 'D5'], weight: 3 },
  { flag: 'MH', mids: [538], callsign: ['V7'], weight: 2 },
  { flag: 'HK', mids: [477], callsign: ['VR'], weight: 2 },
  { flag: 'KR', mids: [440, 441], callsign: ['DS', 'D7'], weight: 2 },
  { flag: 'JP', mids: [431], callsign: ['7J', 'JD'], weight: 1 },
];

/** 过境航班：航司 ICAO 三字码 + 常飞该城市对的机型 */
const AIRLINES: { icao: string; types: string[] }[] = [
  { icao: 'CES', types: ['A320', 'A321', 'A333'] },
  { icao: 'CSN', types: ['A321', 'B738'] },
  { icao: 'KAL', types: ['B738', 'A333', 'B77W'] },
  { icao: 'AAR', types: ['A321', 'A333'] },
  { icao: 'CQH', types: ['A320', 'A321'] },
];

export interface SituationTarget {
  id: string;
  group: GroupKey;
  kind: TrackKind;
  affiliation: Affiliation;
  /** 航速（节）与巡航高度（米，船为 0） */
  knots: number;
  altitude: number;
  /** 往返航线（度） */
  route: [number, number][];
  /** 回放起点在往返环线上的相位（秒）：同一航线上的船不会在 t=0 全挤在港口 */
  phaseSec?: number;
  /** AIS / 航班元数据（详情卡直读）。飞行高度层不单列：详情卡由 altitude 换算 FL，避免两处口径不一 */
  meta: {
    mmsi?: string;
    /** AIS 船名（ASCII，与真实 AIS 一致） */
    name?: string;
    /** 船旗（ISO 3166-1 alpha-2，由 MMSI 的 MID 推出） */
    flag?: string;
    callsign?: string;
    vessel?: string;
    flight?: string;
    airType?: string;
    lengthM?: number;
  };
}

const KNOT_KMH = 1.852;

/** 往返闭环：waypoints 正向 + 反向（去掉首尾重复），循环播放的轨迹源 */
const loopOf = (route: [number, number][]) => [...route, ...route.slice(0, -1).reverse()];

/** 航线上按地速推进 t 秒后的位置（线性插值；与页面 SampledPositionProperty 同一条采样源） */
export const positionAt = (target: SituationTarget, seconds: number): [number, number] => {
  const loop = loopOf(target.route);
  // 每段耗时 = 段长 km / (节 × 1.852) 小时 → 秒
  const legs: number[] = [];
  let total = 0;
  for (let i = 0; i < loop.length; i++) {
    const next = loop[(i + 1) % loop.length];
    const leg = (distanceKm(loop[i], next) / (target.knots * KNOT_KMH)) * 3600;
    legs.push(leg);
    total += leg;
  }
  let t = (seconds + (target.phaseSec ?? 0)) % total;
  for (let i = 0; i < legs.length; i++) {
    if (t <= legs[i]) {
      const next = loop[(i + 1) % loop.length];
      const k = legs[i] === 0 ? 0 : t / legs[i];
      return [loop[i][0] + (next[0] - loop[i][0]) * k, loop[i][1] + (next[1] - loop[i][1]) * k];
    }
    t -= legs[i];
  }
  return loop[0];
};

/* ------------------------------ 舰队生成 ------------------------------ */

const jitter = (rand: () => number, spread: number) => (rand() - 0.5) * 2 * spread;

/**
 * 生成整支演示舰队（确定性）。
 * 数量口径：警戒舰 9（3 群 × 3）、空中巡逻 8（4 双机）、商船航线 16、渔船 18、
 * 徘徊嫌疑船 3、不明直飞 5 → 59 目标 + 2 条直插核心区的敌意航线（事件流的来源）= 61。
 */
export const buildFleet = (seed = 20261018): SituationTarget[] => {
  const rand = mulberry32(seed);
  const targets: SituationTarget[] = [];
  const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)];
  const digits = (n: number) => String(Math.floor(rand() * 10 ** n)).padStart(n, '0');
  const letters = (n: number) =>
    Array.from({ length: n }, () => String.fromCharCode(65 + Math.floor(rand() * 26))).join('');
  const flagOf = () => {
    const total = FLAGS.reduce((sum, f) => sum + f.weight, 0);
    let r = rand() * total;
    return FLAGS.find((f) => (r -= f.weight) < 0) ?? FLAGS[0];
  };
  /** MMSI = MID(3) + 6 位；呼号 = 船旗前缀 + 字母数字 */
  const ais = (flag = flagOf()) => ({
    mmsi: `${pick(flag.mids)}${digits(6)}`,
    flag: flag.flag,
    callsign: `${pick(flag.callsign)}${letters(2)}${digits(1)}`,
  });
  const CHINA = FLAGS[0];
  const push = (t: SituationTarget) => targets.push(t);

  // 警戒舰群：3 个环形站位群（core 区外围三角）
  const anchors: [number, number][] = [
    [123.4, 34.2],
    [125.1, 32.8],
    [123.9, 31.6],
  ];
  anchors.forEach((anchor, g) => {
    for (let i = 0; i < 3; i++) {
      const base: [number, number] = [anchor[0] + jitter(rand, 0.5), anchor[1] + jitter(rand, 0.4)];
      push({
        id: `V-E${g + 1}${i + 1}`,
        group: 'escort',
        kind: 'ship',
        affiliation: 'friend',
        knots: 12 + Math.round(rand() * 8),
        altitude: 0,
        route: [base, [base[0] + 0.5 + jitter(rand, 0.2), base[1] + 0.35], [base[0] + 0.2, base[1] - 0.45]],
        phaseSec: Math.round(rand() * 6 * 3600),
        meta: {
          ...ais(CHINA),
          vessel: 'Patrol Vessel',
          lengthM: 88 + Math.round(rand() * 40),
        },
      });
    }
  });

  // 空中巡逻：4 条跑道形往返线（race-track）
  const patrolAnchors: [number, number][] = [
    [123.6, 35.4],
    [125.4, 33.6],
    [124.2, 31.4],
    [122.9, 33.8],
  ];
  patrolAnchors.forEach((anchor, g) => {
    for (let i = 0; i < 2; i++) {
      const y = anchor[1] + jitter(rand, 0.3) + i * 0.22;
      push({
        id: `A-P${g + 1}${i + 1}`,
        group: 'patrol',
        kind: 'aircraft',
        affiliation: 'friend',
        knots: 130 + Math.round(rand() * 20),
        altitude: 900 + Math.round(rand() * 900),
        route: [
          [anchor[0] - 1.1, y],
          [anchor[0] + 1.1, y + jitter(rand, 0.15)],
        ],
        phaseSec: Math.round(rand() * 3600),
        meta: { flight: `PAT-${g + 1}${i + 1}`, airType: 'Y-12' },
      });
    }
  });

  // 商船航线：四条连接真实港口的航线各 4 艘（分道通航：去程/回程各偏一侧 2–3 海里）
  const lanes: [number, number][][] = [
    // 洋山 → 济州岛以南 → 朝鲜海峡 → 釜山（绕开济州岛与巨文岛，去程 / 回程偏移后同样不触陆）
    [
      [122.08, 30.6],
      [122.3, 30.56],
      [122.8, 30.6],
      [124.4, 31.9],
      [126.2, 32.95],
      [127.2, 33.3],
      [128.4, 34.25],
      [128.95, 34.72],
      [129.06, 35.03],
    ],
    // 青岛 → 洋山（沿海南北向）
    [
      [120.42, 35.98],
      [120.95, 35.6],
      [121.9, 34.6],
      [122.55, 32.6],
      [122.6, 31.25],
      [122.25, 30.55],
    ],
    // 连云港 → 群山
    [
      [119.55, 34.78],
      [120.5, 35.0],
      [123.0, 35.4],
      [125.6, 35.7],
      [126.35, 35.95],
    ],
    // 宁波舟山（虾峙门外）→ 五岛列岛南 → 长崎
    [
      [122.38, 29.76],
      [122.6, 29.74],
      [123.1, 29.9],
      [124.6, 30.7],
      [126.8, 31.75],
      [128.4, 32.25],
      [129.3, 32.5],
      [129.72, 32.7],
    ],
  ];
  lanes.forEach((lane, laneIdx) => {
    for (let i = 0; i < 4; i++) {
      const offset = (i % 2 === 0 ? 1 : -1) * (0.03 + rand() * 0.02);
      const route = lane.map(([lng, lat], k) =>
        k === 0 || k === lane.length - 1
          ? ([lng, lat] as [number, number])
          : ([lng + offset, lat - offset] as [number, number]),
      );
      const vessel = pick(VESSEL_TYPES);
      push({
        id: `V-M${laneIdx + 1}${i + 1}`,
        group: 'merchant',
        kind: 'ship',
        affiliation: 'neutral',
        knots: vessel === 'Container' ? 16 + Math.round(rand() * 5) : 11 + Math.round(rand() * 4),
        altitude: 0,
        route,
        phaseSec: Math.round(rand() * 40 * 3600),
        meta: {
          ...ais(),
          vessel,
          lengthM: vessel === 'Container' ? 260 + Math.round(rand() * 110) : 160 + Math.round(rand() * 90),
        },
      });
    }
  });

  // 渔船群：舟山渔场两簇拖网作业（拖速 3–5 节，短边往返）
  const PORTS = ['DAI', 'PU', 'LING', 'SHENG'];
  for (let i = 0; i < 18; i++) {
    const cluster = i < 10 ? [123.25, 30.6] : [124.5, 31.75];
    const base: [number, number] = [cluster[0] + jitter(rand, 0.3), cluster[1] + jitter(rand, 0.3)];
    push({
      id: `V-F${i + 1}`,
      group: 'fisher',
      kind: 'ship',
      affiliation: 'neutral',
      knots: 3 + Math.round(rand() * 2),
      altitude: 0,
      route: [base, [base[0] + 0.09 + jitter(rand, 0.04), base[1] + 0.05], [base[0] - 0.03, base[1] + 0.1]],
      phaseSec: Math.round(rand() * 8 * 3600),
      meta: {
        mmsi: `${pick(CHINA.mids)}${digits(6)}`,
        flag: 'CN',
        name: `ZHE${pick(PORTS)}YU${String(1000 + Math.floor(rand() * 89000)).padStart(5, '0')}`,
        vessel: 'Trawler',
        lengthM: 38 + Math.round(rand() * 22),
      },
    });
  }

  // 徘徊嫌疑船：warning 区边缘慢速绕圈
  for (let i = 0; i < 3; i++) {
    const c: [number, number] = [125.3 - i * 0.9, 33.6 + i * 0.5];
    push({
      id: `V-S${i + 1}`,
      group: 'loiter',
      kind: 'ship',
      affiliation: 'suspect',
      knots: 7 + Math.round(rand() * 3),
      altitude: 0,
      route: [
        [c[0] - 0.28, c[1]],
        [c[0], c[1] + 0.22],
        [c[0] + 0.28, c[1] - 0.05],
        [c[0], c[1] - 0.25],
      ],
      // 暗船：关闭 AIS，只有雷达批号，没有 MMSI / 船名
      meta: { callsign: `T-${4100 + i * 7}`, vessel: 'Trawler (AIS off)', lengthM: 55 + i * 4 },
    });
  }

  // 过境航班：真实城市对之间的航路（大致沿公开航路走向），巡航高度 FL320–FL370
  const airways: [number, number][][] = [
    [
      [121.81, 31.14],
      [123.2, 32.9],
      [124.6, 35.2],
      [126.0, 37.0],
      [126.44, 37.45],
    ], // 浦东 → 仁川
    [
      [121.81, 31.14],
      [124.0, 31.6],
      [127.0, 32.6],
      [129.5, 33.4],
    ], // 浦东 → 福冈
    [
      [120.09, 36.36],
      [123.0, 36.8],
      [126.3, 37.3],
    ], // 胶东 → 仁川
    [
      [120.43, 30.23],
      [123.5, 31.8],
      [126.49, 33.51],
    ], // 萧山 → 济州
  ];
  for (let i = 0; i < 5; i++) {
    const airline = pick(AIRLINES);
    push({
      id: `A-T${i + 1}`,
      group: 'transit',
      kind: 'aircraft',
      affiliation: 'unknown',
      knots: 430 + Math.round(rand() * 50),
      altitude: (320 + 10 * Math.floor(rand() * 6)) * 30.48,
      route: airways[i % airways.length],
      phaseSec: Math.round(rand() * 3 * 3600),
      meta: { flight: `${airline.icao}${100 + Math.floor(rand() * 8900)}`, airType: pick(airline.types) },
    });
  }

  // 敌意直插：两条由外向核心区逼近的航线（事件流的主角）
  push({
    id: 'V-X1',
    group: 'loiter',
    kind: 'ship',
    affiliation: 'hostile',
    knots: 16,
    altitude: 0,
    route: [
      [126.4, 36.2],
      [125.2, 34.8],
      [124.4, 33.6],
      [124.1, 32.8],
    ],
    meta: { callsign: 'T-4177', vessel: 'Corvette (AIS off)', lengthM: 89 },
  });
  push({
    id: 'A-X1',
    group: 'transit',
    kind: 'aircraft',
    affiliation: 'hostile',
    knots: 440,
    altitude: 9400,
    route: [
      [128.1, 35.8],
      [125.8, 34.2],
      [124.2, 32.9],
    ],
    meta: { flight: 'T-4180', airType: '—' },
  });

  return targets;
};

/* ------------------------------ 越界事件 ------------------------------ */

export interface ZoneEvent {
  id: string;
  targetId: string;
  /** 事件发生时刻（秒，自回放起点） */
  atSec: number;
  zone: ZoneId;
  kind: 'enter' | 'exit';
  /** 告警级：hostile/suspect 进 warning 以上，或任意目标进 core */
  alert: boolean;
}

const pointInPolygon = (p: [number, number], polygon: [number, number][]) => {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

/** 离线推演越界事件：对每个目标按 stepSec 采样（与地图上同一 positionAt），
 *  记录进出各层的时刻。回放时按 atSec 依序推送，效果即「实时事件流」。 */
export const simulateEvents = (targets: SituationTarget[], durationSec = 12 * 3600, stepSec = 180): ZoneEvent[] => {
  const events: ZoneEvent[] = [];
  targets.forEach((target) => {
    ZONES.forEach((zone) => {
      let inside = pointInPolygon(positionAt(target, 0), zone.polygon);
      for (let t = stepSec; t <= durationSec; t += stepSec) {
        const now = pointInPolygon(positionAt(target, t), zone.polygon);
        if (now !== inside) {
          events.push({
            id: `${target.id}-${zone.id}-${now ? 'in' : 'out'}-${t}`,
            targetId: target.id,
            atSec: t,
            zone: zone.id,
            kind: now ? 'enter' : 'exit',
            alert:
              now &&
              (zone.id === 'core' ||
                ((target.affiliation === 'hostile' || target.affiliation === 'suspect') && zone.id === 'warning')),
          });
          inside = now;
        }
      }
    });
  });
  return events.sort((a, b) => a.atSec - b.atSec);
};

export const DURATION_SECONDS = 12 * 3600;
