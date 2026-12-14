import { useIntl } from '@umijs/max';
import { App } from 'antd';
import { useCallback } from 'react';

/**
 * 关闭表单弹窗 / 抽屉前的「放弃修改」确认（走查方案：未保存就关闭没有提示）。
 *
 * 用法：`guard(form.isFieldsTouched(), close)`。没改过直接关；改过先确认，
 * 默认聚焦「继续编辑」，误按回车不会丢掉输入。点遮罩、右上角叉、Esc、取消按钮都走同一入口。
 */
export function useDiscardGuard() {
  const { modal } = App.useApp();
  const intl = useIntl();
  return useCallback(
    (dirty: boolean, discard: () => void) => {
      if (!dirty) {
        discard();
        return;
      }
      modal.confirm({
        title: intl.formatMessage({ id: 'common.discardTitle' }),
        content: intl.formatMessage({ id: 'common.discardDesc' }),
        okText: intl.formatMessage({ id: 'common.discard' }),
        cancelText: intl.formatMessage({ id: 'common.keepEditing' }),
        okButtonProps: { danger: true },
        autoFocusButton: 'cancel',
        onOk: discard,
      });
    },
    [intl, modal],
  );
}
