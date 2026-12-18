// umi 的 antd 插件对 antd 6 不再自动注入 reset.css（插件源码 `if (!isV6)`），而本项目关闭了
// Tailwind preflight、基础 reset 由 antd 独占（见 tailwind.css），这里手动补回
import 'antd/dist/reset.css';

import AboutModal from '@/components/AboutModal';
import CommandPalette from '@/components/CommandPalette';
import ErrorBoundary from '@/components/ErrorBoundary';
import GroupNav from '@/components/GroupNav';
import GuideTour from '@/components/GuideTour';
import KeyboardShortcuts from '@/components/KeyboardShortcuts';
import { MapPerfMount } from '@/components/MapPerf';
import PageTransition from '@/components/PageTransition';
import PreferencesDrawer from '@/components/PreferencesDrawer';
import { InLayoutContext } from '@/constants/layoutContext';
import { REPO_URL as REPO } from '@/constants/repo';
import { syncMotion } from '@/hooks/usePreferences';
import { syncColorScheme } from '@/hooks/useThemeMode';
import RightContent from '@/layouts/RightContent';
import Forbidden from '@/pages/Exception/403';
import { buildAntdTheme, FIXED_CONTENT_WIDTH, neutralTokens, readPreferences } from '@/styles/appTheme';
import { registerMessage } from '@/utils/antdMessage';
import {
  AntDesignOutlined,
  BookOutlined,
  BugOutlined,
  DotChartOutlined,
  HistoryOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type { RequestConfig, RuntimeAntdConfig, RunTimeLayoutConfig } from '@umijs/max';
import { getIntl, getLocale, history, matchRoutes, Navigate, useLocation, useModel } from '@umijs/max';
import { App as AntdApp } from 'antd';
import { useEffect } from 'react';
import { getInitialState as libGetInitialState, readTheme, type AppInitialState } from './utils/Auth/initialState';
import { loginPath } from './utils/Auth/loginUrl';
import { APP_TITLE, menuKeyOf, pageTitle } from './utils/pageTitle';
import { requestConfig } from './utils/requestConfig';
import { firstAccessibleLeaf, type NavRoute } from './utils/routeNav';

// 更多信息见文档：https://umijs.org/docs/api/runtime-config#getinitialstate
export async function getInitialState(): Promise<AppInitialState | undefined> {
  return await libGetInitialState();
}

export const request: RequestConfig = requestConfig;

/**
 * 屏幕阅读器按 <html lang> 选择发音与断词（WCAG 3.1.1），umi 默认模板不带 lang。
 * 切换语言时 setLocale 默认整页刷新，因此启动时同步一次即可覆盖所有情况。
 */
export function render(oldRender: () => void) {
  document.documentElement.lang = getLocale();
  syncColorScheme(readTheme());
  oldRender();
}

/**
 * 浏览器标签页标题：「页面名 - React Admin」，页面名取菜单同一套文案键（menu.<父级>.<name>）。
 * ProLayout 不改 document.title，登录页又不在布局里，统一在路由切换时设置；
 * 切换语言默认整页刷新，首次触发（isFirst）即按新语言重算。
 */
export function onRouteChange({
  clientRoutes,
  location,
  basename,
}: {
  clientRoutes: Parameters<typeof matchRoutes>[0];
  location: { pathname: string };
  basename?: string;
}) {
  const chain = matchRoutes(clientRoutes, location.pathname, basename) ?? [];
  const key = menuKeyOf(chain.map((match) => match.route as { name?: unknown }));
  const intl = getIntl();
  document.title = pageTitle(key && intl.messages[key] ? intl.formatMessage({ id: key }) : undefined);
}

/** 将 antd App 上下文中的 message 实例注册给全局错误处理（requestConfig）使用 */
const MessageBridge = () => {
  const { message } = AntdApp.useApp();

  useEffect(() => {
    registerMessage(message);
  }, [message]);

  return null;
};

/** 无需登录即可访问的路径 */
const PUBLIC_PATHS = ['/login', '/exception/403', '/exception/404', '/exception/500'];

/**
 * 路由守卫：包在 layout childrenRender 中，服务端/演示会话的 initialState 未建立
 * 时重定向到登录页。不走 config/routes.ts 的 wrappers 属性——该属性在
 * @umijs/max 4.6.53 + layout 插件组合下实测会导致生产构建整站静默不渲染（升级 4.7.19 后未复测，
 * 守卫实现保持不变）。
 */
const AuthGuard: React.FC<{ children?: React.ReactNode }> = ({ children }) => {
  const { initialState } = useModel('@@initialState');
  const location = useLocation();

  if (PUBLIC_PATHS.includes(location.pathname)) {
    return <>{children}</>;
  }
  if (!initialState?.name) {
    // 带上原本要访问的地址，登录后回到这里
    return <Navigate replace to={loginPath(location.pathname + location.search)} />;
  }
  return <>{children}</>;
};

/**
 * 路由 access 不满足时布局渲染它（替代布局自带的 403）：未登录先去登录（带回跳地址），
 * 已登录但权限不够才是真正的 403。此前未登录直接打开受保护页面会看到「无权访问」。
 */
const AccessFallback = () => {
  const { initialState } = useModel('@@initialState');
  const location = useLocation();
  if (!initialState?.name) {
    return <Navigate replace to={loginPath(location.pathname + location.search)} />;
  }
  return <Forbidden />;
};

/** 左上角应用列表：项目相关链接（图标用内置图标，不再热链第三方图片，CSP 随之收紧） */
const appList = () => {
  const t = (id: string) => getIntl().formatMessage({ id });
  return [
    { icon: <BookOutlined />, title: t('app.links.docs'), desc: t('app.links.docs.desc'), url: `${REPO}#readme` },
    {
      icon: <HistoryOutlined />,
      title: t('app.links.changelog'),
      desc: t('app.links.changelog.desc'),
      url: `${REPO}/blob/master/CHANGELOG.md`,
    },
    { icon: <BugOutlined />, title: t('app.links.issues'), desc: t('app.links.issues.desc'), url: `${REPO}/issues` },
    {
      icon: <AntDesignOutlined />,
      title: t('app.links.antd'),
      desc: t('app.links.antd.desc'),
      url: 'https://ant.design',
    },
    {
      icon: <ThunderboltOutlined />,
      title: t('app.links.umi'),
      desc: t('app.links.umi.desc'),
      url: 'https://umijs.org',
    },
    {
      icon: <DotChartOutlined />,
      title: t('app.links.antv'),
      desc: t('app.links.antv.desc'),
      url: 'https://antv.antgroup.com',
    },
  ].map((item) => ({ ...item, target: '_blank' as const }));
};

export const layout: RunTimeLayoutConfig = (initialState) => {
  // 回调参数是 initialState 插件的 model 对象（{ initialState, refresh, ... }）
  const themeMode = initialState?.initialState?.theme;
  const fixedWidth = initialState?.initialState?.prefs?.contentWidth === 'Fixed';
  const neutral = neutralTokens(themeMode === 'realDark' ? 'realDark' : 'light');
  return {
    title: APP_TITLE,
    // 经 PUBLIC_PATH 拼接：GitHub Pages 部署在 /umi-react-admin/ 子路径下
    logo: `${PUBLIC_PATH}logo.svg`,
    // ProLayout v3 移除了 rightContentRender（umi 布局模板仍按 v2 传它，v3 直接忽略），顶栏右侧改走 actionsRender
    rightContentRender: false,
    actionsRender: () => [<RightContent key="right-content" />],
    menuHeaderRender: undefined,
    appList: appList(),
    // 顶栏只承载一级分组，二级由内容区顶部的 GroupNav 承载，内容区回收原侧栏宽度。
    // 桌面端顶栏不再悬停弹出二级下拉（走查 M5）：下拉与 GroupNav 页签内容完全相同，两套入口；
    // 鼠标横扫顶栏时还会误弹。改为点击触发，而点标题已被下方 subMenuItemRender 接管为「进入该组」，
    // 所以一级分组 = 直接进入，二级在页签里切换。手机抽屉是 inline 菜单，仍可展开子项
    layout: 'top',
    menuProps: { triggerSubMenuAction: 'click' },
    // 点分组标题（顶栏一级、下拉里的 Cesium 分组）= 进入该组第一个可见且可访问的子页
    // （firstAccessibleLeaf；分组路径自身的 redirect 是静态的，不看权限，直接 push 会让无权角色落进 403）。不走 postMenuData/onTitleClick——pro-components 3.1.14 的内部构建把
    // BaseMenu 的该属性名混淆成了 n，外部注入不生效；subMenuItemRender 是明文名且经
    // ProLayout→Header→TopNavHeader→BaseMenu 全程 {...props} 透传（实测可达）。
    // 移动端抽屉里点组名应展开子菜单而非跳转，按视口放行（桌面弹层 hover 触发，点标题不弹）
    subMenuItemRender: (item, defaultDom) =>
      item.path ? (
        <span
          onClick={(event) => {
            if (window.matchMedia('(max-width: 768px)').matches) return;
            event.preventDefault();
            event.stopPropagation();
            history.push(firstAccessibleLeaf(item as NavRoute) ?? item.path!);
          }}
        >
          {defaultDom}
        </span>
      ) : (
        defaultDom
      ),
    // 主题与 antd 运行时算法同源（localStorage），避免首帧闪烁
    navTheme: themeMode === 'realDark' ? 'realDark' : 'light',
    fixHeader: true,
    unAccessible: <AccessFallback />,
    // 页脚（构建信息）收进账户菜单「关于」（重构方案第 1 期）：每页底部一行版本号是噪音
    footerRender: false,
    // 布局层 token：ProLayout 默认把内容区底色画成「卡片色 → 布局色」的竖向渐变，顶栏是 60% 透明的浮层色，
    // 和 B 方案的平铺中性灰不一致；改成平铺 Slate 底 + 实色顶栏 + 一条分隔线（Linear / Vercel 做法）
    token: {
      bgLayout: neutral.colorBgLayout,
      // 内容区上下留白 32 → 16：列表页把空间让给数据行（重构方案第 2 期，1440×900 一屏 13 行）
      pageContainer: { paddingBlockPageContainerContent: 16 },
      header: {
        colorBgHeader: neutral.colorBgContainer,
        colorHeaderTitle: neutral.colorTextHeading,
      },
    },
    childrenRender: (children) => (
      <InLayoutContext.Provider value>
        <ErrorBoundary>
          <MessageBridge />
          <AuthGuard>
            <GroupNav />
            {/* 内容宽度偏好：定宽时内容区居中、最宽 1280px（顶栏与组内导航条仍然铺满） */}
            <div style={fixedWidth ? { maxWidth: FIXED_CONTENT_WIDTH, marginInline: 'auto' } : undefined}>
              <PageTransition>{children}</PageTransition>
            </div>
            <GuideTour />
            <CommandPalette />
            <KeyboardShortcuts />
            <PreferencesDrawer />
            <AboutModal />
            <MapPerfMount />
          </AuthGuard>
        </ErrorBoundary>
      </InLayoutContext.Provider>
    ),
    // 更多 ProLayout 属性见：https://procomponents.ant.design/components/layout#prolayout
  };
};

export const antd: RuntimeAntdConfig = (memo) => {
  // 启动主题与 layout 的 navTheme、偏好设置同源（读同一组 localStorage 键）。
  // 视觉规范（中性色、圆角、字体、动效）与对比度覆盖都集中在 src/styles/appTheme.ts 的 buildAntdTheme，
  // 明暗热切换（useThemeMode）与偏好变更（usePreferences）调用同一个函数，避免切换后停在启动那一套。
  // colorTextQuaternary（禁用态文字，白底 1.84:1）属 WCAG 豁免态，保持默认不动。
  // antd 6 默认注入 CSS 变量：--ant-* 变量挂在 antd 组件根的 .css-var-* 作用域（不在 :root），
  // tailwind 侧 token 类经 var() 桥接随算法联动，只在 antd 组件树内生效（见 tailwind.css 的 @theme inline）
  const prefs = readPreferences();
  syncMotion(prefs.motion);
  const built = buildAntdTheme(readTheme(), prefs);
  memo.theme = {
    ...memo.theme,
    ...built,
    token: { ...memo.theme?.token, ...built.token },
    components: { ...memo.theme?.components, ...built.components },
  };
  memo.appConfig = {
    message: {
      maxCount: 3,
    },
  };

  return memo;
};
