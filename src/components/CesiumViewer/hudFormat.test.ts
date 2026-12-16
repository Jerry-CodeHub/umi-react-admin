import { describe, expect, it } from 'vitest';
import { formatAltitude, formatHeading, formatLatLon, formatPitch, niceScale } from './hudFormat';

describe('scene status bar readouts', () => {
  it('formats latitude first with hemisphere letters', () => {
    expect(formatLatLon(31.23041, 121.47372)).toBe('31.2304° N  121.4737° E');
    expect(formatLatLon(-33.8568, -151.2153)).toBe('33.8568° S  151.2153° W');
  });

  it('wraps longitude across the antimeridian', () => {
    expect(formatLatLon(0, 190, 1)).toBe('0.0° N  170.0° W');
    expect(formatLatLon(0, -180, 1)).toBe('0.0° N  180.0° E');
  });

  it('switches altitude units at 10 km', () => {
    expect(formatAltitude(850)).toBe('850 m');
    expect(formatAltitude(9_999)).toBe('9,999 m');
    expect(formatAltitude(1_240_000)).toBe('1,240 km');
  });

  it('pads heading to three digits and keeps it in 0..359', () => {
    expect(formatHeading(45.2)).toBe('045°');
    expect(formatHeading(-10)).toBe('350°');
    expect(formatHeading(359.7)).toBe('000°');
  });

  it('signs pitch', () => {
    expect(formatPitch(-35.4)).toBe('−35°');
    expect(formatPitch(0)).toBe('+00°');
  });

  it('picks a 1/2/5 scale distance that fits the width', () => {
    // 1 km/px，最宽 96px → 96 km 内最大的整数档是 50 km
    expect(niceScale(1000, 96)).toEqual({ meters: 50_000, px: 50, label: '50 km' });
    expect(niceScale(2, 96)).toEqual({ meters: 100, px: 50, label: '100 m' });
    expect(niceScale(15, 96)?.label).toBe('1 km');
    expect(niceScale(0.005, 88)?.label).toBe('20 cm');
    expect(niceScale(0.006, 96)?.label).toBe('50 cm');
    expect(niceScale(Number.NaN)).toBeUndefined();
    expect(niceScale(0)).toBeUndefined();
  });
});
