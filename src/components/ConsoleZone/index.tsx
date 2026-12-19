import { ChartThemeOverride } from '@/hooks/useChartTheme';
import { usePreferences } from '@/hooks/usePreferences';
import { buildAntdTheme } from '@/styles/appTheme';
import { ConfigProvider } from 'antd';
import type { ReactNode } from 'react';
import { useMemo } from 'react';

/**
 * 局部深色控制台（重构方案「C 方案」：工作台、地图、频谱这类盯盘页面的核心区域固定用深色，
 * 对标 Grafana / Datadog 的看板，Vercel Observability 的深色图表区）。
 *
 * 做法是嵌一层 ConfigProvider，用与全站暗色主题同一份 buildAntdTheme('realDark', 偏好)，
 * 所以字号、圆角、密度、对比度修正都和真正的暗色主题一致；图表经 ChartThemeOverride 同步切到暗色。
 * 全站本来就是暗色时这层不改变任何东西，只是外框和页面底色连成一片。
 *
 * 注意：按全站主题挑色的组件（如 SemanticTag 读 initialState.theme）放进来会取错文字色，
 * 这里面要用 token 取色。
 */
export default function ConsoleZone({ children, className }: { children: ReactNode; className?: string }) {
  const { prefs } = usePreferences();
  const darkTheme = useMemo(() => buildAntdTheme('realDark', prefs), [prefs]);
  return (
    <ConfigProvider theme={darkTheme}>
      <ChartThemeOverride.Provider value="dark">
        <section
          data-theme-zone="dark"
          className={`rounded-xl p-3 sm:p-4 ${className ?? ''}`}
          // 与暗色主题的页面底色同值，卡片（colorBgContainer）在上面浮起一层
          style={{ background: darkTheme.token?.colorBgLayout as string, colorScheme: 'dark' }}
        >
          {children}
        </section>
      </ChartThemeOverride.Provider>
    </ConfigProvider>
  );
}
