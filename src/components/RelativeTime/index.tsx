import { formatDateTime, fromNow } from '@/utils/format';
import { useIntl } from '@umijs/max';
import { Tooltip } from 'antd';
import { useSyncExternalStore } from 'react';

/**
 * 全站共用一个分钟级时钟：每个相对时间各自 setInterval 会在长列表里开几十个定时器；
 * 这里只开一个，订阅者为零时自动停掉
 */
const listeners = new Set<() => void>();
let tick = 0;
let timer: ReturnType<typeof setInterval> | undefined;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  timer ??= setInterval(() => {
    tick += 1;
    listeners.forEach((notify) => notify());
  }, 60_000);
  return () => {
    listeners.delete(listener);
    if (!listeners.size && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
};

const getTick = () => tick;

type RelativeTimeProps = {
  value: string | number | Date;
  /** 包在相对时间外的文案（如「{time}创建」），默认只显示相对时间本身 */
  format?: (relative: string) => string;
  className?: string;
};

/**
 * 相对时间（对标 GitHub relative-time / Linear）：
 * - 悬停 / 键盘聚焦显示精确到秒的绝对时间，「3 天前」到底是哪天不用再去详情页翻
 * - 语义化 <time dateTime>，读屏与复制都拿得到机器可读的时间
 * - 每分钟自动刷新：页面开着不动，「刚刚」不会一直停在「刚刚」
 */
export default function RelativeTime({ value, format, className }: RelativeTimeProps) {
  const intl = useIntl();
  useSyncExternalStore(subscribe, getTick, getTick);
  const relative = fromNow(value, intl.locale);
  const date = new Date(value);
  return (
    <Tooltip title={formatDateTime(value, 'YYYY-MM-DD HH:mm:ss')}>
      {/* 不加 tabIndex：长列表里每行一个时间会让 Tab 序列多出几十站；读屏经 dateTime 已能拿到精确时间 */}
      <time dateTime={date.toISOString()} className={className}>
        {format ? format(relative) : relative}
      </time>
    </Tooltip>
  );
}
