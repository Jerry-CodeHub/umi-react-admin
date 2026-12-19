import type { NavRoute } from '@/utils/routeNav';

export type NavEntry = { path: string; keyChain: string[]; access?: string };

/** 展平命名路由树为可搜索条目：只取叶子页（有名字、无命名子路由，含 dashboard 这类无分组单页）。
 *  与菜单同口径排除 hideInMenu（登录页、`*` 兜底 404）及带通配/参数的路径（push 过去没有意义） */
export const flattenNavEntries = (routes: NavRoute[]): NavEntry[] => {
  const walk = (list: NavRoute[], names: string[]): NavEntry[] =>
    list.flatMap((route) => {
      const children = route.routes ?? [];
      if (route.hideInMenu || /[*:]/.test(route.path ?? '')) return [];
      // 无名路由（umi 的布局包裹层）自身不进面板，但它的子树要继续走
      if (!route.name || !route.path) return walk(children, names);
      const next = [...names, route.name];
      // 文案键与菜单/页面标题同一套规则：menu.<父级>.<名>（见 src/utils/pageTitle.ts）
      const keyChain = next.map((_, index) => `menu.${next.slice(0, index + 1).join('.')}`);
      return children.some((child) => child.name)
        ? walk(children, next)
        : [{ path: route.path, keyChain, access: route.access }];
    });
  return walk(routes, []);
};

/** 过滤：按当前语言文案与路径做小写包含匹配；空查询返回全部 */
export const filterEntries = (entries: NavEntry[], query: string, labelOf: (entry: NavEntry) => string) => {
  const q = query.trim().toLowerCase();
  if (!q) return entries;
  return entries.filter((entry) => labelOf(entry).toLowerCase().includes(q) || entry.path.toLowerCase().includes(q));
};
