import { ChartThemeOverride } from '@/hooks/useChartTheme';
import { usePreferences } from '@/hooks/usePreferences';
import { buildAntdTheme } from '@/styles/appTheme';
import { useModel } from '@umijs/max';
import { ConfigProvider } from 'antd';
import type { ReactNode } from 'react';
import { useMemo } from 'react';

/**
 * 盯盘区域（工作台顶部 KPI / 告警趋势 / 待我处理、频谱覆盖）。
 *
 * 早先这里固定用深色（重构方案 C），但浅色主题下整块黑底与周围页面割裂、看起来像主题没切过去，
 * 所以现在跟随全站主题：浅色时只是一个普通分组容器，暗色时与以前一样嵌同一份暗色 antd 主题并让图表切暗色。
 */
export default function ConsoleZone({ children, className }: { children: ReactNode; className?: string }) {
  const { initialState } = useModel('@@initialState');
  const dark = initialState?.theme === 'realDark';
  const { prefs } = usePreferences();
  const darkTheme = useMemo(() => buildAntdTheme('realDark', prefs), [prefs]);
  if (!dark) {
    return (
      <section data-theme-zone="light" className={className}>
        {children}
      </section>
    );
  }
  return (
    <ConfigProvider theme={darkTheme}>
      <ChartThemeOverride.Provider value="dark">
        <section data-theme-zone="dark" className={className} style={{ colorScheme: 'dark' }}>
          {children}
        </section>
      </ChartThemeOverride.Provider>
    </ConfigProvider>
  );
}
