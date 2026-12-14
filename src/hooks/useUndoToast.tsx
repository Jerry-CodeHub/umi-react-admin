import { useIntl } from '@umijs/max';
import { App, Button } from 'antd';
import { useCallback, useRef } from 'react';

/** 撤销提示停留时长（秒）：够看清并点到，又不至于一直挡在页面上 */
export const UNDO_TOAST_SECONDS = 8;

/**
 * 「已处置 · 撤销」提示（对标 Gmail / Linear 的操作后撤销）：
 * 成功提示里直接带「撤销」按钮，点了才调用 onUndo；同一时刻只保留最近一条，避免连点堆叠。
 * onUndo 自己负责报告结果（全部撤回 / 部分失败），失败提示由请求层统一弹出。
 */
export function useUndoToast() {
  const { message } = App.useApp();
  const intl = useIntl();
  const seq = useRef(0);
  return useCallback(
    (content: string, onUndo: () => Promise<void>) => {
      seq.current += 1;
      const key = `undo-${seq.current}`;
      message.destroy();
      message.success({
        key,
        duration: UNDO_TOAST_SECONDS,
        content: (
          <span className="inline-flex items-center gap-2">
            {content}
            <Button
              type="link"
              size="small"
              className="!px-1"
              onClick={() => {
                message.destroy(key);
                void onUndo().catch(() => undefined);
              }}
            >
              {intl.formatMessage({ id: 'common.undo' })}
            </Button>
          </span>
        ),
      });
    },
    [intl, message],
  );
}
