import { describe, expect, it } from 'vitest';
import { decodeCells } from './cellData';
import { buildTrackingAreas, convexHull, ringArea } from './tacData';

const delta = (values: number[]) => values.map((v, i) => (i ? v - values[i - 1] : v));

describe('tacData', () => {
  it('builds a convex hull without interior points', () => {
    const hull = convexHull([
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
      [5, 5],
      [2, 8],
    ]);
    expect(hull).toHaveLength(5);
    expect(hull[0]).toEqual(hull[4]);
    expect(ringArea(hull)).toBe(100);
  });

  it('groups cells per PLMN and TAC and drops far outliers from the hull', () => {
    const n = 12;
    const lon = Array.from({ length: n }, (_, k) => -11824000 + (k % 4) * 500);
    const lat = Array.from({ length: n }, (_, k) => 3405000 + Math.floor(k / 4) * 500);
    lon.push(-11700000); // 离群点（约 120 公里外）
    lat.push(3405000);
    const ds = decodeCells({
      meta: {
        source: '',
        license: '',
        attribution: '',
        sourceSha256: '',
        bbox: [0, 0, 0, 0],
        count: n + 1,
        snapshotDay: 20700,
      },
      operators: [{ key: 'att', name: 'AT&T' }],
      radios: ['NR', 'LTE'],
      plmns: ['310-410'],
      plmnOp: [0],
      areas: [4242],
      lon: delta(lon),
      lat: delta(lat),
      radio: Array.from({ length: n + 1 }, (_, k) => (k < 3 ? 0 : 1)),
      plmn: new Array(n + 1).fill(0),
      area: new Array(n + 1).fill(0),
      cell: Array.from({ length: n + 1 }, (_, k) => k),
      range: new Array(n + 1).fill(1000),
      samples: new Array(n + 1).fill(1),
      age: new Array(n + 1).fill(0),
    });
    const [tac] = buildTrackingAreas(ds);
    expect(tac.key).toBe('310-410-4242');
    expect(tac.cells).toHaveLength(13);
    expect(tac.byRadio.NR).toBe(3);
    // 凸包只包住 4×3 网格：约 1.5 km × 1.0 km
    expect(tac.areaKm2).toBeGreaterThan(1);
    expect(tac.areaKm2).toBeLessThan(2);
  });
});
