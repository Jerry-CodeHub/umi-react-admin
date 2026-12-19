import RelativeTime from '@/components/RelativeTime';
import SemanticTag from '@/components/SemanticTag';
import UserAvatar from '@/components/UserAvatar';
import { PRIORITY_COLOR } from '@/constants/semantic';
import type { Ticket } from '@/services/types';
import { humanizeDuration } from '@/utils/duration';
import { formatDateTime } from '@/utils/format';
import { nowMs } from '@/utils/now';
import { CalendarOutlined, CheckCircleOutlined, ToolOutlined } from '@ant-design/icons';
import { useIntl } from '@umijs/max';
import { Card, Tooltip, Typography, theme } from 'antd';

const HOUR = 3_600_000;

/**
 * 时限状态：已排期未开工的巡检看计划开工日；进行中看剩余 / 超时；已完成看是否在时限内。
 * 卡片与详情抽屉共用。tone 分三档（对标 PagerDuty / Linear 的 SLA 着色）：已超时 / 已错过 = danger，
 * 剩余不足 2 小时 = warning，其余 secondary。此前「剩 2 小时」与「超时 4 天」同一个红色，
 * 一列红字里分不出哪张已经违约、哪张还来得及
 */
export const useSla = (ticket: Ticket) => {
  const intl = useIntl();
  const t = (id: string, values: Record<string, string | number>) => intl.formatMessage({ id }, values);
  const deadline = new Date(ticket.createdAt).getTime() + ticket.slaHours * HOUR;
  if (ticket.resolvedAt) {
    const met = new Date(ticket.resolvedAt).getTime() <= deadline;
    return {
      text: intl.formatMessage({ id: met ? 'tickets.sla.met' : 'tickets.sla.missed' }),
      tone: met ? ('secondary' as const) : ('danger' as const),
      deadline,
    };
  }
  if (ticket.status === 'todo' && ticket.scheduledAt && new Date(ticket.scheduledAt).getTime() > nowMs()) {
    return {
      text: t('tickets.scheduled', { time: formatDateTime(ticket.scheduledAt, 'MM-DD') }),
      tone: 'secondary' as const,
      deadline,
    };
  }
  const left = deadline - nowMs();
  return left >= 0
    ? {
        text: t('tickets.sla.left', { duration: humanizeDuration(left, t) }),
        tone: left < 2 * HOUR ? ('warning' as const) : ('secondary' as const),
        deadline,
      }
    : { text: t('tickets.sla.overdue', { duration: humanizeDuration(left, t) }), tone: 'danger' as const, deadline };
};

export default function TicketCard({
  ticket,
  dragging,
  locked,
}: {
  ticket: Ticket;
  dragging?: boolean;
  /** 已验收、不可拖动：光标不显示「抓手」 */
  locked?: boolean;
}) {
  const intl = useIntl();
  const { token } = theme.useToken();
  const sla = useSla(ticket);
  return (
    <Card
      size="small"
      className="select-none"
      styles={{ body: { padding: 12 } }}
      style={{
        boxShadow: dragging ? token.boxShadowSecondary : undefined,
        cursor: dragging ? 'grabbing' : locked ? 'pointer' : 'grab',
      }}
    >
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1">
          <SemanticTag tone={PRIORITY_COLOR[ticket.priority]} className="m-0!">
            {ticket.priority}
          </SemanticTag>
          <span className="copyable-id text-xs opacity-80">{ticket.id}</span>
        </span>
        <Tooltip title={intl.formatMessage({ id: `ticketKind.${ticket.kind}` })}>
          {ticket.kind === 'fault' ? (
            <ToolOutlined className="opacity-50" />
          ) : (
            <CalendarOutlined className="opacity-50" />
          )}
        </Tooltip>
      </div>
      <Typography.Paragraph ellipsis={{ rows: 2 }} className="mb-2! leading-snug">
        {ticket.title}
      </Typography.Paragraph>
      <div className="flex items-center justify-between gap-2 text-xs">
        <UserAvatar name={ticket.assigneeName} size={20} />
        <Typography.Text type={sla.tone} className="shrink-0 text-xs">
          {sla.text}
        </Typography.Text>
      </div>
      <div className="mt-1 flex items-center justify-between text-xs">
        <Typography.Text type="secondary" className="text-xs">
          {/* 已完成列按完成时间排序，卡片也显示完成时间，否则「16 天前」排在「9 小时前」上面看着像乱序。
              只在已完成时显示：从已完成拖回处理中的工单还带着旧的 resolvedAt */}
          {ticket.status === 'done' && ticket.resolvedAt ? (
            <RelativeTime
              value={ticket.resolvedAt}
              format={(time) => intl.formatMessage({ id: 'tickets.resolvedAgo' }, { time })}
            />
          ) : (
            <RelativeTime
              value={ticket.createdAt}
              format={(time) => intl.formatMessage({ id: 'tickets.createdAgo' }, { time })}
            />
          )}
        </Typography.Text>
        {ticket.acceptance && (
          <Typography.Text type="success" className="text-xs">
            <CheckCircleOutlined /> {intl.formatMessage({ id: 'tickets.signed' })}
          </Typography.Text>
        )}
      </div>
    </Card>
  );
}
