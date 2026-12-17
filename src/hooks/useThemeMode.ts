import { a11yThemeTokens, themeCssVarKey } from '@/styles/themeTokens';
import { THEME_STORAGE_KEY, type AppInitialState, type ThemeMode } from '@/utils/Auth/initialState';
import { useAntdConfigSetter, useModel } from '@umijs/max';
import { theme as antdTheme } from 'antd';

/**
 * 让浏览器画布与原生控件跟随主题（color-scheme）：html/body 本身没有底色，暗色主题下
 * 应用启动后首个页面挂载前、路由分包加载的过渡帧（React 把旧页面 display:none、新页尚未挂载）露出的是浏览器
 * 默认白底，整屏闪白；原生滚动条也一直是浅色。启动时（app.tsx render）与每次切换各同步一次。
 */
export const syncColorScheme = (mode: ThemeMode) => {
  document.documentElement.style.colorScheme = mode === 'realDark' ? 'dark' : 'light';
};

/**
 * 明暗主题切换：antd 算法经 useAntdConfigSetter 热切换，ProLayout navTheme 与持久化经 initialState 同步。
 * 顶栏与登录页共用（登录页未登录时 initialState 为空，同样可以切换）。
 */
export const useThemeMode = () => {
  const { initialState, setInitialState } = useModel('@@initialState');
  const setAntdConfig = useAntdConfigSetter();
  const dark = initialState?.theme === 'realDark';

  const apply = (mode: ThemeMode) => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // 存储不可用：本次会话内仍然生效
    }
    syncColorScheme(mode);
    setAntdConfig({
      theme: {
        algorithm: mode === 'realDark' ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
        // 与 app.tsx 启动时的对比度覆盖同源（单一来源见 src/styles/themeTokens.ts）：
        // umi 的 setAntdConfig 是深合并，热切换若不带 token 会停留在启动主题那一套
        token: a11yThemeTokens(mode),
        // 明暗各用自己的 CSS 变量作用域：共用一个时切回浅色会残留深色变量（见 themeCssVarKey）
        cssVar: { key: themeCssVarKey(mode) },
      },
    });
    setInitialState((prev: AppInitialState | undefined) => ({
      name: '',
      email: '',
      nickName: '',
      role: undefined,
      roleKey: undefined,
      permissions: new Set<string>(),
      ...prev,
      theme: mode,
    }));
  };

  return { dark, toggle: () => apply(dark ? 'light' : 'realDark') };
};
