import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { logoutMock, stateMock, successMock, errorMock, pushMock, account } = vi.hoisted(() => ({
  logoutMock: vi.fn(),
  stateMock: vi.fn(),
  successMock: vi.fn(),
  errorMock: vi.fn(),
  pushMock: vi.fn(),
  account: {
    click: undefined as ((value: { key: string }) => unknown) | undefined,
    popup: undefined as ((menu: unknown) => unknown) | undefined,
  },
}));
vi.mock('@/services/auth', () => ({ logout: logoutMock }));
vi.mock('@/services/system', () => ({
  resetDemoData: vi.fn(),
  getDemoClock: vi.fn().mockResolvedValue({ mode: 'live', demoTime: '2026-10-12T00:00:00.000Z' }),
  switchDemoScenario: vi.fn(),
}));
vi.mock('@/components/GuideTour', () => ({ OPEN_TOUR_EVENT: 'tour' }));
vi.mock('@/components/AboutModal', () => ({ OPEN_ABOUT_EVENT: 'umi-react-admin:open-about' }));
vi.mock('@/components/PreferencesDrawer', () => ({ OPEN_PREFERENCES_EVENT: 'umi-react-admin:open-preferences' }));
vi.mock('@/hooks/useThemeMode', () => ({ useThemeMode: () => ({ dark: false, toggle: vi.fn() }) }));
vi.mock('@umijs/max', () => ({
  history: { push: pushMock },
  useIntl: () => ({ formatMessage: ({ id }: { id: string }) => id }),
  useModel: () => ({
    initialState: { name: 'alice', email: 'alice@example.com', roleKey: 'admin' },
    setInitialState: stateMock,
  }),
  getLocale: () => 'en-US',
  setLocale: vi.fn(),
  useAccess: () => ({ permission: (key: string) => key === 'system.demo.reset' }),
}));
vi.mock('antd', async () => {
  const React = await import('react');
  const wrapper = ({ children }: { children?: React.ReactNode }) => React.createElement('span', null, children);
  return {
    App: { useApp: () => ({ message: { success: successMock, error: errorMock }, modal: { confirm: vi.fn() } }) },
    Avatar: wrapper,
    Button: wrapper,
    Tooltip: wrapper,
    Tag: wrapper,
    Typography: { Text: wrapper },
    theme: { useToken: () => ({ token: {} }) },
    Dropdown: ({
      children,
      menu,
      popupRender,
    }: {
      children?: React.ReactNode;
      menu: { items?: { key?: string }[]; onClick?: (value: { key: string }) => unknown };
      popupRender?: (menu: unknown) => unknown;
    }) => {
      if (menu.items?.some((item) => item.key === 'logout')) {
        account.click = menu.onClick;
        account.popup = popupRender;
      }
      return React.createElement('span', null, children);
    },
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('UMI_APP_DEMO_MODE', false);
});
afterEach(() => vi.unstubAllGlobals());

const clickSignOut = async () => {
  const { default: RightContent } = await import('./RightContent');
  renderToStaticMarkup(<RightContent />);
  account.click?.({ key: 'logout' });
};

describe('server-cookie sign-out UI', () => {
  it('preserves authenticated state and reports failed revocation', async () => {
    logoutMock.mockRejectedValue(new Error('offline'));
    await clickSignOut();
    await vi.waitFor(() => expect(errorMock).toHaveBeenCalledWith('header.logoutFailed'));
    expect(stateMock).not.toHaveBeenCalled();
    expect(successMock).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('clears state and redirects only after the server confirms sign-out', async () => {
    logoutMock.mockResolvedValue(undefined);
    stateMock.mockResolvedValue(undefined);
    await clickSignOut();
    await vi.waitFor(() => expect(pushMock).toHaveBeenCalledWith('/login'));
    expect(stateMock).toHaveBeenCalledWith(undefined);
    expect(successMock).toHaveBeenCalledWith('header.loggedOut');
    expect(errorMock).not.toHaveBeenCalled();
  });
});

describe('account menu', () => {
  it('shows who is signed in, with role and email, above the menu', async () => {
    const { default: RightContent } = await import('./RightContent');
    renderToStaticMarkup(<RightContent />);
    const html = renderToStaticMarkup(account.popup?.(null) as React.ReactElement);
    expect(html).toContain('alice');
    expect(html).toContain('role.admin');
    expect(html).toContain('alice@example.com');
  });

  it.each([
    ['about', 'umi-react-admin:open-about'],
    ['prefs', 'umi-react-admin:open-preferences'],
  ])('%s opens its panel', async (key, eventName) => {
    // node 环境没有 window：菜单只用到 dispatchEvent，给一个 EventTarget 即可
    const target = new EventTarget();
    vi.stubGlobal('window', target);
    const listener = vi.fn();
    target.addEventListener(eventName, listener);
    const { default: RightContent } = await import('./RightContent');
    renderToStaticMarkup(<RightContent />);
    account.click?.({ key });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
