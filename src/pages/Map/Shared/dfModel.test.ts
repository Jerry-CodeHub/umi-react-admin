import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeAis } from './aisData';
import { angleDiff, bearingDeg, DF_STATIONS, horizonKm, readDf, solveFix, type DfBearing } from './dfModel';

describe('dfModel', () => {
  it('bearings and horizon', () => {
    expect(bearingDeg(0, 0, 0, 1)).toBeCloseTo(0, 6);
    expect(bearingDeg(0, 0, 1, 0)).toBeCloseTo(90, 6);
    expect(angleDiff(359, 1)).toBeCloseTo(-2, 6);
    expect(angleDiff(1, 359)).toBeCloseTo(2, 6);
    expect(horizonKm(30, 10)).toBeCloseTo(35.6, 1);
  });

  it('noise-free bearings intersect at the true point with a small ellipse', () => {
    const target: [number, number] = [-118.2, 33.68];
    const bearings: DfBearing[] = DF_STATIONS.map((s, k) => {
      const b = bearingDeg(s.lon, s.lat, target[0], target[1]);
      return { station: k, measured: b, reported: b, rangeKm: 10 };
    });
    const fix = solveFix(bearings, DF_STATIONS, 1.5, target[0], target[1])!;
    // 本地平面近似和大圆方位之间有几十米的差，远小于误差椭圆
    expect(fix.offsetM).toBeLessThan(60);
    expect(fix.mismatch).toBe(false);
    expect(fix.semiMajorM).toBeGreaterThan(fix.semiMinorM);
    expect(fix.semiMajorM).toBeLessThan(3000);
  });

  it('real port traffic: ~95% consistent, a 2 km spoof is caught', () => {
    const ds = decodeAis(
      JSON.parse(readFileSync(join(__dirname, '../../../../public/data/map/lalb-ais.json'), 'utf8')),
    );
    let fixes = 0;
    let mismatches = 0;
    let caught = 0;
    let tried = 0;
    const errors: number[] = [];
    for (const v of ds.vessels) {
      for (const sec of [1800, 5400, 9000]) {
        const r = readDf(v, sec, 1.5);
        if (!r?.fix) continue;
        fixes += 1;
        errors.push(r.fix.offsetM);
        if (r.fix.mismatch) mismatches += 1;
        const spoof = readDf(v, sec, 1.5, DF_STATIONS, [2, 0]);
        if (spoof?.fix) {
          tried += 1;
          if (spoof.fix.mismatch) caught += 1;
        }
      }
    }
    errors.sort((a, b) => a - b);
    expect(fixes).toBeGreaterThan(100);
    expect(mismatches / fixes).toBeLessThan(0.12);
    expect(caught / tried).toBeGreaterThan(0.7);
    expect(errors[Math.floor(errors.length / 2)]).toBeLessThan(600);
  });
});
