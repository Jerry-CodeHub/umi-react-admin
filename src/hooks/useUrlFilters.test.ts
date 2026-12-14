import dayjs from 'dayjs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@umijs/max', () => ({
  history: { location: { pathname: '/', search: '' }, replace: vi.fn() },
  useLocation: () => ({ search: '' }),
}));
vi.mock('@/components/TableEmpty', () => ({ default: () => null }));

import { history } from '@umijs/max';
import { mergeSearch, parseFilters, replaceSearch, serializeFilters } from './useUrlFilters';

describe('列表筛选与地址栏互转', () => {
  it('只写声明过的非空字段，时间范围写成「起~止」', () => {
    const out = serializeFilters(
      {
        keyword: 'ALM-1',
        level: 'critical',
        region: '',
        stray: 'x',
        occurredAt: [dayjs('2026-12-01 08:00:00'), dayjs('2026-12-02 09:30:00')],
      },
      ['keyword', 'level', 'region'],
      ['occurredAt'],
    );
    expect(out).toEqual({
      keyword: 'ALM-1',
      level: 'critical',
      occurredAt: '2026-12-01 08:00:00~2026-12-02 09:30:00',
    });
  });

  it('不完整的时间范围不写', () => {
    expect(serializeFilters({ occurredAt: [dayjs('2026-12-01'), undefined] }, [], ['occurredAt'])).toEqual({});
  });

  it('回读成表单初值：时间范围还原成 dayjs，手改坏的范围忽略', () => {
    const values = parseFilters(
      '?keyword=%E5%8C%97%E4%BA%AC&level=major&occurredAt=2026-12-01%2008%3A00%3A00~2026-12-02%2009%3A30%3A00&createdAt=bad~worse&other=1',
      ['keyword', 'level'],
      ['occurredAt', 'createdAt'],
    );
    expect(values.keyword).toBe('北京');
    expect(values.level).toBe('major');
    expect(values).not.toHaveProperty('createdAt');
    expect(values).not.toHaveProperty('other');
    const range = values.occurredAt as dayjs.Dayjs[];
    expect(range.map((item) => item.format('YYYY-MM-DD HH:mm'))).toEqual(['2026-12-01 08:00', '2026-12-02 09:30']);
  });

  it('序列化与回读互逆', () => {
    const keys = ['keyword', 'status'];
    const search = mergeSearch('', serializeFilters({ keyword: 'a b&c', status: 'active' }, keys), keys);
    expect(parseFilters(search, keys)).toEqual({ keyword: 'a b&c', status: 'active' });
  });

  it('并回地址时保留页面自己的参数，只替换受管字段', () => {
    expect(mergeSearch('?focus=DEV-1&keyword=old&level=minor', { keyword: 'new' }, ['keyword', 'level'])).toBe(
      '?focus=DEV-1&keyword=new',
    );
    expect(mergeSearch('?keyword=old', {}, ['keyword'])).toBe('');
  });
});

describe('只换查询串', () => {
  it('pathname 留空：Umi 会给 pathname 再补一次部署前缀，GitHub Pages 上会跳到 404', () => {
    replaceSearch('?status=online');
    expect(history.replace).toHaveBeenCalledWith({ pathname: '', search: '?status=online' });
  });
});
