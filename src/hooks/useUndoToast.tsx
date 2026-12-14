import { isTypingTarget, isUndoShortcut, undoShortcutLabel } from '@/utils/undoShortcut';
import { useIntl } from '@umijs/max';
import { App, Button } from 'antd';
import { useCallback, useEffect, useRef } from 'react';

/** 撤销提示停留时长（秒）：够看清并点到，鼠标悬停时计时暂停 */
export const UNDO_TOAST_SECONDS = 10;

/**
 * 「已处置 · 撤销」提示（对标 Gmail / Linear 的操作后撤销）：
 * 成功提示里直接带「撤销」按钮，提示还在时按 Ctrl/⌘+Z 也能撤销；同一时刻只保留最近一条，避免连点堆叠。
 * onUndo 自己负责报告结果（全部撤回 / 部分失败），失败提示由请求层统一弹出。
 */
export function useUndoToast() {
  const { message } = App.useApp();
  const intl = useIntl();
  const seq = useRef(0);
  const detach = useRef<() => void>(() => undefined);

  useEffect(() => () => detach.current(), []);

  return useCallback(
    (content: string, onUndo: () => Promise<void>) => {
      detach.current();
      message.destroy();
      seq.current += 1;
      const key = `undo-${seq.current}`;
      let used = false;
      // 先声明后赋值：键盘监听、关闭回调和按钮都指向同一个 undo
      let undo: () => void = () => undefined;
      const onKeyDown = (e: KeyboardEvent) => {
        if (!isUndoShortcut(e) || isTypingTarget(e.target)) return;
        e.preventDefault();
        undo();
      };
      // 只摘掉这一条提示自己的监听：旧提示关闭时不会误摘新提示的
      const remove = () => {
        window.removeEventListener('keydown', onKeyDown);
        if (detach.current === remove) detach.current = () => undefined;
      };
      undo = () => {
        if (used) return;
        used = true;
        remove();
        message.destroy(key);
        void onUndo().catch(() => undefined);
      };
      window.addEventListener('keydown', onKeyDown);
      detach.current = remove;
      message.success({
        key,
        duration: UNDO_TOAST_SECONDS,
        pauseOnHover: true,
        onClose: remove,
        content: (
          <span className="inline-flex items-center gap-2">
            {content}
            <Button type="link" size="small" className="!px-1" onClick={undo}>
              {intl.formatMessage({ id: 'common.undo' })}
            </Button>
            <kbd className="hidden text-xs text-[var(--ant-color-text-tertiary)] sm:inline">{undoShortcutLabel()}</kbd>
          </span>
        ),
      });
    },
    [intl, message],
  );
}
