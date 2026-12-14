import { Typography } from 'antd';

type CopyableIdProps = {
  id: string;
  className?: string;
};

/**
 * 业务编号（告警 / 设备 / 工单 / 账号）：等宽字体 + 一键复制（对标 Stripe、Vercel 的 ID 展示）。
 * 值班报障、在群里对齐「哪一条」时最常做的就是复制编号，此前只能拖选文字，还容易多选到相邻的空格。
 * 复制图标平时隐去、行悬停或键盘聚焦时出现（样式见 tailwind.css 的 .copyable-id），
 * 不给密集表格每行都加一个常驻图标；触屏没有悬停，始终显示
 */
export default function CopyableId({ id, className }: CopyableIdProps) {
  return (
    <Typography.Text type="secondary" copyable={{ text: id }} className={`copyable-id ${className ?? ''}`.trim()}>
      {id}
    </Typography.Text>
  );
}
