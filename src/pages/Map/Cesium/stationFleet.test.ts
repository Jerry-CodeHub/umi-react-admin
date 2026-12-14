import { distanceKm } from '@/utils/MapCompute/geodesy';
import { describe, expect, it } from 'vitest';
import { buildStationFleet, huShare, huSide } from './stationFleet';

describe('stationFleet（全国建成区站网）', () => {
  const fleet = buildStationFleet();

  it('is deterministic and stays inside mainland China', () => {
    expect(buildStationFleet()).toEqual(fleet);
    expect(fleet.length).toBeGreaterThan(4000);
    fleet.forEach((s) => {
      expect(s.lng).toBeGreaterThan(73);
      expect(s.lng).toBeLessThan(135.1);
      expect(s.lat).toBeGreaterThan(18);
      expect(s.lat).toBeLessThan(53.6);
    });
  });

  it('classifies the Hu line sides correctly', () => {
    expect(huSide(121.47, 31.23)).toBe('east'); // 上海
    expect(huSide(113.26, 23.13)).toBe('east'); // 广州
    expect(huSide(112.55, 37.87)).toBe('east'); // 太原
    expect(huSide(103.83, 36.06)).toBe('west'); // 兰州
    expect(huSide(87.62, 43.83)).toBe('west'); // 乌鲁木齐
    expect(huSide(91.11, 29.65)).toBe('west'); // 拉萨
  });

  it('reproduces the real east/west density gap instead of hand-tuned weights', () => {
    const { eastRatio } = huShare(fleet);
    // 胡焕庸线东南约 94% 人口；建成区站网应同样显著东倾
    expect(eastRatio).toBeGreaterThan(0.85);
    expect(eastRatio).toBeLessThan(0.99);
    const near = (centre: [number, number], km: number) =>
      fleet.filter((s) => distanceKm(centre, [s.lng, s.lat]) < km).length;
    // 长三角远密于青藏高原腹地
    expect(near([121.47, 31.23], 150)).toBeGreaterThan(near([91.11, 29.65], 150) * 10);
  });
});
