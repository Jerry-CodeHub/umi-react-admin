import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QUIET_MS, whenQuiet } from './whenQuiet';

describe('whenQuiet', () => {
  // whenQuiet 只在第一次调用时挂监听，所以整组测试共用同一张表
  const listeners = new Map<string, () => void>();
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', {
      addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('runs once the user has been still for the quiet period', () => {
    const fn = vi.fn();
    whenQuiet(fn);
    vi.advanceTimersByTime(QUIET_MS + 100);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('keeps postponing while the pointer moves, then runs after it stops', () => {
    const fn = vi.fn();
    whenQuiet(fn);
    for (let t = 0; t < 3_000; t += 30) {
      listeners.get('pointermove')?.();
      vi.advanceTimersByTime(30);
    }
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(QUIET_MS + 100);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('does nothing after cancel', () => {
    const fn = vi.fn();
    whenQuiet(fn).cancel();
    vi.advanceTimersByTime(QUIET_MS * 3);
    expect(fn).not.toHaveBeenCalled();
  });
});
