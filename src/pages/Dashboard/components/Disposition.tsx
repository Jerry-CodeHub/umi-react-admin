import { useChartTheme } from '@/hooks/useChartTheme';
import type { DashboardOverview } from '@/services/types';
import { Sankey } from '@ant-design/plots';
import { useIntl } from '@umijs/max';

/** 节点 key（level:critical / disposition:ticketed / result:inSla）→ 显示名 */
const NODE_MESSAGE: Record<string, string> = {
  level: 'alarmLevel',
  disposition: 'alarmStatus',
  result: 'ticketResult',
};

/** 近 30 天告警处置流向：级别 → 处置方式 → 工单结果 */
export default function Disposition({ data, height }: { data: DashboardOverview['disposition']; height: number }) {
  const intl = useIntl();
  const chart = useChartTheme();
  const name = (key: string) => {
    const [kind, value] = key.split(':');
    return intl.formatMessage({ id: `${NODE_MESSAGE[kind]}.${value}` });
  };
  // 节点颜色：级别沿用语义色，其余节点按处置结果着色
  const nodeColor: Record<string, string> = {
    'level:critical': chart.levelColor('critical'),
    'level:major': chart.levelColor('major'),
    'level:minor': chart.levelColor('minor'),
    'level:info': chart.levelColor('info'),
    'disposition:recovered': chart.series('green'),
    'disposition:ticketed': chart.series('purple'),
    'disposition:falsePositive': chart.series('grey'),
    'disposition:pending': chart.series('volcano'),
    'result:inSla': chart.series('green'),
    'result:overdue': chart.series('red'),
    'result:inProgress': chart.series('blue'),
  };
  const colorByName = new Map(Object.entries(nodeColor).map(([key, color]) => [name(key), color]));
  const links = data.map((link) => ({ source: name(link.source), target: name(link.target), value: link.value }));

  return (
    <Sankey
      data={links}
      height={height}
      theme={chart.g2Theme}
      scale={{ color: { domain: [...colorByName.keys()], range: [...colorByName.values()] } }}
      // left 对齐按层级排三列（级别 → 处置 → 工单结果）：justify 会把已恢复 / 误报 / 待处置这些终点节点
      // 推到最右列，与工单结果混排，小节点的标签（待处置、超时完成、处理中）叠在一起；节点间距同时加大
      layout={{ nodeAlign: 'left', nodePadding: 0.06, nodeWidth: 0.012 }}
      // 连线沿用起点节点的颜色，一眼看出每个级别的告警流向哪里
      linkColorField={(link: { source: { key: string } }) => link.source.key}
      style={{
        labelSpacing: 6,
        labelFontSize: 12,
        labelFill: chart.text,
        linkFillOpacity: 0.35,
        nodeLineWidth: 0,
      }}
    />
  );
}
