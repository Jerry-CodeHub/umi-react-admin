import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeCells } from './cellData';
import { computeCoverage, gridIndexAt, OVERLAP_DB, readPoint, STEP_LAT, STEP_LON } from './coverageModel';
import { CARRIER_MHZ, estimateRsrp } from './driveData';

const cells = decodeCells(
  JSON.parse(readFileSync(join(__dirname, '../../../../public/data/map/la-cells.json'), 'utf8')),
);

describe('coverageModel', () => {
  const tmo = computeCoverage(cells, 'tmobile', 'LTE');

  it('predicts the whole basin from real sites', () => {
    expect(tmo.sites.length).toBeGreaterThan(1000);
    expect(tmo.binShare.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
    // 中值预测（1900 MHz、不含阴影衰落）：有数据的地方四成以上在 -100 dBm 以上；海面和山区是缺口
    expect(tmo.binShare[0] + tmo.binShare[1] + tmo.binShare[2]).toBeGreaterThan(0.4);
    expect(tmo.meanRsrp).toBeGreaterThan(-105);
    expect(tmo.gapShare).toBeGreaterThan(0.1);
    expect(tmo.gapShare).toBeLessThan(0.7);
  });

  it('reads a point consistently with the grid', () => {
    const r = readPoint(tmo, -118.2468, 34.0522)!;
    expect(r.gap).toBe(false);
    expect(r.servers.length).toBe(3);
    expect(r.servers[0].rsrp).toBeGreaterThanOrEqual(r.servers[1].rsrp);
    const i = gridIndexAt(tmo.grid, -118.2468, 34.0522);
    // 格子中心和点击点最多差半格（约 140 米），读数相差不大
    expect(Math.abs(tmo.grid.best[i] - r.best)).toBeLessThan(8);
    // 太平洋上
    expect(readPoint(tmo, -118.65, 33.65)?.gap).toBe(true);
    expect(readPoint(tmo, -120, 30)).toBeUndefined();
  });

  // 逐格逐站的朴素写法（不做外接框收窄、不提前排除听不到的站）：内联加速后的结果必须逐格相同
  it('matches a naive per-cell reference exactly', () => {
    const vz = computeCoverage(cells, 'verizon', 'NR');
    const { cols, rows, west, north } = vz.grid;
    const lut = Array.from({ length: 502 }, (_, k) => Math.fround(estimateRsrp(k / 100, CARRIER_MHZ.NR)));
    for (let r = 0; r < rows; r += 7) {
      const lat = north - (r + 0.5) * STEP_LAT;
      for (let c = 0; c < cols; c += 5) {
        const lon = west + (c + 0.5) * STEP_LON;
        const levels: { s: number; rsrp: number }[] = [];
        vz.sites.forEach((site, s) => {
          const kx = 111.32 * Math.cos((site.lat * Math.PI) / 180);
          const dx = (lon - site.lon) * kx;
          const dy = (lat - site.lat) * 110.574;
          const km = Math.sqrt(dx * dx + dy * dy);
          if (km <= 5) levels.push({ s, rsrp: lut[Math.round(km * 100)] });
        });
        const i = r * cols + c;
        let best = -Infinity;
        let server = -1;
        levels.forEach(({ s, rsrp }) => {
          if (rsrp > best) {
            best = rsrp;
            server = s;
          }
        });
        const overlap = levels.filter(({ rsrp }) => rsrp >= -110 && rsrp >= best - OVERLAP_DB).length;
        expect(vz.grid.best[i]).toBe(Math.fround(best));
        expect(vz.grid.server[i]).toBe(server);
        expect(vz.grid.overlap[i]).toBe(overlap);
      }
    }
  });
});
