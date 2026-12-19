import DemoPage from '@/components/DemoPage';
import type { PresetColor } from '@/constants/semantic';
import { useApi } from '@/hooks/useApi';
import { useChartTheme } from '@/hooks/useChartTheme';
import { useUndoToast } from '@/hooks/useUndoToast';
import { getTicket, listTickets, moveTicket } from '@/services/ops';
import type { Ticket, TicketStatus } from '@/services/types';
import { QuestionCircleOutlined } from '@ant-design/icons';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type KeyboardCoordinateGetter,
} from '@dnd-kit/core';
import { history, Link, useIntl, useLocation } from '@umijs/max';
import { App, Badge, Button, Empty, Segmented, Skeleton, theme, Tooltip, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import TicketCard from './TicketCard';
import TicketDrawer from './TicketDrawer';
import TicketList from './TicketList';

type KindFilter = 'all' | Ticket['kind'];
type ViewMode = 'board' | 'list';
/**
 * 看板列（重构第 3 期）：原先只有 待处理 / 处理中 / 已完成 三列，「已完成」里混着已签字和没签字的，
 * 要验收得逐张点开看。拆成四列（对标 Jira / Linear 的 In review）：已完成未签字 =「待验收」，签过字 =「已验收」。
 * 列只是视图分组，工单状态仍是 todo / doing / done 三值，验收靠签字页落地。
 */
type BoardColumn = 'todo' | 'doing' | 'review' | 'accepted';
const BOARD_COLUMNS: BoardColumn[] = ['todo', 'doing', 'review', 'accepted'];
const COLUMN_STATUS: Record<BoardColumn, TicketStatus> = {
  todo: 'todo',
  doing: 'doing',
  review: 'done',
  accepted: 'done',
};
const COLUMN_COLOR: Record<BoardColumn, PresetColor> = {
  todo: 'grey',
  doing: 'blue',
  review: 'gold',
  accepted: 'green',
};
const columnOf = (ticket: Ticket): BoardColumn =>
  ticket.status === 'done' ? (ticket.acceptance ? 'accepted' : 'review') : ticket.status;

const PRIORITY_ORDER = { P1: 0, P2: 1, P3: 2 };

/** 待处理 / 处理中：高优先级在前、等得久的在前；待验收 / 已验收：最近完成的在前 */
const sortColumn = (column: BoardColumn, tickets: Ticket[]) =>
  [...tickets].sort((a, b) =>
    COLUMN_STATUS[column] === 'done'
      ? (b.resolvedAt ?? '').localeCompare(a.resolvedAt ?? '')
      : PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority] || a.createdAt.localeCompare(b.createdAt),
  );

/**
 * 键盘拖拽：左右方向键直接跳到相邻列（默认实现每次只移动 25px，跨列要按很多次）。
 * 只在可放置的列之间跳（「已验收」列不可放置，不在 droppableRects 里）。
 */
const columnJumpCoordinates: KeyboardCoordinateGetter = (event, { context }) => {
  const { collisionRect, droppableRects } = context;
  if (!collisionRect) return undefined;
  if (event.code !== 'ArrowLeft' && event.code !== 'ArrowRight') return undefined;
  event.preventDefault();
  const columns = [...droppableRects.values()].sort((a, b) => a.left - b.left);
  const current = columns.findIndex((rect) => collisionRect.left >= rect.left - 1 && collisionRect.left < rect.right);
  const next = columns[Math.min(columns.length - 1, Math.max(0, current + (event.code === 'ArrowRight' ? 1 : -1)))];
  return next ? { x: next.left + 12, y: next.top + 48 } : undefined;
};

/** 拖拽结束后浏览器仍会补发一次 click（dnd 的 pointer sensor 只 preventDefault mouseup）：
 *  记录最近一次 dragEnd 时刻，短窗口内忽略 click，避免拖动后放回原地的卡片弹出详情抽屉 */
const lastDragEndAt = { current: 0 };

/** 点击 / 回车打开详情；拖动（鼠标移动 6px 以上、触屏长按）才进入拖拽，二者不冲突。
 *  已验收的卡片不能拖：拖出去会让签字失效（服务端归档验收），重开要走详情里有确认的「返工」 */
