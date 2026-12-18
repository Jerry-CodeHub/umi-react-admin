import { readPreferences } from '@/styles/appTheme';
import { Grid } from 'antd';
import { useState } from 'react';

/**
 * 列表页表格的响应式取舍：
 * - 宽度按列宽之和（max-content）：容器放得下就不出现横向滚动，放不下才滚动；
 *   此前写死 scroll.x = 1300，1440 宽屏上也要横向滚动，靠后的列被固定操作列盖住
 * - 固定列只在 md 及以上生效：手机宽度下「勾选列 + 固定操作列」会占满视口，中间的数据列被挤得看不见
 * - 操作列很窄时（手机上收成「···」或单个下拉）可以不看 md 直接固定右侧：自己判断时用返回的 md
 * - 分页统一每页 20 条：此前用户 / 设备 10 条、告警 / 日志 20 条，同类列表翻页节奏不一致
 * - 表头吸顶（对标 Linear / GitHub 的长列表）：20 行往下翻到一半就看不到列名，「这一列是持续时长还是发生时间」
 *   要滚回顶部确认。吸在 56px 顶栏 + 40px 组内导航条之下（两者都是 sticky，见 GroupNav）
 */
/** 顶栏 56 + GroupNav 40 */
const STICKY_OFFSET = 96;

type Density = 'large' | 'middle' | 'small';
const DENSITIES: Density[] = ['large', 'middle', 'small'];
const densityKey = (persistKey: string) => `umi-react-admin:density:${persistKey}`;

/** 读回上次选的表格密度；存储不可用（隐私模式）或值被改坏时返回 undefined，退回默认密度 */
export const readDensity = (persistKey: string): Density | undefined => {
  try {
    const value = window.localStorage.getItem(densityKey(persistKey));
    return DENSITIES.includes(value as Density) ? (value as Density) : undefined;
  } catch {
    return undefined;
  }
};

export const writeDensity = (persistKey: string, size: string | undefined) => {
  try {
    if (size && DENSITIES.includes(size as Density)) window.localStorage.setItem(densityKey(persistKey), size);
  } catch {
    // 存不了就只在本次生效
  }
};

/**
 * @param persistKey 传入时记住用户在「列设置」里的显隐、顺序与固定（localStorage），
 * 下次打开还是自己调好的样子（对标 Linear / Stripe 的视图记忆）；此前刷新即复位
 */
export const useResponsiveTable = (persistKey?: string) => {
  const { md } = Grid.useBreakpoint();
  // 密度（工具栏「密度」按钮）也一并记住：值班长习惯紧凑看更多行，不该每次进来都重选
  // 没单独选过时跟随全局偏好：标准 = middle（行高约 47px，antd 默认 large 约 55px），紧凑 = small（约 39px）。
  // 重构方案第 2 期的目标是 1440×900 下一屏看到更多行，large 只够约 10 行
  const [defaultSize] = useState<Density>(
    () =>
      (persistKey ? readDensity(persistKey) : undefined) ??
      (readPreferences().density === 'compact' ? 'small' : 'middle'),
  );
  return {
    md: !!md,
    scroll: { x: 'max-content' as const },
    fixedRight: md ? ('right' as const) : undefined,
    pagination: { defaultPageSize: 20, showSizeChanger: true },
    sticky: { offsetHeader: STICKY_OFFSET },
    columnsState: persistKey
      ? { persistenceKey: `umi-react-admin:columns:${persistKey}`, persistenceType: 'localStorage' as const }
      : undefined,
    density: persistKey
      ? { defaultSize, onSizeChange: (size: string | undefined) => writeDensity(persistKey, size) }
      : { defaultSize },
  };
};
