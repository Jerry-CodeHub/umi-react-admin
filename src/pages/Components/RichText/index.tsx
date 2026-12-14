import DemoPage from '@/components/DemoPage';
import { useApi } from '@/hooks/useApi';
import { useChartTheme } from '@/hooks/useChartTheme';
import { listEvents } from '@/services/events';
import { getDashboardOverview } from '@/services/ops';
import { EyeOutlined } from '@ant-design/icons';
import { Editor } from '@tinymce/tinymce-react';
import { useIntl, useModel } from '@umijs/max';
import { Button, Card, Modal, Result, Skeleton, Typography } from 'antd';
import dayjs from 'dayjs';
import DOMPurify from 'dompurify';
import { useRef, useState } from 'react';
import type { Editor as TinyMCEEditor } from 'tinymce';
import { buildWeeklyReport } from './report';
// 自托管 TinyMCE（必须先于编辑器渲染执行，挂载全局 tinymce 后 Editor 不再走 Tiny Cloud）
import './tinymceBundle';

const DAY = 86_400_000;

/**
 * 切换语言会整页刷新（setLocale 默认行为，html lang、标题、日期语言都靠它重算），编辑器里改过的内容随之丢失。
 * 改过之后把正文存进 sessionStorage（只在本标签页有效），刷新后优先恢复
 */
const DRAFT_KEY = 'richText.editedDraft';
/** 草稿按账号分开存：同一标签页里退出、换账号登录后，不会恢复出上一个账号写的内容 */
const draftKey = (account: string) => `${DRAFT_KEY}:${account}`;
const readSavedDraft = (account: string) => {
  try {
    return sessionStorage.getItem(draftKey(account)) ?? undefined;
  } catch {
    return undefined;
  }
};
const saveDraft = (account: string, content: string) => {
  try {
    sessionStorage.setItem(draftKey(account), content);
  } catch {
    // 存储不可用（隐私模式、配额满）时只是少了刷新后的恢复，不影响编辑
  }
};

/** 周报初稿需要的数据：工作台汇总 + 未来 7 天的巡检排期 */
const loadDraft = async () => {
  const now = Date.now();
  const [overview, events] = await Promise.all([
    getDashboardOverview(),
    listEvents(new Date(now).toISOString(), new Date(now + 7 * DAY).toISOString()),
  ]);
  // 按开始时间排：接口按存储顺序返回，周报里曾出现「12-15、12-17、12-15」
  const plans = events
    .filter((event) => event.type === 'inspection')
    // 按时间值比较：全天日程与定时日程的字符串格式可能不同，按字符串排会错位
    .sort((a, b) => dayjs(a.start).valueOf() - dayjs(b.start).valueOf())
    .slice(0, 5);
  return { overview, plans };
};

