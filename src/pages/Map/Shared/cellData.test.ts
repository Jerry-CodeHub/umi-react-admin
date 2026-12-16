import { describe, expect, it } from 'vitest';
import {
  cellKey,
  cellParts,
  cellStats,
  coSited,
  decodeCells,
  filterCells,
  findCell,
  isStale,
  toCsv,
  toGeoJson,
} from './cellData';

const raw = {
  meta: {
    source: 's',
    license: 'CC BY-SA 4.0',
    attribution: 'OpenCelliD Project, CC BY-SA 4.0',
    sourceSha256: 'x',
    bbox: [-118.7, 33.6, -117.7, 34.4] as [number, number, number, number],
    count: 4,
    snapshotDay: 20731,
  },
  operators: [
    { key: 'tmobile' as const, name: 'T-Mobile' },
    { key: 'att' as const, name: 'AT&T' },
  ],
  radios: ['NR' as const, 'LTE' as const, 'UMTS' as const],
  plmns: ['310-260', '310-410'],
  plmnOp: [0, 1],
  areas: [100, 200, 300],
  // 差分编码：原值 -11824000, -11824000, -11830000, -11810000
  lon: [-11824000, 0, -6000, 20000],
  // 原值 3405000, 3405000, 3400000, 3390000
  lat: [3405000, 0, -5000, -10000],
  radio: [1, 1, 0, 2],
  plmn: [0, 0, 1, 1],
  area: [0, 0, 1, 2],
  cell: [256 * 1234 + 3, 256 * 1234 + 1, 99, 65536 * 7 + 12],
  range: [1000, 1200, 500, 3000],
  samples: [10, 2, 30, 1],
  age: [0, 31, 0, 231],
};

describe('cellData', () => {
  const ds = decodeCells(raw);

  it('decodes coordinates and groups identical positions into one site', () => {
    expect(ds.lon[0]).toBeCloseTo(-118.24);
    expect(ds.site[0]).toBe(ds.site[1]);
    expect(ds.siteCount).toBe(3);
    expect(ds.snapshotDay).toBe(20731);
  });

  it('splits LTE and UMTS cell ids into node and local id', () => {
    expect(cellParts(ds, 0)).toEqual({ node: 1234, local: 3 });
    expect(cellParts(ds, 3)).toEqual({ node: 7, local: 12 });
    expect(cellParts(ds, 2)).toEqual({});
  });

  it('flags cells not seen for more than 90 days before the snapshot', () => {
    expect(isStale(ds, 1)).toBe(false);
    expect(isStale(ds, 3)).toBe(true);
  });

  it('filters and counts', () => {
    const all = filterCells(ds, {
      operators: new Set(['tmobile', 'att']),
      radios: new Set(['NR', 'LTE', 'UMTS']),
      freshness: 'all',
    });
    expect(all).toEqual([0, 1, 2, 3]);
    const stale = filterCells(ds, { operators: new Set(['att']), radios: new Set(['UMTS']), freshness: 'stale' });
    expect(stale).toEqual([3]);
    const stats = cellStats(ds, all);
    expect(stats).toMatchObject({ total: 4, sites: 3, stale: 1 });
    expect(stats.byOperator.tmobile).toBe(2);
    expect(stats.byRadio.LTE).toBe(2);
  });

  it('finds co-sited cells and looks cells up by key', () => {
    expect(coSited(ds, 0)).toEqual([1, 0]);
    expect(findCell(ds, cellKey(ds, 2))).toBe(2);
    expect(findCell(ds, 'nope')).toBe(-1);
  });

  it('exports CSV and GeoJSON with attribution', () => {
    const csv = toCsv(ds, [0]).split('\n');
    expect(csv[0]).toBe('plmn,operator,radio,area,cell,lon,lat,range_m,samples,updated,attribution,license');
    expect(csv[1]).toBe(
      '310-260,tmobile,LTE,100,315907,-118.24000,34.05000,1000,10,2026-10-05,"OpenCelliD Project, CC BY-SA 4.0",CC BY-SA 4.0',
    );
    const geo = JSON.parse(toGeoJson(ds, [2]));
    expect(geo.license).toBe('CC BY-SA 4.0');
    expect(geo.features[0].geometry.coordinates).toEqual([-118.3, 34]);
  });
});
