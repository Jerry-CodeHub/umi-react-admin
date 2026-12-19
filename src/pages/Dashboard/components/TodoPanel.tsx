import type { DashboardOverview } from '@/services/types';
import { humanizeDuration } from '@/utils/duration';
import { formatNumber } from '@/utils/format';
import { nowMs } from '@/utils/now';
import { CheckCircleOutlined, RightOutlined } from '@ant-design/icons';
import { Link, useIntl } from '@umijs/max';
import { Typography, theme } from 'antd';

type Todo = DashboardOverview['todo'];

/**
 * 待我处理（重构第 3 期，对标 PagerDuty Incidents 首页、Vercel Overview 的 "Needs attention"）：
 * 打开工作台先看到「现在该做什么」，而不是只看图。四个计数各自深链到已筛好的列表，
 * 下面列出最先超时的几张工单，点开直接定位到看板上的那张卡。
 */
export default function TodoPanel({ todo }: { todo: Todo }) {
  const intl = useIntl();
  const { token } = theme.useToken();
  const t = (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values);
  const locale = intl.locale;
  // P3 不用 colorPrimaryText：暗色下是 #1668dc，压在卡片底上对比度只有约 3.3:1（axe 要求小字 4.5:1）
  const priorityColor = { P1: token.colorErrorText, P2: token.colorWarningText, P3: token.colorTextSecondary };

  const rows: { key: string; count: number; label: string; to: string; tone?: string }[] = [
    {
      key: 'critical',
      count: todo.criticalAlarms,
      label: t('dashboard.todo.critical'),
      to: '/ops/alarms?level=critical&unrecovered=1',
      tone: token.colorError,
    },
    {
      key: 'major',
      count: todo.majorAlarms,
      label: t('dashboard.todo.major'),
      to: '/ops/alarms?level=major&unrecovered=1',
      tone: token.colorWarning,
    },
    {
      key: 'signOff',
      count: todo.awaitingSignOff,
      label: t('dashboard.todo.signOff'),
      to: '/components/signature',
    },
    {
      key: 'slaRisk',
      count: todo.slaAtRiskCount,
      label: t('dashboard.todo.slaRisk'),
      to: '/ops/tickets',
      tone: todo.slaAtRiskCount ? token.colorWarning : undefined,
    },
  ];

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="grid grid-cols-2 gap-2">
        {rows.map((row) => (
          <Link
            key={row.key}
            to={row.to}
            className="group rounded-lg border border-solid px-3 py-2 text-inherit transition-colors"
            style={{ borderColor: token.colorBorderSecondary, background: token.colorFillQuaternary }}
          >
            <div
              className="text-2xl font-semibold tabular-nums leading-tight"
              style={{ color: row.count ? (row.tone ?? token.colorText) : token.colorTextSecondary }}
            >
              {formatNumber(row.count, locale)}
            </div>
            <div
              className="flex items-center justify-between gap-1 text-xs"
              style={{ color: token.colorTextSecondary }}
            >
              <span>{row.label}</span>
              <RightOutlined className="opacity-0 transition-opacity group-hover:opacity-100" />
            </div>
          </Link>
        ))}
      </div>
      <div className="min-h-0 flex-1">
        <Typography.Text type="secondary" className="text-xs">
          {t('dashboard.todo.riskList')}
        </Typography.Text>
        {todo.slaAtRisk.length ? (
          <ul className="m-0 mt-1 list-none p-0">
            {todo.slaAtRisk.map((ticket) => {
              const left = new Date(ticket.deadline).getTime() - nowMs();
              const duration = humanizeDuration(left, t);
              return (
                <li
                  key={ticket.id}
                  className="border-0 border-b border-solid py-1.5 last:border-b-0"
                  style={{ borderColor: token.colorSplit }}
                >
                  <Link
                    to={`/ops/tickets?focus=${encodeURIComponent(ticket.id)}`}
                    className="flex items-center gap-2 text-inherit"
                  >
                    {/* 不用 SemanticTag：它按全站主题挑文字色，放在局部深色区里会取到浅色主题的深色字 */}
                    <span
                      className="shrink-0 rounded border border-solid px-1 text-xs font-medium"
                      style={{ color: priorityColor[ticket.priority], borderColor: priorityColor[ticket.priority] }}
                    >
                      {ticket.priority}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{ticket.title}</span>
                    <span
                      className="shrink-0 text-xs tabular-nums"
                      style={{ color: left < 0 ? token.colorError : token.colorWarning }}
                    >
                      {t(left < 0 ? 'tickets.sla.overdue' : 'tickets.sla.left', { duration })}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="mt-6 text-center" style={{ color: token.colorTextSecondary }}>
            <CheckCircleOutlined className="mr-1" style={{ color: token.colorSuccess }} />
            {t('dashboard.todo.allClear')}
          </div>
        )}
      </div>
    </div>
  );
}
