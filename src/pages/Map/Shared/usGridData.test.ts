import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { aggregateByGeohash, cellSizeKm, decodePlaces, decodeUsGrid, namePlace, nrShare } from './usGridData';

const read = (name: string) => JSON.parse(readFileSync(join(__dirname, '../../../../public/data/map', name), 'utf8'));

describe('usGridData（真实数据）', () => {
  const grid = decodeUsGrid(read('us-cell-grid.json'));
  const places = decodePlaces(read('us-places.json'));

  it('解码后坐标都在美国范围内，计数之和等于 meta.totalCells', () => {
    let total = 0;
    for (let i = 0; i < grid.count; i += 1) {
      expect(grid.lon[i]).toBeGreaterThan(-180);
      expect(grid.lon[i]).toBeLessThan(-60);
      expect(grid.lat[i]).toBeGreaterThan(17);
      expect(grid.lat[i]).toBeLessThan(72);
      total += grid.nr[i] + grid.lte[i] + grid.legacy[i];
    }
    expect(total).toBe(grid.meta.totalCells);
  });

  it('按 GeoHash 合并不丢计数，最密的格子在大都市', () => {
    const cells = aggregateByGeohash(grid, 4);
    expect(cells.reduce((s, c) => s + c.total, 0)).toBe(grid.meta.totalCells);
    expect(cells.reduce((s, c) => s + c.grids, 0)).toBe(grid.count);
    const [w, h] = cellSizeKm(cells[0]);
    expect(w).toBeGreaterThan(25);
    expect(h).toBeGreaterThan(15);
    const top = cells.slice(0, 5).map((c) => namePlace(c, places)?.place.name);
    expect(top.some((n) => n === 'New York' || n === 'Los Angeles' || n === 'Chicago')).toBe(true);
    expect(nrShare(cells[0])).toBeGreaterThanOrEqual(0);
    expect(nrShare(cells[0])).toBeLessThan(1);
  });

  it('居民点按人口降序，纽约第一', () => {
    expect(places[0].name).toBe('New York');
    for (let i = 1; i < places.length; i += 1) expect(places[i].pop).toBeLessThanOrEqual(places[i - 1].pop);
  });
});
