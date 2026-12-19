import { useIntl } from '@umijs/max';
import { Badge, Segmented } from 'antd';
import { useEffect, useState } from 'react';

type BadgeStatus = 'success' | 'processing' | 'default' | 'error' | 'warning';

export type StatusTabOption<T extends string = string> = {
  value: T;
  label: string;
  /** 圆点颜色，与表格里 valueEnum 的状态点同色 */
  status?: BadgeStatus;
  /** 或者用预设色名（告警级别等，与 constants/semantic 同源） */
  color?: string;
};

type Props<T extends string> = {
  /** 当前生效的筛选值；undefined 表示「全部」 */
  value?: string;
  options: StatusTabOption<T>[];
  /** 统计某个状态的总数（undefined = 全部）。一般是列表接口 pageSize=1 取 total */
  count: (value?: T) => Promise<number>;
  onChange: (value?: T) => void;
  /** 变化时重新统计（如列表刷新计数） */
  refreshKey?: unknown;
};

const ALL = '__all__';

/**
 * 列表页的状态计数行（重构方案第 2 期，对标 Stripe Payments / Linear 的「视图 + 计数」）：
 * 「全部 248 · 在线 230 · 离线 12 · 故障 6」，点一下就是筛选——此前要展开查询表单、选状态、点查询 3～4 步。
 * 与查询表单里的「状态」字段是同一个筛选条件（经 useUrlFilters.apply 写入表单并提交，地址栏同步）。
 */
export default function StatusTabs<T extends string>({ value, options, count, onChange, refreshKey }: Props<T>) {
  const intl = useIntl();
  const [counts, setCounts] = useState<Record<string, number>>({});

  useEffect(() => {
    let cancelled = false;
    const keys: (T | undefined)[] = [undefined, ...options.map((option) => option.value)];
    void Promise.allSettled(keys.map((key) => count(key))).then((results) => {
      if (cancelled) return;
      const next: Record<string, number> = {};
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') next[keys[index] ?? ALL] = result.value;
      });
      setCounts(next);
    });
    return () => {
      cancelled = true;
    };
    // count / options 是页面里的内联函数和字面量，只跟随 refreshKey 重新统计
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  const label = (text: string, key: string, option?: StatusTabOption<T>) => (
    <span className="inline-flex items-center gap-1.5 px-1">
      {option?.status || option?.color ? <Badge status={option.status} color={option.color} /> : null}
      {text}
      <span className="text-(--ant-color-text-secondary) tabular-nums">{counts[key] ?? '–'}</span>
    </span>
  );

  return (
    <Segmented
      data-testid="status-tabs"
      aria-label={intl.formatMessage({ id: 'table.statusTabs' })}
      value={value ?? ALL}
      options={[
        { value: ALL, label: label(intl.formatMessage({ id: 'table.all' }), ALL) },
        ...options.map((option) => ({
          value: option.value,
          label: label(option.label, option.value, option),
        })),
      ]}
      onChange={(next) => onChange(next === ALL ? undefined : (next as T))}
    />
  );
}
