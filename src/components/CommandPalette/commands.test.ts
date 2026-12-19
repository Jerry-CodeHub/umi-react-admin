import { describe, expect, it } from 'vitest';
import { GROUP_ORDER_SEARCHING, groupItems, matchesQuery, pushRecent } from './commands';

describe('command palette helpers', () => {
  it('pushRecent 把路径提到最前、去重并截断', () => {
    expect(pushRecent(['/a', '/b', '/c'], '/b')).toEqual(['/b', '/a', '/c']);
    expect(pushRecent(['/a', '/b'], '/c', 2)).toEqual(['/c', '/a']);
  });

  it('matchesQuery 对任一字段做小写包含匹配，空查询全部命中', () => {
    expect(matchesQuery('bj', '北京基站', 'DEV-BJ-01')).toBe(true);
    expect(matchesQuery('上海', '北京基站', 'DEV-BJ-01')).toBe(false);
    expect(matchesQuery('  ', undefined)).toBe(true);
  });

  it('groupItems 按给定顺序分组，跳过空组，扁平索引与渲染顺序一致', () => {
    const items = [
      { group: 'tickets' as const, id: 't1' },
      { group: 'pages' as const, id: 'p1' },
      { group: 'devices' as const, id: 'd1' },
      { group: 'pages' as const, id: 'p2' },
    ];
    const { groups, flat } = groupItems(items, GROUP_ORDER_SEARCHING);
    expect(groups.map((g) => g.group)).toEqual(['pages', 'devices', 'tickets']);
    expect(flat.map((item) => item.id)).toEqual(['p1', 'p2', 'd1', 't1']);
  });
});
