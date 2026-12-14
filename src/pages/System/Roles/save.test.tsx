// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** 角色页的安全边界：提交前必须把勾选键收敛到服务端认得的权限键集合，管理员角色只读 */
const roles = vi.hoisted(() => [
  { id: 'lead', permissions: ['dashboard.view'], memberCount: 2, updatedAt: '2026-10-14T00:00:00.000Z' },
  {
    id: 'admin',
    permissions: ['dashboard.view', 'system.user.create'],
    memberCount: 1,
    updatedAt: '2026-10-14T00:00:00.000Z',
  },
]);

const api = vi.hoisted(() => ({ reload: vi.fn() }));
vi.mock('@/hooks/useApi', () => ({
  useApi: () => ({ data: roles, loading: false, error: undefined, reload: api.reload }),
}));

const services = vi.hoisted(() => ({
  listRoles: vi.fn(),
  updateRolePermissions: vi.fn(),
  resetRolePermissions: vi.fn(),
}));
vi.mock('@/services/system', () => services);

/** 当前会话：默认是持有全部权限的管理员；用例可改成定制角色 */
const session = vi.hoisted(() => ({ roleKey: 'admin', held: undefined as Set<string> | undefined }));
/** history.block：记录拦截器与解除函数，用例里模拟一次被拦下的跳转 */
const nav = vi.hoisted(() => ({
  blockers: [] as ((transition: { retry: () => void }) => void)[],
  unblock: vi.fn(),
  /** history.listen 的订阅者：模拟跳转真正生效（浏览器后退的 popstate 是异步到达的） */
  listeners: [] as (() => void)[],
}));
vi.mock('@umijs/max', () => ({
  history: {
    block: (blocker: (transition: { retry: () => void }) => void) => {
      nav.blockers.push(blocker);
      return () => {
        nav.unblock();
        nav.blockers = nav.blockers.filter((item) => item !== blocker);
      };
    },
    listen: (listener: () => void) => {
      nav.listeners.push(listener);
      return () => {
        nav.listeners = nav.listeners.filter((item) => item !== listener);
      };
    },
  },
  useIntl: () => ({ locale: 'zh-CN', formatMessage: ({ id }: { id: string }) => id }),
  useAccess: () => ({ permission: (key: string) => session.held?.has(key) ?? true }),
  useModel: () => ({ initialState: { roleKey: session.roleKey } }),
}));
vi.mock('@/components/DemoPage', () => ({ default: ({ children }: { children: ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/useEnums', () => ({ useEnums: () => ({ label: (_g: string, key: string) => key }) }));

const message = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
/** modal.confirm 只记录参数：用例自己决定是否「点确定」（调用 onOk） */
const modal = vi.hoisted(() => ({ confirm: vi.fn() }));
type TreeNode = { key: string; disabled?: boolean; disableCheckbox?: boolean; children?: TreeNode[] };
/** Tree mock 收到的 treeData（断言哪些权限点可勾选） */
const tree = vi.hoisted(() => ({ data: [] as { key: string; disableCheckbox?: boolean; children?: unknown[] }[] }));

vi.mock('antd', () => {
  const PassThrough = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    Alert: ({ title }: { title?: ReactNode }) => <div data-testid="role-locked">{title}</div>,
    App: { useApp: () => ({ message, modal }) },
    Button: ({ children, onClick, disabled }: { children?: ReactNode; onClick?: () => void; disabled?: boolean }) => (
      <button type="button" onClick={onClick} disabled={disabled}>
        {children}
      </button>
    ),
    Card: ({ children, actions, title }: { children?: ReactNode; actions?: ReactNode; title?: ReactNode }) => (
      <div>
        {title}
        {actions}
        {children}
      </div>
    ),
    Col: PassThrough,
    Flex: PassThrough,
    /** Popconfirm：子元素原样渲染，另给一个「确认」按钮模拟点了气泡里的确定 */
    Popconfirm: ({ children, onConfirm }: { children?: ReactNode; onConfirm?: () => void }) => (
      <span>
        {children}
        <button type="button" data-role="popconfirm-ok" onClick={onConfirm}>
          ok
        </button>
      </span>
    ),
    Listy: ({
      items,
      itemRender,
    }: {
      items: typeof roles;
      itemRender: (item: (typeof roles)[number]) => ReactNode;
    }) => (
      <div>
        {items.map((item) => (
          <div key={item.id}>{itemRender(item)}</div>
        ))}
      </div>
    ),
    Row: PassThrough,
    Skeleton: PassThrough,
    Space: PassThrough,
    Tag: ({ children }: { children?: ReactNode }) => <span data-testid="unsaved">{children}</span>,
    Tree: ({ onCheck, treeData }: { onCheck: (keys: string[]) => void; treeData: TreeNode[] }) => {
      tree.data = treeData;
      return (
        <button type="button" data-role="check" onClick={() => onCheck(['dashboard.view', 'forge.superuser'])}>
          check
        </button>
      );
    },
    Typography: { Paragraph: PassThrough, Text: PassThrough },
  };
});

import Roles from './index';

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  services.updateRolePermissions.mockReset().mockResolvedValue(undefined);
  services.resetRolePermissions.mockReset().mockResolvedValue(undefined);
  message.success.mockReset();
  modal.confirm.mockReset();
  api.reload.mockReset();
  nav.blockers = [];
  nav.listeners = [];
  nav.unblock.mockReset();
  session.roleKey = 'admin';
  session.held = undefined;
});

const leaf = (key: string) =>
  (tree.data as TreeNode[]).flatMap((group) => group.children ?? []).find((node) => node.key === key);

const mount = () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root: Root = createRoot(host);
  act(() => root.render(<Roles />));
  const button = (label: string) =>
    [...host.querySelectorAll('button')].find((element) => element.textContent === label);
  return { host, root, button, unmount: () => act(() => root.unmount()) };
};

const click = (element: Element | null | undefined) =>
  act(() => {
    element?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });

/** 保存是异步的：点击与等 promise 链必须在同一个 async act 内，否则状态更新落在 act 之外 */
const clickAndSettle = (element: Element | null | undefined) =>
  act(async () => {
    element?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });

describe('Roles permission save boundary', () => {
  it('sends only permission keys the server knows, dropping forged ones', async () => {
    const harness = mount();

    // 勾选里混入一个不在 PERMISSION_KEYS 里的键（伪造/陈旧节点）
    await click(harness.host.querySelector('[data-role="check"]'));
    await clickAndSettle(harness.button('common.save'));

    expect(services.updateRolePermissions).toHaveBeenCalledWith('lead', ['dashboard.view']);
    expect(api.reload).toHaveBeenCalled();
    harness.unmount();
  });

  it('keeps the admin role read-only (no save/restore actions, no writes)', async () => {
    const harness = mount();

    await click([...harness.host.querySelectorAll('[role="button"]')].find((el) => el.textContent?.includes('admin')));

    expect(harness.button('common.save')).toBeUndefined();
    expect(harness.button('roles.restoreDefault')).toBeUndefined();
    expect(services.updateRolePermissions).not.toHaveBeenCalled();
    harness.unmount();
  });

  it('locks the signed-in role (no save/restore) because the server refuses self-edits', async () => {
    session.roleKey = 'lead';
    const harness = mount();

    expect(harness.host.querySelector('[data-testid="role-locked"]')?.textContent).toBe('roles.selfLocked');
    expect(harness.button('common.save')).toBeUndefined();
    expect(harness.button('roles.restoreDefault')).toBeUndefined();
    harness.unmount();
  });

  it('greys out permissions the caller does not hold unless the role already has them', () => {
    session.roleKey = 'viewer';
    session.held = new Set(['dashboard.view', 'system.role.view', 'system.role.update']);
    const harness = mount();

    expect(leaf('system.user.role.assign')?.disableCheckbox).toBe(true);
    expect(leaf('system.role.update')?.disableCheckbox).toBe(false);
    // lead 角色原本就有 dashboard.view：保留 / 收回都不算授予
    expect(leaf('dashboard.view')?.disableCheckbox).toBe(false);
    expect(harness.host.textContent).toContain('roles.grantLimitHint');
    harness.unmount();
  });
});

describe('Roles unsaved-change guard', () => {
  const roleButton = (host: HTMLElement, id: string) =>
    [...host.querySelectorAll('[role="button"]')].find((el) => el.textContent?.includes(id));

  it('asks before switching roles when there are unsaved changes, and only switches on confirm', async () => {
    const harness = mount();
    expect(harness.host.querySelector('[data-testid="unsaved"]')).toBeNull();

    await click(harness.host.querySelector('[data-role="check"]'));
    expect(harness.host.querySelector('[data-testid="unsaved"]')?.textContent).toBe('roles.unsaved');

    await click(roleButton(harness.host, 'admin'));
    expect(modal.confirm).toHaveBeenCalledTimes(1);
    // 还没确认：仍停在 lead，保存按钮还在
    expect(harness.button('common.save')).toBeDefined();

    await act(async () => {
      modal.confirm.mock.calls[0]![0].onOk();
    });
    // 确认后切到只读的 admin
    expect(harness.button('common.save')).toBeUndefined();
    harness.unmount();
  });

  it('guards leaving the page while changes are unsaved, and lets the navigation through on confirm', async () => {
    const harness = mount();
    expect(nav.blockers).toHaveLength(0);
    await click(harness.host.querySelector('[data-role="check"]'));
    expect(nav.blockers).toHaveLength(1);

    const retry = vi.fn();
    await act(async () => nav.blockers[0]!({ retry }));
    expect(modal.confirm).toHaveBeenCalledTimes(1);
    expect(retry).not.toHaveBeenCalled();

    await act(async () => {
      modal.confirm.mock.calls[0]![0].onOk();
    });
    expect(retry).toHaveBeenCalledTimes(1);
    // 重试的跳转生效前不能重新拦截：浏览器后退的重试是异步 popstate，提前挂上会再弹一次确认框
    expect(nav.blockers).toHaveLength(0);

    // 跳转生效后页面仍在（如只改了查询串）：拦截器重新挂上，之后再离开还会问
    await act(async () => [...nav.listeners].forEach((listener) => listener()));
    expect(nav.listeners).toHaveLength(0);
    expect(nav.blockers).toHaveLength(1);
    harness.unmount();
    expect(nav.blockers).toHaveLength(0);
  });

  it('switches straight away when nothing changed', async () => {
    const harness = mount();
    await click(roleButton(harness.host, 'admin'));
    expect(modal.confirm).not.toHaveBeenCalled();
    expect(harness.button('common.save')).toBeUndefined();
    harness.unmount();
  });

  it('discard changes puts the saved permissions back', async () => {
    const harness = mount();
    await click(harness.host.querySelector('[data-role="check"]'));
    await click(harness.button('roles.revert'));
    expect(harness.host.querySelector('[data-testid="unsaved"]')).toBeNull();
    expect(harness.button('common.save')?.hasAttribute('disabled')).toBe(true);
    harness.unmount();
  });

  it('restores defaults only after the confirmation is accepted', async () => {
    const harness = mount();
    await click(harness.button('roles.restoreDefault'));
    expect(services.resetRolePermissions).not.toHaveBeenCalled();

    await clickAndSettle(harness.host.querySelector('[data-role="popconfirm-ok"]'));
    expect(services.resetRolePermissions).toHaveBeenCalledWith('lead');
    harness.unmount();
  });
});
