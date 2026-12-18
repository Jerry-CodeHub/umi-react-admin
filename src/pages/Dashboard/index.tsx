import ChartCard from '@/components/ChartCard';
import ConsoleZone from '@/components/ConsoleZone';
import DemoPage from '@/components/DemoPage';
import { useApi } from '@/hooks/useApi';
import { getDashboardOverview } from '@/services/ops';
import { formatDateTime } from '@/utils/format';
import { QuestionCircleOutlined, ReloadOutlined } from '@ant-design/icons';
import { useIntl } from '@umijs/max';
import { Button, Col, Row, Segmented, Tooltip, Typography } from 'antd';
import { useEffect, useState } from 'react';
import Activities from './components/Activities';
import AlarmTrend from './components/AlarmTrend';
import AlarmTypes from './components/AlarmTypes';
import DeviceDistribution from './components/DeviceDistribution';
import DeviceHealth from './components/DeviceHealth';
import Disposition from './components/Disposition';
import KpiCards from './components/KpiCards';
import RegionOnline from './components/RegionOnline';
import TodoPanel from './components/TodoPanel';

/** 每分钟自动刷新一次：今日告警、看板状态都随时间推进 */
const REFRESH_MS = 60_000;

export default function Dashboard() {
  const intl = useIntl();
  const t = (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values);
  const { data, loading, error, reload } = useApi(getDashboardOverview);
  const [days, setDays] = useState(30);
  // 首次加载用骨架；之后的定时刷新保留旧数据，不闪烁
  const initialLoading = loading && !data;

  useEffect(() => {
    const timer = setInterval(reload, REFRESH_MS);
    return () => clearInterval(timer);
  }, [reload]);

  const card = (title: string, height: number, render: () => React.ReactNode, extra?: React.ReactNode) => (
    <ChartCard
      title={title}
      extra={extra}
      height={height}
      loading={initialLoading}
      error={!data && error}
      onRetry={reload}
    >
      {data && render()}
    </ChartCard>
  );

  return (
    <DemoPage
      descriptionId="page.dashboard.desc"
      source="src/pages/Dashboard/index.tsx"
      extra={
        data && (
          <Tooltip title={t('common.refresh')}>
            <Button icon={<ReloadOutlined spin={loading} />} onClick={reload}>
              <Typography.Text type="secondary" className="hidden md:inline">
                {t('dashboard.updatedAt', { time: formatDateTime(data.generatedAt, 'HH:mm:ss') })}
              </Typography.Text>
            </Button>
          </Tooltip>
        )
      }
    >
      <div className="flex flex-col gap-4">
        {/*
          顶部是固定深色的「控制台」：KPI、告警趋势、待我处理——值班时盯着看的部分（重构方案 C）。
          下面的分析类图表跟随全站主题
        */}
        <ConsoleZone>
          <div className="flex flex-col gap-4">
            <KpiCards kpi={data?.kpi} loading={initialLoading} />
            <Row gutter={[16, 16]}>
              <Col xs={24} xl={16}>
                {card(
                  t('dashboard.trend.title'),
                  300,
                  () => (
                    <AlarmTrend data={data!.alarmTrend} days={days} height={300} />
                  ),
                  <Segmented
                    size="small"
                    value={days}
                    onChange={(value) => setDays(value as number)}
                    options={[30, 90].map((value) => ({ value, label: t('dashboard.trend.days', { days: value }) }))}
                  />,
                )}
              </Col>
              <Col xs={24} xl={8}>
                {card(t('dashboard.todo.title'), 300, () => (
                  <TodoPanel todo={data!.todo} />
                ))}
              </Col>
            </Row>
          </div>
        </ConsoleZone>
        <Row gutter={[16, 16]}>
          <Col xs={24} md={12} xl={8}>
            {card(t('dashboard.types.title'), 300, () => (
              <AlarmTypes data={data!.alarmTypes} height={300} />
            ))}
          </Col>
          <Col xs={24} md={12} xl={8}>
            {card(t('dashboard.regions.title'), 300, () => (
              <RegionOnline data={data!.regionOnline} height={300} />
            ))}
          </Col>
          <Col xs={24} xl={8}>
            <ChartCard
              title={t('dashboard.activity.title')}
              height={300}
              loading={initialLoading}
              error={!data && error}
              onRetry={reload}
            >
              {data && (
                <div className="h-full overflow-y-auto pr-1">
                  <Activities data={data.activities} />
                </div>
              )}
            </ChartCard>
          </Col>
          <Col xs={24} xl={16}>
            {card(t('dashboard.disposition.title'), 320, () => (
              <Disposition data={data!.disposition} height={320} />
            ))}
          </Col>
          <Col xs={24} xl={8}>
            {card(t('dashboard.distribution.title'), 320, () => (
              <DeviceDistribution data={data!.regionTree} height={320} />
            ))}
          </Col>
          <Col xs={24}>
            {card(
              t('dashboard.health.title'),
              320,
              () => (
                <DeviceHealth data={data!.deviceHealth} height={320} />
              ),
              <Tooltip title={t('dashboard.health.hint')}>
                <QuestionCircleOutlined className="cursor-help opacity-60" aria-label={t('dashboard.health.hint')} />
              </Tooltip>,
            )}
          </Col>
        </Row>
      </div>
    </DemoPage>
  );
}
