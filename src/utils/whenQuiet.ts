/**
 * 后台工作（预取、预计算）的调度：等用户停手、浏览器空闲时再跑。
 *
 * 只用 requestIdleCallback 不够：三维场景在拖动、悬停时主线程几乎一直有活，空闲回调会一直等到 timeout，
 * 然后被硬塞进用户正在操作的那几帧里。这里额外要求最近 QUIET_MS 内没有指针、滚轮或按键操作；
 * 用户还在操作就往后推，停手之后再在空闲时执行。
 */

/** 用户停手多久之后才算「安静」 */
export const QUIET_MS = 1_200;

const ACTIVITY_EVENTS = ['pointermove', 'pointerdown', 'wheel', 'keydown', 'touchmove'] as const;

let lastActivity = 0;
let listening = false;

const markActivity = () => {
  lastActivity = Date.now();
};

const listen = () => {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  for (const type of ACTIVITY_EVENTS) {
    window.addEventListener(type, markActivity, { capture: true, passive: true });
  }
};

/** 距最近一次操作的毫秒数（测试用） */
export const msSinceActivity = () => Date.now() - lastActivity;

export type QuietHandle = { cancel: () => void };

/**
 * 用户停手 QUIET_MS 且浏览器空闲时执行 fn。返回可取消的句柄。
 * 没有 requestIdleCallback 的环境（Safari、测试）用 setTimeout 代替空闲回调。
 */
export const whenQuiet = (fn: () => void, quietMs = QUIET_MS): QuietHandle => {
  listen();
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let idle: number | undefined;
  const hasIdle = typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function';

  const attempt = () => {
    timer = undefined;
    if (cancelled) return;
    const wait = quietMs - msSinceActivity();
    if (wait > 0) {
      timer = setTimeout(attempt, wait + 16);
      return;
    }
    if (!hasIdle) {
      fn();
      return;
    }
    idle = window.requestIdleCallback(
      () => {
        idle = undefined;
        if (cancelled) return;
        // 等空闲的这段时间里用户又动了：再往后推
        if (msSinceActivity() < quietMs) attempt();
        else fn();
      },
      { timeout: 2_000 },
    );
  };

  timer = setTimeout(attempt, 0);
  return {
    cancel: () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
      if (idle !== undefined && hasIdle) window.cancelIdleCallback(idle);
    },
  };
};
