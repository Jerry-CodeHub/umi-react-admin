/** 「g + 字母」直达的页面（对标 GitHub / Linear 的 go-to 快捷键），字母取页面名的首字母，冲突时取次要字母 */
export const GOTO_SHORTCUTS = [
  { key: 'd', path: '/dashboard', labelId: 'menu.dashboard' },
  { key: 'v', path: '/ops/devices', labelId: 'menu.ops.devices' },
  { key: 'a', path: '/ops/alarms', labelId: 'menu.ops.alarms' },
  { key: 't', path: '/ops/tickets', labelId: 'menu.ops.tickets' },
  { key: 'm', path: '/map/openlayers', labelId: 'menu.map.openlayers' },
  { key: 'c', path: '/components/calendar', labelId: 'menu.components.calendar' },
  { key: 'u', path: '/system/users', labelId: 'menu.system.users' },
  { key: 'l', path: '/system/logs', labelId: 'menu.system.logs' },
] as const;

/** 两键序列的最长间隔：超过就当作两次无关按键 */
export const SEQUENCE_TIMEOUT = 1200;

/**
 * 正在输入时不响应单键快捷键：输入框、下拉搜索、富文本（TinyMCE 的 iframe 自己吃键盘）、
 * 以及任何 contenteditable。否则在搜索框里打「g」「?」会被吞掉
 */
export const isTypingTarget = (target: EventTarget | null) => {
  if (!(target instanceof HTMLElement)) return false;
  // jsdom 等环境没有 isContentEditable，补一层属性判断
  if (target.isContentEditable || target.closest('[contenteditable=""], [contenteditable="true"]')) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type;
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(type);
  }
  return target.getAttribute('role') === 'combobox' || target.getAttribute('role') === 'textbox';
};

/**
 * 「/」聚焦当前页的主搜索框：列表页查询表单的第一个文本框，或页面里的搜索框（工单检索、频谱等）。
 * 只在主内容区里找，不会跳到顶栏或弹窗
 */
export const findPageSearch = (root: ParentNode = document): HTMLInputElement | null => {
  const main = root.querySelector('main') ?? root;
  return (
    main.querySelector<HTMLInputElement>('.ant-pro-query-filter input[type="text"]:not([disabled])') ??
    main.querySelector<HTMLInputElement>('input[type="search"]:not([disabled])')
  );
};
