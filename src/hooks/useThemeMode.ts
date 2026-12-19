import { a11yThemeTokens } from '@/styles/themeTokens';
import { THEME_STORAGE_KEY, type AppInitialState, type ThemeMode } from '@/utils/Auth/initialState';
import { useAntdConfigSetter, useModel } from '@umijs/max';
import { theme as antdTheme } from 'antd';
import { useEffect, useRef } from 'react';

/**
 * 让浏览器画布与原生控件跟随主题（color-scheme）：html/body 本身没有底色，暗色主题下
 * 应用启动后首个页面挂载前、路由分包加载的过渡帧（React 把旧页面 display:none、新页尚未挂载）露出的是浏览器
 * 默认白底，整屏闪白；原生滚动条也一直是浅色。启动时（app.tsx render）与每次切换各同步一次。
 */
export const syncColorScheme = (mode: ThemeMode) => {
  document.documentElement.style.colorScheme = mode === 'realDark' ? 'dark' : 'light';
};

/**
 * 明暗主题切换：ProLayout navTheme 与持久化经 initialState 同步，antd 算法经 useAntdConfigSetter 热切换。
 * 顶栏与登录页共用（登录页未登录时 initialState 为空，同样可以切换）。
 *
 * ⚠️ 顺序不能反：先改 initialState，等它传到 ProLayout 之后再换 antd 算法。
 * ProLayout 按 navTheme 往自己那层 ConfigProvider 叠一个 darkAlgorithm；initialState 经 umi 的
 * plugin-model 在 useEffect 里才分发，比 setAntdConfig 晚一次渲染。若先换 antd 算法，深 → 浅时会有
 * 一次「根节点已是浅色、ProLayout 仍叠着深色」的中间渲染，页面组件把深色 token 写进了浅色要用的
 * CSS 变量 style 标签；下一次渲染浅色 token 命中缓存、不再重新注入，表格行 / 输入框 / 复选框就停在深色，
 * 直到换路由（e2e/phase0-regressions.spec.ts 复现）。先改 navTheme 时，中间那次渲染 ProLayout
 * 不再叠深色、跟随仍是旧算法的根节点，写进去的值与当时的主题一致，不会留下错的缓存。
 */
export const useThemeMode = () => {
  const { initialState, setInitialState } = useModel('@@initialState');
  const setAntdConfig = useAntdConfigSetter();
  const current = initialState?.theme;
  const dark = current === 'realDark';
  // 本实例发起、还在等 initialState 传下来的切换（SemanticTag 等只读 dark 的实例永远为空）
  const pending = useRef<ThemeMode | null>(null);

  useEffect(() => {
    const mode = pending.current;
    if (!mode || current !== mode) return;
    pending.current = null;
    setAntdConfig({
      theme: {
        algorithm: mode === 'realDark' ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
        // 与 app.tsx 启动时的对比度覆盖同源（单一来源见 src/styles/themeTokens.ts）：
        // umi 的 setAntdConfig 是深合并，热切换若不带 token 会停留在启动主题那一套
        token: a11yThemeTokens(mode),
      },
    });
  }, [current, setAntdConfig]);

  const apply = (mode: ThemeMode) => {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // 存储不可用：本次会话内仍然生效
    }
    syncColorScheme(mode);
    pending.current = mode;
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
