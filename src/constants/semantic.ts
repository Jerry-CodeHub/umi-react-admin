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

/**
 * 冷色只有蓝、青、紫、洋红四个色相够分，第五类「温度过高」用浅一档的极客蓝，
 * 与相邻扇区的「信号异常」蓝、「干扰超标」紫拉开明度差；未列出的类型用标准色阶 6。
 * 暗色主题的色板是反过来的（色阶越小越暗、越贴近背景），浅一档要取色阶 8，取 3 在深色底上几乎看不见
 */
export const ALARM_TYPE_SHADE: Partial<Record<AlarmType, { light: 3; dark: 8 }>> = {
  temperature: { light: 3, dark: 8 },
};

export const DEVICE_STATUS_COLOR: Record<DeviceStatus, PresetColor> = {
  online: 'green',
  offline: 'grey',
  fault: 'red',
};

/** 设备状态的具体色值（地图点位等非 antd 组件使用；与 DEVICE_STATUS_COLOR 同义） */
export const DEVICE_STATUS_CSS: Record<DeviceStatus, string> = {
  online: '#52c41a',
  offline: '#8c8c8c',
  fault: '#ff4d4f',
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
