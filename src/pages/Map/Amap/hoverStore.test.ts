import { describe, expect, it, vi } from 'vitest';
import { createHoverStore } from './hoverStore';

describe('hoverStore', () => {
  it('只在值变化时通知订阅者', () => {
    const store = createHoverStore();
    const listener = vi.fn();
    const off = store.subscribe(listener);
    store.set('a');
    store.set('a');
    store.set(undefined);
    store.set(undefined);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(store.get()).toBeUndefined();
    off();
    store.set('b');
    expect(listener).toHaveBeenCalledTimes(2);
    expect(store.get()).toBe('b');
  });
});
