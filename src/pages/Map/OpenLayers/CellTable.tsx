/**
 * 底部属性表（Esri FeatureTable 的做法）：默认列出视野内的小区，随地图平移缩放刷新；
 * 框选 / 圈选后改列选中的小区。悬停行在地图上高亮，点击行选中并飞过去。
 */
import { CloseOutlined, DownloadOutlined } from '@ant-design/icons';
import { useIntl } from '@umijs/max';
import { Button, Dropdown, Table, Tag } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  OPERATOR_COLOR,
  cellParts,
  cellStats,
  dayToIso,
  isStale,
  operatorOf,
  plmnOf,
  radioOf,
  type CellDataset,
} from '../Shared/cellData';
import { ALL_OPERATORS } from '../Shared/workbenchState';
import { useOperatorName } from './FilterPanel';

interface CellTableProps {
  ds: CellDataset;
  rows: number[];
  mode: 'view' | 'selection';
  selected?: number;
  onHover: (index: number | undefined) => void;
  onSelect: (index: number) => void;
  onExport: (format: 'csv' | 'geojson') => void;
  onClearSelection: () => void;
  onClose: () => void;
}

export function CellTable({
  ds,
  rows,
  mode,
  selected,
  onHover,
  onSelect,
  onExport,
  onClearSelection,
  onClose,
}: CellTableProps) {
  const intl = useIntl();
  const t = (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values);
  const opName = useOperatorName();
  const fmt = (n: number) => n.toLocaleString(intl.locale);
  const stats = useMemo(() => cellStats(ds, rows), [ds, rows]);
  // 虚拟滚动要一个像素高度：跟着表格区实际高度走（拖动分隔、全屏时都对）
  const bodyRef = useRef<HTMLDivElement>(null);
  const [bodyHeight, setBodyHeight] = useState(200);
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return undefined;
    const observer = new ResizeObserver(([entry]) => setBodyHeight(Math.max(120, entry.contentRect.height - 40)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const columns: ColumnsType<number> = useMemo(
    () => [
      {
        title: t('wb.col.operator'),
        key: 'op',
        width: 130,
        render: (_, i) => (
          <span className="inline-flex items-center gap-1.5">
            <span className="map-wb-swatch" style={{ background: OPERATOR_COLOR[operatorOf(ds, i)] }} />
            {opName(operatorOf(ds, i))}
          </span>
        ),
        sorter: (a, b) => ds.op[a] - ds.op[b],
      },
      {
        title: t('wb.col.radio'),
        key: 'radio',
        width: 80,
        render: (_, i) => radioOf(ds, i),
        sorter: (a, b) => ds.radio[a] - ds.radio[b],
      },
      { title: 'PLMN', key: 'plmn', width: 90, render: (_, i) => plmnOf(ds, i) },
      {
        title: 'TAC / LAC',
        key: 'area',
        width: 100,
        align: 'right',
        render: (_, i) => ds.area[i],
        sorter: (a, b) => ds.area[a] - ds.area[b],
      },
      {
        title: t('wb.col.node'),
        key: 'node',
        width: 150,
        align: 'right',
        render: (_, i) => {
          const p = cellParts(ds, i);
          return p.node !== undefined ? `${p.node} / ${p.local}` : ds.cell[i];
        },
        sorter: (a, b) => ds.cell[a] - ds.cell[b],
      },
      {
        title: t('wb.col.range'),
        key: 'range',
        width: 110,
        align: 'right',
        render: (_, i) => `${(ds.range[i] / 1000).toFixed(1)} km`,
        sorter: (a, b) => ds.range[a] - ds.range[b],
      },
      {
        title: t('wb.col.samples'),
        key: 'samples',
        width: 90,
        align: 'right',
        render: (_, i) => fmt(ds.samples[i]),
        sorter: (a, b) => ds.samples[a] - ds.samples[b],
        defaultSortOrder: 'descend',
      },
      {
        title: t('wb.col.updated'),
        key: 'updated',
        width: 130,
        render: (_, i) => (
          <span className={isStale(ds, i) ? 'text-[var(--ant-color-warning-text)]' : undefined}>
            {dayToIso(ds.updated[i])}
          </span>
        ),
        sorter: (a, b) => ds.updated[a] - ds.updated[b],
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ds, intl.locale],
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <span className="text-sm font-semibold">
          {mode === 'selection'
            ? t('wb.table.selection', { count: fmt(rows.length) })
            : t('wb.table.view', { count: fmt(rows.length) })}
        </span>
        {mode === 'selection' && (
          <Button size="small" type="link" className="px-1" onClick={onClearSelection}>
            {t('wb.table.clearSelection')}
          </Button>
        )}
        <span className="hidden gap-1 lg:inline-flex">
          {ALL_OPERATORS.filter((k) => stats.byOperator[k] > 0).map((k) => (
            <Tag key={k} variant="filled" className="m-0">
              <span className="map-wb-swatch mr-1 inline-block" style={{ background: OPERATOR_COLOR[k] }} />
              {opName(k)} {Math.round((stats.byOperator[k] / Math.max(1, stats.total)) * 100)}%
            </Tag>
          ))}
          {stats.byRadio.NR > 0 && (
            <Tag variant="filled" className="m-0">
              {t('wb.table.nrShare', { pct: Math.round((stats.byRadio.NR / Math.max(1, stats.total)) * 100) })}
            </Tag>
          )}
        </span>
        <span className="ml-auto" />
        <Dropdown
          disabled={rows.length === 0}
          menu={{
            items: [
              { key: 'csv', label: 'CSV' },
              { key: 'geojson', label: 'GeoJSON' },
            ],
            onClick: ({ key }) => onExport(key as 'csv' | 'geojson'),
          }}
        >
          <Button size="small" icon={<DownloadOutlined />}>
            {t('wb.table.export')}
          </Button>
        </Dropdown>
        <Button size="small" type="text" icon={<CloseOutlined />} aria-label={t('wb.table.close')} onClick={onClose} />
      </div>
      <div ref={bodyRef} className="min-h-0 flex-1">
        <Table<number>
          size="small"
          virtual
          rowKey={(i) => i}
          dataSource={rows}
          columns={columns}
          pagination={false}
          scroll={{ x: 880, y: bodyHeight }}
          rowClassName={(i) => (i === selected ? 'ant-table-row-selected' : '')}
          onRow={(i) => ({
            onClick: () => onSelect(i),
            onMouseEnter: () => onHover(i),
            onMouseLeave: () => onHover(undefined),
          })}
        />
      </div>
    </div>
  );
}