const DraggableTicket = ({ ticket, onOpen }: { ticket: Ticket; onOpen: (ticket: Ticket) => void }) => {
  const intl = useIntl();
  const locked = Boolean(ticket.acceptance);
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: ticket.id,
    data: { ticket },
    disabled: locked,
  });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      title={locked ? intl.formatMessage({ id: 'tickets.acceptedLocked' }) : undefined}
      onClick={() => {
        if (Date.now() - lastDragEndAt.current < 150) return;
        onOpen(ticket);
      }}
      onKeyDown={(event) => {
        listeners?.onKeyDown?.(event);
        if (event.key === 'Enter' && !event.defaultPrevented) onOpen(ticket);
      }}
      // 触屏上保留页面滚动手势；拖拽靠长按激活（TouchSensor 的 delay）
      style={{ opacity: isDragging ? 0.35 : 1, touchAction: 'manipulation' }}
    >
      <TicketCard ticket={ticket} locked={locked} />
    </div>
  );
};

const Column = ({
  column,
  tickets,
  onOpen,
}: {
  column: BoardColumn;
  tickets: Ticket[];
  onOpen: (ticket: Ticket) => void;
}) => {
  const intl = useIntl();
  const chart = useChartTheme();
  const { token } = theme.useToken();
  const { setNodeRef, isOver } = useDroppable({ id: column, disabled: column === 'accepted' });
  return (
    <div
      ref={setNodeRef}
      className="flex min-h-[420px] min-w-0 flex-col rounded-lg p-3 transition-colors"
      style={{
        background: isOver ? token.controlItemBgActive : token.colorFillQuaternary,
        outline: isOver ? `2px dashed ${token.colorPrimaryBorder}` : undefined,
      }}
    >
      <div className="mb-3 flex min-h-6 items-center justify-between gap-2 px-1">
        <span className="flex items-center gap-2 font-medium whitespace-nowrap">
          <Badge color={chart.color(COLUMN_COLOR[column])} />
          {column === 'todo' || column === 'doing'
            ? intl.formatMessage({ id: `ticketStatus.${column}` })
            : intl.formatMessage({ id: `tickets.column.${column}` })}
          <Typography.Text type="secondary" className="tabular-nums">
            {tickets.length}
          </Typography.Text>
        </span>
        {column === 'review' && tickets.length > 0 && (
          <Link to={`/components/signature?ticket=${encodeURIComponent(tickets[0].id)}`} className="text-xs">
            {intl.formatMessage({ id: 'tickets.goSign' })}
          </Link>
        )}
        {column === 'accepted' && (
          <Typography.Text type="secondary" className="truncate text-xs">
            {intl.formatMessage({ id: 'tickets.doneHint' })}
          </Typography.Text>
        )}
      </div>
      {/* 桌面多列并排时列内滚动、列高封顶在一屏内：「已完成」三天窗口常有 30+ 张卡，曾把整页拉到 4000px+，
          其余列跟着拉伸成大片空底色。手机单列堆叠时保持自然流（不制造嵌套滚动） */}
      <div
        className="thin-scrollbar -mr-1 flex flex-col gap-2 pr-1 md:max-h-[calc(100vh-200px)] md:overflow-y-auto"
        style={{ scrollbarWidth: 'thin' }}
      >
        {tickets.length ? (
          tickets.map((ticket) => <DraggableTicket key={ticket.id} ticket={ticket} onOpen={onOpen} />)
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={intl.formatMessage({ id: 'tickets.empty' })} />
        )}
      </div>
    </div>
  );
};

