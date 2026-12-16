import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ pages: [] as string[], data: [] as string[] }));

// 场景页本身很重（Cesium），单测只关心预取发起了哪些加载
vi.mock('./GeoHash', () => {
  calls.pages.push('geohash');
  return { default: 'geohash' };
});
vi.mock('./Direction', () => {
  calls.pages.push('direction');
  return { default: 'direction' };
});
vi.mock('./Heatmap', () => {
  calls.pages.push('heatmap');
  return { default: 'heatmap' };
});
vi.mock('./Trajectory', () => {
  calls.pages.push('trajectory');
  return { default: 'trajectory' };
});
vi.mock('./BoxSelect', () => {
  calls.pages.push('select');
  return { default: 'select' };
});
vi.mock('./Situation', () => {
  calls.pages.push('situation');
  return { default: 'situation' };
});
// 停手检测单独测（utils/whenQuiet.test.ts）；这里把它换成固定 200ms，只看预取的顺序和取消
vi.mock('@/utils/whenQuiet', () => ({
  whenQuiet: (fn: () => void) => {
    const id = setTimeout(fn, 200);
    return { cancel: () => clearTimeout(id) };
  },
}));
vi.mock('../Shared/cellData', () => ({
  loadCells: () => {
    calls.data.push('cells');
    return Promise.resolve();
  },
}));
vi.mock('../Shared/aisData', () => ({
  loadAis: () => {
    calls.data.push('ais');
    return Promise.reject(new Error('offline'));
  },
}));
vi.mock('../Shared/driveData', () => ({
  loadDrive: () => {
    calls.data.push('drive');
    return Promise.resolve();
  },
}));
vi.mock('../Shared/usGridData', () => ({
  loadUsDensity: () => {
    calls.data.push('us');
    return Promise.resolve();
  },
}));

import {
  canPrefetch,
  cesiumAssetOrigin,
  prefetchScene,
  prefetchSceneData,
  prefetchScenesWhenIdle,
  SCENE_PREFETCH,
} from './scenePrefetch';

const settle = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

beforeEach(() => {
  calls.pages.length = 0;
  calls.data.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('scenePrefetch', () => {
  it('covers every scene route', () => {
    expect(Object.keys(SCENE_PREFETCH)).toEqual([
      '/map/cesium/geohash',
      '/map/cesium/direction',
      '/map/cesium/heatmap',
      '/map/cesium/trajectory',
      '/map/cesium/select',
      '/map/cesium/situation',
    ]);
  });

  it('starts only the data of the current scene, and ignores unknown paths', async () => {
    await prefetchSceneData('/map/cesium/trajectory/');
    await prefetchSceneData('/map/cesium');
    expect(calls.data).toEqual(['drive', 'cells']);
    expect(calls.pages).toEqual([]);
  });

  it('prefetches a scene chunk once and swallows load failures', async () => {
    await expect(prefetchScene('/map/cesium/direction')).resolves.toBeUndefined();
    await prefetchScene('/map/cesium/direction');
    await settle();
    expect(calls.pages).toEqual(['direction']);
    expect(calls.data).toEqual(['ais', 'ais']);
  });

  it('prefetches the other scenes one at a time once idle, and stops when cancelled', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestIdleCallback', undefined);
    const cancel = prefetchScenesWhenIdle('/map/cesium/geohash', 1000);
    await vi.advanceTimersByTimeAsync(999);
    expect(calls.data).toEqual([]);
    // 延时到了之后再等用户停手、浏览器空闲（这里换成 200ms）取第一个
    await vi.advanceTimersByTimeAsync(201);
    await settle();
    expect(calls.data).toEqual(['ais']);
    await vi.advanceTimersByTimeAsync(200);
    await settle();
    expect(calls.data).toEqual(['ais', 'cells']);
    cancel();
    await vi.advanceTimersByTimeAsync(5000);
    await settle();
    expect(calls.data).toEqual(['ais', 'cells']);
    expect(calls.data).not.toContain('us');
  });

  it('skips speculative prefetch on save-data connections', () => {
    vi.stubGlobal('navigator', { connection: { saveData: true } });
    expect(canPrefetch()).toBe(false);
    vi.stubGlobal('navigator', { connection: { effectiveType: 'slow-2g' } });
    expect(canPrefetch()).toBe(false);
    vi.stubGlobal('navigator', { connection: { effectiveType: '4g' } });
    expect(canPrefetch()).toBe(true);
  });

  it('preconnects only to an https Cesium asset CDN', () => {
    expect(cesiumAssetOrigin('https://cdn.jsdelivr.net/npm/cesium@1.146.0/Build/Cesium/')).toBe(
      'https://cdn.jsdelivr.net',
    );
    // 自托管：相对路径，没有要预连的跨域主机
    expect(cesiumAssetOrigin('/Cesium')).toBe('');
    expect(cesiumAssetOrigin('http://intranet/Cesium/')).toBe('');
  });
});
