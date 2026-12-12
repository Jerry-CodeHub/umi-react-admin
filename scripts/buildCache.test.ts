import { describe, expect, it } from 'vitest';
import { addBuildCache, buildCacheEnabled } from '../config/buildCache';

type CacheOptions = { type: string; name: string; version: string; buildDependencies: Record<string, unknown> };

const capture = (env: Record<string, string | undefined>) => {
  let cache: CacheOptions | undefined;
  let snapshot: Record<string, unknown> | undefined;
  addBuildCache(
    {
      cache: (options) => {
        cache = options as CacheOptions;
      },
      snapshot: (options) => {
        snapshot = options;
      },
    },
    env,
  );
  return { cache, snapshot };
};

describe('production build cache', () => {
  it('is on locally, off in CI, and can be forced either way', () => {
    expect(buildCacheEnabled({})).toBe(true);
    expect(buildCacheEnabled({ CI: 'true' })).toBe(false);
    expect(buildCacheEnabled({ CI: 'true', UMI_BUILD_CACHE: '1' })).toBe(true);
    expect(buildCacheEnabled({ UMI_BUILD_CACHE: 'none' })).toBe(false);
    for (const off of ['0', 'false', 'FALSE', '', ' none ', 'off', 'no']) {
      expect(buildCacheEnabled({ UMI_BUILD_CACHE: off })).toBe(false);
      expect(buildCacheEnabled({ CI: 'true', UMI_BUILD_CACHE: off })).toBe(false);
    }
    expect(buildCacheEnabled({ UMI_BUILD_CACHE: 'true' })).toBe(true);
    expect(buildCacheEnabled({ CI: 'true', UMI_BUILD_CACHE: 'true' })).toBe(true);
    // 认不出的值不会在 CI 里意外打开缓存，本地仍按默认开启
    expect(buildCacheEnabled({ CI: 'true', UMI_BUILD_CACHE: 'disabled' })).toBe(false);
    expect(buildCacheEnabled({ UMI_BUILD_CACHE: 'disabled' })).toBe(true);
    expect(capture({ CI: 'true' }).cache).toBeUndefined();
  });

  it('keeps one cache per pipeline so demo, real and GitHub Pages builds never share entries', () => {
    const demo = capture({ UMI_APP_DEMO_MODE: 'true' }).cache!;
    const real = capture({ UMI_APP_DEMO_MODE: 'false', UMI_APP_API_BASE: '/' }).cache!;
    const github = capture({ UMI_ENV: 'github', UMI_APP_DEMO_MODE: 'true' }).cache!;
    expect(demo.type).toBe('filesystem');
    expect(new Set([demo.name, real.name, github.name]).size).toBe(3);
    expect(new Set([demo.version, real.version, github.version]).size).toBe(3);
  });

  it('does not trace node_modules build dependencies (the stripped crypto-browserify breaks that walk)', () => {
    const { cache, snapshot } = capture({ UMI_APP_DEMO_MODE: 'true' });
    expect(cache!.buildDependencies).toEqual({ defaultWebpack: [] });
    expect(snapshot).toMatchObject({ managedPaths: [] });
  });
});
