import { describe, expect, it } from 'vitest';
import { binHexagons, classOf, hexCenter, hexRing, pointToHex, quantileBreaks } from './hexbin';

describe('hexbin', () => {
  it('maps a hexagon centre back to the same hexagon', () => {
    for (const [q, r] of [
      [0, 0],
      [3, -2],
      [-5, 7],
    ]) {
      const [x, y] = hexCenter(q, r, 500);
      expect(pointToHex(x, y, 500)).toEqual([q, r]);
    }
  });

  it('puts points just inside a vertex into that hexagon', () => {
    const ring = hexRing(2, 1, 1000);
    const [cx, cy] = hexCenter(2, 1, 1000);
    for (const [vx, vy] of ring.slice(0, 6)) {
      expect(pointToHex(cx + (vx - cx) * 0.98, cy + (vy - cy) * 0.98, 1000)).toEqual([2, 1]);
    }
    expect(ring[0]).toEqual(ring[6]);
  });

  it('counts per bin and per category', () => {
    const xs = [0, 10, 20, 5000];
    const ys = [0, 10, -10, 5000];
    const bins = binHexagons(xs, ys, [0, 1, 2, 3], [0, 1, 1, 0], 2, 1000);
    const centre = bins.find((b) => b.q === 0 && b.r === 0);
    expect(centre?.count).toBe(3);
    expect(centre?.byCategory).toEqual([1, 2]);
    expect(bins.reduce((s, b) => s + b.count, 0)).toBe(4);
  });

  it('builds quantile breaks without duplicates', () => {
    const breaks = quantileBreaks([1, 1, 1, 1, 2, 3, 50, 100], 4);
    expect(breaks).toEqual([1, 2, 50]);
    expect(classOf(0, breaks)).toBe(0);
    expect(classOf(1, breaks)).toBe(1);
    expect(classOf(100, breaks)).toBe(3);
  });
});
