import type { ThemeMode } from '@/utils/Auth/initialState';
import type { MappingAlgorithm, ThemeConfig } from 'antd';
import { theme as antdTheme } from 'antd';
import { a11yThemeTokens } from './themeTokens';

/**
 * 全站视觉规范（重构方案第 1 期，B 方向：Linear / Vercel 式中性简洁）的单一来源。
 * 启动配置（src/app.tsx 的 antd runtime）、明暗热切换（useThemeMode）与偏好设置（usePreferences）
 * 都只调用 buildAntdTheme，三条路径得到的主题逐项一致。
 *
 * ⚠️ umi 的 setAntdConfig 是 lodash merge 深合并：
 * - 按主题变化的 token 两套键集合必须一致（themeTokens.test.ts / appTheme.test.ts 钉住）；
 * - 数组按下标合并：algorithm 固定写成两项 [明暗算法, 密度算法]，长度从不变化，
 *   否则「紧凑 → 标准」时旧数组多出来的 compactAlgorithm 会被留下。
 */

/** 用户偏好（偏好设置面板），存 localStorage，启动时与 initialState 同源读取 */
export type Preferences = {
  /** 标准（控件 32px）/ 紧凑（antd compactAlgorithm，控件 28px） */
  density: 'default' | 'compact';
  /** 铺满 / 定宽 1280px */
  contentWidth: 'Fluid' | 'Fixed';
  /** 关闭后 antd 组件不做过渡动画 */
  motion: boolean;
};

export const PREFS_STORAGE_KEY = 'umi_prefs';

/** 定宽模式下内容区的最大宽度 */
export const FIXED_CONTENT_WIDTH = 1280;

const prefersReducedMotion = () => {
  try {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

export const defaultPreferences = (): Preferences => ({
  density: 'default',
  contentWidth: 'Fluid',
  // 默认尊重系统的「减少动态效果」
  motion: !prefersReducedMotion(),
});

export const readPreferences = (): Preferences => {
  const fallback = defaultPreferences();
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(PREFS_STORAGE_KEY) : null;
    if (!raw) return fallback;
    const saved = JSON.parse(raw) as Partial<Preferences>;
    return {
      density: saved.density === 'compact' ? 'compact' : 'default',
      contentWidth: saved.contentWidth === 'Fixed' ? 'Fixed' : 'Fluid',
      motion: typeof saved.motion === 'boolean' ? saved.motion : fallback.motion,
    };
  } catch {
    return fallback;
  }
};

export const writePreferences = (prefs: Preferences) => {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // 存储不可用：本次会话内仍然生效
  }
};

/**
 * 中性色：Radix Slate 12 阶映射到 antd（带一点冷调的灰，取代 antd 的纯灰）。
 * 浅色 step2 作页面底、白作卡片、step4/6 作分隔线与边框、step12 正文、step11 次要文字；
 * 深色把近纯黑（#000 / #141414）换成 Slate dark step1/2/3，长时间看更柔和。
 * 对比度（WCAG 相对亮度实测）：
 *   浅色 正文 #1c2024 白底 16.4:1；次要 #60646c 白底 5.94:1、#f9f9fb 5.65:1、选中蓝底 #e6f4ff 5.30:1
 *   深色 正文 #edeef0 在 #18191b 15.2:1；次要 #b0b4ba 8.45:1；themeTokens 里的说明文字 #a6a6a6 7.23:1、
 *        占位符 #8f8f8f 5.44:1（浮层 #212225 上 4.92:1）、链接 #5c99dc 5.90:1
 */
export const neutralTokens = (mode: ThemeMode) =>
  mode === 'realDark'
    ? {
        colorBgLayout: '#111113',
        colorBgContainer: '#18191b',
        colorBgElevated: '#212225',
        colorBorder: '#363a3f',
        colorBorderSecondary: '#272a2d',
        colorSplit: '#272a2d',
        colorText: '#edeef0',
        colorTextSecondary: '#b0b4ba',
        colorTextHeading: '#edeef0',
      }
    : {
        colorBgLayout: '#f9f9fb',
        colorBgContainer: '#ffffff',
        colorBgElevated: '#ffffff',
        colorBorder: '#d9d9e0',
        colorBorderSecondary: '#e8e8ec',
        colorSplit: '#e8e8ec',
        colorText: '#1c2024',
        colorTextSecondary: '#60646c',
        colorTextHeading: '#1c2024',
      };

/**
 * 与明暗无关的形状、字体、动效 token。
 * - 圆角：控件 6、卡片和菜单 10、弹层 12（Vercel Geist 6/12/16 收紧一档）；
 * - 字体：Inter 在前（装了就用，不额外下载字体文件），否则回落到系统字体；中文走苹方 / 微软雅黑；
 * - 动效：进入 150ms、退出 100ms。
 */
export const shapeTokens = {
  borderRadius: 6,
  borderRadiusSM: 4,
  borderRadiusLG: 10,
  fontFamily:
    "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Helvetica Neue', Arial, sans-serif",
  motionDurationFast: '0.1s',
  motionDurationMid: '0.15s',
} as const;

/** 「标准」密度的占位算法：不改任何值，只是让 algorithm 数组始终保持两项（见文件头） */
const standardDensity: MappingAlgorithm = (seed, map) => map ?? antdTheme.defaultAlgorithm(seed);

/** 组装完整的 antd 主题（启动、明暗切换、偏好变更三条路径共用） */
export const buildAntdTheme = (mode: ThemeMode, prefs: Preferences): ThemeConfig => ({
  algorithm: [
    mode === 'realDark' ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
    prefs.density === 'compact' ? antdTheme.compactAlgorithm : standardDensity,
  ],
  token: {
    ...shapeTokens,
    ...neutralTokens(mode),
    ...a11yThemeTokens(mode),
    motion: prefs.motion,
  },
  components: {
    // 暗色主题下 ProLayout 用 dark 菜单，选中项默认整块主色填充，比浅色主题（浅灰底）重得多、抢视线；
    // 改成与浅色一致的「浅底 + 高亮文字」（这两个 token 只作用于 dark 菜单，浅色主题不受影响）
    Menu: {
      darkItemSelectedBg: 'rgba(255, 255, 255, 0.1)',
      darkItemSelectedColor: '#fff',
    },
    // 弹层圆角 12（卡片、菜单用 borderRadiusLG 10）
    Modal: { borderRadiusLG: 12 },
    // 表格正文 13px（页面正文 14px）：数据密集的列表一行放得下更多字，和 Linear / Stripe 的表格一致。
    // 行高：标准（middle）约 39px、紧凑（small）约 31px（单元格里的 Tag 22px 高、垂直居中，见 tailwind.css）（antd 默认 47 / 39）。Linear 列表行 36px、GitHub 40px，
    // 1440×900 下标准一屏 13 行、紧凑 17 行（重构方案第 2 期的目标；此前 8 行）
    Table: {
      cellFontSize: 13,
      cellFontSizeMD: 13,
      cellFontSizeSM: 13,
      cellPaddingBlockMD: 8,
      cellPaddingBlockSM: 4,
    },
  },
});
