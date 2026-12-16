/**
 * 把 map-data 工作流下载的原始抽取（孤立分支 map-data-staging）加工成 public/data/map/ 下的演示数据。
 *
 * 本脚本不联网、确定性（同输入同输出，不写当前时间、不用随机数）。
 * 用法：node scripts/map-data/build.mjs --staging <map-data-staging 的文件目录>
 *
 * 产物：
 * - la-cells.json       洛杉矶盆地基站（OpenCelliD，CC BY-SA 4.0）
 * - us-cell-grid.json   全美 0.05° 网格基站计数（OpenCelliD，CC BY-SA 4.0）
 * - lalb-ais.json       洛杉矶港 / 长滩港 2024-06-12 三小时 AIS 航迹（NOAA，CC0 1.0）
 * - la-drive.json       路测路线：洛杉矶港 → I-110 → 市中心（OSRM 按 OpenStreetMap 道路计算，ODbL 1.0）
 * - us-places.json      美国人口 10 万以上的居民点（Natural Earth 1:10m，公有领域）
 * 来源、许可和清洗规则写在 public/data/map/DATA_SOURCES.md，改规则时一并更新。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(ROOT, 'public', 'data', 'map');

/* ------------------------------ 读文件 ------------------------------ */

/** RFC 4180 CSV（DuckDB 输出：含逗号或引号的字段用双引号包住，引号转义为两个双引号） */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  const [header, ...body] = rows;
  return body.filter((r) => r.length === header.length).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}

