import { describe, expect, it } from 'vitest';
import { decodeAis, deriveEvents, isPresent, portClock, reportIndexAt, reportIndexFrom, stateAt } from './aisData';

const meta = {
  source: 's',
  license: 'CC0',
  attribution: 'NOAA',
  sourceUrl: 'u',
  window: ['2024-06-12T15:00:00Z', '2024-06-12T18:00:00Z'] as [string, string],
  bbox: [-118.4, 33.5, -117.95, 33.8] as [number, number, number, number],
  vesselCount: 2,
  pointCount: 0,
};

// 一艘船：0–600 秒系泊，之后加速到 10 节驶离，3000 秒后不再报告
const times = Array.from({ length: 31 }, (_, k) => k * 100);
const sogs = times.map((t) => (t <= 600 ? 0 : 100));
const lons = times.map((t) => -11820000 + Math.max(0, t - 600) * 5);
const delta = (values: number[]) => values.map((v, i) => (i ? v - values[i - 1] : v));

const ds = decodeAis({
  meta,
  vessels: [
    {
      mmsi: '366000001',
      name: 'TEST TUG',
      callsign: null,
      imo: null,
      type: 52,
      category: 'tug',
      length: 30,
      width: 10,
      draft: 4,
      class: 'A',
      t: delta(times),
      lon: delta(lons),
      lat: delta(times.map(() => 3372000)),
      sog: sogs,
      cog: times.map(() => 900),
      heading: times.map(() => null),
    },
  ],
});

describe('aisData', () => {
  const [v] = ds.vessels;

  it('restores delta-encoded tracks', () => {
    expect(ds.durationSec).toBe(10800);
    expect(v.t[3]).toBe(300);
    expect(v.lon[0]).toBeCloseTo(-118.2, 5);
    expect(v.sog[10]).toBe(10);
    expect(v.stationary).toBe(false);
    expect(v.distanceKm).toBeGreaterThan(10);
  });

  it('interpolates position and falls back to course when heading is missing', () => {
    expect(reportIndexAt(v, 750)).toBe(7);
    const s = stateAt(v, 750)!;
    expect(s.lon).toBeCloseTo((-11820000 + 750) / 1e5, 5);
    expect(s.bearing).toBe(90);
    expect(s.underway).toBe(true);
    expect(stateAt(v, 3100)).toBeUndefined();
    expect(isPresent(v, 3030)).toBe(true);
  });

  it('finds the report index from a hint exactly like the binary search', () => {
    for (const hint of [-1, 0, 3, 7, 12, 30, 99]) {
      for (const sec of [-50, 0, 99, 100, 750, 1234, 2999, 3000, 3100]) {
        expect(reportIndexFrom(v, sec, hint)).toBe(reportIndexAt(v, sec));
      }
    }
  });

  it('derives departure and disappearance from the reports', () => {
    const events = deriveEvents(ds);
    expect(events.map((e) => [e.kind, e.sec])).toEqual([
      ['depart', 700],
      ['vanish', 3000],
    ]);
  });

  it('prints port local time', () => {
    expect(portClock(ds, 0)).toBe('08:00');
    expect(portClock(ds, 5430, true)).toBe('09:30:30');
  });
});
