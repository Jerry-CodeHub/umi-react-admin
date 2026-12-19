import { useChartTheme } from '@/hooks/useChartTheme';
import { ZoomOutOutlined } from '@ant-design/icons';
import { useIntl } from '@umijs/max';
import { Button } from 'antd';
import * as d3 from 'd3';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { KEY_BANDS, type ModelCoverage } from './bands';

const MARGIN = { top: 64, right: 24, bottom: 44, left: 120 };
/** 最小绘制宽度：再窄对数轴刻度与频段标注会重叠 */
const MIN_WIDTH = 720;
const ROW_HEIGHT = 44;
const FULL: [number, number] = [20, 6000];
/** 框选太窄（不到 5%）当成误触，不放大 */
const MIN_ZOOM_RATIO = 1.05;
const LABEL_LANES = 3;
const LANE_GAP = 16;
/**
 * 顺序色板取 viridis 的 0.35–0.95 段：去掉近黑的深紫端（压在深色底上看不见），
 * 设备越多颜色越亮；色盲友好，转灰度也保持单调。
 */
const ramp = (t: number) => d3.interpolateViridis(0.35 + 0.6 * t);
/** 文字压在色带上：亮色带用深字，暗色带用白字（按 CIELAB 亮度判断） */
const inkOn = (color: string) => (d3.lab(color).l > 62 ? '#111418' : '#ffffff');

/** 以 MHz 为单位的频率标签：≥1000 显示 GHz（窄屏摘要也复用） */
export const formatMHz = (value: number) =>
  value >= 1000 ? `${+(value / 1000).toFixed(2)} GHz` : `${+value.toFixed(1)} MHz`;

const countRamp = (models: ModelCoverage[]) => {
  const counts = models.map((m) => m.total);
  const lo = Math.min(...counts);
  const hi = Math.max(...counts);
  return (count: number) => ramp(hi === lo ? 1 : (count - lo) / (hi - lo));
};

/** 设备数图例（顺序色板的渐变条），放在图表标题右侧 */
export function CountLegend({ models }: { models: ModelCoverage[] }) {
  const intl = useIntl();
  const chart = useChartTheme();
  if (models.length === 0) return null;
  const counts = models.map((m) => m.total);
  const stops = [0, 0.25, 0.5, 0.75, 1].map((t) => `${ramp(t)} ${t * 100}%`);
  return (
    <div className="flex items-center gap-2 text-xs" style={{ color: chart.textSecondary }}>
      <span>{intl.formatMessage({ id: 'spectrum.legend.count' })}</span>
      <span className="tabular-nums">{Math.min(...counts)}</span>
      <span
        aria-hidden
        className="inline-block h-2 w-24 rounded-sm"
        style={{ background: `linear-gradient(90deg, ${stops.join(', ')})` }}
      />
      <span className="tabular-nums">{Math.max(...counts)}</span>
    </div>
  );
}

/**
 * D3 绘制的频谱覆盖图：对数频率轴 + 每个型号一条覆盖带（颜色按设备数走顺序色板）+ 重点频段竖向标注。
 * 频段标签按横向占位分到三条泳道互不重叠；在图上拖出一段频率即放大到该段，双击或「还原」回全频段。
 */
