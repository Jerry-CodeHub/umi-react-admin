import TableMeasureRowContext from 'antd/es/table/TableMeasureRowContext';
import { cloneElement, isValidElement, useContext, type ReactElement, type ReactNode } from 'react';

/**
 * 无障碍（Q5）：rc-table 的「测量行」会把每列的 title 克隆一份量宽，而 rowSelection 的选择列 title 是
 * antd 的「全选」复选框，于是 `<tr aria-hidden="true" class="ant-table-measure-row">` 里出现可 Tab 聚焦的
 * `<input type="checkbox">`（axe aria-hidden-focus，serious）。antd 6 在测量行里提供
 * TableMeasureRowContext（外部为 false），据此只在测量行内把复选框置为 disabled：disabled 元素不参与
 * Tab 序列，盒子尺寸不变（列宽测量与对齐不受影响），表头里的全选复选框仍是可交互的原件。
 * 用法：rowSelection={{ columnTitle: (checkbox) => <MeasureRowSafeTitle>{checkbox}</MeasureRowSafeTitle> }}
 */
export default function MeasureRowSafeTitle({ children }: { children: ReactNode }) {
  const inMeasureRow = useContext(TableMeasureRowContext);
  if (!inMeasureRow || !isValidElement(children)) return <>{children}</>;
  return <>{cloneElement(children as ReactElement<{ disabled?: boolean }>, { disabled: true })}</>;
}
