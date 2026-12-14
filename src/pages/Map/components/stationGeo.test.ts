import type { Device } from '@/services/types';
import { describe, expect, it } from 'vitest';
import { countByStatus, coverageKm, matchesKeyword, neighboursWithin, stepAnomaly, triageSort } from './stationGeo';

const device = (id: string, status: Device['status'], lng: number, lat: number, heartbeat = '2026-12-01T00:00:00Z') =>
  ({
    id,
    name: `Station ${id}`,
    city: 'Hefei',
    status,
    lng,
    lat,
    band: [20, 3000],
    lastHeartbeatAt: heartbeat,
  }) as Device;

const list = [
  device('A', 'online', 117.2, 31.8),
  device('B', 'fault', 117.25, 31.82, '2026-12-01T05:00:00Z'),
  device('C', 'offline', 117.5, 31.9, '2026-11-30T00:00:00Z'),
  device('D', 'fault', 118.8, 32.0, '2026-11-30T03:00:00Z'),
];

describe('stationGeo', () => {
  it('derives coverage from the upper band edge', () => {
    expect(coverageKm({ band: [20, 1000] })).toBe(25);
    expect(coverageKm({ band: [20, 3000] })).toBe(18);
    expect(coverageKm({ band: [20, 6000] })).toBe(12);
  });

  it('finds neighbours within the ring, nearest first', () => {
    const near = neighboursWithin(list[0], list, 40);
    expect(near.map((n) => n.device.id)).toEqual(['B', 'C']);
    expect(near[0].km).toBeLessThan(near[1].km);
  });

  it('puts faults first, longest-silent first', () => {
    expect(triageSort(list).map((d) => d.id)).toEqual(['D', 'B', 'C', 'A']);
  });

  it('cycles through anomalies with J/K', () => {
    expect(stepAnomaly(list, undefined, 1)?.id).toBe('D');
    expect(stepAnomaly(list, 'D', 1)?.id).toBe('B');
    expect(stepAnomaly(list, 'C', 1)?.id).toBe('D');
    expect(stepAnomaly(list, 'D', -1)?.id).toBe('C');
    expect(stepAnomaly([list[0]], undefined, 1)).toBeUndefined();
  });

  it('searches by name, id and city', () => {
    expect(matchesKeyword(list[0], ' hefei ')).toBe(true);
    expect(matchesKeyword(list[0], 'station a')).toBe(true);
    expect(matchesKeyword(list[0], 'zz')).toBe(false);
    expect(countByStatus(list)).toEqual({ online: 1, offline: 1, fault: 2 });
  });
});
