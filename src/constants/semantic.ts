import type { AlarmLevel, AlarmType, DeviceStatus, TicketPriority, TicketStatus, UserStatus } from '@/services/types';

/**
 * 全站语义色：同一个含义在表格 Tag、图表、地图点位、日历上用同一种颜色。
 * 值是 antd 预设色名（Tag 的 color 直接可用）；图表用 useChartTheme 把它换算成当前主题下的色值。
 */
export const LEVEL_COLOR: Record<AlarmLevel, PresetColor> = {
  critical: 'red',
  major: 'orange',
  minor: 'gold',
  info: 'blue',
};

/**
 * 告警类型：固定映射（此前按数量排名从分类色板取色，同一类型会随数据换色）。
 * 「设备离线」与设备离线状态同为灰；不用绿色——全站绿色表示正常 / 在线 / 已恢复。
 * 只用冷色系：红 / 橙 / 金留给告警级别（LEVEL_COLOR），工作台上类型环图与级别趋势图并排，
 * 此前「温度过高」火山橙、「电源告警」金色会被读成严重程度（走查 L1）
 */
export const ALARM_TYPE_COLOR: Record<AlarmType, PresetColor> = {
  signal: 'blue',
  link: 'cyan',
  interference: 'purple',
  offline: 'grey',
  power: 'magenta',
  temperature: 'geekblue',
};

export const DEVICE_STATUS_COLOR: Record<DeviceStatus, PresetColor> = {
  online: 'green',
  offline: 'grey',
  fault: 'red',
};

export const TICKET_STATUS_COLOR: Record<TicketStatus, PresetColor> = {
  todo: 'grey',
  doing: 'blue',
  done: 'green',
};

export const PRIORITY_COLOR: Record<TicketPriority, PresetColor> = { P1: 'red', P2: 'orange', P3: 'blue' };

export const USER_STATUS_BADGE: Record<UserStatus, 'success' | 'default' | 'error'> = {
  active: 'success',
  disabled: 'default',
  locked: 'error',
};

/** 分类色板（大区等无序类别，7 个大区各占一色）：顺序固定 */
export const CATEGORY_COLORS: PresetColor[] = ['blue', 'cyan', 'purple', 'gold', 'magenta', 'green', 'volcano'];

/**
 * 图表系列色（重构第 3 期）：antd 预设色是 UI 用的满饱和色，堆叠柱、环图、散点一铺开就很吵，暗色下更刺眼。
 * 图表另用一套降饱和的同名色（参照 Tableau 10 / Grafana Classic 的明度与饱和度），按色名对应，
 * 语义不变（红仍是严重、绿仍是正常）。浅色底取中明度，暗色底整体提亮一档，保证在卡片底上能分辨。
 */
export const CHART_SERIES: Record<'light' | 'dark', Record<PresetColor, string>> = {
  light: {
    blue: '#4c78a8',
    cyan: '#4a9c97',
    green: '#5e9a5b',
    gold: '#c9a227',
    orange: '#d9822b',
    red: '#c8463d',
    purple: '#8170b8',
    magenta: '#b07aa1',
    volcano: '#d27a4c',
    geekblue: '#8fa9d6',
    lime: '#9bb54a',
    grey: '#9aa1ac',
  },
  dark: {
    blue: '#7aa2d4',
    cyan: '#6fc0ba',
    green: '#85bc77',
    gold: '#d9b84a',
    orange: '#e89b4f',
    red: '#e06a60',
    purple: '#a596da',
    magenta: '#cf9ac1',
    volcano: '#e39a72',
    geekblue: '#5f7fb3',
    lime: '#b2cc63',
    grey: '#6b7280',
  },
};

export type PresetColor =
  | 'blue'
  | 'cyan'
  | 'green'
  | 'gold'
  | 'orange'
  | 'red'
  | 'purple'
  | 'magenta'
  | 'volcano'
  | 'geekblue'
  | 'lime'
  | 'grey';
