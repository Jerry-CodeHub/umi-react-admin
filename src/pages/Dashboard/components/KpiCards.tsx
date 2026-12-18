import { useChartTheme } from '@/hooks/useChartTheme';
import type { DashboardOverview } from '@/services/types';
import { formatNumber, formatPercent } from '@/utils/format';
import { InfoCircleOutlined } from '@ant-design/icons';
import { Tiny } from '@ant-design/plots';
import { Link, useIntl } from '@umijs/max';
import { Card, Col, Grid, Progress, Row, Skeleton, Tooltip, Typography } from 'antd';
import type { ReactNode } from 'react';
import Delta from './Delta';

type KpiCardProps = {
  title: string;
  hint?: string;
  value: ReactNode;
  footer: ReactNode;
  chart?: ReactNode;
  loading: boolean;
  /** 点击进入对应明细页（E02：从概览直接进入对象，指标与列表数量一致） */
  to?: string;
  /** 手机宽度（< 576px）两列排布：收紧内边距、去掉迷你趋势，数字和说明留给卡片宽度 */
  compact?: boolean;
};

const KpiCard = ({ title, hint, value, footer, chart, loading, to, compact }: KpiCardProps) => (
  <Card
    className={to ? 'h-full transition-shadow hover:shadow-md' : 'h-full'}
    styles={{ body: { padding: compact ? '14px 14px 12px' : '20px 24px 16px' } }}
  >
    <Skeleton active loading={loading} paragraph={{ rows: 2 }}>
      <Link to={to ?? '#'} className="block text-inherit" aria-label={title}>
        <div className="flex items-start justify-between gap-2">
          <div>
            <Typography.Text type="secondary">
              {title}
              {hint && (
                <Tooltip title={hint}>
                  <InfoCircleOutlined className="ml-1" />
                </Tooltip>
              )}
            </Typography.Text>
            <div className="mt-1">{value}</div>
          </div>
          {chart && !compact && <div className="w-28 shrink-0 pt-2">{chart}</div>}
        </div>
        <div className={compact ? 'mt-2 text-xs' : 'mt-3 text-sm'}>{footer}</div>
      </Link>
    </Skeleton>
  </Card>
);

/** 昨日同期低于这个数时，「较昨日」用绝对增量而不是百分比 */
const SMALL_BASE = 20;

