import TableEmpty from '@/components/TableEmpty';
import type { ProFormInstance } from '@ant-design/pro-components';
import { history, useLocation } from '@umijs/max';
import dayjs from 'dayjs';
import { useEffect, useRef, useState } from 'react';

const RANGE_SEPARATOR = '~';
const RANGE_FORMAT = 'YYYY-MM-DD HH:mm:ss';

type Values = Record<string, unknown>;

const isEmpty = (value: unknown) =>
  value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

/** 表单值 → 地址栏参数。只处理声明过的字段，空值不写；时间范围写成「起~止」 */
export const serializeFilters = (values: Values, keys: string[], rangeKeys: string[] = []) => {
  const out: Record<string, string> = {};
  keys.forEach((key) => {
    const value = values[key];
    if (isEmpty(value)) return;
    out[key] = Array.isArray(value) ? value.map(String).join(',') : String(value);
  });
  rangeKeys.forEach((key) => {
    const value = values[key];
    if (!Array.isArray(value) || value.length !== 2 || value.some(isEmpty)) return;
    out[key] = value.map((item) => dayjs(item as string).format(RANGE_FORMAT)).join(RANGE_SEPARATOR);
  });
  return out;
};

/** 地址栏参数 → 表单初值。时间范围解析失败（手改坏了的地址）直接忽略，不让整页报错 */
export const parseFilters = (search: string, keys: string[], rangeKeys: string[] = []) => {
  const query = new URLSearchParams(search);
  const out: Values = {};
  keys.forEach((key) => {
    const value = query.get(key);
    if (value) out[key] = value;
  });
  rangeKeys.forEach((key) => {
    const parts = query.get(key)?.split(RANGE_SEPARATOR) ?? [];
    const range = parts.map((part) => dayjs(part));
    if (range.length === 2 && range.every((item) => item.isValid())) out[key] = range;
  });
  return out;
};

/** 把筛选参数并回原地址：保留页面自己的其他参数（如 ?focus= 抽屉、?unrecovered= 开关），只替换受管字段 */
export const mergeSearch = (search: string, filters: Record<string, string>, managed: string[]) => {
  const query = new URLSearchParams(search);
  managed.forEach((key) => query.delete(key));
  Object.entries(filters).forEach(([key, value]) => query.set(key, value));
  const next = query.toString();
  return next ? `?${next}` : '';
};

/**
 * 只换查询串、留在当前页。不要传 pathname：Umi 的 history.location.pathname 带部署前缀
 * （GitHub Pages 的 /umi-react-admin/），而 history.replace 会再补一次前缀，地址变成
 * /umi-react-admin/umi-react-admin/… 落到 404。pathname 留空时 Umi 沿用当前完整路径
 */
export const replaceSearch = (search: string) => history.replace({ pathname: '', search });

type Options = {
  /** 普通筛选字段（文本 / 单选），按查询表单中的顺序 */
  keys: string[];
  /** 时间范围字段 */
  rangeKeys?: string[];
  /** 收起状态下第一行能放下几个字段：地址里带了更靠后的筛选时默认展开，不藏起生效中的条件 */
  visibleFields?: number;
  /** 查询表单里的实际字段顺序（时间范围夹在中间时传入），用于判断哪些条件在收起时看不见 */
  fieldOrder?: string[];
  /** 每次把筛选写进地址后调用：页面可借此同步自己管的参数（如告警的 ?unrecovered=） */
  onWrite?: () => void;
};

/**
 * 列表筛选进地址栏（对标 GitHub Issues、Linear、Stripe Dashboard 的可分享视图）：
 * - 查询后把条件写进 URL（replace，不污染后退栈），刷新、复制链接给同事、从详情页后退都还原同一视图
 * - 只管声明过的字段，页面已有的深链接参数原样保留
 * - 附带「筛选导致的空结果」空态与一键清除
 * 没用 ProForm 自带的 syncToUrl：它不认时间范围（数组会被写成逗号串、回读不成日期），
 * 且会把地址里所有参数都灌回表单
 */
export const useUrlFilters = ({ keys, rangeKeys = [], visibleFields = 2, fieldOrder, onWrite }: Options) => {
  const formRef = useRef<ProFormInstance>(undefined);
  const managed = [...keys, ...rangeKeys];
  const [initialValues] = useState(() => parseFilters(history.location.search, keys, rangeKeys));
  const [activeCount, setActiveCount] = useState(() => Object.keys(initialValues).length);
  // 最近一次生效的条件（已序列化），供状态计数行等表格外的控件显示当前选中项
  const [applied, setApplied] = useState(() => serializeFilters(initialValues, keys, rangeKeys));
  // 表格最近一次真正查询所用的条件。反向同步拿地址和它比，而不是和表单比：表单里可能有没提交的草稿，
  // 草稿恰好等于目标地址时若跳过查询，表格会停在旧结果上
  const submittedRef = useRef(JSON.stringify(serializeFilters(initialValues, keys, rangeKeys)));

  const write = (values: Values) => {
    const filters = serializeFilters(values, keys, rangeKeys);
    submittedRef.current = JSON.stringify(filters);
    setActiveCount(Object.keys(filters).length);
    setApplied(filters);
    const { search } = history.location;
    const next = mergeSearch(search, filters, managed);
    if (next !== search) replaceSearch(next);
    onWrite?.();
  };

  // 表单的 initialValues 是进页时地址里的条件，resetFields 会退回它们而不是清空：
  // 「重置」与「清除筛选」得把受管字段显式置空，否则从带筛选的链接进来后怎么也清不掉
  const blankManaged = () =>
    formRef.current?.setFieldsValue(Object.fromEntries(managed.map((key) => [key, undefined])));

  // 反向同步：地址变了而页面没重挂载（浏览器前进后退、站内带参数跳到当前页，如告警编号深链）时，
  // 把地址里的条件灌回表单并重新查询。自己 write 出去的地址与上次查询条件一致，比较后不会再触发
  const { search } = useLocation();
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    const form = formRef.current;
    if (!form) return;
    const fromUrl = parseFilters(search, keys, rangeKeys);
    if (JSON.stringify(serializeFilters(fromUrl, keys, rangeKeys)) === submittedRef.current) return;
    blankManaged();
    form.setFieldsValue(fromUrl);
    form.submit();
    // keys / rangeKeys 是调用方的字面量，只跟随地址变化
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const clear = () => {
    formRef.current?.resetFields();
    blankManaged();
    formRef.current?.submit();
  };

  /** 从表格外改一个或几个条件并立即查询（状态计数行），其余条件保持不变 */
  const apply = (patch: Values) => {
    formRef.current?.setFieldsValue(patch);
    formRef.current?.submit();
  };

  const hiddenActive = (fieldOrder ?? managed).some((key, index) => index >= visibleFields && key in initialValues);

  return {
    formRef,
    activeCount,
    applied,
    apply,
    clear,
    tableProps: {
      formRef,
      form: { initialValues },
      onSubmit: () => write(formRef.current?.getFieldsValue?.() ?? {}),
      onReset: () => {
        // 表格已按退回的初值发出一次查询；置空后再提交一次，结果与地址都回到无筛选
        if (Object.keys(initialValues).length === 0) return write({});
        blankManaged();
        formRef.current?.submit();
      },
      search: { labelWidth: 'auto' as const, defaultCollapsed: !hiddenActive },
      locale: { emptyText: <TableEmpty activeFilters={activeCount} onClear={clear} /> },
    },
  };
};
