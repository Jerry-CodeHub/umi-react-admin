/**
 * 地图页共用的站点几何与分诊逻辑（高德 / OpenLayers 两页同一口径，纯函数便于单测）。
 */
import type { Device, DeviceStatus } from '@/services/types';
import { distanceKm } from '@/utils/MapCompute/geodesy';

/**
 * 单站监测半径（km）：频段上限越高、城区传播损耗越大，有效监测距离越短。
 * 取城区固定监测站的常见量级（VHF/UHF 25km 左右，到 6GHz 收缩到十余公里），用于选中站时画覆盖圈。
 */
export const coverageKm = (device: Pick<Device, 'band'>) => {
  const upper = device.band[1];
  if (upper <= 1000) return 25;
  if (upper <= 3000) return 18;
  return 12;
};

/** 覆盖圈内的其他站点（不含自身），按距离升序 */
export const neighboursWithin = (device: Device, devices: readonly Device[], km = coverageKm(device)) =>
  devices
    .filter((other) => other.id !== device.id)
    .map((other) => ({ device: other, km: distanceKm([device.lng, device.lat], [other.lng, other.lat]) }))
    .filter((item) => item.km <= km)
    .sort((a, b) => a.km - b.km);

const STATUS_RANK: Record<DeviceStatus, number> = { fault: 0, offline: 1, online: 2 };

/**
 * 列表顺序：异常在前（故障 → 离线），同档按最后心跳从早到晚（失联越久越靠前），
 * 在线站按名称。地图页的第一任务是「找到出问题的站」，所以列表不按字母序。
 */
export const triageSort = (devices: readonly Device[]) =>
  [...devices].sort(
    (a, b) =>
      STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
      (a.status === 'online'
        ? a.name.localeCompare(b.name)
        : a.lastHeartbeatAt.localeCompare(b.lastHeartbeatAt) || a.id.localeCompare(b.id)),
  );

/** J / K 在异常站之间循环跳转：当前不是异常站（或未选中）时从头 / 尾开始 */
export const stepAnomaly = (devices: readonly Device[], currentId: string | undefined, direction: 1 | -1) => {
  const anomalies = triageSort(devices).filter((d) => d.status !== 'online');
  if (anomalies.length === 0) return undefined;
  const index = anomalies.findIndex((d) => d.id === currentId);
  if (index < 0) return direction === 1 ? anomalies[0] : anomalies[anomalies.length - 1];
  return anomalies[(index + direction + anomalies.length) % anomalies.length];
};

/** 站点搜索：名称 / 编号 / 城市，大小写与首尾空格不敏感 */
export const matchesKeyword = (device: Device, keyword: string) => {
  const k = keyword.trim().toLowerCase();
  if (!k) return true;
  return [device.name, device.id, device.city].some((field) => field.toLowerCase().includes(k));
};

/** 状态计数（簇环图、提示条共用） */
export const countByStatus = (devices: readonly Pick<Device, 'status'>[]) => {
  const counts: Record<DeviceStatus, number> = { online: 0, offline: 0, fault: 0 };
  devices.forEach((d) => {
    counts[d.status] += 1;
  });
  return counts;
};
