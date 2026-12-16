/**
 * 三个回放页（海上态势、测向、路测）共用的小工具：
 * - 值仓库（ValueStore）：回放时刻、悬停卡片这类高频变化的值不放进页面 state，
 *   只让真正显示它的小组件订阅，整页（含几百行的船舶列表、剖面图）不再按 4–10Hz 重渲染；
 * - 镜头：飞到一点时保持当前朝向、近处不往后退、按距离定时长；跟随时先平滑飞到跟随视角再锁定，不跳。
 */
import * as Cesium from 'cesium';
import { useState, useSyncExternalStore } from 'react';

export interface ValueStore<T> {
  get: () => T;
  set: (value: T) => void;
  subscribe: (listener: () => void) => () => void;
}

export const createValueStore = <T>(initial: T): ValueStore<T> => {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next) => {
      if (Object.is(next, value)) return;
      value = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};

/** 组件生命周期内固定的一个仓库 */
export const useValueStore = <T>(initial: T) => useState(() => createValueStore(initial))[0];

/** 订阅仓库的值 */
export const useStoreValue = <T>(store: ValueStore<T>) => useSyncExternalStore(store.subscribe, store.get, store.get);

/**
 * 订阅仓库值的一个派生量，派生量不变就不重渲染（例如「已发生的事件数」只在跨过事件时变）。
 * select 必须返回基本类型或稳定引用，否则每次都算变化
 */
export const useStoreSelector = <T, R>(store: ValueStore<T>, select: (value: T) => R): R => {
  const snapshot = () => select(store.get());
  return useSyncExternalStore(store.subscribe, snapshot, snapshot);
};

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/**
 * 飞到地面一点：
 * - 保持当前镜头朝向（原来每次都转回正北，转弯幅度大时晕）；
 * - 已经比 range 更近时不往后退，最多拉近到 minRange；
 * - 时长按飞行距离 0.5–1.5 秒，近处一闪即到，远处才慢；限制飞行弧线高度，不会先拉到高空再落下。
 */
export const flyToPoint = (
  viewer: Cesium.Viewer,
  lon: number,
  lat: number,
  {
    range,
    minRange = range / 3,
    pitchDeg,
    radius = 0,
  }: { range: number; minRange?: number; pitchDeg: number; radius?: number },
) => {
  const { camera, scene } = viewer;
  const target = Cesium.Cartesian3.fromDegrees(lon, lat, 0);
  const distance = Cesium.Cartesian3.distance(camera.positionWC, target);
  const r = scene.mode === Cesium.SceneMode.SCENE3D ? clamp(distance, minRange, range) : range;
  const duration = clamp(0.5 + 0.35 * Math.log2(1 + distance / r), 0.5, 1.5);
  const height = camera.positionCartographic?.height ?? r;
  camera.flyToBoundingSphere(new Cesium.BoundingSphere(target, radius), {
    offset: new Cesium.HeadingPitchRange(camera.heading, Cesium.Math.toRadians(pitchDeg), r),
    duration,
    maximumHeight: Math.max(height, r) * 1.2,
    easingFunction: Cesium.EasingFunction.CUBIC_IN_OUT,
  });
};

/**
 * 跟随：先用一小段飞行把镜头带到实体 viewFrom 的位置，再交给 trackedEntity 锁定。
 * 直接设 trackedEntity 时 Cesium 会在下一帧把镜头瞬移过去。target 传飞行结束时目标预计所在的位置，落点就不跳。
 * 返回清理函数：飞行中取消跟随时中止飞行、不再锁定。
 */
export const flyThenTrack = (
  viewer: Cesium.Viewer,
  entity: Cesium.Entity,
  target: Cesium.Cartesian3 | undefined,
  viewFrom: Cesium.Cartesian3,
  duration = 0.9,
) => {
  let settled = false;
  const track = () => {
    if (settled || viewer.isDestroyed()) return;
    settled = true;
    viewer.trackedEntity = entity;
  };
  if (!target || viewer.scene.mode !== Cesium.SceneMode.SCENE3D) {
    track();
    return () => {
      settled = true;
    };
  }
  // viewFrom 是目标东-北-天坐标系里的镜头偏移：镜头朝向 = 从偏移点看向目标
  const heading = Math.atan2(-viewFrom.x, -viewFrom.y);
  const pitch = -Math.atan2(viewFrom.z, Math.hypot(viewFrom.x, viewFrom.y));
  viewer.camera.flyToBoundingSphere(new Cesium.BoundingSphere(target, 1), {
    offset: new Cesium.HeadingPitchRange(heading, pitch, Cesium.Cartesian3.magnitude(viewFrom)),
    duration,
    easingFunction: Cesium.EasingFunction.CUBIC_IN_OUT,
    complete: track,
    // 用户中途拖动打断飞行，也照样开始跟随
    cancel: track,
  });
  return () => {
    if (settled) return;
    settled = true;
    if (!viewer.isDestroyed()) viewer.camera.cancelFlight();
  };
};
