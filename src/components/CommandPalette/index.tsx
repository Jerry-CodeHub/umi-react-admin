import { OPEN_TOUR_EVENT } from '@/components/GuideTour';
import { useThemeMode } from '@/hooks/useThemeMode';
import { listAlarms, listAllDevices, listTickets } from '@/services/ops';
import type { Alarm, Device, Ticket } from '@/services/types';
import { isMac } from '@/utils/platform';
import { canAccessRoute, type NavRoute } from '@/utils/routeNav';
import {
  AlertOutlined,
  BulbOutlined,
  CompassOutlined,
  DatabaseOutlined,
  FileTextOutlined,
  HistoryOutlined,
  ProfileOutlined,
  RightOutlined,
  SearchOutlined,
  TranslationOutlined,
  UserAddOutlined,
} from '@ant-design/icons';
import { getLocale, history, setLocale, useAccess, useAppData, useIntl, useLocation } from '@umijs/max';
import { Input, Modal, theme } from 'antd';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ENTITY_LIMIT,
  ENTITY_MIN_QUERY,
  GROUP_ORDER,
  GROUP_ORDER_SEARCHING,
  groupItems,
  matchesQuery,
  pushRecent,
  readRecent,
  writeRecent,
  type PaletteGroup,
} from './commands';
import { filterEntries, flattenNavEntries, type NavEntry } from './nav';

export { filterEntries, flattenNavEntries, type NavEntry } from './nav';

/** 头像区搜索按钮派发这个事件打开面板（与 GuideTour 的 OPEN_TOUR_EVENT 同一模式） */
export const OPEN_COMMAND_PALETTE_EVENT = 'umi-react-admin:open-command-palette';

type PaletteItem = {
  key: string;
  group: PaletteGroup;
  label: string;
  detail?: string;
  icon: ReactNode;
  run: () => void;
};

type Mode = 'root' | 'devices';

/**
 * ⌘K / Ctrl+K 命令面板（重构方案第 4 期，对标 Linear / Raycast / cmdk）：
 * - 分组：最近访问 / 操作 / 页面 / 设备 / 告警 / 工单，组标题常驻，扫一眼就知道结果来自哪里；
 * - 操作：切主题、切语言、新建用户、重新开始引导，不用先找到按钮所在的页面；
 * - 实体：输入两个字以上同时搜设备、告警、工单，回车直达详情（?focus= / ?keyword= 深链接）；
 * - 子模式：「跳转设备…」进入设备列表，Backspace 清空后退回上一级（Raycast 的 push 视图）。
 * 键盘优先（↑↓ 选、Enter 开、Esc 关），权限过滤与菜单同口径；输入框是 combobox，结果是带分组的 listbox。
 */