const readGzCsv = (path) => parseCsv(gunzipSync(readFileSync(path)).toString('utf8'));
const num = (value) => {
  if (value === undefined || value === '' || value === 'nan' || value === 'NULL') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const e5 = (deg) => Math.round(deg * 1e5);
/** 差分编码：相邻值相减。排好序的经纬度、时间差分后只剩几位数，JSON 体积约减四成 */
export const delta = (values) => values.map((v, i) => (i === 0 ? v : v - values[i - 1]));

/* ------------------------------ 基站 ------------------------------ */

/** 美国 PLMN → 运营商（只列洛杉矶抽取里出现的；Sprint 旧网号已并入 T-Mobile，FirstNet 由 AT&T 承建） */
export const OPERATORS = [
  { key: 'tmobile', name: 'T-Mobile', plmns: ['310-260', '310-120', '312-250', '310-830'] },
  { key: 'att', name: 'AT&T', plmns: ['310-410', '313-100', '310-150', '310-280'] },
  { key: 'verizon', name: 'Verizon', plmns: ['311-480', '310-004', '310-012'] },
  { key: 'boost', name: 'Boost Mobile', plmns: ['313-340'] },
];
const RADIOS = ['NR', 'LTE', 'UMTS', 'GSM', 'CDMA'];
const operatorIndex = (mcc, net) => {
  const plmn = `${mcc}-${String(net).padStart(3, '0')}`;
  const i = OPERATORS.findIndex((op) => op.plmns.includes(plmn));
  return i === -1 ? OPERATORS.length : i; // 末位 = 其他
};

export function buildLaCells(rows, manifest) {
  const cells = rows
    .map((r) => ({
      lon: num(r.lon),
      lat: num(r.lat),
      radio: RADIOS.indexOf(r.radio),
      op: operatorIndex(r.mcc, r.net),
      plmn: `${r.mcc}-${String(r.net).padStart(3, '0')}`,
      area: num(r.area),
      cell: num(r.cell),
      range: num(r.range),
      samples: num(r.samples),
      updated: num(r.updated),
    }))
    // 清洗：坐标缺失、制式未知的丢弃
    .filter((c) => c.lon !== null && c.lat !== null && c.radio >= 0)
    // 稳定排序：先经度后纬度，再按小区号，保证输出可复现
    .sort((a, b) => a.lon - b.lon || a.lat - b.lat || a.plmn.localeCompare(b.plmn) || a.cell - b.cell);
  const day = (unix) => (unix === null ? null : Math.floor(unix / 86400));
  const plmns = [...new Set(cells.map((c) => c.plmn))].sort();
  const plmnIndex = new Map(plmns.map((p, i) => [p, i]));
  const plmnOp = plmns.map((p) => cells.find((c) => c.plmn === p).op);
  const areas = [...new Set(cells.map((c) => c.area))].sort((a, b) => a - b);
  const areaIndex = new Map(areas.map((a, i) => [a, i]));
  const days = cells.map((c) => day(c.updated));
  const snapshotDay = Math.max(...days);
  return {
    meta: {
      title: '洛杉矶盆地基站（OpenCelliD）',
      source: 'OpenCelliD cell_towers 导出，经 Hugging Face 镜像 yuiseki/opencellid 2026-10-06 快照',
      license: 'CC BY-SA 4.0',
      attribution: 'OpenCelliD Project, CC BY-SA 4.0',
      sourceSha256: manifest.cells_source?.sha256,
      bbox: manifest.la_bbox,
      count: cells.length,
      snapshotDay,
      format: 2,
      encoding:
        'lon/lat 为度×1e5 的整数再做差分（第 i 项 = 原值 i − 原值 i−1）；plmn 为 plmns 的下标，plmnOp[plmn] 为运营商下标；area 为 areas 的下标；age 为距快照日（meta.snapshotDay，Unix 天数）的天数；range 单位米（OpenCelliD 估算覆盖半径）',
    },
    operators: [...OPERATORS.map(({ key, name }) => ({ key, name })), { key: 'other', name: '其他' }],
    radios: RADIOS,
    lon: delta(cells.map((c) => e5(c.lon))),
    lat: delta(cells.map((c) => e5(c.lat))),
    radio: cells.map((c) => c.radio),
    plmns,
    plmnOp,
    plmn: cells.map((c) => plmnIndex.get(c.plmn)),
    areas,
    area: cells.map((c) => areaIndex.get(c.area)),
    cell: cells.map((c) => c.cell),
    range: cells.map((c) => c.range),
    samples: cells.map((c) => c.samples),
    age: days.map((d) => snapshotDay - d),
  };
}

/** 网格里有极少数格子比周边高一个数量级以上（单台设备批量误报），按「> 8 倍邻格最大值且 > 500」剔除 */
export function findGridAnomalies(grid) {
  const key = (ix, iy) => `${ix},${iy}`;
  const byKey = new Map(grid.map((g) => [key(g.ix, g.iy), g]));
  return grid.filter((g) => {
    if (g.cells <= 500) return false;
    let neighbourMax = 0;
    for (let dx = -1; dx <= 1; dx += 1)
      for (let dy = -1; dy <= 1; dy += 1) {
        if (!dx && !dy) continue;
        neighbourMax = Math.max(neighbourMax, byKey.get(key(g.ix + dx, g.iy + dy))?.cells ?? 0);
      }
    return g.cells > 8 * neighbourMax;
  });
}

export function buildUsGrid(rows, manifest) {
  const grid = rows
    .map((r) => ({
      ix: Math.round(num(r.lon) * 20),
      iy: Math.round(num(r.lat) * 20),
      cells: num(r.cells),
      nr: num(r.nr),
      lte: num(r.lte),
      legacy: num(r.legacy),
    }))
    .filter((g) => Number.isFinite(g.ix) && Number.isFinite(g.iy) && g.cells > 0)
    .sort((a, b) => a.iy - b.iy || a.ix - b.ix);
  const anomalies = findGridAnomalies(grid);
  const dropped = new Set(anomalies);
  const kept = grid.filter((g) => !dropped.has(g));
  return {
    grid: {
      meta: {
        title: '全美基站密度（OpenCelliD，0.05° 网格）',
        source: 'OpenCelliD cell_towers 导出（mcc 310–316），经 Hugging Face 镜像 yuiseki/opencellid 2026-10-06 快照',
        license: 'CC BY-SA 4.0',
        attribution: 'OpenCelliD Project, CC BY-SA 4.0',
        sourceSha256: manifest.cells_source?.sha256,
        cellDeg: 0.05,
        totalCells: kept.reduce((s, g) => s + g.cells, 0),
        droppedAnomalies: anomalies.map((g) => ({ lon: g.ix / 20, lat: g.iy / 20, cells: g.cells })),
        format: 2,
        encoding:
          '按 iy、ix 排序；iy 做差分；ix 在同一行（iy 相同）内做差分、换行时写原值；网格中心 = (ix/20, iy/20) 度；nr / lte / legacy（2G/3G）为分制式计数，三者之和为该格小区数',
      },
      iy: delta(kept.map((g) => g.iy)),
      ix: kept.map((g, i) => (i > 0 && kept[i - 1].iy === g.iy ? g.ix - kept[i - 1].ix : g.ix)),
      nr: kept.map((g) => g.nr),
      lte: kept.map((g) => g.lte),
      legacy: kept.map((g) => g.legacy),
    },
    anomalies,
  };
}

/* ------------------------------ AIS ------------------------------ */

/** AIS 船舶类型码（ITU-R M.1371）归到演示用的几大类 */
export function vesselCategory(code) {
  if (code === null) return 'unknown';
  if (code >= 70 && code <= 79) return 'cargo';
  if (code >= 80 && code <= 89) return 'tanker';
  if (code >= 60 && code <= 69) return 'passenger';
  if (code === 30) return 'fishing';
  if (code === 31 || code === 32 || code === 52) return 'tug';
  if (code === 36 || code === 37) return 'pleasure';
  if (code >= 50 && code <= 59) return 'service';
  if (code >= 40 && code <= 49) return 'highspeed';
  return 'other';
}

/** IMO 号最后一位是校验位：前六位依次乘 7…2 求和，个位数要等于第七位。设备里手填错的号不展示 */
export const isValidImo = (value) => {
  const m = /^IMO([1-9]\d{6})$/.exec(value ?? '');
  if (!m) return false;
  const d = [...m[1]].map(Number);
  return d.slice(0, 6).reduce((sum, x, i) => sum + x * (7 - i), 0) % 10 === d[6];
};

export function buildAis(rows, manifest) {
  const [start] = manifest.ais_window;
  const t0 = Date.parse(start);
  const byMmsi = new Map();
  for (const r of rows) {
    const t = Date.parse(r.time);
    const lon = num(r.lon);
    const lat = num(r.lat);
    if (!Number.isFinite(t) || lon === null || lat === null) continue;
    const list = byMmsi.get(r.mmsi) ?? [];
    list.push({ r, t: Math.round((t - t0) / 1000), lon, lat });
    byMmsi.set(r.mmsi, list);
  }
  const clean = (value, invalid) => (value === null || value >= invalid ? null : value);
  const vessels = [...byMmsi.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([mmsi, points]) => {
      points.sort((a, b) => a.t - b.t);
      // 同一秒重复上报只留第一条
      const track = points.filter((p, i) => i === 0 || p.t !== points[i - 1].t);
      const last = track.at(-1).r;
      const type = num(last.vessel_type);
      const imo = isValidImo(last.imo) ? last.imo : null;
      return {
        mmsi,
        name: (last.name ?? '').trim() || null,
        callsign: (last.callsign ?? '').trim() || null,
        imo,
        type,
        category: vesselCategory(type),
        length: num(last.length) || null,
        width: num(last.width) || null,
        draft: num(last.draft) || null,
        class: last.class || null,
        t: delta(track.map((p) => p.t)),
        lon: delta(track.map((p) => e5(p.lon))),
        lat: delta(track.map((p) => e5(p.lat))),
        // SOG 102.3、COG 360、艏向 511 都是「不可用」
        sog: track.map((p) => {
          const v = clean(num(p.r.sog), 102.3);
          return v === null ? null : Math.round(v * 10);
        }),
        cog: track.map((p) => {
          const v = clean(num(p.r.cog), 360);
          return v === null ? null : Math.round(v * 10);
        }),
        heading: track.map((p) => clean(num(p.r.heading), 360)),
      };
    });
  return {
    meta: {
      title: '洛杉矶港 / 长滩港 AIS 航迹（NOAA MarineCadastre）',
      source: 'NOAA Office for Coastal Management, Nationwide AIS 2024, ais-2024-06-12.csv.zst',
      license: 'CC0 1.0（美国政府公有领域）',
      attribution: 'NOAA Office for Coastal Management / USCG NAIS',
      sourceUrl: manifest.ais_source?.url,
      sourceSha256: manifest.ais_source?.sha256,
      window: manifest.ais_window,
      bbox: manifest.port_bbox,
      vesselCount: vessels.length,
      pointCount: vessels.reduce((s, v) => s + v.t.length, 0),
      format: 2,
      encoding:
        't 为相对 window[0] 的秒数，lon/lat 为度×1e5 的整数，三者都做差分（第 i 项 = 原值 i − 原值 i−1）；sog、cog 为 ×10 的整数（节、度）；null 表示设备未报',
    },
    vessels,
  };
}

/* ------------------------------ 路测路线 ------------------------------ */

/** 找离 (lon, lat) 最近的折线点下标（从 from 往后找，步骤是按顺序排的） */
const nearestIndex = (coords, [lon, lat], from) => {
  let best = from;
  let bestD = Infinity;
  for (let i = from; i < coords.length; i += 1) {
    const d = (coords[i][0] - lon) ** 2 + (coords[i][1] - lat) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
};

export function buildDrive(osrm, manifest) {
  const route = osrm.routes[0];
  const coords = route.geometry.coordinates;
  const ann = route.legs[0].annotation;
  if (ann.duration.length !== coords.length - 1) throw new Error('OSRM annotation 与折线点数对不上');
  // 每个点的累计用时（0.1 秒）
  const t = [0];
  ann.duration.forEach((d, i) => t.push(t[i] + d));
  // 道路分段：每个步骤的起点对到折线上；匝道没有路名，记为 null
  const roads = [];
  let from = 0;
  for (const step of route.legs[0].steps) {
    if (step.maneuver.type === 'arrive') break;
    const index = nearestIndex(coords, step.maneuver.location, from);
    from = index;
    const ref = step.ref ? step.ref.replace(/^I (\d+)/, 'I-$1').replace(/^CA (\d+)/, 'CA-$1') : null;
    const name = step.name || null;
    const prev = roads.at(-1);
    if (prev && prev.name === name && prev.ref === ref) continue;
    if (prev && prev.from === index) roads.pop();
    roads.push({ from: index, name, ref });
  }
  return {
    meta: {
      title: '路测路线：洛杉矶港世界邮轮中心 → I-110 港湾高速 → 洛杉矶市中心',
      source: 'OSRM 公开演示服务（router.project-osrm.org）按 OpenStreetMap 道路计算的驾车路线',
      license: 'ODbL 1.0',
      attribution: '© OpenStreetMap contributors',
      sourceUrl: manifest.route_source?.url,
      sourceSha256: manifest.route_source?.sha256,
      distanceM: Math.round(route.distance),
      durationS: Math.round(route.duration),
      pointCount: coords.length,
      format: 1,
      encoding:
        'lon/lat 为度×1e5 的整数并做差分；t 为到达该点的累计车程（0.1 秒，按 OSRM 依道路等级和限速估算的用时），也做差分；roads 每项从折线下标 from 开始，ref 为道路编号（I-110、CA-47），name 为路名，二者都为 null 时是匝道',
    },
    lon: delta(coords.map(([lon]) => e5(lon))),
    lat: delta(coords.map(([, lat]) => e5(lat))),
    t: delta(t.map((v) => Math.round(v * 10))),
    roads,
  };
}

/* ------------------------------ 入口 ------------------------------ */

/* ------------------------------ 居民点 ------------------------------ */

/** Natural Earth 居民点只留人口（POP_MAX，含都市区）10 万以上的；按人口降序，同人口按 NE_ID，保证输出稳定 */
export function buildPlaces(rows, manifest, minPop = 100_000) {
  const kept = rows
    .filter((r) => r.POP_MAX >= minPop && Number.isFinite(r.LATITUDE) && Number.isFinite(r.LONGITUDE))
    .sort((a, b) => b.POP_MAX - a.POP_MAX || a.NE_ID - b.NE_ID);
  const states = [...new Set(kept.map((r) => r.ADM1NAME))].sort();
  const round4 = (v) => Math.round(v * 1e4) / 1e4;
  return {
    meta: {
      title: '美国主要居民点（Natural Earth 1:10m）',
      source: 'Natural Earth ne_10m_populated_places（GitHub nvkelso/natural-earth-vector）',
      license: 'Public domain',
      attribution: 'Made with Natural Earth',
      sourceUrl: manifest.places_source?.url,
      sourceSha256: manifest.places_source?.sha256,
      minPop,
      count: kept.length,
      format: 1,
      encoding: 'pop 为 Natural Earth 的 POP_MAX（都市区人口估计）；state 为 states 的下标；lon/lat 保留 4 位小数',
    },
    states,
    places: kept.map((r) => [
      r.NAME.replace(/\s+/g, ' ').trim(),
      r.NAME_ZH ?? '',
      states.indexOf(r.ADM1NAME),
      r.POP_MAX,
      round4(r.LONGITUDE),
      round4(r.LATITUDE),
    ]),
  };
}

function main() {
  const args = Object.fromEntries(
    process.argv
      .slice(2)
      .reduce((pairs, v, i, all) => (i % 2 === 0 ? [...pairs, [v.replace(/^--/, ''), all[i + 1]]] : pairs), []),
  );
  if (!args.staging) throw new Error('missing --staging <dir>');
  const manifest = JSON.parse(readFileSync(join(args.staging, 'manifest.json'), 'utf8'));
  if (manifest.ais_source?.via !== 'daily-file') throw new Error('AIS 来自抽稀的 ERDDAP 兜底，画不出航迹，先修好取数');
  // 先把所有文件都算出来，任何一步抛错都不会留下半新半旧的一套数据
  const outputs = [];
  outputs.push(['la-cells.json', buildLaCells(readGzCsv(join(args.staging, 'cells_la.csv.gz')), manifest)]);
  const { grid, anomalies } = buildUsGrid(readGzCsv(join(args.staging, 'cells_us_grid.csv.gz')), manifest);
  outputs.push(['us-cell-grid.json', grid]);
  console.log('dropped grid anomalies:', anomalies.map((g) => `${g.ix / 20},${g.iy / 20}=${g.cells}`).join(' '));
  outputs.push(['lalb-ais.json', buildAis(readGzCsv(join(args.staging, 'ais_lalb.csv.gz')), manifest)]);
  const osrm = JSON.parse(gunzipSync(readFileSync(join(args.staging, 'route_i110.json.gz'))).toString('utf8'));
  outputs.push(['la-drive.json', buildDrive(osrm, manifest)]);
  const places = JSON.parse(gunzipSync(readFileSync(join(args.staging, 'places_us.json.gz'))).toString('utf8'));
  outputs.push(['us-places.json', buildPlaces(places, manifest)]);
  mkdirSync(OUT, { recursive: true });
  for (const [name, data] of outputs) {
    const text = `${JSON.stringify(data)}\n`;
    writeFileSync(join(OUT, name), text);
    console.log(name, (text.length / 1024).toFixed(0), 'KB');
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
