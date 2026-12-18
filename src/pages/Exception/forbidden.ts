import { DEFAULT_ROLE_PERMISSIONS, ROLE_KEYS } from '@/constants/permissions';
import type { RoleKey } from '@/services/types';
import { matchRoutes } from '@umijs/max';

/** 路由 access 键 → 权限点（与 src/access.ts 同口径；canSeeAdmin 这类组合键不挂在页面级路由上） */
export const ROUTE_ACCESS_PERMISSION: Record<string, string> = {
  dashboardView: 'dashboard.view',
  systemUserView: 'system.user.view',
  systemRoleView: 'system.role.view',
  systemLogView: 'system.log.view',
  opsDeviceView: 'ops.device.view',
  opsAlarmView: 'ops.alarm.view',
  opsTicketView: 'ops.ticket.view',
};

/** 一键体验的账号名（与登录页同一份：访客角色的账号叫 guest） */
export const DEMO_ACCOUNT: Record<RoleKey, string> = {
  admin: 'admin',
  lead: 'lead',
  operator: 'operator',
  analyst: 'analyst',
  viewer: 'guest',
};

/** 当前地址命中的路由链上最后一个 access 键，换算成权限点；直接打开 /exception/403 演示页时没有 */
export const missingPermissionOf = (routes: unknown, pathname: string): string | undefined => {
  const chain = matchRoutes(routes as Parameters<typeof matchRoutes>[0], pathname) ?? [];
  const access = chain
    .map((match) => (match.route as { access?: string }).access)
    .filter(Boolean)
    .pop();
  return access ? ROUTE_ACCESS_PERMISSION[access] : undefined;
};

/** 出厂就有该权限的角色（演示数据里的角色权限可以在角色页改，这里给的是默认口径） */
export const rolesWith = (permission: string): RoleKey[] =>
  ROLE_KEYS.filter((role) => DEFAULT_ROLE_PERMISSIONS[role].includes(permission));