export default function Tickets() {
  const intl = useIntl();
  // useCallback 包一层：下面的深链 effect 依赖它，行内函数每次渲染都是新引用会让 effect 反复执行
  const t = useCallback(
    (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values),
    [intl],
  );
  const { message } = App.useApp();
  const showUndo = useUndoToast();
  const location = useLocation();
  const { data, loading } = useApi(() => listTickets({ board: true }));
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [kind, setKind] = useState<KindFilter>('all');
  const [dragging, setDragging] = useState<Ticket>();
  const [viewingId, setViewingId] = useState<string>();
  /** 看板 / 抽屉里改过工单后递增：列表视图据此重新拉取 */
  const [version, setVersion] = useState(0);
  // 鼠标移动 6px 才算拖动（单击留给「查看详情」）；触屏长按 250ms 才拖动，否则是正常滚动页面
  // （此前用 PointerSensor：触屏上浏览器先接管滚动手势，卡片根本拖不动）；
  // 键盘只用空格拿起 / 放下，回车留给「查看详情」
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: columnJumpCoordinates,
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space'] },
    }),
  );

  const params = useMemo(() => new URLSearchParams(location.search), [location.search]);
  const focusId = params.get('focus') ?? undefined;
  const view: ViewMode = params.get('view') === 'list' ? 'list' : 'board';

  useEffect(() => {
    // 看板数据刷新时保留看板窗口之外的工单（深链加载的历史工单），避免列表回写把它挤掉
    if (data)
      setTickets((current) => {
        const incoming = new Set(data.list.map((ticket) => ticket.id));
        return [...current.filter((ticket) => !incoming.has(ticket.id)), ...data.list];
      });
  }, [data]);

  // 深链接（F03）：?focus=WO-… 打开对应工单详情；不在看板窗口内（历史工单）时按 ID 独立加载。
  // focusResolved 是从 tickets 派生的布尔值：它在「看板数据到位且包含该工单」时翻转为 true，
  // 正好替代原先把 data 整个放进依赖数组的做法（依赖列表与 effect 实际读取的值一致，无需再禁用规则）
  const focusResolved = !focusId || tickets.some((ticket) => ticket.id === focusId);
  useEffect(() => {
    if (!focusId) return;
    if (focusResolved) {
      setViewingId(focusId);
      return;
    }
    let cancelled = false;
    void getTicket(focusId)
      .then((ticket) => {
        if (cancelled) return;
        setTickets((list) => (list.some((item) => item.id === ticket.id) ? list : [ticket, ...list]));
        setViewingId(ticket.id);
      })
      .catch(() => {
        if (!cancelled) message.error(t('tickets.focus.missing', { id: focusId }));
      });
    return () => {
      cancelled = true;
    };
  }, [focusId, focusResolved, t, message]);

  const viewing = tickets.find((ticket) => ticket.id === viewingId);
  const columns = useMemo(() => {
    const visible = tickets.filter((ticket) => kind === 'all' || ticket.kind === kind);
    return Object.fromEntries(
      BOARD_COLUMNS.map((column) => [
        column,
        sortColumn(
          column,
          visible.filter((ticket) => columnOf(ticket) === column),
        ),
      ]),
    ) as Record<BoardColumn, Ticket[]>;
  }, [tickets, kind]);

  const upsert = (updated: Ticket) => {
    setTickets((list) =>
      list.some((item) => item.id === updated.id)
        ? list.map((item) => (item.id === updated.id ? updated : item))
        : [updated, ...list],
    );
    setVersion((value) => value + 1);
  };

  /** 乐观更新：先移动卡片，接口失败再退回（错误提示由请求层统一弹出）。拖拽与详情抽屉共用 */
  // 同一张卡连续两次移动（拖拽 + 抽屉、快速连拖）时，早发起的请求可能晚返回或失败回滚：
  // 每次移动递增序号，过期响应与过期回滚都丢弃，避免旧状态覆盖新状态
  const moveSeqRef = useRef(new Map<string, number>());
  const move = async (ticket: Ticket, status: TicketStatus, { undoable = true } = {}) => {
    if (status === ticket.status) return;
    // 只记录被移动那张卡的原状态：整表快照回滚会一并吞掉调用期间落地的其他变更
    // （看板刷新合并、第二张卡的移动、经办人变更）
    const previousStatus = ticket.status;
    const seq = (moveSeqRef.current.get(ticket.id) ?? 0) + 1;
    moveSeqRef.current.set(ticket.id, seq);
    setTickets((list) => list.map((item) => (item.id === ticket.id ? { ...item, status } : item)));
    try {
      const updated = await moveTicket(ticket.id, status);
      if (moveSeqRef.current.get(ticket.id) !== seq) return;
      upsert(updated);
      const text = t('tickets.moved', { id: ticket.id, status: t(`ticketStatus.${status}`) });
      // 撤销（对标 Linear / Trello）：拖错列是看板最常见的误操作，提示里直接给「撤销」并支持 Ctrl/⌘+Z。
      // 离开「已完成」会让验收签字失效（服务端归档），撤回去也恢复不了签字，这种移动不提供撤销
      if (undoable && !ticket.acceptance) {
        showUndo(text, () => move(updated, previousStatus, { undoable: false }));
      } else {
        message.success(text);
      }
    } catch {
      if (moveSeqRef.current.get(ticket.id) !== seq) return;
      setTickets((list) => list.map((item) => (item.id === ticket.id ? { ...item, status: previousStatus } : item)));
    }
  };

  /** 地址栏只保留 view 与 focus 两个参数：都可复制、刷新后还原 */
  const navigateTo = (next: { view?: ViewMode; focus?: string }) => {
    const search = new URLSearchParams();
    if (next.view === 'list') search.set('view', 'list');
    if (next.focus) search.set('focus', next.focus);
    const query = search.toString();
    history.replace(`/ops/tickets${query ? `?${query}` : ''}`);
  };

  /** 打开详情；带 focus 参数时同步地址栏（可复制/刷新的深链接），关闭时移除 */
  const open = (ticket: Ticket) => {
    setTickets((list) => (list.some((item) => item.id === ticket.id) ? list : [ticket, ...list]));
    setViewingId(ticket.id);
    if (focusId !== ticket.id) navigateTo({ view, focus: ticket.id });
  };
  const close = () => {
    setViewingId(undefined);
    if (focusId) navigateTo({ view });
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(undefined);
    lastDragEndAt.current = Date.now();
    const ticket = tickets.find((item) => item.id === active.id);
    const column = over?.id as BoardColumn | undefined;
    if (ticket && column) void move(ticket, COLUMN_STATUS[column]);
  };

  return (
    <DemoPage
      descriptionId="page.tickets.desc"
      source="src/pages/Ops/Tickets/index.tsx"
      extra={
        <>
          <Segmented<ViewMode>
            value={view}
            onChange={(next) => navigateTo({ view: next })}
            options={(['board', 'list'] as const).map((value) => ({ value, label: t(`tickets.view.${value}`) }))}
          />
          <Segmented<KindFilter>
            value={kind}
            onChange={setKind}
            options={(['all', 'fault', 'maintenance'] as const).map((value) => ({
              value,
              label: t(`tickets.filter.${value}`),
            }))}
          />
          {/* 操作说明从常驻横幅收进问号气泡：首屏高度留给看板 */}
          <Tooltip title={t('tickets.dragHint')} placement="bottomRight">
            <Button type="text" icon={<QuestionCircleOutlined />} aria-label={t('tickets.help')} />
          </Tooltip>
        </>
      }
    >
      {view === 'list' ? (
        <TicketList kind={kind === 'all' ? undefined : kind} onOpen={open} version={version} />
      ) : (
        <Skeleton active loading={loading && !data} paragraph={{ rows: 10 }}>
          <DndContext
            sensors={sensors}
            onDragStart={({ active }) => setDragging(tickets.find((item) => item.id === active.id))}
            onDragCancel={() => setDragging(undefined)}
            onDragEnd={handleDragEnd}
          >
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
              {BOARD_COLUMNS.map((column) => (
                <Column key={column} column={column} tickets={columns[column]} onOpen={open} />
              ))}
            </div>
            <DragOverlay>{dragging && <TicketCard ticket={dragging} dragging />}</DragOverlay>
          </DndContext>
        </Skeleton>
      )}
      <TicketDrawer ticket={viewing} onMove={move} onClose={close} onChanged={upsert} />
    </DemoPage>
  );
}
