import { buildAntdTheme, readPreferences, writePreferences, type Preferences } from '@/styles/appTheme';
import { readTheme, type AppInitialState } from '@/utils/Auth/initialState';
import { useAntdConfigSetter, useModel } from '@umijs/max';

/** 把「动效」偏好同步到根元素：tailwind.css 用 html[data-motion='off'] 关掉自定义的 CSS 动画 */
export const syncMotion = (motion: boolean) => {
  if (typeof document === 'undefined') return;
  if (motion) delete document.documentElement.dataset.motion;
  else document.documentElement.dataset.motion = 'off';
};

/**
 * 偏好设置（密度 / 内容宽度 / 动效）：localStorage + initialState 双写。
 * - initialState.prefs 让布局（内容宽度包裹层、GroupNav）随之重渲染；
 * - 密度与动效属于 antd 主题，直接用 buildAntdTheme 重算一遍整套主题下发（与启动、明暗切换同源），
 *   不涉及 ProLayout 的 navTheme，所以没有 useThemeMode 那样的先后顺序问题。
 */
export const usePreferences = () => {
  const { initialState, setInitialState } = useModel('@@initialState');
  const setAntdConfig = useAntdConfigSetter();
  const prefs: Preferences = initialState?.prefs ?? readPreferences();

  const update = (patch: Partial<Preferences>) => {
    const next = { ...prefs, ...patch };
    writePreferences(next);
    syncMotion(next.motion);
    setAntdConfig({ theme: buildAntdTheme(initialState?.theme ?? readTheme(), next) });
    setInitialState((prev: AppInitialState | undefined) => (prev ? { ...prev, prefs: next } : prev));
  };

  return { prefs, update };
};
