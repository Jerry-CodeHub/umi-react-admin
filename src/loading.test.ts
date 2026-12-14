import { describe, expect, it, vi } from 'vitest';

vi.mock('@/constants/layoutContext', async () => ({ InLayoutContext: (await import('react')).createContext(false) }));

import { loadingShape } from './loading';

describe('路由级加载骨架按页面形态选择', () => {
  it('列表页、工作台、地图各用各自的骨架，其余用通用骨架', () => {
    expect(loadingShape('/ops/alarms')).toBe('table');
    expect(loadingShape('/system/users/')).toBe('table');
    expect(loadingShape('/dashboard')).toBe('dashboard');
    expect(loadingShape('/map/cesium/heatmap')).toBe('map');
    expect(loadingShape('/media/video')).toBe('generic');
  });

  it('GitHub Pages 带仓库名前缀时同样识别', () => {
    expect(loadingShape('/umi-react-admin/ops/devices')).toBe('table');
    expect(loadingShape('/umi-react-admin/dashboard')).toBe('dashboard');
    expect(loadingShape('/umi-react-admin/')).toBe('generic');
  });
});
