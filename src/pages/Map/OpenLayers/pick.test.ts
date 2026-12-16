import { describe, expect, it } from 'vitest';
import { buildPointGrid, nearestInGrid, pointRadius } from './pick';

describe('point grid pick', () => {
  // 洛杉矶一带的墨卡托米坐标，含负数和跨格的点
  const xs = [-13_160_000, -13_160_010, -13_160_300, -13_159_744, -13_200_000];
  const ys = [4_030_000, 4_030_005, 4_030_000, 4_030_000, 4_000_000];
  const all = [0, 1, 2, 3, 4];

  it('finds the nearest point within tolerance, across cell borders', () => {
    const grid = buildPointGrid(xs, ys, all);
    expect(nearestInGrid(grid, xs, ys, -13_160_002, 4_030_001, 20)).toBe(0);
    expect(nearestInGrid(grid, xs, ys, -13_160_009, 4_030_004, 20)).toBe(1);
    expect(nearestInGrid(grid, xs, ys, -13_159_750, 4_030_000, 20)).toBe(3);
    expect(nearestInGrid(grid, xs, ys, -13_160_150, 4_030_000, 20)).toBe(-1);
  });

  it('only indexes the given (filtered) indices', () => {
    const grid = buildPointGrid(xs, ys, [1, 2]);
    expect(nearestInGrid(grid, xs, ys, -13_160_000, 4_030_000, 20)).toBe(1);
    expect(nearestInGrid(grid, xs, ys, -13_200_000, 4_000_000, 20)).toBe(-1);
  });

  it('prefers highlighted points over nearer dimmed ones', () => {
    const grid = buildPointGrid(xs, ys, all);
    expect(nearestInGrid(grid, xs, ys, -13_160_001, 4_030_001, 20, (i) => i === 1)).toBe(1);
    // 容差内没有优先的点时退回最近的
    expect(nearestInGrid(grid, xs, ys, -13_160_001, 4_030_001, 20, (i) => i === 4)).toBe(0);
  });

  it('gives up when the tolerance would scan too many cells', () => {
    const grid = buildPointGrid(xs, ys, all);
    expect(nearestInGrid(grid, xs, ys, -13_160_000, 4_030_000, 50_000)).toBe(-1);
  });

  it('matches the point style radius steps', () => {
    expect(pointRadius(12.5)).toBe(3);
    expect(pointRadius(14)).toBe(4);
    expect(pointRadius(16)).toBe(5);
  });
});
