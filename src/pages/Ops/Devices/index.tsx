import CopyableId from '@/components/CopyableId';
import DemoPage from '@/components/DemoPage';
import RelativeTime from '@/components/RelativeTime';
import SavedViews from '@/components/SavedViews';
import SemanticTag from '@/components/SemanticTag';
import StatusTabs from '@/components/StatusTabs';
import { DEVICE_STATUS_KEYS, REGION_KEYS } from '@/constants/enums';
import { LEVEL_COLOR } from '@/constants/semantic';
import { useApi } from '@/hooks/useApi';
import { useEnums } from '@/hooks/useEnums';
import { useResponsiveTable } from '@/hooks/useResponsiveTable';
import { mergeSearch, replaceSearch, useUrlFilters } from '@/hooks/useUrlFilters';
import { getDevice, listDevices } from '@/services/ops';
import type { Device } from '@/services/types';
import { formatDateTime } from '@/utils/format';
import { QuestionCircleOutlined } from '@ant-design/icons';
import { ProTable, type ProColumns } from '@ant-design/pro-components';
import { history, Link, useIntl, useLocation } from '@umijs/max';
import {
  Badge,
  Button,
  Descriptions,
  Drawer,
  Empty,
  Listy,
  Progress,
  Result,
  Skeleton,
  theme,
  Tooltip,
  Typography,
} from 'antd';
import { useEffect, useState } from 'react';

const MODELS = ['MX-200', 'MX-300', 'RX-500'];

/**
 * 在线率进度条颜色：≥99 绿、≥95 蓝、其余橙。取当前主题的 token（浅色主题是深档、暗色主题是亮档）：
 * 进度条右侧的百分比文字会继承这个颜色（axe color-contrast），固定写死的 #52c41a / #1677ff / #fa8c16
 * 在白底只有 2.26~4.10:1，达不到 AA。用 token 后浅色 5.43~6.16:1、暗色 6.16~9.94:1。
 */
const uptimeColor = (value: number, token: { colorSuccess: string; colorLink: string; colorWarning: string }) =>
  value >= 99 ? token.colorSuccess : value >= 95 ? token.colorLink : token.colorWarning;

const DeviceDrawer = ({ id, onClose }: { id?: string; onClose: () => void }) => {
  const intl = useIntl();
  const t = (key: string) => intl.formatMessage({ id: key });
  const enums = useEnums();
  const { data, loading, error, reload } = useApi(() => (id ? getDevice(id) : Promise.resolve(undefined)), [id]);
  return (
    <Drawer
      open={!!id}
      onClose={onClose}
      size={520}
      // 标题是对象本身（名称 + 状态），不是通用的「设备详情」（重构方案第 2 期，对标 Linear Peek）
      title={
        data ? (
          <span className="flex min-w-0 items-center gap-3">
            <span className="truncate">{data.name}</span>
            <Badge
              status={data.status === 'online' ? 'success' : data.status === 'fault' ? 'error' : 'default'}
              text={<span className="text-sm font-normal">{enums.label('deviceStatus', data.status)}</span>}
            />
          </span>
        ) : (
          t('devices.detail')
        )
      }
      extra={
        data ? (
          <Link to={`/ops/alarms?keyword=${encodeURIComponent(data.name)}`}>{t('devices.viewAlarms')}</Link>
        ) : undefined
      }
      destroyOnHidden
    >
      {error ? (
        // 拉取失败不再伪装成永久骨架：给出失败态与重试（请求层已 toast 过原因）
        <Result
          status="warning"
          title={t('common.loadFailed')}
          extra={
            <Button onClick={reload} loading={loading}>
              {t('common.retry')}
            </Button>
          }
        />
      ) : (
        <Skeleton active loading={loading || !data}>
          {data && (
            <>
              <Descriptions column={1} size="small" bordered>
                <Descriptions.Item label={t('devices.column.device')}>
                  {data.name} <CopyableId id={data.id} />
                </Descriptions.Item>
                <Descriptions.Item label={t('alarms.column.location')}>
                  {enums.label('region', data.region)} · {data.city}
                </Descriptions.Item>
                <Descriptions.Item label={t('devices.column.model')}>
                  {data.model} · {data.firmware}
                </Descriptions.Item>
                <Descriptions.Item label={t('devices.column.band')}>
                  {data.band[0]}–{data.band[1]} MHz
                </Descriptions.Item>
                <Descriptions.Item label={t('devices.column.status')}>
                  <Badge
                    status={data.status === 'online' ? 'success' : data.status === 'fault' ? 'error' : 'default'}
                    text={enums.label('deviceStatus', data.status)}
                  />
                </Descriptions.Item>
                <Descriptions.Item label={t('devices.column.uptime')}>{data.uptime30d}%</Descriptions.Item>
                <Descriptions.Item label={t('devices.column.signal')}>{data.signalDbm} dBm</Descriptions.Item>
                <Descriptions.Item label={t('devices.column.heartbeat')}>
                  {formatDateTime(data.lastHeartbeatAt, 'YYYY-MM-DD HH:mm:ss')}
                </Descriptions.Item>
                <Descriptions.Item label={t('devices.column.installedAt')}>
                  {formatDateTime(data.installedAt, 'YYYY-MM-DD')}
                </Descriptions.Item>
              </Descriptions>
              <Typography.Title level={5} className="mt-8">
                {t('devices.recentAlarms')}
              </Typography.Title>
              {data.recentAlarms.length ? (
                <Listy
                  items={data.recentAlarms}
                  rowKey="id"
                  styles={{ item: { paddingBlock: 8, paddingInline: 0 } }}
                  itemRender={(alarm) => (
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0">
                        <SemanticTag tone={LEVEL_COLOR[alarm.level]}>
                          {enums.label('alarmLevel', alarm.level)}
                        </SemanticTag>
                        <Link to={`/ops/alarms?keyword=${encodeURIComponent(alarm.id)}`}>
                          {enums.label('alarmType', alarm.type)}
                        </Link>
                        <Typography.Text type="secondary">
                          {' '}
                          · {enums.label('alarmStatus', alarm.status)}
                        </Typography.Text>
                      </span>
                      <RelativeTime value={alarm.occurredAt} className="shrink-0 text-(--ant-color-text-secondary)" />
                    </div>
                  )}
                />
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('devices.noAlarms')} />
              )}
            </>
          )}
        </Skeleton>
      )}
    </Drawer>
  );
};