export default function RichText() {
  const intl = useIntl();
  const t = (id: string, values?: Record<string, string | number>) => intl.formatMessage({ id }, values);
  const { dark } = useChartTheme();
  const editorRef = useRef<TinyMCEEditor | null>(null);
  const [preview, setPreview] = useState('');
  const { data, error, loading, reload } = useApi(loadDraft);
  const { initialState } = useModel('@@initialState');
  const account = initialState?.email ?? '';

  // 皮肤、界面语言只能在初始化时指定：切换主题或语言时按 key 重建编辑器。重建前（本次渲染、旧编辑器尚未卸载）
  // 直接从旧实例取最新内容作为新编辑器的初始值——不依赖 change/keyup 事件是否已触发。
  // 切语言且用户还没改过：按新语言重新生成初稿（否则英文界面里是一份中文周报）。
  // 语言切换实际会整页刷新，改过的内容靠 sessionStorage 里的副本恢复（见 DRAFT_KEY）
  const [savedDraft] = useState(() => readSavedDraft(account));
  const draftRef = useRef<string | undefined>(savedDraft);
  const editedRef = useRef(savedDraft !== undefined);
  const editorKey = `${dark ? 'dark' : 'light'}-${intl.locale}`;
  const renderedKeyRef = useRef(editorKey);
  const renderedLocaleRef = useRef(intl.locale);
  if (data && draftRef.current === undefined) {
    draftRef.current = buildWeeklyReport(data.overview, data.plans, t, intl.locale);
  }
  if (renderedKeyRef.current !== editorKey) {
    const localeChanged = renderedLocaleRef.current !== intl.locale;
    if (localeChanged && !editedRef.current && data) {
      draftRef.current = buildWeeklyReport(data.overview, data.plans, t, intl.locale);
    } else {
      draftRef.current = editorRef.current?.getContent() ?? draftRef.current;
    }
    renderedKeyRef.current = editorKey;
    renderedLocaleRef.current = intl.locale;
  }

  return (
    <DemoPage
      descriptionId="page.richText.desc"
      source="src/pages/Components/RichText/report.ts"
      extra={
        <Button
          icon={<EyeOutlined />}
          onClick={() => {
            // 消毒后再注入（审计 2026-09-22 M-7）：本页内容来自页内编辑器自身（self-XSS），
            // 但这是模板最易被复制的模式——下游接「存库再回显」时，这里的 DOMPurify 就是存储型 XSS 的防线
            if (editorRef.current) setPreview(DOMPurify.sanitize(editorRef.current.getContent()));
          }}
        >
          {t('richText.preview')}
        </Button>
      }
    >
      <Card>
        {/* 周报数据拉取失败给失败态与重试：否则骨架会永久转圈（data 永不到位，初稿永远不生成） */}
        {error ? (
          <Result
            status="warning"
            title={t('common.loadFailed')}
            extra={
              <Button onClick={reload} loading={loading}>
                {t('common.retry')}
              </Button>
            }
          />
        ) : (
          <Skeleton active loading={draftRef.current === undefined} paragraph={{ rows: 12 }}>
            <Editor
              key={editorKey}
              licenseKey="gpl"
              onInit={(_evt, editor) => (editorRef.current = editor)}
              onDirty={() => (editedRef.current = true)}
              onEditorChange={(content, editor) => {
                if (!editedRef.current && !editor.isDirty()) return;
                editedRef.current = true;
                saveDraft(account, content);
              }}
              initialValue={draftRef.current}
              init={{
                height: 560,
                menubar: false,
                // 界面语言跟随 umi locale：zh-CN 语言包已在 tinymceBundle.ts 注册（addI18n），en 为内置默认
                language: intl.locale === 'zh-CN' ? 'zh-CN' : 'en',
                skin: dark ? 'oxide-dark' : 'oxide',
                content_css: dark ? 'dark' : 'default',
                plugins: ['advlist', 'autolink', 'lists', 'link', 'table', 'charmap', 'searchreplace', 'wordcount'],
                toolbar:
                  'undo redo | blocks | bold italic forecolor | alignleft aligncenter alignright | ' +
                  'bullist numlist outdent indent | table link | removeformat',
                // 段落格式下拉的显示名以项目文案为准（语言包只覆盖控件文字）
                block_formats: t('richText.blockFormats'),
                // 正文限宽居中，像一页文档：满宽的长行不好读。
                // 编辑区是 iframe，不继承外层的 color-scheme：深色主题下滚动条会是一根亮白条，这里单独声明
                content_style:
                  `:root { color-scheme: ${dark ? 'dark' : 'light'} } ` +
                  'body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; font-size: 14px; line-height: 1.7; max-width: 800px; margin: 16px auto; padding: 0 16px }',
              }}
            />
          </Skeleton>
        )}
      </Card>
      {/* 预览放在弹窗里：此前渲染在 560px 高的编辑器下方，点了按钮首屏看不到任何变化 */}
      <Modal
        open={!!preview}
        title={t('richText.previewTitle')}
        onCancel={() => setPreview('')}
        footer={null}
        width={860}
        destroyOnHidden
      >
        {/* 回显内容已经 DOMPurify 消毒（见上方预览按钮），此注入点安全 */}
        <Typography>
          <div dangerouslySetInnerHTML={{ __html: preview }} />
        </Typography>
      </Modal>
    </DemoPage>
  );
}
