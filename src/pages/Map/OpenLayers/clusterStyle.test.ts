import { describe, expect, it } from 'vitest';
import { clusterRadius, donutSegments } from './clusterStyle';

const span = (segments: ReturnType<typeof donutSegments>) => segments.reduce((s, x) => s + (x.end - x.start), 0);

describe('donutSegments', () => {
  it('covers the full circle, fault first', () => {
    const segments = donutSegments({ online: 60, offline: 10, fault: 5 });
    expect(segments.map((s) => s.status)).toEqual(['fault', 'offline', 'online']);
    expect(segments[0].start).toBe(0);
    expect(span(segments)).toBeCloseTo(Math.PI * 2, 6);
  });

  it('keeps a lone fault visible in a large cluster', () => {
    const [fault] = donutSegments({ online: 120, offline: 0, fault: 1 });
    expect(fault.end - fault.start).toBeGreaterThanOrEqual(Math.PI / 10 - 1e-9);
  });

  it('handles all-anomaly and empty clusters', () => {
    const segments = donutSegments({ online: 0, offline: 1, fault: 1 });
    expect(span(segments)).toBeCloseTo(Math.PI * 2, 6);
    expect(donutSegments({ online: 0, offline: 0, fault: 0 })).toEqual([]);
  });

  it('grows the radius slowly and caps it', () => {
    expect(clusterRadius(2)).toBeLessThan(clusterRadius(50));
    expect(clusterRadius(5000)).toBe(30);
  });
});
