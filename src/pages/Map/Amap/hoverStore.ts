/**
 * 悬停中的跟踪区放在页面外的小仓库里，不放 React state：
 * 鼠标在地图或列表上扫过时，只有「悬停与否」变了的那两行和地图本身重渲染，页面其余部分（筛选框、指标卡、右栏）不动。
 */
import { useSyncExternalStore } from 'react';

export interface HoverStore {
  get: () => string | undefined;
  set: (key: string | undefined) => void;
  subscribe: (listener: () => void) => () => void;
}

export const createHoverStore = (): HoverStore => {
  let value: string | undefined;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (key) => {
      // 值不变不通知：地图 pointermove 每帧都可能报同一个 key
      if (key === value) return;
      value = key;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};

/** 当前悬停的 key（地图用） */
export const useHovered = (store: HoverStore) => useSyncExternalStore(store.subscribe, store.get, store.get);

/** 这一行是否被悬停（列表行用：快照是布尔值，别的行变化时这一行不重渲染） */
export const useIsHovered = (store: HoverStore, key: string) => {
  const snapshot = () => store.get() === key;
  return useSyncExternalStore(store.subscribe, snapshot, snapshot);
};
