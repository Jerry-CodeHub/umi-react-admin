import { useIntl } from '@umijs/max';
import { Button, Empty } from 'antd';

type TableEmptyProps = {
  /** 当前生效的筛选条件数：有筛选时说明「是条件太严」并给出清除入口，没有时是真的没有数据 */
  activeFilters: number;
  onClear: () => void;
};

/**
 * 列表空态（对标 Linear / GitHub 的「No results matching your filters · Clear filters」）：
 * 筛选后查不到时，空表格只写「暂无数据」会让人误以为数据丢了，还得自己找重置按钮。
 * 这里区分两种空：筛选导致的空给出原因和一键清除；真没有数据时保持安静。
 */
export default function TableEmpty({ activeFilters, onClear }: TableEmptyProps) {
  const intl = useIntl();
  if (!activeFilters) {
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={intl.formatMessage({ id: 'common.empty' })} />;
  }
  return (
    <Empty
      image={Empty.PRESENTED_IMAGE_SIMPLE}
      description={intl.formatMessage({ id: 'table.emptyFiltered' }, { count: activeFilters })}
    >
      <Button size="small" onClick={onClear}>
        {intl.formatMessage({ id: 'table.clearFilters' })}
      </Button>
    </Empty>
  );
}
