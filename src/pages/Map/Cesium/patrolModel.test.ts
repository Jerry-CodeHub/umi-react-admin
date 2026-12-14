import { distanceKm } from '@/utils/MapCompute/geodesy';
import { describe, expect, it } from 'vitest';
import { buildPatrolRoute, CRUISE_KMH, missionStats } from './patrolModel';
import { YANGTZE_REACH } from './yangtzeReach';

/** 点到长江中心线折线的最近距离（顶点 + 线段中点近似，河段顶点间距 < 15km 时误差可忽略） */
const distanceToRiver = (p: [number, number]) => {
  let best = Infinity;
  for (let i = 0; i < YANGTZE_REACH.length - 1; i++) {
    const [a, b] = [YANGTZE_REACH[i], YANGTZE_REACH[i + 1]];
    for (let t = 0; t <= 1; t += 0.05) {
      best = Math.min(best, distanceKm(p, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]));
    }
  }
  return best;
};

describe('patrolModel（长江安庆—铜陵段巡检）', () => {
  const route = buildPatrolRoute();

  it('follows the river centreline on both legs', () => {
    expect(route).toHaveLength(240);
    route.forEach((s) => expect(distanceToRiver([s.lng, s.lat])).toBeLessThan(1.5));
    // 闭环：首尾都在安庆江段
    expect(distanceKm([route[0].lng, route[0].lat], [route[239].lng, route[239].lat])).toBeLessThan(3);
  });

  it('flies at a low-altitude patrol height', () => {
    route.forEach((s) => {
      expect(s.alt).toBeGreaterThan(350);
      expect(s.alt).toBeLessThan(550);
    });
  });

  it('shows the real coverage gap between the two base stations', () => {
    const stats = missionStats(route);
    expect(stats.good).toBeGreaterThan(0);
    expect(stats.fair).toBeGreaterThan(0);
    expect(stats.poor).toBeGreaterThan(0);
    // 往返里程约 2 × 110km；时长按巡航地速估算，而不是回放秒数
    expect(stats.lengthKm).toBeGreaterThan(180);
    expect(stats.lengthKm).toBeLessThan(280);
    expect(stats.durationMin).toBeCloseTo((stats.lengthKm / CRUISE_KMH) * 60, 5);
  });
});
