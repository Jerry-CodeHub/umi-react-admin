import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeCells } from './cellData';
import { computeCoverage, gridIndexAt, readPoint } from './coverageModel';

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
});
