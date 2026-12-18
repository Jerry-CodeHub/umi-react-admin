import SemanticTag from '@/components/SemanticTag';
import UserAvatar from '@/components/UserAvatar';
import { TICKET_STATUS_KEYS } from '@/constants/enums';
import { PRIORITY_COLOR, TICKET_STATUS_COLOR } from '@/constants/semantic';
import { useChartTheme } from '@/hooks/useChartTheme';
import { listTickets } from '@/services/ops';
import type { Ticket, TicketPriority, TicketStatus } from '@/services/types';
import { formatDateTime } from '@/utils/format';
import { useIntl } from '@umijs/max';
import { Badge, DatePicker, Input, Select, Table, Typography, type TableProps } from 'antd';
import type { Dayjs } from 'dayjs';
import { useEffect, useState } from 'react';
import { useSla } from './TicketCard';

type Filters = {
  keyword?: string;
  status?: TicketStatus;
  priority?: TicketPriority;
  range?: [Dayjs, Dayjs];
};

const PAGE_SIZE = 20;

/** 纯编号输入（如 WO-20261007-019 或 20261007-019）补全前缀后精确匹配 */
const normalizeKeyword = (value?: string) => {
  const trimmed = value?.trim() ?? '';
  return /^(wo-)?(\d{8}-.+)$/i.test(trimmed) ? `WO-${trimmed.replace(/^wo-/i, '')}` : trimmed || undefined;
};

const SlaCell = ({ ticket }: { ticket: Ticket }) => {
  const sla = useSla(ticket);
  return (
    <Typography.Text type={sla.tone} className="text-[13px]">
      {sla.text}
    </Typography.Text>
  );
};

/**
 * 工单列表视图（重构第 3 期）：原先看板上方常驻一张「工单查询（全量历史）」卡片，把看板压到首屏 250px 以下。
 * 现在查询与全量历史放进「列表」视图（对标 Linear / Jira 的 Board ↔ List 切换）：筛选条一行，
 * 结果是分页表格，点行打开同一个详情抽屉。看板只保留进行中 + 近 3 天完成的工单。
 */
export default function TicketList({
  kind,
  onOpen,
  version,
}: {
  kind?: Ticket['kind'];
  onOpen: (ticket: Ticket) => void;
  /** 看板 / 抽屉里改过工单后递增，触发列表重新拉取 */
  version: number;
}) {
  const intl = useIntl();
  const t = (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values);
  const chart = useChartTheme();
  const [filters, setFilters] = useState<Filters>({});
  const [keywordDraft, setKeywordDraft] = useState('');
  const [current, setCurrent] = useState(1);
  const [data, setData] = useState<{ list: Ticket[]; total: number }>();
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    listTickets({
      keyword: normalizeKeyword(filters.keyword),
      status: filters.status,
      priority: filters.priority,
      kind,
      from: filters.range?.[0]?.toISOString(),
      to: filters.range?.[1]?.toISOString(),
      current,
      pageSize: PAGE_SIZE,
    })
      .then((page) => {
        if (!cancelled) setData({ list: page.list, total: page.total });
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filters, kind, current, version]);

  const update = (patch: Filters) => {
    setFilters((value) => ({ ...value, ...patch }));
    setCurrent(1);
  };

  const columns: TableProps<Ticket>['columns'] = [
    {
      title: t('tickets.list.id'),
      dataIndex: 'id',
      width: 170,
      render: (id: string, ticket) => (
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <SemanticTag tone={PRIORITY_COLOR[ticket.priority]} className="m-0!">
            {ticket.priority}
          </SemanticTag>
          <span className="copyable-id">{id}</span>
        </span>
      ),
    },
    {
      title: t('tickets.list.title'),
      dataIndex: 'title',
      ellipsis: true,
      render: (title: string, ticket) => (
        <span>
          {title}
          <Typography.Text type="secondary" className="ml-2 text-[13px]">
            {ticket.deviceName}
          </Typography.Text>
        </span>
      ),
    },
    {
      title: t('tickets.search.status'),
      dataIndex: 'status',
      width: 120,
      render: (status: TicketStatus, ticket) => (
        <span className="whitespace-nowrap">
          {/* 与看板列头同色：已完成拆成待验收（金）/ 已验收（绿） */}
          <Badge
            color={chart.color(status === 'done' && !ticket.acceptance ? 'gold' : TICKET_STATUS_COLOR[status])}
            className="mr-1.5"
          />
          {status === 'done'
            ? t(ticket.acceptance ? 'tickets.column.accepted' : 'tickets.column.review')
            : t(`ticketStatus.${status}`)}
        </span>
      ),
    },
    {
      title: t('tickets.list.assignee'),
      dataIndex: 'assigneeName',
      width: 130,
      render: (name: string) => <UserAvatar name={name} size={20} />,
    },
    {
      title: t('tickets.list.sla'),
      key: 'sla',
      width: 130,
      render: (_, ticket) => <SlaCell ticket={ticket} />,
    },
    {
      title: t('tickets.list.created'),
      dataIndex: 'createdAt',
      width: 150,
      render: (value: string) => <span className="tabular-nums">{formatDateTime(value, 'YYYY-MM-DD HH:mm')}</span>,
    },
  ];

  return (
    <div data-tour="ticket-search">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Input.Search
          className="w-full sm:w-80"
          allowClear
          value={keywordDraft}
          onChange={(event) => {
            setKeywordDraft(event.target.value);
            if (!event.target.value) update({ keyword: undefined });
          }}
          onSearch={(value) => update({ keyword: value })}
          placeholder={t('tickets.search.placeholder')}
          aria-label={t('tickets.search.placeholder')}
        />
        <Select<TicketStatus>
          allowClear
          className="w-32"
          /* 无可见 <label>，placeholder 不算可访问名（axe label，critical）：显式给 aria-label */
          aria-label={t('tickets.search.status')}
          placeholder={t('tickets.search.status')}
          value={filters.status}
          onChange={(status) => update({ status })}
          options={TICKET_STATUS_KEYS.map((key) => ({ value: key, label: t(`ticketStatus.${key}`) }))}
        />
        <Select<TicketPriority>
          allowClear
          className="w-28"
          aria-label={t('tickets.search.priority')}
          placeholder={t('tickets.search.priority')}
          value={filters.priority}
          onChange={(priority) => update({ priority })}
          options={(['P1', 'P2', 'P3'] as const).map((key) => ({ value: key, label: key }))}
        />
        <DatePicker.RangePicker
          showTime={{ format: 'HH:mm' }}
          value={filters.range}
          onChange={(value) => update({ range: value?.[0] && value?.[1] ? [value[0], value[1]] : undefined })}
          placeholder={[t('tickets.search.from'), t('tickets.search.to')]}
        />
      </div>
      <Table<Ticket>
        rowKey="id"
        size="middle"
        loading={loading}
        columns={columns}
        dataSource={data?.list}
        locale={{ emptyText: t('tickets.search.empty') }}
        onRow={(ticket) => ({ onClick: () => onOpen(ticket), className: 'cursor-pointer' })}
        pagination={{
          current,
          pageSize: PAGE_SIZE,
          total: data?.total,
          showSizeChanger: false,
          onChange: setCurrent,
        }}
        scroll={{ x: 860 }}
      />
    </div>
  );
}
