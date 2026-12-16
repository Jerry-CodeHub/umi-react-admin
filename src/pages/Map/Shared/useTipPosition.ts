import { useCallback, useRef } from 'react';

/** 卡片相对光标的偏移（像素） */
const OFFSET = 14;

/**
 * 地图悬停卡片的位置：直接改 DOM，不走 React 状态。
 *
 * 卡片「指向哪一格、写什么」才用 React 状态，而且只在内容变了时更新；鼠标每帧的位置变化只改 style，
 * 这样鼠标在地图上划过时不会让整页（面板、列表、图表）按帧重渲染。
 */
export const useTipPosition = () => {
  const ref = useRef<HTMLDivElement>(null);
  const at = useRef({ x: 0, y: 0 });
  const move = useCallback((x: number, y: number) => {
    at.current = { x, y };
    const el = ref.current;
    if (el) {
      el.style.left = `${x + OFFSET}px`;
      el.style.top = `${y + OFFSET}px`;
    }
  }, []);
  /** 卡片第一次挂上时的位置（之后由 move 直接改） */
  const style = () => ({ left: at.current.x + OFFSET, top: at.current.y + OFFSET });
  return { ref, move, style };
};