export default function Devices() {
  const intl = useIntl();
  const t = (id: string) => intl.formatMessage({ id });
  const { token } = theme.useToken();
  const enums = useEnums();
  const [viewing, setViewing] = useState<string>();
  const table = useResponsiveTable('devices');
  const location = useLocation();
  const filters = useUrlFilters({ keys: ['keyword', 'region', 'model', 'status'] });
  /**
   * 打开详情 = 往地址栏写 ?focus=（push，对标 Linear / GitHub 的详情面板）：浏览器后退关抽屉、
   * 链接可以直接发给同事。抽屉的开关仍由下方跟随 location.search 的 effect 统一驱动。
   * 用真实链接（<a href>）：键盘可 Tab 聚焦、Enter 打开；Ctrl/⌘+点击在新标签页打开同一台设备
   */
  const deviceTo = (id: string) => ({
    pathname: location.pathname,
    search: mergeSearch(location.search, { focus: id }, ['focus']),
  });
  // 深链接（告警中心、地图站点卡 → 设备详情）：?focus=DEV-… 直接打开该设备的详情抽屉。
  // 跟随 location.search：已在本页时再从别处跳来（只变 query）也要生效；
  // 浏览器后退到不带 focus 的地址时一并关掉抽屉，不留着上一台设备
  useEffect(() => {
    const focus = new URLSearchParams(location.search).get('focus');
    setViewing(focus || undefined);
  }, [location.search]);

  const columns: ProColumns<Device>[] = [
    {
      title: t('users.keyword'),
      dataIndex: 'keyword',
      hideInTable: true,
      fieldProps: { placeholder: t('devices.keywordPlaceholder') },
    },
    {
      title: t('devices.column.device'),
      dataIndex: 'name',
      search: false,
      width: 240,
      // 名称与编号同一行（重构方案第 2 期）：两行单元格把标准行撑到 60px，一屏只剩 9 行
      render: (_, device) => (
        <div className="flex min-w-0 items-baseline gap-2">
          <Link className="truncate" to={deviceTo(device.id)}>
            {device.name}
          </Link>
          <CopyableId id={device.id} className="shrink-0 text-xs" />
        </div>
      ),
    },
    // 大区只作筛选项；表格里与城市合并成一列「位置」（与告警中心一致），省出一列宽度
    {
      title: t('devices.column.region'),
      dataIndex: 'region',
      hideInTable: true,
      valueEnum: enums.valueEnum('region', REGION_KEYS),
    },
    {
      title: t('alarms.column.location'),
      dataIndex: 'city',
      search: false,
      width: 140,
      render: (_, device) => `${enums.label('region', device.region)} · ${device.city}`,
    },
    {
      title: t('devices.column.model'),
      dataIndex: 'model',
      width: 100,
      valueEnum: Object.fromEntries(MODELS.map((m) => [m, { text: m }])),
    },
    {
      title: t('devices.column.band'),
      dataIndex: 'band',
      search: false,
      width: 130,
      render: (_, device) => `${device.band[0]}–${device.band[1]} MHz`,
    },
    {
      title: t('devices.column.status'),
      dataIndex: 'status',
      width: 100,
      valueEnum: enums.valueEnum('deviceStatus', DEVICE_STATUS_KEYS, (key) => ({
        status: { online: 'Success', offline: 'Default', fault: 'Error' }[key],
      })),
    },
    {
      // 进度条按阈值变色，表头给出阈值说明，否则颜色差异无从解读
      title: (
        <span className="inline-flex items-center gap-1">
          {t('devices.column.uptime')}
          <Tooltip title={t('devices.uptimeLegend')}>
            <QuestionCircleOutlined className="cursor-help opacity-60" aria-label={t('devices.uptimeLegend')} />
          </Tooltip>
        </span>
      ),
      dataIndex: 'uptime30d',
      search: false,
      sorter: true,
      width: 150,
      render: (_, device) => (
        <Progress
          percent={device.uptime30d}
          size="small"
          strokeColor={uptimeColor(device.uptime30d, token)}
          format={(value) => `${value}%`}
          /* role="progressbar" 没有可见名称（axe aria-progressbar-name）：带上设备名 + 列名 */
          aria-label={`${device.name} ${t('devices.column.uptime')}`}
        />
      ),
    },
    {
      title: t('devices.column.signal'),
      dataIndex: 'signalDbm',
      search: false,
      sorter: true,
      width: 110,
      render: (_, device) => `${device.signalDbm} dBm`,
    },
    {
      title: t('devices.column.heartbeat'),
      dataIndex: 'lastHeartbeatAt',
      search: false,
      sorter: true,
      width: 120,
      render: (_, device) => <RelativeTime value={device.lastHeartbeatAt} />,
    },
    { title: t('devices.column.firmware'), dataIndex: 'firmware', search: false, width: 90, responsive: ['xxl'] },
  ];

  /**
   * 768px 以下改为卡片行（重构方案第 4 期，对标 Linear / GitHub 移动端列表）：原来手机上只露出「设备 + 位置」两列，
   * 状态、在线率要横滑才看得到。卡片把一台设备的关键字段排进一格：名称 + 状态、编号 · 位置 · 型号、在线率 · 电平 · 心跳。
   * 筛选项照旧（隐藏列仍进搜索表单），分页、勾选、深链接都不变。
   */
  const cardColumns: ProColumns<Device>[] = [
    ...columns
      .filter((column) => column.hideInTable || ['model', 'status'].includes(String(column.dataIndex)))
      .map((column) => ({ ...column, hideInTable: true })),
    {
      title: t('devices.column.device'),
      dataIndex: 'name',
      search: false,
      render: (_, device) => (
        <div className="flex min-w-0 flex-col gap-1.5 py-0.5">
          <div className="flex items-center justify-between gap-3">
            <Link className="truncate font-medium" to={deviceTo(device.id)}>
              {device.name}
            </Link>
            <Badge
              className="shrink-0"
              status={({ online: 'success', offline: 'default', fault: 'error' } as const)[device.status]}
              text={enums.label('deviceStatus', device.status)}
            />
          </div>
          <div className="flex min-w-0 items-center gap-2 text-xs text-text-tertiary">
            <CopyableId id={device.id} className="shrink-0" />
            <span className="truncate">
              {enums.label('region', device.region)} · {device.city} · {device.model}
            </span>
          </div>
          <div className="flex items-center gap-3 text-xs text-text-secondary">
            <Progress
              className="m-0 min-w-0 flex-1"
              percent={device.uptime30d}
              size="small"
              strokeColor={uptimeColor(device.uptime30d, token)}
              format={(value) => `${value}%`}
              aria-label={`${device.name} ${t('devices.column.uptime')}`}
            />
            <span className="shrink-0 tabular-nums">{device.signalDbm} dBm</span>
            <RelativeTime className="shrink-0" value={device.lastHeartbeatAt} />
          </div>
        </div>
      ),
    },
  ];

  return (
    <DemoPage descriptionId="page.devices.desc" source="src/pages/Ops/Devices/index.tsx">
      <ProTable<Device>
        rowKey="id"
        {...filters.tableProps}
        columns={table.md ? columns : cardColumns}
        showHeader={table.md}
        scroll={table.scroll}
        sticky={table.sticky}
        columnsState={table.columnsState}
        {...table.density}
        headerTitle={
          <StatusTabs
            value={filters.applied.status}
            options={DEVICE_STATUS_KEYS.map((key) => ({
              value: key,
              label: enums.label('deviceStatus', key),
              status: ({ online: 'success', offline: 'default', fault: 'error' } as const)[key],
            }))}
            count={async (status) => (await listDevices({ current: 1, pageSize: 1, status })).total}
            onChange={(status) => filters.apply({ status })}
          />
        }
        toolBarRender={() => [<SavedViews key="views" pageKey="devices" />]}
        pagination={table.pagination}
        request={async (params, sort) => {
          const [sortField, order] = Object.entries(sort ?? {})[0] ?? [];
          const page = await listDevices({ ...params, sortField, sortOrder: order ?? undefined });
          return { data: page.list, total: page.total, success: true };
        }}
      />
      <DeviceDrawer
        id={viewing}
        onClose={() => {
          setViewing(undefined);
          // 关抽屉时把 focus 从地址栏去掉（否则刷新又会弹出来），只去掉 focus，筛选条件原样保留
          const { search } = history.location;
          if (new URLSearchParams(search).has('focus')) replaceSearch(mergeSearch(search, {}, ['focus']));
        }}
      />
    </DemoPage>
  );
}
