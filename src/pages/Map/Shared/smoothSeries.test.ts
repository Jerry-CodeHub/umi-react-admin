import { describe, expect, it } from 'vitest';
import { smoothSeries } from './driveData';

describe('smoothSeries', () => {
  it('按前后 half 个样本取平均，两端只用存在的样本', () => {
    const out = smoothSeries(Float32Array.from([0, 10, 20, 30, 40]), new Uint8Array(5), 1);
    expect(Array.from(out)).toEqual([5, 10, 20, 30, 35]);
  });

  it('跳过数据缺口，缺口样本本身取周围的平均', () => {
    const out = smoothSeries(Float32Array.from([-80, -200, -90]), Uint8Array.from([0, 1, 0]), 1);
    expect(out[1]).toBe(-85);
    expect(out[0]).toBe(-80);
  });
});
