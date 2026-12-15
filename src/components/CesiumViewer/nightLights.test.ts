import { describe, expect, it } from 'vitest';
import { NIGHT_FADE_HIGH, NIGHT_FADE_LOW, nightLightsAlpha } from './nightLights';

describe('nightLightsAlpha', () => {
  it('近景全透明、远景不透明，区间内线性过渡', () => {
    expect(nightLightsAlpha(78_000)).toBe(0);
    expect(nightLightsAlpha(NIGHT_FADE_LOW)).toBe(0);
    expect(nightLightsAlpha((NIGHT_FADE_LOW + NIGHT_FADE_HIGH) / 2)).toBeCloseTo(0.5);
    expect(nightLightsAlpha(NIGHT_FADE_HIGH)).toBe(1);
    expect(nightLightsAlpha(5_600_000)).toBe(1);
  });
  it('高度未知时按远景处理', () => {
    expect(nightLightsAlpha(Number.NaN)).toBe(1);
  });
});
