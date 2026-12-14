// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const push = vi.hoisted(() => vi.fn());
const access = vi.hoisted(() => ({ value: {} as Record<string, boolean> }));

vi.mock('@umijs/max', () => ({
  history: { push },
  useAccess: () => access.value,
  useAppData: () => ({
    clientRoutes: [
      { name: 'dashboard', path: '/dashboard' },
      { name: 'ops', path: '/ops', routes: [{ name: 'alarms', path: '/ops/alarms' }] },
      { name: 'system', path: '/system', routes: [{ name: 'users', path: '/system/users', access: 'systemUserView' }] },
    ],
  }),
  useIntl: () => ({ formatMessage: ({ id }: { id: string }) => id }),
}));
// Modal 开着时把标题和内容渲染出来，关着时什么也不渲染
vi.mock('antd', () => ({
  Modal: ({ open, title, children }: { open: boolean; title: string; children: unknown }) =>
    open ? (
      <div data-testid="shortcuts">
        <h2>{title}</h2>
        {children as never}
      </div>
    ) : null,
  theme: { useToken: () => ({ token: {} }) },
}));
vi.mock('../CommandPalette', () => ({
  flattenNavEntries: (routes: { path: string; access?: string; routes?: unknown[] }[]) =>
    routes.flatMap((route) => (route.routes ? (route.routes as typeof routes) : [route])),
}));

import KeyboardShortcuts, { OPEN_SHORTCUTS_EVENT } from './index';

let root: Root;
let host: HTMLDivElement;

const press = (key: string, target: EventTarget = document.body, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
};
const panelOpen = () => !!host.querySelector('[data-testid="shortcuts"]');

beforeEach(() => {
  push.mockClear();
  window.scrollTo = vi.fn() as never;
  access.value = {};
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(<KeyboardShortcuts />));
});

afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

describe('全局键盘快捷键', () => {
  it('? 开关快捷键说明；账户菜单的事件也能打开', () => {
    press('?');
    expect(panelOpen()).toBe(true);
    press('?');
    expect(panelOpen()).toBe(false);
    act(() => {
      window.dispatchEvent(new Event(OPEN_SHORTCUTS_EVENT));
    });
    expect(panelOpen()).toBe(true);
  });

  it('g 然后字母跳转；无权限的页面不跳、也不出现在说明里', () => {
    press('g');
    press('a');
    expect(push).toHaveBeenCalledWith('/ops/alarms');
    press('g');
    press('u');
    expect(push).toHaveBeenCalledTimes(1);
    press('?');
    expect(host.textContent).toContain('menu.ops.alarms');
    expect(host.textContent).not.toContain('menu.system.users');
  });

  it('g 之后隔太久再按字母不算序列', () => {
    vi.useFakeTimers();
    press('g');
    vi.advanceTimersByTime(2000);
    press('a');
    expect(push).not.toHaveBeenCalled();
  });

  it('在输入框里或带修饰键时不响应', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    press('?', input);
    press('g', input);
    press('a', input);
    expect(panelOpen()).toBe(false);
    expect(push).not.toHaveBeenCalled();
    press('?', document.body, { ctrlKey: true });
    expect(panelOpen()).toBe(false);
  });

  it('/ 聚焦主内容区的查询框', () => {
    const main = document.createElement('main');
    main.innerHTML = '<div class="ant-pro-query-filter"><input type="text" id="kw" value="abc" /></div>';
    document.body.appendChild(main);
    const event = press('/');
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe('kw');
  });

  it('其他弹窗开着时不抢键盘', () => {
    const drawer = document.createElement('div');
    drawer.className = 'ant-drawer-open';
    document.body.appendChild(drawer);
    press('?');
    press('g');
    press('a');
    expect(panelOpen()).toBe(false);
    expect(push).not.toHaveBeenCalled();
  });
});
