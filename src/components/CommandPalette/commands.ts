/**
 * 命令面板的纯函数部分（分组、最近访问、实体匹配），与组件分开便于单测。
 * 分组顺序对标 Linear / Raycast：空查询时先给「最近访问」和「操作」，有查询时页面在前、实体在后。
 */

export type PaletteGroup = 'recent' | 'pages' | 'actions' | 'devices' | 'alarms' | 'tickets';

export const GROUP_ORDER: PaletteGroup[] = ['recent', 'actions', 'pages', 'devices', 'alarms', 'tickets'];
/** 有查询时页面最常被找，排到操作前面 */
export const GROUP_ORDER_SEARCHING: PaletteGroup[] = ['pages', 'actions', 'devices', 'alarms', 'tickets'];

export const RECENT_STORAGE_KEY = 'umi_palette_recent';
export const RECENT_LIMIT = 5;
/** 实体分组每组最多几条：面板是跳转入口，不是列表页 */
export const ENTITY_LIMIT = 5;
/** 实体搜索的最短查询：一个字会命中半个库，没意义也浪费请求 */
export const ENTITY_MIN_QUERY = 2;

export const readRecent = (): string[] => {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_STORAGE_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
};

/** 把路径放到最近访问最前面（去重、截断）；返回新列表 */
export const pushRecent = (list: string[], path: string, limit = RECENT_LIMIT) =>
  [path, ...list.filter((item) => item !== path)].slice(0, limit);

export const writeRecent = (list: string[]) => {
  try {
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // 存储不可用时最近访问只是不保留，不影响面板
  }
};

/** 任一字段小写包含查询即命中（设备名、编号、城市） */
export const matchesQuery = (query: string, ...fields: (string | undefined)[]) => {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return fields.some((field) => field?.toLowerCase().includes(q));
};

/** 按分组顺序拼平：返回有序分组与扁平索引，键盘上下移动用扁平索引 */
export const groupItems = <T extends { group: PaletteGroup }>(items: T[], order: PaletteGroup[]) => {
  const groups = order
    .map((group) => ({ group, items: items.filter((item) => item.group === group) }))
    .filter(({ items: list }) => list.length > 0);
  return { groups, flat: groups.flatMap(({ items: list }) => list) };
};
