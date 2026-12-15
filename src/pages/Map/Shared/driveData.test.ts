import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeCells } from './cellData';
import {
  analyzeDrive,
  decodeDrive,
  estimateRsrp,
  hataLossDb,
  longestWeakStretch,
  positionAt,
  rsrpBin,
  segmentAt,
} from './driveData';

const load = (name: string) => JSON.parse(readFileSync(join(__dirname, '../../../../public/data/map', name), 'utf8'));
const route = decodeDrive(load('la-drive.json'));
const cells = decodeCells(load('la-cells.json'));

describe('driveData', () => {
  it('decodes the I-110 route with plausible length and timing', () => {
    expect(route.distanceKm).toBeGreaterThan(34);
    expect(route.distanceKm).toBeLessThan(37);
    // 逐段用时之和不含转弯罚时，比 OSRM 给的总车程略短
    expect(Math.abs(route.durationSec - route.meta.durationS) / route.meta.durationS).toBeLessThan(0.03);
    expect(route.roads.some((r) => r.ref === 'I-110')).toBe(true);
    // 起点在圣佩德罗，终点在市中心
    expect(route.lat[0]).toBeLessThan(33.76);
    expect(route.lat[route.lat.length - 1]).toBeGreaterThan(34.03);
  });

  it('interpolates position and speed along the route', () => {
    expect(segmentAt(route, -5)).toEqual({ i: 0, f: 0 });
    const end = positionAt(route, route.durationSec + 10);
    expect(end.km).toBeCloseTo(route.distanceKm, 3);
    // 高速段车速在 60—130 km/h 之间
    const mid = positionAt(route, route.durationSec / 2);
    expect(route.roads[mid.road].ref).toMatch(/^I-110/);
    expect(mid.speed).toBeGreaterThan(60);
    expect(mid.speed).toBeLessThan(130);
  });

  it('uses the COST-231 Hata slope and the five drive-test bins', () => {
    // 距离加倍损耗增加约 (44.9 - 6.55 log 30) * log 2 ≈ 10.6 dB
    expect(hataLossDb(2, 1900) - hataLossDb(1, 1900)).toBeCloseTo(10.6, 1);
    expect(estimateRsrp(0, 1900)).toBe(estimateRsrp(0.05, 1900));
    expect(rsrpBin(-75)).toBe(0);
    expect(rsrpBin(-95)).toBe(2);
    expect(rsrpBin(-140)).toBe(4);
  });

  it('finds serving sites and handovers on real cells for each operator', () => {
    for (const op of ['tmobile', 'att', 'verizon'] as const) {
      const a = analyzeDrive(route, cells, op, 'LTE');
      expect(a.sites.length).toBeGreaterThan(20);
      expect(a.handovers.length).toBeGreaterThan(5);
      // 每次切换都满足 3 dB 门限，新站与旧站不同
      a.handovers.forEach((h) => {
        expect(h.to).not.toBe(h.from);
        expect(h.gainDb).toBeGreaterThan(3);
      });
      const total = a.binKm.reduce((s, v) => s + v, 0) + a.gapKm;
      expect(total).toBeCloseTo(a.km[a.km.length - 1], 1);
      expect(longestWeakStretch(a).km).toBeGreaterThanOrEqual(0);
    }
  });
});
