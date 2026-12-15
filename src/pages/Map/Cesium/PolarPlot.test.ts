import { describe, expect, it } from 'vitest';
import { ringStep } from './PolarPlot';

describe('ringStep', () => {
  it('picks a round step that gives about three rings', () => {
    expect(ringStep(280)).toBe(100);
    expect(ringStep(150)).toBe(50);
    expect(ringStep(40)).toBe(20);
  });
});
