/** 已保存视图：按页面分别存在本地（不上服务端，换浏览器不带走，与列设置、密度一致） */
export type SavedView = { id: string; name: string; search: string };

const MAX_VIEWS = 12;
/** 不属于「视图」的临时参数：打开的抽屉、分页 */
const TRANSIENT_KEYS = ['focus', 'current', 'pageSize'];

const storageKey = (pageKey: string) => `umi-react-admin:views:${pageKey}`;

/** 去掉临时参数并排序，得到可比较、可保存的查询串（空则返回 ''） */
export const viewSearch = (search: string) => {
  const query = new URLSearchParams(search);
  TRANSIENT_KEYS.forEach((key) => query.delete(key));
  query.sort();
  const next = query.toString();
  return next ? `?${next}` : '';
};

const isView = (value: unknown): value is SavedView =>
  !!value &&
  typeof value === 'object' &&
  typeof (value as SavedView).id === 'string' &&
  typeof (value as SavedView).name === 'string' &&
  typeof (value as SavedView).search === 'string';

export const loadViews = (pageKey: string): SavedView[] => {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(storageKey(pageKey)) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(isView).slice(0, MAX_VIEWS) : [];
  } catch {
    return [];
  }
};

const persist = (pageKey: string, views: SavedView[]) => {
  try {
    window.localStorage.setItem(storageKey(pageKey), JSON.stringify(views));
  } catch {
    // 存储不可用时视图只在本次会话里存在
  }
  return views;
};

/** 保存视图：同名覆盖（更新条件），新的排在最前，最多保留 12 个 */
export const addView = (pageKey: string, name: string, search: string): SavedView[] => {
  const trimmed = name.trim();
  const rest = loadViews(pageKey).filter((view) => view.name !== trimmed);
  const view: SavedView = {
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    name: trimmed,
    search: viewSearch(search),
  };
  return persist(pageKey, [view, ...rest].slice(0, MAX_VIEWS));
};

export const removeView = (pageKey: string, id: string): SavedView[] =>
  persist(
    pageKey,
    loadViews(pageKey).filter((view) => view.id !== id),
  );
