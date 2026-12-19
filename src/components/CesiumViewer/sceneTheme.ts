import { usePreferences } from '@/hooks/usePreferences';
import { buildAntdTheme } from '@/styles/appTheme';
import { useMemo } from 'react';

/**
 * 地图上深色叠加层（时间轴等）用的 antd 主题。只叠 darkAlgorithm 不够：全站浅色主题给按钮、分段控件
 * 写了组件级 token（轨道底色、文字色），嵌套的 ConfigProvider 会继承下来，结果倍速选中项黑底黑字、播放键看不见。
 * 这里与全站暗色主题用同一份 buildAntdTheme('realDark')，组件 token 一并换成暗色。
 */
export const useSceneTheme = () => {
  const { prefs } = usePreferences();
  return useMemo(() => {
    const dark = buildAntdTheme('realDark', prefs);
    return {
      ...dark,
      token: { ...dark.token, colorBgElevated: '#101b2b', colorBgContainer: '#0d1726' },
      components: {
        ...dark.components,
        // 玻璃条上的倍速分段：轨道半透明、选中项提亮一档，当前倍速一眼看得出
        Segmented: { ...dark.components?.Segmented, trackBg: 'rgba(255,255,255,0.06)', itemSelectedBg: '#2b4466' },
      },
    };
  }, [prefs]);
};
