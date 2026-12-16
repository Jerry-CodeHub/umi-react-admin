import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildAis,
  buildLaCells,
  buildUsGrid,
  delta,
  findGridAnomalies,
  isValidImo,
  parseCsv,
  vesselCategory,
} from './build.mjs';

const undelta = (values: number[]) => values.reduce<number[]>((acc, v, i) => [...acc, i ? acc[i - 1] + v : v], []);

const manifest = {
  la_bbox: [-118.7, 33.6, -117.7, 34.4],
  port_bbox: [-118.4, 33.5, -117.95, 33.8],
  ais_window: ['2024-06-12T15:00:00Z', '2024-06-12T18:00:00Z'],
  cells_source: { sha256: 'c' },
  ais_source: { url: 'u', sha256: 'a', via: 'daily-file' },
};

describe('map-data build', () => {
  it('checks the IMO check digit', () => {
    expect(isValidImo('IMO9074729')).toBe(true);
    expect(isValidImo('IMO9074728')).toBe(false);
    expect(isValidImo('IMO1301246')).toBe(false);
    expect(isValidImo('9074729')).toBe(false);
    expect(isValidImo(null)).toBe(false);
  });

  it('parses quoted CSV fields', () => {
    expect(parseCsv('a,b\n"x, ""y""",2\n')).toEqual([{ a: 'x, "y"', b: '2' }]);
  });

  it('maps PLMNs to operators and drops unknown radios', () => {
    const out = buildLaCells(
      parseCsv(
        'radio,mcc,net,area,cell,unit,lon,lat,range,samples,created,updated\n' +
          'LTE,310,260,1,2,-1,-118.2,34.0,1000,5,0,86400\n' +
          'NR,311,480,1,3,-1,-118.3,34.1,500,2,0,172800\n' +
          'WIMAX,310,260,1,4,-1,-118.4,34.1,500,2,0,0\n',
      ),
      manifest,
    );
    expect(out.meta.count).toBe(2);
    expect(undelta(out.lon)).toEqual([-11830000, -11820000]);
    expect(out.operators[out.plmnOp[out.plmn[0]]].name).toBe('Verizon');
    expect(out.radios[out.radio[0]]).toBe('NR');
    expect(out.plmns[out.plmn[1]]).toBe('310-260');
    expect(out.meta.snapshotDay).toBe(2);
    expect(out.age).toEqual([0, 1]);
    expect(out.areas[out.area[0]]).toBe(1);
  });

  it('drops grid cells an order of magnitude above every neighbour', () => {
    const grid = [
      { ix: 0, iy: 0, cells: 9000 },
      { ix: 1, iy: 0, cells: 100 },
      { ix: 5, iy: 5, cells: 900 },
      { ix: 6, iy: 5, cells: 800 },
    ];
    expect(findGridAnomalies(grid)).toEqual([grid[0]]);
    const { grid: out } = buildUsGrid(
      parseCsv('lon,lat,cells,nr,lte,legacy\n0,0,9000,0,9000,0\n0.05,0,100,10,90,0\n'),
      manifest,
    );
    expect(out.nr[0] + out.lte[0] + out.legacy[0]).toBe(100);
    expect(out.ix).toEqual([1]);
    expect(out.meta.droppedAnomalies).toEqual([{ lon: 0, lat: 0, cells: 9000 }]);
  });

  it('builds tracks with AIS "not available" values nulled', () => {
    const out = buildAis(
      parseCsv(
        'mmsi,time,lat,lon,sog,cog,heading,name,imo,callsign,vessel_type,status,length,width,draft,class\n' +
          '367000001,2024-06-12T15:01:00Z,33.7,-118.2,10.1,90.0,511.0,EVER TEST,IMO9000001,CS1,70,0,300,40,12,A\n' +
          '367000001,2024-06-12T15:00:30Z,33.69,-118.21,102.3,360.0,88,EVER TEST,IMO9000001,CS1,70,0,300,40,12,A\n' +
          '367000001,2024-06-12T15:00:30Z,33.69,-118.21,1,1,1,EVER TEST,IMO9000001,CS1,70,0,300,40,12,A\n',
      ),
      manifest,
    );
    const [ship] = out.vessels;
    expect(undelta(ship.t)).toEqual([30, 60]);
    expect(ship.sog).toEqual([null, 101]);
    expect(ship.cog).toEqual([null, 900]);
    expect(ship.heading).toEqual([88, null]);
    expect(ship.category).toBe('cargo');
  });

  it('delta-encodes and round-trips', () => {
    expect(delta([5, 7, 4])).toEqual([5, 2, -3]);
    expect(undelta(delta([5, 7, 4]))).toEqual([5, 7, 4]);
  });

  it('categorises vessel types', () => {
    expect(vesselCategory(84)).toBe('tanker');
    expect(vesselCategory(52)).toBe('tug');
    expect(vesselCategory(null)).toBe('unknown');
  });

  it('committed data matches the documented shape', () => {
    const ais = JSON.parse(readFileSync(new URL('../../public/data/map/lalb-ais.json', import.meta.url), 'utf8'));
    expect(ais.meta.license).toMatch(/CC0/);
    for (const v of ais.vessels) {
      expect(v.lon).toHaveLength(v.t.length);
      expect(v.t.slice(1).every((dt: number) => dt > 0)).toBe(true);
    }
    const cells = JSON.parse(readFileSync(new URL('../../public/data/map/la-cells.json', import.meta.url), 'utf8'));
    expect(cells.meta.license).toBe('CC BY-SA 4.0');
    expect(cells.lon).toHaveLength(cells.meta.count);
  });
});
