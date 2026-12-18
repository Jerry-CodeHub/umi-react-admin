import CopyableId from '@/components/CopyableId';
import DemoPage from '@/components/DemoPage';
import MeasureRowSafeTitle from '@/components/MeasureRowSafeTitle';
import RelativeTime from '@/components/RelativeTime';
import SavedViews from '@/components/SavedViews';
import SemanticTag from '@/components/SemanticTag';
import StatusTabs from '@/components/StatusTabs';
import { ALARM_LEVEL_KEYS, ALARM_STATUS_KEYS, ALARM_TYPE_KEYS, REGION_KEYS } from '@/constants/enums';
import { LEVEL_COLOR } from '@/constants/semantic';
import { useEnums } from '@/hooks/useEnums';
import { useResponsiveTable } from '@/hooks/useResponsiveTable';
import { useUndoToast } from '@/hooks/useUndoToast';
import { mergeSearch, replaceSearch, useUrlFilters } from '@/hooks/useUrlFilters';
import { handleAlarm, listAlarms, undoAlarm } from '@/services/ops';
import type { Alarm, AlarmHandleAction } from '@/services/types';
import { humanizeDuration } from '@/utils/duration';
import { nowMs } from '@/utils/now';
import { DownOutlined } from '@ant-design/icons';
import { ProTable, type ActionType, type ProColumns } from '@ant-design/pro-components';
import { history, Link, useAccess, useIntl, useLocation } from '@umijs/max';
import { App, Badge, Button, Dropdown, Space, Switch } from 'antd';
import { useEffect, useRef, useState } from 'react';

const ACTIONS: AlarmHandleAction[] = ['ticket', 'recover', 'falsePositive'];

/** 业务恢复语义（与演示后端一致）：ticketed 且无恢复时间 = 仍未恢复 */
const alarmRecovered = (alarm: Alarm) =>
  alarm.status === 'recovered' || alarm.status === 'falsePositive' || !!alarm.recoveredAt;

