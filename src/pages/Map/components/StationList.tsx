/**
 * 地图旁的站点列表（借鉴 Google Maps / Airbnb 的「列表 + 地图」双栏，与 Grafana Geomap 的联动高亮）：
 * - 异常站排在最前（故障 → 离线，失联越久越靠前），地图页的第一件事是找到出问题的站；
 * - 悬停一行，地图上对应的站点出现高亮圈；点击一行，地图飞过去并打开详情卡；
 * - 选中的行自动滚进可视区，地图上点选的站也能在列表里找到它。
 * 高德、OpenLayers 两页共用。
 */
import RelativeTime from '@/components/RelativeTime';
import { DEVICE_STATUS_CSS } from '@/constants/semantic';
import { useEnums } from '@/hooks/useEnums';
import type { Device } from '@/services/types';
import { SearchOutlined } from '@ant-design/icons';
import { useIntl } from '@umijs/max';
import { Input } from 'antd';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { matchesKeyword, triageSort } from './stationGeo';

interface StationListProps {
  devices: readonly Device[];
  selectedId?: string;
  hoveredId?: string;
  onHover: (id: string | undefined) => void;
  onSelect: (device: Device) => void;
}

/** 一次最多渲染的行数：800+ 行全量渲染在低端机上滚动发涩，搜索才是找远处站点的正路 */
const PAGE = 200;

const Row = memo(function Row({
  device,
  active,
  hovered,
  onHover,
  onSelect,
}: {
  device: Device;
  active: boolean;
  hovered: boolean;
  onHover: (id: string | undefined) => void;
  onSelect: (device: Device) => void;
}) {
  const enums = useEnums();
  return (
    <button
      type="button"
      data-station={device.id}
      aria-current={active || undefined}
      onMouseEnter={() => onHover(device.id)}
      onMouseLeave={() => onHover(undefined)}
      onFocus={() => onHover(device.id)}
      onBlur={() => onHover(undefined)}
      onClick={() => onSelect(device)}
      className={`flex w-full cursor-pointer items-start gap-2 rounded-md border-0 px-2 py-1.5 text-left text-[13px] leading-5 transition-colors ${
        active
          ? 'bg-[var(--ant-color-primary-bg)]'
          : hovered
            ? 'bg-[var(--ant-color-fill-tertiary)]'
            : 'bg-transparent hover:bg-[var(--ant-color-fill-tertiary)]'
      }`}
    >
      <span
        className="mt-1.5 inline-block size-2 shrink-0 rounded-full"
        style={{ background: DEVICE_STATUS_CSS[device.status] }}
        aria-label={enums.label('deviceStatus', device.status)}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[var(--ant-color-text)]">{device.name}</span>
        <span className="block truncate text-xs text-[var(--ant-color-text-tertiary)]">
          {device.id} · {device.model}
          {device.status !== 'online' && (
            <>
              {' · '}
              <RelativeTime value={device.lastHeartbeatAt} />
            </>
          )}
        </span>
      </span>
    </button>
  );
});

export const StationList = ({ devices, selectedId, hoveredId, onHover, onSelect }: StationListProps) => {
  const intl = useIntl();
  const [keyword, setKeyword] = useState('');
  // 两页传进来的回调多是内联函数：直接下发给 memo 行会让每次悬停都重渲染全部 200 行。
  // 回调存进 ref、给行一对恒定引用，悬停时只有进出的两行重渲染
  const handlersRef = useRef({ onHover, onSelect });
  handlersRef.current = { onHover, onSelect };
  const stableHover = useCallback((id: string | undefined) => handlersRef.current.onHover(id), []);
  const stableSelect = useCallback((device: Device) => handlersRef.current.onSelect(device), []);
  const sorted = useMemo(() => triageSort(devices), [devices]);
  const matched = useMemo(() => sorted.filter((d) => matchesKeyword(d, keyword)), [sorted, keyword]);
  // 选中的站不在前 PAGE 行里（例如在地图上点了一个排在第 600 的在线站）时，把它补进渲染范围
  const visible = useMemo(() => {
    const head = matched.slice(0, PAGE);
    const extra = selectedId && !head.some((d) => d.id === selectedId) && matched.find((d) => d.id === selectedId);
    return extra ? [...head, extra] : head;
  }, [matched, selectedId]);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!selectedId) return;
    const row = scrollRef.current?.querySelector<HTMLElement>(`[data-station="${CSS.escape(selectedId)}"]`);
    row?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedId, visible]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="border-b border-[var(--ant-color-split)] p-2">
        <Input
          allowClear
          size="small"
          prefix={<SearchOutlined className="opacity-50" />}
          placeholder={intl.formatMessage({ id: 'map.list.search' })}
          aria-label={intl.formatMessage({ id: 'map.list.search' })}
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
        />
        <div className="mt-1.5 flex justify-between text-xs text-[var(--ant-color-text-tertiary)]">
          <span>{intl.formatMessage({ id: 'map.list.count' }, { count: matched.length })}</span>
          <span>{intl.formatMessage({ id: 'map.list.triageHint' })}</span>
        </div>
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto p-1" role="list">
        {visible.map((device) => (
          <div role="listitem" key={device.id}>
            <Row
              device={device}
              active={device.id === selectedId}
              hovered={device.id === hoveredId}
              onHover={stableHover}
              onSelect={stableSelect}
            />
          </div>
        ))}
        {matched.length === 0 && (
          <div className="p-6 text-center text-xs text-[var(--ant-color-text-tertiary)]">
            {intl.formatMessage({ id: 'map.list.empty' })}
          </div>
        )}
        {matched.length > visible.length && (
          <div className="p-2 text-center text-xs text-[var(--ant-color-text-tertiary)]">
            {intl.formatMessage({ id: 'map.list.more' }, { count: matched.length - visible.length })}
          </div>
        )}
      </div>
    </div>
  );
};
