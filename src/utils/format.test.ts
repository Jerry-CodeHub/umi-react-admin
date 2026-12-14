// @vitest-environment jsdom
import { demoClock } from '@/demo/clock';
import { afterEach, describe, expect, it } from 'vitest';
import { fromNow } from './format';

afterEach(() => demoClock.clear());

describe('相对时间跟随演示时钟', () => {
  it('冻结时钟后以演示时间为「现在」，不按真实时间漂移', () => {
    const anchor = new Date('2026-12-14T09:00:00Z').getTime();
    demoClock.freeze(anchor);
    expect(fromNow(anchor - 3 * 60_000, 'en-US')).toBe('3 minutes ago');
    expect(fromNow(anchor - 2 * 3_600_000, 'zh-CN')).toBe('2 小时前');
  });
});
