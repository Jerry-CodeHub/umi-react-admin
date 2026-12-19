import { OPEN_COMMAND_PALETTE_EVENT } from '@/components/CommandPalette';
import { isMac } from '@/utils/platform';
import { SearchOutlined } from '@ant-design/icons';
import { useIntl, useModel } from '@umijs/max';
import { theme } from 'antd';
import type { ReactNode } from 'react';

type ExceptionPageProps = {
  /** 线性图标（antd Outlined 系列） */
  icon: ReactNode;
  /** 状态码：小号等宽字，放在标题上方 */
  code: string;
  title: ReactNode;
  description: ReactNode;
  /** 主次操作按钮 */
  actions?: ReactNode;
  /** 操作下方的补充区（403 的权限说明、角色切换） */
  children?: ReactNode;
};

/**
 * 异常页统一骨架（重构方案第 4 期，对标 Vercel / Linear 的 404）：
 * 线性图标 + 一句话说明 + 操作，替换 antd Result 的整幅插画——插画在 1440 宽屏上占掉 300px 高度却不说明任何事，
 * 暗色主题下还是一块浅色圆底。底部固定一个「搜一下你要找的页面」入口，走命令面板（只在登录后的布局里挂载）。
 */
export default function ExceptionPage({ icon, code, title, description, actions, children }: ExceptionPageProps) {
  const intl = useIntl();
  const { token } = theme.useToken();
  const { initialState } = useModel('@@initialState');
  const signedIn = !!initialState?.name;
  return (
    <div data-exception={code} className="flex min-h-[calc(100vh-200px)] items-center justify-center px-4 py-12">
      <div className="flex w-full max-w-[480px] flex-col items-center text-center">
        <div
          aria-hidden
          className="mb-5 flex h-14 w-14 items-center justify-center rounded-xl text-2xl"
          style={{
            border: `1px solid ${token.colorBorderSecondary}`,
            background: token.colorBgContainer,
            color: token.colorTextSecondary,
            boxShadow: token.boxShadowTertiary,
          }}
        >
          {icon}
        </div>
        <div className="mb-2 font-mono text-xs tracking-widest" style={{ color: token.colorTextTertiary }}>
          {code}
        </div>
        <h1 className="m-0 text-xl font-semibold" style={{ color: token.colorTextHeading }}>
          {title}
        </h1>
        <p className="mt-2 mb-6 text-sm leading-6" style={{ color: token.colorTextSecondary }}>
          {description}
        </p>
        {actions && <div className="flex flex-wrap justify-center gap-2">{actions}</div>}
        {children}
        {signedIn && (
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event(OPEN_COMMAND_PALETTE_EVENT))}
            className="mt-8 inline-flex cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 py-1 text-sm"
            style={{ color: token.colorTextSecondary }}
          >
            <SearchOutlined />
            {intl.formatMessage({ id: 'exception.searchHint' })}
            <kbd
              className="rounded px-1.5 py-0.5 font-mono text-xs"
              style={{ border: `1px solid ${token.colorBorder}`, color: token.colorTextSecondary }}
            >
              {isMac() ? '⌘K' : 'Ctrl K'}
            </kbd>
          </button>
        )}
      </div>
    </div>
  );
}