export default function CommandPalette() {
  const { clientRoutes } = useAppData();
  const access = useAccess() as Record<string, unknown>;
  const intl = useIntl();
  const t = (id: string, values?: Record<string, string>) => intl.formatMessage({ id }, values);
  const { token } = theme.useToken();
  const { dark, toggle } = useThemeMode();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>('root');
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<string[]>(readRecent);
  const [devices, setDevices] = useState<Device[]>();
  const [alarms, setAlarms] = useState<Alarm[]>([]);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  // 告警/工单请求在途（含 200ms 防抖）：此时不显示"没有匹配的结果"，避免先闪空态再出结果
  const [entityPending, setEntityPending] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  // combobox 语义：焦点始终留在输入框，活动项经 aria-activedescendant 告诉读屏器（listbox 本身不获焦）
  const baseId = useId();
  const listId = `${baseId}-list`;
  const optionId = (index: number) => `${baseId}-option-${index}`;
  const groupId = (group: PaletteGroup) => `${baseId}-group-${group}`;

  const entries = useMemo(
    () =>
      // 与菜单、GroupNav 同口径（canAccessRoute）：access 键为 false 或缺失的页面不进面板
      flattenNavEntries(clientRoutes as unknown as NavRoute[]).filter((entry) => canAccessRoute(access, entry)),
    [clientRoutes, access],
  );
  const labelOf = (entry: NavEntry) => entry.keyChain.map((key) => intl.formatMessage({ id: key })).join(' / ');

  // 最近访问：记录真实的页面浏览（不只是从面板打开的），只记能进面板的叶子页
  useEffect(() => {
    if (!entries.some((entry) => entry.path === location.pathname)) return;
    setRecent((list) => {
      if (list[0] === location.pathname) return list;
      const next = pushRecent(list, location.pathname);
      writeRecent(next);
      return next;
    });
  }, [location.pathname, entries]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpen);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, onOpen);
    };
  }, []);

  const canDevices = !!access.opsDeviceView;
  const canAlarms = !!access.opsAlarmView;
  const canTickets = !!access.opsTicketView;
  const trimmed = query.trim();
  const searchingEntities = mode === 'devices' || trimmed.length >= ENTITY_MIN_QUERY;

  // 设备全量一次（演示库几十台，客户端过滤即可），打开面板且需要时才拉
  useEffect(() => {
    if (!open || !canDevices || devices || !searchingEntities) return;
    listAllDevices()
      .then(setDevices)
      .catch(() => setDevices([]));
  }, [open, canDevices, devices, searchingEntities]);

  // 告警、工单按关键字走服务端（量大、带分页）；防抖 200ms，过期响应丢弃
  useEffect(() => {
    if (!open || mode !== 'root' || trimmed.length < ENTITY_MIN_QUERY) {
      setAlarms([]);
      setTickets([]);
      setEntityPending(false);
      return undefined;
    }
    let stale = false;
    // 换了关键字就先清掉上一次的告警/工单，避免旧结果挂在新关键字下面
    setAlarms([]);
    setTickets([]);
    setEntityPending(canAlarms || canTickets);
    const timer = setTimeout(() => {
      const page = { current: 1, pageSize: ENTITY_LIMIT, keyword: trimmed };
      const requests: Promise<unknown>[] = [];
      if (canAlarms)
        requests.push(
          listAlarms(page)
            .then((result) => !stale && setAlarms(result.list))
            .catch(() => !stale && setAlarms([])),
        );
      if (canTickets)
        requests.push(
          listTickets(page)
            .then((result) => !stale && setTickets(result.list))
            .catch(() => !stale && setTickets([])),
        );
      void Promise.all(requests).then(() => !stale && setEntityPending(false));
    }, 200);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [open, mode, trimmed, canAlarms, canTickets]);

  const reset = () => {
    setMode('root');
    setQuery('');
  };
  const close = () => {
    setOpen(false);
    reset();
  };
  const go = (path: string) => {
    close();
    history.push(path);
    window.scrollTo(0, 0);
  };

  const items = useMemo<PaletteItem[]>(() => {
    const deviceItem = (device: Device): PaletteItem => ({
      key: `device-${device.id}`,
      group: 'devices',
      label: device.name,
      detail: `${device.id} · ${device.city} · ${t(`deviceStatus.${device.status}`)}`,
      icon: <DatabaseOutlined />,
      run: () => go(`/ops/devices?focus=${encodeURIComponent(device.id)}`),
    });
    if (mode === 'devices') {
      return (devices ?? [])
        .filter((device) => matchesQuery(query, device.name, device.id, device.city))
        .slice(0, 50)
        .map(deviceItem);
    }

    const pageItem = (entry: NavEntry, group: PaletteGroup): PaletteItem => ({
      key: `${group}-${entry.path}`,
      group,
      label: labelOf(entry),
      detail: entry.path,
      icon: group === 'recent' ? <HistoryOutlined /> : <FileTextOutlined />,
      run: () => go(entry.path),
    });
    const nextLocale = getLocale() === 'en-US' ? 'zh-CN' : 'en-US';
    const actions: PaletteItem[] = [
      {
        key: 'action-theme',
        group: 'actions',
        label: t(dark ? 'palette.action.themeLight' : 'palette.action.themeDark'),
        icon: <BulbOutlined />,
        run: () => {
          close();
          toggle();
        },
      },
      {
        key: 'action-locale',
        group: 'actions',
        // 只在中英之间切，文案里直接写目标语言名（各自语言包里）
        label: t('palette.action.locale'),
        icon: <TranslationOutlined />,
        run: () => {
          close();
          setLocale(nextLocale);
        },
      },
      ...(canDevices
        ? [
            {
              key: 'action-devices',
              group: 'actions' as const,
              label: t('palette.action.jumpDevice'),
              icon: <RightOutlined />,
              run: () => {
                setMode('devices');
                setQuery('');
              },
            },
          ]
        : []),
      ...(access.systemUserView
        ? [
            {
              key: 'action-new-user',
              group: 'actions' as const,
              label: t('palette.action.newUser'),
              icon: <UserAddOutlined />,
              run: () => go('/system/users?new=1'),
            },
          ]
        : []),
      {
        key: 'action-tour',
        group: 'actions',
        label: t('palette.action.tour'),
        icon: <CompassOutlined />,
        run: () => {
          close();
          window.dispatchEvent(new Event(OPEN_TOUR_EVENT));
        },
      },
    ];

    if (!trimmed) {
      const recentItems = recent
        .map((path) => entries.find((entry) => entry.path === path))
        .filter((entry): entry is NavEntry => !!entry)
        .map((entry) => pageItem(entry, 'recent'));
      const recentPaths = new Set(recent);
      return [
        ...recentItems,
        ...actions,
        ...entries.filter((entry) => !recentPaths.has(entry.path)).map((entry) => pageItem(entry, 'pages')),
      ];
    }

    const entityItems: PaletteItem[] = searchingEntities
      ? [
          ...(devices ?? [])
            .filter((device) => matchesQuery(query, device.name, device.id, device.city))
            .slice(0, ENTITY_LIMIT)
            .map(deviceItem),
          ...alarms.map((alarm) => ({
            key: `alarm-${alarm.id}`,
            group: 'alarms' as const,
            label: `${alarm.deviceName} · ${t(`alarmType.${alarm.type}`)}`,
            detail: `${alarm.id} · ${t(`alarmLevel.${alarm.level}`)}`,
            icon: <AlertOutlined />,
            run: () => go(`/ops/alarms?keyword=${encodeURIComponent(alarm.id)}`),
          })),
          ...tickets.map((ticket) => ({
            key: `ticket-${ticket.id}`,
            group: 'tickets' as const,
            label: ticket.title,
            detail: `${ticket.id} · ${t(`ticketStatus.${ticket.status}`)}`,
            icon: <ProfileOutlined />,
            run: () => go(`/ops/tickets?focus=${encodeURIComponent(ticket.id)}`),
          })),
        ]
      : [];
    return [
      ...filterEntries(entries, query, labelOf)
        .slice(0, 8)
        .map((entry) => pageItem(entry, 'pages')),
      ...actions.filter((action) => matchesQuery(query, action.label)),
      ...entityItems,
    ];
    // labelOf / go / t / toggle 只依赖 intl 与 setter，随 intl、dark 变化即可
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, query, trimmed, entries, recent, devices, alarms, tickets, dark, intl, access, searchingEntities]);

  const { groups, flat } = useMemo(
    () => groupItems(items, mode === 'devices' ? ['devices'] : trimmed ? GROUP_ORDER_SEARCHING : GROUP_ORDER),
    [items, mode, trimmed],
  );

  useEffect(() => {
    setActive(0);
  }, [query, open, mode]);

  // 键盘活动项滚回视野
  useEffect(() => {
    listRef.current?.querySelectorAll('[role="option"]')[active]?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const placeholder = t(mode === 'devices' ? 'palette.placeholderDevices' : 'palette.placeholder');
  let index = -1;

  return (
    <Modal
      open={open}
      onCancel={close}
      footer={null}
      closable={false}
      width={600}
      // 固定在视口上部：结果条数变化时输入框不跟着上下跳（居中弹窗会随高度重新居中）
      style={{ top: '12vh' }}
      styles={{ body: { padding: 0, overflow: 'hidden' } }}
    >
      <div className="flex items-center" style={{ borderBottom: `1px solid ${token.colorSplit}` }}>
        {mode === 'devices' && (
          <span
            className="ml-4 shrink-0 rounded px-2 py-0.5 text-xs"
            style={{ background: token.colorFillSecondary, color: token.colorTextSecondary }}
          >
            {t('palette.group.devices')}
          </span>
        )}
        <Input
          autoFocus
          allowClear
          variant="borderless"
          prefix={mode === 'root' ? <SearchOutlined style={{ color: token.colorTextTertiary }} /> : undefined}
          placeholder={placeholder}
          aria-label={placeholder}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={flat.length > 0}
          aria-controls={listId}
          aria-activedescendant={flat[active] ? optionId(active) : undefined}
          value={query}
          onChange={({ target }) => setQuery(target.value)}
          onKeyDown={(event) => {
            const { key, nativeEvent } = event;
            // 输入法组字中（拼音选词/上屏的 Enter、方向键翻候选）交给输入法；Safari 组字结束的那次
            // keydown 已不带 isComposing，只能靠 keyCode 229 识别
            if (nativeEvent.isComposing || nativeEvent.keyCode === 229) return;
            if (key === 'ArrowDown') {
              event.preventDefault(); // 不让光标跳到行尾
              setActive((value) => Math.min(value + 1, flat.length - 1));
            } else if (key === 'ArrowUp') {
              event.preventDefault();
              setActive((value) => Math.max(value - 1, 0));
            } else if (key === 'Enter' && flat[active]) {
              flat[active].run();
            } else if (key === 'Backspace' && !query && mode !== 'root') {
              // 子模式里清空后再退格 = 回到上一级（Raycast 的返回手势）
              event.preventDefault();
              setMode('root');
            }
          }}
          style={{ paddingBlock: 12, paddingInline: 16, fontSize: 15 }}
        />
      </div>
      <div
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label={placeholder}
        style={{ maxHeight: 420, overflowY: 'auto', paddingBlock: 4 }}
      >
        {groups.map(({ group, items: list }) => (
          <div key={group} role="group" aria-labelledby={groupId(group)}>
            <div
              id={groupId(group)}
              role="presentation"
              style={{ paddingInline: 16, paddingBlock: '8px 4px', fontSize: 12, color: token.colorTextTertiary }}
            >
              {t(`palette.group.${group}`)}
            </div>
            {list.map((item) => {
              index += 1;
              const current = index;
              const selected = current === active;
              return (
                <div
                  key={item.key}
                  id={optionId(current)}
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setActive(current)}
                  onClick={() => item.run()}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    marginInline: 6,
                    paddingInline: 10,
                    paddingBlock: 7,
                    borderRadius: token.borderRadius,
                    cursor: 'pointer',
                    backgroundColor: selected ? token.colorFillSecondary : undefined,
                  }}
                >
                  <span aria-hidden style={{ color: token.colorTextTertiary, fontSize: 14, display: 'inline-flex' }}>
                    {item.icon}
                  </span>
                  <span style={{ fontSize: 14, flex: 1, minWidth: 0 }} className="truncate">
                    {item.label}
                  </span>
                  {item.detail && (
                    <span
                      style={{ fontSize: 12, color: token.colorTextTertiary, maxWidth: '45%' }}
                      className="truncate"
                    >
                      {item.detail}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {/* 空态放在 listbox 之外（listbox 只能含 option / group），以 status 播报给读屏器 */}
      {flat.length === 0 && (
        <div role="status" style={{ padding: 24, textAlign: 'center', color: token.colorTextTertiary, fontSize: 13 }}>
          {t(
            (searchingEntities && canDevices && !devices) || (mode === 'root' && entityPending)
              ? 'palette.loading'
              : 'palette.empty',
          )}
        </div>
      )}
      <div
        style={{
          paddingInline: 16,
          paddingBlock: 8,
          borderTop: `1px solid ${token.colorSplit}`,
          color: token.colorTextTertiary,
          fontSize: 12,
        }}
      >
        {t(mode === 'devices' ? 'palette.hintSub' : 'palette.hint', { mod: isMac() ? '⌘K' : 'Ctrl+K' })}
      </div>
    </Modal>
  );
}
