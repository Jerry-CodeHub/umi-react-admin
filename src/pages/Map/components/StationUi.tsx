import RelativeTime from '@/components/RelativeTime';
import { DEVICE_STATUS_KEYS } from '@/constants/enums';
import { DEVICE_STATUS_CSS as STATUS_CSS } from '@/constants/semantic';
import { useEnums } from '@/hooks/useEnums';
import type { Device, DeviceStatus } from '@/services/types';
import { Link, useAccess, useIntl } from '@umijs/max';
import { Alert, Badge, Card, Segmented, Space } from 'antd';

export type StatusFilter = 'all' | DeviceStatus;

/** 状态筛选（带数量） */
export const StatusFilterBar = ({
  devices,
  value,
  onChange,
}: {
  devices: Device[];
  value: StatusFilter;
  onChange: (value: StatusFilter) => void;
}) => {
  const intl = useIntl();
  const enums = useEnums();
  const count = (status: StatusFilter) =>
    status === 'all' ? devices.length : devices.filter((d) => d.status === status).length;
  return (
    <Segmented<StatusFilter>
      value={value}
      onChange={onChange}
      options={(['all', ...DEVICE_STATUS_KEYS] as StatusFilter[]).map((status) => ({
        value: status,
        label: `${status === 'all' ? intl.formatMessage({ id: 'common.all' }) : enums.label('deviceStatus', status)} ${count(status)}`,
      }))}
    />
  );
};

/** 地图左上角的状态图例 */
export const StatusLegend = () => {
  const intl = useIntl();
  const enums = useEnums();
  return (
    <Card size="small" className="pointer-events-none opacity-95">
      <div className="mb-1 text-xs opacity-70">{intl.formatMessage({ id: 'map.legend.status' })}</div>
      <Space orientation="vertical" size={0}>
        {DEVICE_STATUS_KEYS.map((status) => (
          <Badge key={status} color={STATUS_CSS[status]} text={enums.label('deviceStatus', status)} />
        ))}
      </Space>
    </Card>
  );
};

/** 站点弹窗内容（高德 InfoWindow 与 OpenLayers Overlay 共用） */
export const StationCard = ({ device }: { device: Device }) => {
  const intl = useIntl();
  const t = (id: string) => intl.formatMessage({ id });
  const enums = useEnums();
  const access = useAccess();
  const showAlarms = device.status !== 'online' && access.opsAlarmView;
  return (
    <div className="min-w-56 text-[13px] leading-6">
      <div className="mb-1 flex items-center justify-between gap-3 font-medium">
        {device.name}
        <Badge color={STATUS_CSS[device.status]} text={enums.label('deviceStatus', device.status)} />
      </div>
      <div className="opacity-70">{device.id}</div>
      <div>
        {t('map.device.region')}: {enums.label('region', device.region)} · {device.city}
      </div>
      <div>
        {t('map.device.model')}: {device.model} ({device.band[0]}–{device.band[1]} MHz)
      </div>
      <div>
        {t('map.device.uptime')}: {device.uptime30d}%
      </div>
      <div>
        {t('map.device.heartbeat')}: <RelativeTime value={device.lastHeartbeatAt} />
      </div>
      {/* 站点卡不是终点：故障 / 离线站最常见的下一步是看它的告警，其次是看设备档案。
          地图页不限权限，两个入口按目标页的权限显示，免得点进去是「无权访问」 */}
      {(showAlarms || access.opsDeviceView) && (
        <div className="mt-2 flex gap-3 border-t border-[var(--ant-color-split)] pt-2">
          {showAlarms && (
            <Link to={`/ops/alarms?keyword=${encodeURIComponent(device.name)}&unrecovered=1`}>
              {t('map.device.alarms')}
            </Link>
          )}
          {access.opsDeviceView && (
            <Link to={`/ops/devices?focus=${encodeURIComponent(device.id)}`}>{t('map.device.detail')}</Link>
          )}
        </div>
      )}
    </div>
  );
};

/**
 * 坐标精度提示（审查 F12）：服务端按 ops.device.coordinate.view 决定返回精确值还是粗化值。
 * 没有该权限时地图仍然可用，但必须让使用者清楚「这是约 10 公里的格网位置」——
 * 否则粗化会被误读成设备真的在那里，地图页就成了误导性的定位工具。
 */
export const CoordinatePrecisionNotice = ({ devices }: { devices?: Device[] }) => {
  const intl = useIntl();
  if (!devices?.length) return null;
  if (devices.every((device) => device.coordinatePrecision === 'exact')) return null;
  return (
    <Alert
      type="info"
      showIcon
      className="mb-4"
      data-testid="coarse-coordinate-notice"
      title={intl.formatMessage({ id: 'map.coarseCoordinates' })}
    />
  );
};
