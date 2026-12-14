import { isMac } from '@/utils/platform';
import { canAccessRoute, type NavRoute } from '@/utils/routeNav';
import { history, useAccess, useAppData, useIntl } from '@umijs/max';
import { Modal, theme } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { flattenNavEntries } from '../CommandPalette';
import { findPageSearch, GOTO_SHORTCUTS, isTypingTarget, SEQUENCE_TIMEOUT } from './keys';

/** 账户菜单「键盘快捷键」派发这个事件打开说明（与命令面板同一模式） */
export const OPEN_SHORTCUTS_EVENT = 'umi-react-admin:open-shortcuts';

/** 弹窗 / 抽屉是否开着：antd 关闭后保留 DOM 只是 display: none，要看计算样式 */
const hasOpenOverlay = () =>
  Array.from(document.querySelectorAll<HTMLElement>('.ant-modal-wrap')).some(
    (element) => getComputedStyle(element).display !== 'none',
  ) || !!document.querySelector('.ant-drawer-open');

const Kbd = ({ children }: { children: string }) => {
  const { token } = theme.useToken();
  return (
    <kbd
      style={{
        display: 'inline-block',
        minWidth: 22,
        padding: '1px 6px',
        fontFamily: 'inherit',
        fontSize: 12,
        lineHeight: '18px',
        textAlign: 'center',
        color: token.colorText,
        background: token.colorFillTertiary,
        border: `1px solid ${token.colorBorderSecondary}`,
        borderBottomWidth: 2,
        borderRadius: 4,
      }}
    >
      {children}
    </kbd>
  );
};

/**
 * 全局键盘快捷键（对标 GitHub、Linear、Vercel）：
 * - ? 打开快捷键说明；/ 聚焦当前页搜索；g + 字母 直达常用页；⌘K / Ctrl+K 命令面板（已有）
 * - 输入状态（文本框、富文本、下拉搜索）与带修饰键时一律不响应，避免吞掉正常输入
 * - 无权限的页面不响应跳转，与菜单、命令面板同口径
 */
export default function KeyboardShortcuts() {
  const intl = useIntl();
  const t = (id: string) => intl.formatMessage({ id });
  const { clientRoutes } = useAppData();
  const access = useAccess() as Record<string, unknown>;
  const { token } = theme.useToken();
  const [open, setOpen] = useState(false);
  const pendingG = useRef(0);

  const gotos = useMemo(() => {
    const entries = flattenNavEntries(clientRoutes as unknown as NavRoute[]);
    return GOTO_SHORTCUTS.filter((item) => {
      const entry = entries.find((candidate) => candidate.path === item.path);
      return entry && canAccessRoute(access, entry);
    });
  }, [clientRoutes, access]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.isComposing || isTypingTarget(event.target)) return;
      // 有弹窗 / 抽屉开着时不抢键盘（弹窗里的 Esc、方向键由它自己处理）；说明面板本身例外，可用 ? 再关掉
      const overlayOpen = hasOpenOverlay();
      if (event.key === '?') {
        if (overlayOpen && !open) return;
        event.preventDefault();
        setOpen((value) => !value);
        return;
      }
      if (overlayOpen) return;
      if (event.key === '/') {
        const input = findPageSearch();
        if (!input) return;
        event.preventDefault();
        input.focus();
        input.select();
        return;
      }
      const key = event.key.toLowerCase();
      if (pendingG.current && Date.now() - pendingG.current < SEQUENCE_TIMEOUT) {
        pendingG.current = 0;
        const target = gotos.find((item) => item.key === key);
        if (!target) return;
        event.preventDefault();
        history.push(target.path);
        window.scrollTo(0, 0);
        return;
      }
      if (key === 'g' && !event.shiftKey) pendingG.current = Date.now();
    };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener(OPEN_SHORTCUTS_EVENT, onOpen);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(OPEN_SHORTCUTS_EVENT, onOpen);
    };
  }, [gotos, open]);

  const mod = isMac() ? '⌘' : 'Ctrl';
  // 组合键（同时按）写成一个键帽；先后按的序列才用「然后」连接
  const general: { keys: string[]; label: string }[] = [
    { keys: [`${mod} K`], label: t('shortcuts.palette') },
    { keys: ['/'], label: t('shortcuts.search') },
    { keys: ['?'], label: t('shortcuts.help') },
    { keys: ['Esc'], label: t('shortcuts.close') },
  ];

  const row = (keys: string[], label: string) => (
    <div
      key={label}
      style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBlock: 6, gap: 16 }}
    >
      <span>{label}</span>
      <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center', flexShrink: 0 }}>
        {keys.map((key, index) => (
          <span key={key} style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
            {index > 0 && <span style={{ color: token.colorTextTertiary, fontSize: 12 }}>{t('shortcuts.then')}</span>}
            <Kbd>{key}</Kbd>
          </span>
        ))}
      </span>
    </div>
  );

  const heading = (text: string) => (
    <div style={{ marginTop: 12, marginBottom: 4, fontSize: 12, color: token.colorTextTertiary }}>{text}</div>
  );

  return (
    <Modal open={open} onCancel={() => setOpen(false)} footer={null} title={t('shortcuts.title')} width={440}>
      {heading(t('shortcuts.general'))}
      {general.map((item) => row(item.keys, item.label))}
      {gotos.length > 0 && heading(t('shortcuts.goto'))}
      {gotos.map((item) => row(['G', item.key.toUpperCase()], t(item.labelId)))}
    </Modal>
  );
}