export default function CoverageChart({ models }: { models: ModelCoverage[] }) {
  const intl = useIntl();
  const chart = useChartTheme();
  const clipId = `spectrum-clip-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(0);
  const [domain, setDomain] = useState<[number, number]>(FULL);
  const zoomed = domain[0] !== FULL[0] || domain[1] !== FULL[1];
  const fillFor = useMemo(() => countRamp(models), [models]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return undefined;
    // 低于 MIN_WIDTH 时按最小宽度绘制、容器横向滚动：对数轴刻度与频段标注在手机宽度下会互相重叠
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(MIN_WIDTH, Math.floor(entry.contentRect.width))),
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!svgRef.current || width === 0) return;
    const plotBottom = MARGIN.top + models.length * ROW_HEIGHT;
    const height = plotBottom + MARGIN.bottom;
    const svg = d3.select(svgRef.current).attr('width', width).attr('height', height);
    svg.selectAll('*').remove();

    const x = d3
      .scaleLog()
      .domain(domain)
      .range([MARGIN.left, width - MARGIN.right]);
    const y = d3
      .scaleBand<string>()
      .domain(models.map((m) => m.model))
      .range([MARGIN.top, plotBottom])
      .padding(0.3);
    const clamp = (px: number) => Math.max(MARGIN.left, Math.min(width - MARGIN.right, px));

    svg
      .append('clipPath')
      .attr('id', clipId)
      .append('rect')
      .attr('x', MARGIN.left)
      .attr('y', 0)
      .attr('width', width - MARGIN.left - MARGIN.right)
      .attr('height', height);

    // 重点频段：统一中性色的竖向色带（颜色只留给「设备数」一个量）
    const bandLayer = svg.append('g').attr('clip-path', `url(#${clipId})`);
    const visible = KEY_BANDS.filter((band) => band.range[1] > domain[0] && band.range[0] < domain[1]);
    visible.forEach((band) => {
      const x0 = x(band.range[0]);
      const x1 = x(band.range[1]);
      bandLayer
        .append('rect')
        .attr('x', x0)
        .attr('width', Math.max(2, x1 - x0))
        .attr('y', MARGIN.top - 4)
        .attr('height', plotBottom - MARGIN.top + 4)
        .attr('fill', chart.text)
        .attr('fill-opacity', 0.07)
        .attr('stroke', chart.text)
        .attr('stroke-opacity', 0.28)
        .attr('stroke-dasharray', '3 3')
        .append('title')
        .text(`${intl.formatMessage({ id: `spectrum.band.${band.key}` })}: ${band.range[0]}–${band.range[1]} MHz`);
    });

    // 频段标签避让：按中心排序，逐个放进第一条横向不重叠的泳道；都放不下就放最空的一条
    const labels = svg.append('g');
    const laneEnds = Array.from({ length: LABEL_LANES }, () => -Infinity);
    [...visible]
      .sort((a, b) => x(a.range[0]) + x(a.range[1]) - (x(b.range[0]) + x(b.range[1])))
      .forEach((band) => {
        const center = clamp((x(band.range[0]) + x(band.range[1])) / 2);
        const text = labels
          .append('text')
          .attr('font-size', 11)
          .attr('fill', chart.textSecondary)
          .attr('text-anchor', 'middle')
          .text(intl.formatMessage({ id: `spectrum.band.${band.key}` }));
        const node = text.node() as SVGTextElement;
        const w = (typeof node.getComputedTextLength === 'function' && node.getComputedTextLength()) || 64;
        const left = center - w / 2;
        let lane = laneEnds.findIndex((end) => left > end + 6);
        if (lane === -1) lane = laneEnds.indexOf(Math.min(...laneEnds));
        laneEnds[lane] = left + w;
        const labelY = MARGIN.top - 12 - lane * LANE_GAP;
        text.attr('x', center).attr('y', labelY);
        // 引线：标签抬到上层泳道时连回色带顶边，读者知道它指哪一段
        if (lane > 0) {
          labels
            .append('line')
            .attr('x1', center)
            .attr('x2', center)
            .attr('y1', labelY + 3)
            .attr('y2', MARGIN.top - 4)
            .attr('stroke', chart.textSecondary)
            .attr('stroke-opacity', 0.45);
        }
      });

    // 型号覆盖带：颜色按设备数（顺序色板），带内文字按底色挑深 / 浅
    const rows = svg.append('g');
    const bars = rows.append('g').attr('clip-path', `url(#${clipId})`);
    models.forEach((model) => {
      const top = y(model.model)!;
      const fill = fillFor(model.total);
      const x0 = x(model.band[0]);
      const x1 = x(model.band[1]);
      bars
        .append('rect')
        .attr('x', x0)
        .attr('width', Math.max(0, x1 - x0))
        .attr('y', top)
        .attr('height', y.bandwidth())
        .attr('rx', 4)
        .attr('fill', fill);
      rows
        .append('text')
        .attr('x', MARGIN.left - 12)
        .attr('y', top + y.bandwidth() / 2)
        .attr('dy', '0.35em')
        .attr('text-anchor', 'end')
        .attr('font-size', 12)
        .attr('fill', chart.text)
        .text(model.model);
      const visibleLeft = clamp(x0);
      if (clamp(x1) - visibleLeft > 40) {
        bars
          .append('text')
          .attr('x', visibleLeft + 8)
          .attr('y', top + y.bandwidth() / 2)
          .attr('dy', '0.35em')
          .attr('font-size', 11)
          .attr('fill', inkOn(fill))
          .text(
            `${formatMHz(model.band[0])} – ${formatMHz(model.band[1])} · ${intl.formatMessage(
              { id: 'spectrum.devices' },
              { count: model.total },
            )}`,
          );
      }
    });

    // 框选放大：在绘图区拖出一段频率；双击还原
    const brush = d3.brushX().extent([
      [MARGIN.left, MARGIN.top - 4],
      [width - MARGIN.right, plotBottom],
    ]);
    const brushLayer = svg.append('g').attr('class', 'spectrum-brush');
    brush.on('end', (event: d3.D3BrushEvent<unknown>) => {
      const selection = event.selection as [number, number] | null;
      if (!selection) return;
      const next: [number, number] = [x.invert(selection[0]), x.invert(selection[1])];
      if (next[1] / next[0] >= MIN_ZOOM_RATIO) setDomain(next);
      else brushLayer.call(brush.move, null);
    });
    brushLayer.call(brush);
    brushLayer.select('.selection').attr('fill', chart.text).attr('fill-opacity', 0.12).attr('stroke', chart.text);
    brushLayer.select('.overlay').attr('cursor', 'crosshair');
    svg.on('dblclick', () => setDomain(FULL));

    // 对数坐标轴：全频段用整齐刻度；放大后刻度太少时交给 d3 自动取
    const preset = [20, 50, 100, 200, 500, 1000, 2000, 5000].filter((v) => v >= domain[0] && v <= domain[1]);
    const axis = d3
      .axisBottom(x)
      .tickValues(preset.length >= 3 ? preset : x.ticks(6))
      .tickFormat((value) => formatMHz(Number(value)));
    const axisGroup = svg
      .append('g')
      .attr('transform', `translate(0, ${plotBottom + 6})`)
      .call(axis);
    axisGroup.selectAll('text').attr('fill', chart.textSecondary);
    axisGroup.selectAll('line,path').attr('stroke', chart.border);
    svg
      .append('text')
      .attr('x', width - MARGIN.right)
      .attr('y', height - 6)
      .attr('text-anchor', 'end')
      .attr('font-size', 11)
      .attr('fill', chart.textSecondary)
      .text(intl.formatMessage({ id: 'spectrum.axis' }));
  }, [width, models, chart, intl, domain, fillFor, clipId]);

  return (
    <div>
      <div
        className="mb-1 flex min-h-6 items-center justify-between gap-3 text-xs"
        style={{ color: chart.textSecondary }}
      >
        <span>
          {zoomed
            ? intl.formatMessage({ id: 'spectrum.zoomed' }, { from: formatMHz(domain[0]), to: formatMHz(domain[1]) })
            : intl.formatMessage({ id: 'spectrum.brushHint' })}
        </span>
        {zoomed && (
          <Button size="small" icon={<ZoomOutOutlined />} onClick={() => setDomain(FULL)}>
            {intl.formatMessage({ id: 'spectrum.resetZoom' })}
          </Button>
        )}
      </div>
      <div ref={containerRef} className="w-full overflow-x-auto">
        <svg ref={svgRef} role="img" aria-label={intl.formatMessage({ id: 'spectrum.coverage' })} />
      </div>
    </div>
  );
}
