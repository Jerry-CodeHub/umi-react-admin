import { describe, expect, it } from 'vitest';
import { PIXEL_BUDGET, renderPixelRatio } from './renderBudget';

describe('renderPixelRatio', () => {
  it('keeps 1:1 on a non-Retina screen', () => {
    expect(renderPixelRatio(1920, 1080, 1)).toBe(1);
  });

  it('caps a large Retina canvas at the pixel budget', () => {
    const ratio = renderPixelRatio(1512, 860, 2);
    expect(ratio).toBeGreaterThan(1);
    expect(ratio).toBeLessThan(2);
    expect(1512 * ratio * 860 * ratio).toBeCloseTo(PIXEL_BUDGET, -3);
  });

  it('lets a small Retina canvas use the full device ratio', () => {
    expect(renderPixelRatio(600, 400, 2)).toBe(2);
  });

  it('never goes below 1 or above 2', () => {
    expect(renderPixelRatio(3840, 2160, 2)).toBe(1);
    expect(renderPixelRatio(300, 200, 3)).toBe(2);
  });

  it('falls back to the device ratio before layout', () => {
    expect(renderPixelRatio(0, 0, 2)).toBe(2);
  });
});
