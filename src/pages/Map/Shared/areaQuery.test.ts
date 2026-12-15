import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cellsInShape, decodeShape, encodeShape, lonLatKm, nodesOf, shapeAreaKm2, type AreaShape } from './areaQuery';
import { decodeCells } from './cellData';

const ds = decodeCells(JSON.parse(readFileSync(join(__dirname, '../../../../public/data/map/la-cells.json'), 'utf8')));

describe('areaQuery', () => {
  it('measures distance and area the way a map would', () => {
    // 洛杉矶市政厅到 LAX 塔台，直线约 19.6 公里
    expect(lonLatKm([-118.2428, 34.0537], [-118.4081, 33.9425])).toBeCloseTo(19.8, 0);
    expect(shapeAreaKm2({ kind: 'circle', center: [-118.25, 34.05], radiusKm: 3 })).toBeCloseTo(28.27, 1);
    // 0.1° × 0.1° 在北纬 34° 约 9.23 × 11.06 公里
    expect(shapeAreaKm2({ kind: 'box', west: -118.3, south: 34, east: -118.2, north: 34.1 })).toBeCloseTo(102, 0);
    const square: AreaShape = {
      kind: 'polygon',
      ring: [
        [-118.3, 34],
        [-118.2, 34],
        [-118.2, 34.1],
        [-118.3, 34.1],
      ],
    };
    expect(shapeAreaKm2(square)).toBeCloseTo(102, 0);
  });

  it('finds the same cells for a box and the equivalent polygon', () => {
    // 边界取在数据精度（1e-5°）之间，免得正好压线的点两种判定各算一边
    const box: AreaShape = { kind: 'box', west: -118.300003, south: 34.000003, east: -118.200003, north: 34.100003 };
    const poly: AreaShape = {
      kind: 'polygon',
      ring: [
        [-118.300003, 34.000003],
        [-118.200003, 34.000003],
        [-118.200003, 34.100003],
        [-118.300003, 34.100003],
      ],
    };
    const a = cellsInShape(ds, box);
    expect(a.length).toBeGreaterThan(100);
    expect(cellsInShape(ds, poly)).toEqual(a);
  });

  it('downtown LA within 3 km is dense and groups into base stations', () => {
    const inside = cellsInShape(ds, { kind: 'circle', center: [-118.2468, 34.0522], radiusKm: 3 });
    expect(inside.length).toBeGreaterThan(200);
    const sites = nodesOf(ds, inside);
    expect(sites.length).toBeLessThan(inside.length * 0.7);
    expect(sites.reduce((s, c) => s + c.cells.length, 0)).toBe(inside.length);
    expect(sites[0].cells.length).toBeGreaterThanOrEqual(sites[sites.length - 1].cells.length);
  });

  it('round-trips shapes through the address bar and rejects junk', () => {
    const shapes: AreaShape[] = [
      { kind: 'circle', center: [-118.2468, 34.0522], radiusKm: 3 },
      { kind: 'box', west: -118.3, south: 34, east: -118.2, north: 34.1 },
      {
        kind: 'polygon',
        ring: [
          [-118.3, 34],
          [-118.2, 34],
          [-118.25, 34.1],
        ],
      },
    ];
    shapes.forEach((s) => expect(decodeShape(encodeShape(s))).toEqual(s));
    ['', 'c:1,2', 'c:1,2,-3', 'b:1,2,0,3', 'p:1,2;3,4', 'x:1', 'c:a,b,c'].forEach((bad) =>
      expect(decodeShape(bad)).toBeUndefined(),
    );
  });
});