/** 四个核心指标：在线设备、今日告警、工单时限达成率、平均响应时长 */
export default function KpiCards({ kpi, loading }: { kpi?: DashboardOverview['kpi']; loading: boolean }) {
  const intl = useIntl();
  const chart = useChartTheme();
  const t = (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values);
  const locale = intl.locale;
  // 手机上四张卡原来一行一张、叠出约 600px 高；改成 2×2（对标 Stripe / Linear 移动端概览）
  const { sm } = Grid.useBreakpoint();
  const compact = sm === false;
  // 百分点：中文界面写「个百分点」，英文写 pp（此前中文界面也显示英文缩写 pp）
  const pp = (diff: number) =>
    t('common.percentPoints', { value: formatNumber(Math.abs(diff) * 100, locale, { maximumFractionDigits: 1 }) });

  const onlineRate = kpi ? kpi.devicesOnline / kpi.devicesTotal : 0;
  const alarmDiff = kpi ? kpi.alarmsToday - kpi.alarmsYesterdaySamePeriod : 0;
  const alarmDiffRatio = kpi && kpi.alarmsYesterdaySamePeriod ? alarmDiff / kpi.alarmsYesterdaySamePeriod : 0;
  const bigNumber = (text: string, suffix?: string) => (
    <span className={`${compact ? 'text-2xl' : 'text-3xl'} font-semibold tabular-nums`}>
      {text}
      {/* opacity-60 把这行压到 4.41:1（白底 16px）：改用说明文字 token（浅色 6.39:1 / 暗色 7.57:1） */}
      {suffix && <span className="ml-1 text-base font-normal text-text-tertiary">{suffix}</span>}
    </span>
  );

  /**
   * 迷你趋势（对标 Stripe / Vercel Overview 的 KPI 卡）：只看形状不看刻度，所以不画坐标轴、不弹提示。
   * 颜色用降饱和的系列色；面积在暗色卡片底上要更不透明一些才看得见
   */
  const spark = (values: number[], color: 'blue' | 'volcano' | 'green', label?: string) => (
    <div title={label} aria-hidden>
      <Tiny.Area
        data={values.map((value, index) => ({ index, value }))}
        xField="index"
        yField="value"
        height={44}
        shapeField="smooth"
        theme={chart.g2Theme}
        style={{
          fill: chart.series(color),
          fillOpacity: chart.dark ? 0.4 : 0.22,
          stroke: chart.series(color),
          lineWidth: 1.5,
        }}
        tooltip={false}
      />
    </div>
  );

  const cards: KpiCardProps[] = [
    {
      title: t('dashboard.kpi.devices'),
      value:
        kpi &&
        bigNumber(
          formatNumber(kpi.devicesOnline, locale),
          t('dashboard.kpi.devicesSuffix', { total: kpi.devicesTotal }),
        ),
      to: '/ops/devices',
      footer: kpi && (
        <div>
          <Progress
            percent={Math.round(onlineRate * 1000) / 10}
            showInfo={false}
            strokeColor={chart.color('green')}
            size="small"
            /* role="progressbar" 没有可见名称（axe aria-progressbar-name）：用卡片标题作为名称 */
            aria-label={t('dashboard.kpi.onlineRate', { rate: formatPercent(onlineRate, locale) })}
          />
          <span style={{ color: chart.textSecondary }}>
            {t('dashboard.kpi.onlineRate', { rate: formatPercent(onlineRate, locale) })}
          </span>
        </div>
      ),
      loading,
    },
    {
      to: '/ops/alarms',
      title: t('dashboard.kpi.alarmsToday'),
      value: kpi && bigNumber(formatNumber(kpi.alarmsToday, locale)),
      chart: kpi && spark(kpi.alarms7d, 'volcano'),
      footer: kpi && (
        <Delta
          value={alarmDiff}
          // 基数小时比率没有意义：昨日 2 条、今日 5 条显示「▲150%」像是出了大事，实际只多了 3 条。
          // 对标 Datadog / Stripe 的做法，小基数（含 0，比率无定义）改示绝对增量，基数够大才用百分比
          text={
            kpi.alarmsYesterdaySamePeriod >= SMALL_BASE
              ? formatPercent(Math.abs(alarmDiffRatio), locale, 0)
              : formatNumber(Math.abs(alarmDiff), locale)
          }
          higherIsBetter={false}
          label={t('dashboard.kpi.vsYesterday')}
        />
      ),
      loading,
    },
    {
      to: '/ops/tickets',
      title: t('dashboard.kpi.sla'),
      hint: t('dashboard.kpi.slaHint'),
      value: kpi && bigNumber(formatPercent(kpi.slaRate, locale)),
      chart: kpi && spark(kpi.slaRate8w, 'green', t('dashboard.kpi.trend8w')),
      footer: kpi && (
        <Delta
          value={kpi.slaRate - kpi.slaRatePrev}
          text={pp(kpi.slaRate - kpi.slaRatePrev)}
          higherIsBetter
          label={t('dashboard.kpi.vsPrevious')}
        />
      ),
      loading,
    },
    {
      to: '/ops/tickets',
      title: t('dashboard.kpi.response'),
      hint: t('dashboard.kpi.responseHint'),
      value: kpi && bigNumber(formatNumber(kpi.avgResponseMinutes, locale), t('dashboard.kpi.minutes')),
      chart: kpi && spark(kpi.avgResponse8w, 'blue', t('dashboard.kpi.trend8w')),
      footer: kpi && (
        <Delta
          value={kpi.avgResponseMinutes - kpi.avgResponseMinutesPrev}
          text={`${Math.abs(kpi.avgResponseMinutes - kpi.avgResponseMinutesPrev)} ${t('dashboard.kpi.minutes')}`}
          higherIsBetter={false}
          label={t('dashboard.kpi.vsPrevious')}
        />
      ),
      loading,
    },
  ];

  return (
    <Row gutter={compact ? [10, 10] : [16, 16]}>
      {cards.map((card) => (
        <Col key={card.title} xs={12} xl={6}>
          <KpiCard {...card} compact={compact} />
        </Col>
      ))}
    </Row>
  );
}