export default function Alarms() {
  const intl = useIntl();
  const t = (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values);
  const enums = useEnums();
  const table = useResponsiveTable('alarms');
  const { message, modal } = App.useApp();
  const access = useAccess();
  const actionRef = useRef<ActionType>(undefined);
  const activeOnlyRef = useRef(true);
  // 筛选条件进地址栏：刷新、分享链接、从设备详情后退都回到同一视图（对标 GitHub Issues / Linear 的可分享视图）
  const filters = useUrlFilters({
    keys: ['keyword', 'level', 'type', 'region', 'status'],
    rangeKeys: ['occurredAt'],
    fieldOrder: ['keyword', 'level', 'type', 'region', 'occurredAt', 'status'],
    // 「只看未恢复」没写进地址时按有无编号推断默认值。查询后若开关与推断不符（如默认开着时搜了编号），
    // 把实际值写进地址，否则刷新后开关会自己变、结果跟着变
    onWrite: () => {
      const query = new URLSearchParams(history.location.search);
      const implicit = !query.get('keyword');
      const value: Record<string, string> =
        activeOnlyRef.current === implicit ? {} : { unrecovered: activeOnlyRef.current ? '1' : '0' };
      const next = mergeSearch(history.location.search, value, ['unrecovered']);
      if (next !== history.location.search) replaceSearch(next);
    },
  });
  // 深链接可带初始筛选（工作台动态 / 演示脚本跳转）：?keyword=ALM-…&unrecovered=1。
  // 地址里的筛选由 useUrlFilters 统一回填（含同路由只变 query 的跳转），这里不再单独轮询表单
  // 值班最常看的是「还没恢复的」：默认打开。按编号深链接（?keyword=ALM-…）进来时要能看到已恢复的那条，
  // 默认关闭；?unrecovered=1 / 0 显式指定时以它为准
  const [activeOnly, setActiveOnly] = useState(() => {
    const query = new URLSearchParams(window.location.search);
    const explicit = query.get('unrecovered');
    if (explicit === '1' || explicit === '0') return explicit === '1';
    return !query.get('keyword');
  });
  activeOnlyRef.current = activeOnly;
  const canHandle = access.permission('ops.alarm.handle');
  // 地址里的 ?unrecovered= 变了（切换已保存视图、浏览器前进后退）时开关跟着变，表格按新的参数重新查询
  const { search } = useLocation();
  useEffect(() => {
    const explicit = new URLSearchParams(search).get('unrecovered');
    if (explicit === '1' || explicit === '0') setActiveOnly(explicit === '1');
  }, [search]);
  const showUndo = useUndoToast();

  // 「只看未恢复」也是视图的一部分：写进地址栏，分享出去的链接与自己看到的一致
  const toggleActiveOnly = (checked: boolean) => {
    setActiveOnly(checked);
    replaceSearch(mergeSearch(history.location.search, { unrecovered: checked ? '1' : '0' }, ['unrecovered']));
  };

  /** 撤销一批处置：逐条调用撤销接口，汇总结果（超时限 / 已开工的会失败，单独报数） */
  const undoMany = async (ids: string[]) => {
    // 静默逐条请求、统一汇总：否则十几条超时限的撤销会弹十几个一样的错误提示
    const results = await Promise.allSettled(ids.map((id) => undoAlarm(id, { quiet: true })));
    const failed = results.filter((result) => result.status === 'rejected').length;
    if (failed) message.warning(t('alarms.undoPartial', { done: ids.length - failed, failed }));
    else message.success(t('common.undone'));
    actionRef.current?.reload();
  };

  /**
   * 批量处置（对标 PagerDuty / Datadog 的多选 Acknowledge / Resolve）：同一台设备抖动、
   * 一次停电往往打出一串告警，此前只能逐行点「处置 ▾」。逐条调用处置接口，汇总成功 / 失败条数
   */
  const runBatch = async (ids: string[], action: AlarmHandleAction, clear: () => void) => {
    const results = await Promise.allSettled(ids.map((id) => handleAlarm(id, action)));
    const handled = ids.filter((_, index) => results[index].status === 'fulfilled');
    const failed = ids.length - handled.length;
    clear();
    actionRef.current?.reload();
    if (!handled.length) {
      message.warning(t('alarms.batchPartial', { done: 0, failed }));
      return;
    }
    // 成功的那部分可以撤销：手滑点错「误报关闭」或选多了，不用再一条条去找回来
    const content = failed
      ? t('alarms.batchPartial', { done: handled.length, failed })
      : t('alarms.batchDone', { count: handled.length });
    showUndo(content, () => undoMany(handled));
  };

  const handle = async (alarm: Alarm, action: AlarmHandleAction) => {
    await handleAlarm(alarm.id, action);
    actionRef.current?.reload();
    showUndo(t('alarms.handled'), async () => {
      await undoAlarm(alarm.id);
      message.success(t('common.undone'));
      actionRef.current?.reload();
    });
  };

  /** 误报关闭会让告警直接离开「未恢复」池、不派生工单，先确认；转工单 / 标记恢复是常规处置，直接执行 */
  const confirmAndHandle = (alarm: Alarm, action: AlarmHandleAction) => {
    // 失败提示由请求层 toast，这里接住 rejection 避免 fire-and-forget 的 unhandled rejection
    if (action !== 'falsePositive') {
      void handle(alarm, action).catch(() => undefined);
      return;
    }
    modal.confirm({
      title: t('alarms.falsePositiveConfirm', { id: alarm.id }),
      content: t('alarms.falsePositiveConfirmDesc'),
      okButtonProps: { danger: true },
      // 危险操作的确认框默认聚焦「取消」，误按回车不会直接放弃修改 / 执行操作
      autoFocusButton: 'cancel',
      onOk: () => handle(alarm, action).catch(() => undefined),
    });
  };

  const columns: ProColumns<Alarm>[] = [
    {
      title: t('users.keyword'),
      dataIndex: 'keyword',
      hideInTable: true,
      fieldProps: { placeholder: t('alarms.keywordPlaceholder') },
    },
    {
      title: t('alarms.column.level'),
      dataIndex: 'level',
      width: 90,
      valueEnum: enums.valueEnum('alarmLevel', ALARM_LEVEL_KEYS),
      render: (_, alarm) => (
        <SemanticTag tone={LEVEL_COLOR[alarm.level]}>{enums.label('alarmLevel', alarm.level)}</SemanticTag>
      ),
    },
    {
      title: t('alarms.column.type'),
      dataIndex: 'type',
      width: 110,
      // 手机宽度只留「级别 / 设备 / 状态 / 操作」：八列全展开时操作列在视口外，要横向滚动才能处置
      responsive: ['md'],
      valueEnum: enums.valueEnum('alarmType', ALARM_TYPE_KEYS),
    },
    {
      title: t('alarms.column.device'),
      dataIndex: 'deviceName',
      search: false,
      width: 260,
      render: (_, alarm) => (
        <div className="flex min-w-0 items-baseline gap-2">
          {/* 设备名直达设备台账的详情抽屉：看站点型号、在线率和同站其他告警，不用复制名字再去搜。
              设备名与告警编号同一行（重构方案第 2 期），一行不再被两行文字撑高 */}
          <Link to={`/ops/devices?focus=${encodeURIComponent(alarm.deviceId)}`} className="truncate">
            {alarm.deviceName}
          </Link>
          <CopyableId id={alarm.id} className="shrink-0 text-xs" />
        </div>
      ),
    },
    {
      title: t('alarms.column.location'),
      dataIndex: 'region',
      width: 130,
      responsive: ['md'],
      valueEnum: enums.valueEnum('region', REGION_KEYS),
      render: (_, alarm) => `${enums.label('region', alarm.region)} · ${alarm.city}`,
    },
    {
      title: t('alarms.column.occurredAt'),
      dataIndex: 'occurredAt',
      valueType: 'dateTimeRange',
      width: 140,
      responsive: ['md'],
      search: { transform: ([from, to]: [string, string]) => ({ from, to }) },
      render: (_, alarm) => (
        // 主显示相对时间（「12 分钟前」比「12-14 09:48:03」更快判断新旧），悬停看精确时间
        <RelativeTime value={alarm.occurredAt} />
      ),
    },
    {
      title: t('alarms.column.duration'),
      dataIndex: 'recoveredAt',
      search: false,
      width: 130,
      responsive: ['md'],
      render: (_, alarm) => {
        // 受控演示模式下用演示时钟算「持续中」时长（与「演示时间」口径一致）
        const end = alarm.recoveredAt ? new Date(alarm.recoveredAt).getTime() : nowMs();
        const text = humanizeDuration(end - new Date(alarm.occurredAt).getTime(), t);
        // 持续中不再整列标橙：打开「只看未恢复」时每一行都是持续中，满屏橙字等于没有强调。
        // 状态列的红点已经表达「未恢复」，这里只用一个脉动小点提示时长仍在增长
        return alarmRecovered(alarm) ? (
          text
        ) : (
          <span className="inline-flex items-center gap-1.5">
            <span className="live-dot" aria-hidden />
            {t('alarms.ongoing', { duration: text })}
          </span>
        );
      },
    },
    {
      title: t('alarms.column.status'),
      dataIndex: 'status',
      // 状态与工单号同一行显示，加宽到 210
      width: 210,
      valueEnum: enums.valueEnum('alarmStatus', ALARM_STATUS_KEYS, (key) => ({
        status: { active: 'Error', recovered: 'Success', ticketed: 'Processing', falsePositive: 'Default' }[key],
      })),
      render: (dom, alarm) =>
        alarm.ticketId ? (
          <div className="flex items-baseline gap-2 whitespace-nowrap">
            {/* 已随工单恢复的转单告警按恢复语义展示，未恢复的仍算「未恢复」池的一部分（F08）。
                与同列 valueEnum 渲染的「已恢复」同一形态（状态点 + 文字），不再一列里混用点与标签两种样式 */}
            {alarmRecovered(alarm) && alarm.status === 'ticketed' ? (
              <Badge status="success" text={enums.label('alarmStatus', 'recovered')} />
            ) : (
              dom
            )}
            {/* 工单深链接：携带 ID 直接打开对应工单（F03），含超出看板窗口的历史工单 */}
            <Link to={`/ops/tickets?focus=${encodeURIComponent(alarm.ticketId)}`} className="text-xs">
              {alarm.ticketId}
            </Link>
          </div>
        ) : (
          dom
        ),
    },
    {
      title: t('alarms.column.source'),
      dataIndex: 'source',
      search: false,
      width: 100,
      responsive: ['xxl'],
      render: (_, alarm) => enums.label('alarmSource', alarm.source),
    },
    {
      title: t('common.actions'),
      valueType: 'option',
      width: 110,
      // 与用户管理一致：手机上也固定在右侧，处置入口始终可见
      fixed: table.md ? table.fixedRight : 'right',
      render: (_, alarm) =>
        alarm.status === 'active' && canHandle ? (
          // 点击展开（与顶栏菜单一致）：悬停展开在逐行扫视表格时容易误弹
          <Dropdown
            trigger={['click']}
            menu={{
              items: ACTIONS.map((action) => ({
                key: action,
                label: t(`alarms.handle.${action}`),
                danger: action === 'falsePositive',
              })),
              onClick: ({ key }) => confirmAndHandle(alarm, key as AlarmHandleAction),
            }}
          >
            <Button type="link" size="small">
              {t('alarms.handle')} <DownOutlined />
            </Button>
          </Dropdown>
        ) : null,
    },
  ];

  /**
   * 768px 以下改为卡片行（重构方案第 4 期）：原来手机上是「级别 / 设备 / 状态 / 操作」四列挤在一起，
   * 位置和发生时间看不到。卡片一格放下：级别 + 设备名 + 状态，编号 · 位置 · 发生时间；处置列仍固定在右侧。
   * 状态与表格列同一口径：随工单恢复的转单告警显示「已恢复」，带工单深链接。
   */
  const actionColumn = columns.find((column) => column.valueType === 'option');
  const cardColumns: ProColumns<Alarm>[] = [
    ...columns.filter((column) => column !== actionColumn).map((column) => ({ ...column, hideInTable: true })),
    {
      title: t('alarms.column.device'),
      dataIndex: 'deviceName',
      search: false,
      render: (_, alarm) => (
        <div className="flex min-w-0 flex-col gap-1.5 py-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <SemanticTag tone={LEVEL_COLOR[alarm.level]}>{enums.label('alarmLevel', alarm.level)}</SemanticTag>
            <Link to={`/ops/devices?focus=${encodeURIComponent(alarm.deviceId)}`} className="truncate font-medium">
              {alarm.deviceName}
            </Link>
          </div>
          <div className="text-xs text-text-secondary">
            {enums.label('alarmType', alarm.type)} ·{' '}
            <Badge
              status={
                alarmRecovered(alarm) && alarm.status === 'ticketed'
                  ? 'success'
                  : (
                      {
                        active: 'error',
                        recovered: 'success',
                        ticketed: 'processing',
                        falsePositive: 'default',
                      } as const
                    )[alarm.status]
              }
              text={enums.label(
                'alarmStatus',
                alarmRecovered(alarm) && alarm.status === 'ticketed' ? 'recovered' : alarm.status,
              )}
            />
            {alarm.ticketId && (
              <Link to={`/ops/tickets?focus=${encodeURIComponent(alarm.ticketId)}`} className="ml-2">
                {alarm.ticketId}
              </Link>
            )}
          </div>
          <div className="flex min-w-0 items-center gap-2 text-xs text-text-tertiary">
            <CopyableId id={alarm.id} className="shrink-0" />
            <span className="truncate">
              {enums.label('region', alarm.region)} · {alarm.city}
            </span>
            <RelativeTime className="shrink-0" value={alarm.occurredAt} />
          </div>
        </div>
      ),
    },
    ...(actionColumn ? [actionColumn] : []),
  ];

  return (
    <DemoPage descriptionId="page.alarms.desc" source="src/pages/Ops/Alarms/index.tsx">
      <ProTable<Alarm>
        rowKey="id"
        actionRef={actionRef}
        {...filters.tableProps}
        columns={table.md ? columns : cardColumns}
        showHeader={table.md}
        scroll={table.scroll}
        sticky={table.sticky}
        columnsState={table.columnsState}
        {...table.density}
        params={{ activeOnly }}
        pagination={table.pagination}
        rowSelection={
          canHandle
            ? {
                columnTitle: (checkbox) => <MeasureRowSafeTitle>{checkbox}</MeasureRowSafeTitle>,
                // 只有「活动」告警能处置；已恢复 / 已转单的行不进入勾选，批量操作不会撞上状态冲突
                getCheckboxProps: (alarm) => ({ disabled: alarm.status !== 'active' }),
              }
            : undefined
        }
        tableAlertRender={({ selectedRowKeys, onCleanSelected }) => (
          <Space size={12}>
            <span className="tabular-nums">{t('table.selected', { count: selectedRowKeys.length })}</span>
            <Button type="link" size="small" className="px-0" onClick={onCleanSelected}>
              {t('table.clearSelection')}
            </Button>
          </Space>
        )}
        tableAlertOptionRender={({ selectedRowKeys, onCleanSelected }) => {
          const ids = selectedRowKeys as string[];
          return (
            <Space>
              <Button size="small" onClick={() => void runBatch(ids, 'ticket', onCleanSelected)}>
                {t('alarms.handle.ticket')}
              </Button>
              <Button size="small" onClick={() => void runBatch(ids, 'recover', onCleanSelected)}>
                {t('alarms.handle.recover')}
              </Button>
              <Button
                size="small"
                danger
                onClick={() =>
                  modal.confirm({
                    title: t('alarms.batchFalsePositiveConfirm', { count: ids.length }),
                    content: t('alarms.falsePositiveConfirmDesc'),
                    okButtonProps: { danger: true },
                    autoFocusButton: 'cancel',
                    onOk: () => runBatch(ids, 'falsePositive', onCleanSelected),
                  })
                }
              >
                {t('alarms.handle.falsePositive')}
              </Button>
            </Space>
          );
        }}
        headerTitle={
          <StatusTabs
            value={filters.applied.level}
            options={ALARM_LEVEL_KEYS.map((key) => ({
              value: key,
              label: enums.label('alarmLevel', key),
              color: LEVEL_COLOR[key],
            }))}
            count={async (level) =>
              (await listAlarms({ current: 1, pageSize: 1, level, unrecovered: activeOnly ? true : undefined })).total
            }
            onChange={(level) => filters.apply({ level })}
            refreshKey={activeOnly}
          />
        }
        toolBarRender={() => [
          <SavedViews key="views" pageKey="alarms" />,
          <label key="active" className="flex items-center gap-2">
            {/* 开关外侧的文字不会成为按钮的可访问名（axe button-name，critical）：button 属于 label 元素，
                用 <label> 包裹即可建立隐式关联（antd 6 的 SwitchProps 不接受 aria-label，这也顺带让点文字可切换） */}
            <Switch size="small" checked={activeOnly} onChange={toggleActiveOnly} />
            {t('alarms.activeOnly')}
          </label>,
        ]}
        request={async ({ activeOnly: onlyActive, ...params }) => {
          // 只看未恢复 = 按业务恢复语义筛选（活动 + 已转工单但未恢复），不是只看 active（F08）
          const page = await listAlarms({ ...params, unrecovered: onlyActive ? true : undefined });
          return { data: page.list, total: page.total, success: true };
        }}
      />
    </DemoPage>
  );
}
