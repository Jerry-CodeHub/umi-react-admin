import { CATEGORY_COLORS, CHART_SERIES, LEVEL_COLOR, type PresetColor } from '@/constants/semantic';
import type { AlarmLevel } from '@/services/types';
import { useModel } from '@umijs/max';
import { theme } from 'antd';
import { createContext, useContext, useMemo } from 'react';

/** 局部强制主题（如导出 PDF 的报告页始终按浅色纸面渲染）；不提供时跟随应用主题 */
export const ChartThemeOverride = createContext<'light' | 'dark' | undefined>(undefined);

/**
 * 图表主题与语义色：G2 用 classic / classicDark 跟随应用主题，D3 等手绘图表直接取色值。
 * 此前图表写死 #000 / #333 描边与文字，暗色模式下坐标轴、图例、标签看不见。
 */
export const useChartTheme = () => {
  const { initialState } = useModel('@@initialState');
  const { token } = theme.useToken();
  const override = useContext(ChartThemeOverride);
  const dark = override ? override === 'dark' : initialState?.theme === 'realDark';

  return useMemo(() => {
    const color = (name: PresetColor) => (name === 'grey' ? token.colorTextQuaternary : token[name]);
    /** 图表系列色：同名的降饱和色（见 CHART_SERIES），只给图形用，文字和控件仍用 color() */
    const series = (name: PresetColor) => CHART_SERIES[dark ? 'dark' : 'light'][name];
    /**
     * 告警级别在图表里的颜色：提示级数量最多，用主蓝会在堆叠图里压过严重 / 重要，
     * 所以用浅一档的蓝（geekblue 一档），让视线先落在红橙色上。表格 Tag 仍用 LEVEL_COLOR
     */
    const levelColor = (level: AlarmLevel) => series(level === 'info' ? 'geekblue' : LEVEL_COLOR[level]);
    return {
      dark,
      /** @ant-design/plots 的 theme 属性 */
      g2Theme: dark ? 'classicDark' : 'classic',
      token,
      color,
      series,
      levelColor,
      categories: CATEGORY_COLORS.map(series),
      text: token.colorText,
      textSecondary: token.colorTextSecondary,
      border: token.colorBorderSecondary,
      background: token.colorBgContainer,
    };
  }, [dark, token]);
};
