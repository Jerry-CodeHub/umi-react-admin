/**
 * 地图演示数据管线：把公开、可再分发的地理数据加工成仓库里的三份生成文件。
 *
 * 数据源（下载后用参数传入路径，本脚本不联网）：
 * - GeoNames cities1000（CC BY 4.0，https://www.geonames.org/）
 *     npm 包 cities-with-1000@1.0.4 内的 cities1000.txt；npm 包 cities.json@1.1.67 内的 cities.json
 * - Natural Earth 1:10m（公有领域，https://www.naturalearthdata.com/）
 *     ne_10m_urban_areas / ne_10m_admin_0_countries / ne_10m_rivers_lake_centerlines
 *     取自 https://github.com/nvkelso/natural-earth-vector 的 geojson 目录
 *
 * 产物（确定性：同输入同输出，无当前时间、无 Math.random）：
 * - src/demo/deviceSites.ts                    34 座城市各 24 个真实站址（建成区网格 + 周边真实城镇）
 * - src/pages/Map/Cesium/urbanStations.ts      全国建成区站网（Natural Earth 城区多边形内 5km 网格）
 * - src/pages/Map/Cesium/yangtzeReach.ts       长江安庆—铜陵段中心线（Natural Earth 河流中心线）
 *
 * 用法：
 *   node scripts/build-map-data.mjs \
 *     --cities1000 <cities1000.txt> --cities-json <cities.json> --ne-dir <含上述 geojson 的目录>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(
  process.argv
    .slice(2)
    .reduce((pairs, value, i, all) => (i % 2 === 0 ? [...pairs, [value.replace(/^--/, ''), all[i + 1]]] : pairs), []),
);
for (const key of ['cities1000', 'cities-json', 'ne-dir']) {
  if (!args[key]) throw new Error(`missing --${key}`);
}
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const ne = (name) => readJson(join(args['ne-dir'], `ne_10m_${name}.geojson`));

/* ------------------------------ 几何工具 ------------------------------ */

