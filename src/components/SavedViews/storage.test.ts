// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { addView, loadViews, removeView, viewSearch } from './storage';

describe('已保存视图', () => {
  beforeEach(() => window.localStorage.clear());

  it('视图只保存筛选条件：去掉抽屉、分页等临时参数并排序', () => {
    expect(viewSearch('?status=online&focus=DEV-1&current=3&keyword=a')).toBe('?keyword=a&status=online');
    expect(viewSearch('?focus=DEV-1')).toBe('');
  });

  it('同名覆盖、新的在前，按页面分开存', () => {
    addView('alarms', '严重', '?level=critical');
    addView('alarms', '华东', '?region=east');
    const views = addView('alarms', ' 严重 ', '?level=critical&region=east');
    expect(views.map((view) => view.name)).toEqual(['严重', '华东']);
    expect(views[0].search).toBe('?level=critical&region=east');
    expect(loadViews('devices')).toEqual([]);
  });

  it('删除视图；存储被改坏时读回空列表', () => {
    const [view] = addView('logs', '登录', '?action=login');
    expect(removeView('logs', view.id)).toEqual([]);
    window.localStorage.setItem('umi-react-admin:views:logs', '{bad json');
    expect(loadViews('logs')).toEqual([]);
    window.localStorage.setItem(
      'umi-react-admin:views:logs',
      JSON.stringify([{ id: 1 }, { id: 'a', name: 'b', search: '' }]),
    );
    expect(loadViews('logs')).toHaveLength(1);
  });
});