const RAD = Math.PI / 180;
const distanceKm = ([lng1, lat1], [lng2, lat2]) => {
  const a =
    Math.sin(((lat2 - lat1) * RAD) / 2) ** 2 +
    Math.cos(lat1 * RAD) * Math.cos(lat2 * RAD) * Math.sin(((lng2 - lng1) * RAD) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
};
const inRing = ([x, y], ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const bboxOf = (rings) => {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  rings[0].forEach(([x, y]) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  });
  return [minX, minY, maxX, maxY];
};
/** MultiPolygon/Polygon → [{ rings, bbox }]，带外包框加速点内判断 */
const polygonsOf = (geometry) =>
  (geometry.type === 'MultiPolygon' ? geometry.coordinates : [geometry.coordinates]).map((rings) => ({
    rings,
    bbox: bboxOf(rings),
  }));
const inPolygon = (p, { rings, bbox }) =>
  p[0] >= bbox[0] &&
  p[0] <= bbox[2] &&
  p[1] >= bbox[1] &&
  p[1] <= bbox[3] &&
  inRing(p, rings[0]) &&
  !rings.slice(1).some((h) => inRing(p, h));

/* ------------------------------ 确定性随机 ------------------------------ */

const hash = (text) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
};
const rngOf = (seed) => {
  let s = hash(seed) | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const round = (value, digits) => Math.round(value * 10 ** digits) / 10 ** digits;

/* ------------------------------ 读入数据 ------------------------------ */

// 中国大陆国界（Natural Earth 把港澳台单列，这里只取 CHN，站址不落到境外）
const china = polygonsOf(ne('admin_0_countries').features.find((f) => f.properties.ADM0_A3 === 'CHN').geometry);
const inChina = (p) => china.some((poly) => inPolygon(p, poly));

const urban = ne('urban_areas')
  .features.flatMap((f) => polygonsOf(f.geometry))
  .filter((poly) => {
    const c = [(poly.bbox[0] + poly.bbox[2]) / 2, (poly.bbox[1] + poly.bbox[3]) / 2];
    return c[0] > 73 && c[0] < 136 && c[1] > 18 && c[1] < 54 && inChina(c);
  });

// GeoNames 城镇点：两份 cities1000 衍生包取并集，1.5km 内去重
const towns = [];
const addTown = (lng, lat) => {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
  if (towns.some((t) => Math.abs(t[0] - lng) < 0.02 && Math.abs(t[1] - lat) < 0.02 && distanceKm(t, [lng, lat]) < 1.5))
    return;
  towns.push([lng, lat]);
};
readFileSync(args.cities1000, 'utf8')
  .split('\n')
  .map((line) => line.split('\t'))
  .filter((cols) => cols[8] === 'CN')
  .forEach((cols) => addTown(Number(cols[5]), Number(cols[4])));
readJson(args['cities-json'])
  .filter((c) => c.country === 'CN')
  .forEach((c) => addTown(Number(c.lng), Number(c.lat)));
const chinaTowns = towns.filter((t) => inChina(t));

/* ------------------------------ 1. 设备站址 ------------------------------ */

const catalog = readFileSync(join(ROOT, 'src/demo/catalog.ts'), 'utf8');
const cities = [...catalog.matchAll(/code: '(\w+)'.*?lng: ([\d.]+), lat: ([\d.]+)/g)].map((m) => ({
  code: m[1],
  centre: [Number(m[2]), Number(m[3])],
}));
if (cities.length !== 34) throw new Error(`expected 34 cities in catalog.ts, got ${cities.length}`);

const SITES_PER_CITY = 24;
const URBAN_RADIUS_KM = 40;
const TOWN_RADIUS_KM = 60;
const MIN_SPACING_KM = 3.5;

/** 在一个多边形里按 spacingKm 的网格撒点（格内抖动，避免一眼看出是网格） */
const gridIn = (poly, spacingKm, rand) => {
  const out = [];
  const dLat = spacingKm / 111;
  const dLng = spacingKm / (111 * Math.cos(((poly.bbox[1] + poly.bbox[3]) / 2) * RAD));
  for (let lat = poly.bbox[1] + dLat / 2; lat < poly.bbox[3]; lat += dLat) {
    for (let lng = poly.bbox[0] + dLng / 2; lng < poly.bbox[2]; lng += dLng) {
      const p = [lng + (rand() - 0.5) * dLng * 0.8, lat + (rand() - 0.5) * dLat * 0.8];
      if (inPolygon(p, poly)) out.push(p);
    }
  }
  return out;
};

const deviceSites = {};
for (const { code, centre } of cities) {
  const rand = rngOf(`device-sites:${code}`);
  const candidates = [];
  urban
    .filter(
      (poly) =>
        distanceKm(centre, [(poly.bbox[0] + poly.bbox[2]) / 2, (poly.bbox[1] + poly.bbox[3]) / 2]) <
        URBAN_RADIUS_KM + 30,
    )
    .forEach((poly) =>
      gridIn(poly, 2, rand).forEach((p) => {
        const d = distanceKm(centre, p);
        if (d <= URBAN_RADIUS_KM && inChina(p)) candidates.push({ p, weight: 3 / (1 + d / 10) });
      }),
    );
  chinaTowns.forEach((p) => {
    const d = distanceKm(centre, p);
    if (d <= TOWN_RADIUS_KM) candidates.push({ p, weight: 1 / (1 + d / 35) });
  });
  // 加权无放回抽样（A-Res：key = u^(1/w)，取大者），再按最小间距贪心落站
  const ordered = candidates.map((c) => ({ ...c, key: rand() ** (1 / c.weight) })).sort((a, b) => b.key - a.key);
  const picked = [];
  for (const spacing of [MIN_SPACING_KM, 2, 0.8]) {
    for (const c of ordered) {
      if (picked.length >= SITES_PER_CITY) break;
      if (picked.every((q) => distanceKm(q, c.p) >= spacing)) picked.push(c.p);
    }
  }
  if (picked.length < SITES_PER_CITY) throw new Error(`${code}: only ${picked.length} sites`);
  deviceSites[code] = picked.map(([lng, lat]) => [round(lng, 4), round(lat, 4)]);
}

/* ------------------------------ 2. 全国建成区站网 ------------------------------ */

const URBAN_SPACING_KM = 5;
const urbanStations = [];
urban.forEach((poly, i) => {
  const rand = rngOf(`urban:${i}`);
  const points = gridIn(poly, URBAN_SPACING_KM, rand);
  if (points.length === 0) {
    // 小于一个网格的城区：在外包框里找一个落在多边形内的点，保证每片建成区至少一站
    for (let k = 0; k < 60 && points.length === 0; k++) {
      const p = [
        poly.bbox[0] + rand() * (poly.bbox[2] - poly.bbox[0]),
        poly.bbox[1] + rand() * (poly.bbox[3] - poly.bbox[1]),
      ];
      if (inPolygon(p, poly)) points.push(p);
    }
  }
  points.forEach(([lng, lat]) => urbanStations.push(round(lng, 3), round(lat, 3)));
});

/* ------------------------------ 3. 长江安庆—铜陵段 ------------------------------ */

const REACH_BBOX = [116.95, 30.4, 117.95, 31.0];
const yangtze = ne('rivers_lake_centerlines').features.find((f) => f.properties.name === 'Yangtze').geometry;
const lines = (yangtze.type === 'MultiLineString' ? yangtze.coordinates : [yangtze.coordinates]).map((line) =>
  line.filter(([x, y]) => x >= REACH_BBOX[0] && x <= REACH_BBOX[2] && y >= REACH_BBOX[1] && y <= REACH_BBOX[3]),
);
const reach = lines.sort((a, b) => b.length - a.length)[0];
// 统一成顺流方向（自西南向东北：经度递增）
if (reach[0][0] > reach[reach.length - 1][0]) reach.reverse();
if (reach.length < 20) throw new Error(`Yangtze reach too short: ${reach.length}`);

/* ------------------------------ 写文件 ------------------------------ */

const HEADER = (what) => `/**
 * 由 scripts/build-map-data.mjs 生成，请勿手改。${what}
 * 数据来源：GeoNames（CC BY 4.0）、Natural Earth（公有领域）。署名见 THIRD-PARTY-NOTICES。
 */
`;
const wrap = (numbers, perLine) => {
  const lines = [];
  for (let i = 0; i < numbers.length; i += perLine) lines.push(`  ${numbers.slice(i, i + perLine).join(', ')},`);
  return lines.join('\n');
};

writeFileSync(
  join(ROOT, 'src/demo/deviceSites.ts'),
  `${HEADER('\n * 每城 24 个候选站址：40km 内 Natural Earth 建成区（2km 网格）与 60km 内 GeoNames 真实城镇，\n * 近城区权重高，站间距 ≥ 3.5km，全部落在中国大陆国界内。generateDevices 按序号取用。')}
export const DEVICE_SITES: Record<string, readonly (readonly [lng: number, lat: number])[]> = {
${Object.entries(deviceSites)
  .map(([code, sites]) => `  ${code}: [\n${sites.map(([lng, lat]) => `    [${lng}, ${lat}],`).join('\n')}\n  ],`)
  .join('\n')}
};
`,
);

writeFileSync(
  join(ROOT, 'src/pages/Map/Cesium/urbanStations.ts'),
  `${HEADER(`\n * 全国建成区站网：Natural Earth 城区多边形（中国大陆 ${urban.length} 片）内按 ${URBAN_SPACING_KM}km 网格布站，\n * 每片至少一站，共 ${urbanStations.length / 2} 站。扁平数组 [lng, lat, lng, lat, ...]，三位小数（约 100m）。`)}
export const URBAN_STATIONS: readonly number[] = [
${wrap(urbanStations, 12)}
];
`,
);

writeFileSync(
  join(ROOT, 'src/pages/Map/Cesium/yangtzeReach.ts'),
  `${HEADER('\n * 长江安庆—铜陵段河道中心线（顺流方向，经纬度五位小数），巡检航线沿此线往返。')}
export const YANGTZE_REACH: readonly (readonly [lng: number, lat: number])[] = [
${reach.map(([lng, lat]) => `  [${round(lng, 5)}, ${round(lat, 5)}],`).join('\n')}
];
`,
);

console.log(
  `device sites: ${cities.length} cities x ${SITES_PER_CITY}; urban stations: ${urbanStations.length / 2} in ${urban.length} areas; Yangtze reach: ${reach.length} vertices; towns: ${chinaTowns.length}`,
);
