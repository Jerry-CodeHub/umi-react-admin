import { replaceSearch } from '@/hooks/useUrlFilters';
import { CheckOutlined, DeleteOutlined, DownOutlined, SaveOutlined } from '@ant-design/icons';
import { useIntl, useLocation } from '@umijs/max';
import { App, Button, Dropdown, Form, Input, Modal, type MenuProps } from 'antd';
import { useState } from 'react';
import { addView, loadViews, removeView, viewSearch, type SavedView } from './storage';

/**
 * 「视图」下拉（对标 Linear / Jira / Stripe 的 Saved views）：把地址栏里的筛选存成一个有名字的视图，
 * 下次一键切回。视图就是一段查询串，切换时只换地址，表单由 useUrlFilters 的反向同步回填并重新查询。
 */
export default function SavedViews({ pageKey }: { pageKey: string }) {
  const intl = useIntl();
  const t = (id: string, values?: Record<string, string>) => intl.formatMessage({ id }, values);
  const { message } = App.useApp();
  const { search } = useLocation();
  const [views, setViews] = useState<SavedView[]>(() => loadViews(pageKey));
  const [naming, setNaming] = useState(false);
  const [form] = Form.useForm<{ name: string }>();
  const current = viewSearch(search);
  const active = views.find((view) => view.search === current);

  const save = async () => {
    const { name } = await form.validateFields();
    setViews(addView(pageKey, name, search));
    setNaming(false);
    message.success(t('views.saved', { name: name.trim() }));
  };

  const items: MenuProps['items'] = [
    ...(views.length
      ? views.map((view) => ({
          key: view.id,
          icon: <CheckOutlined style={{ visibility: view === active ? 'visible' : 'hidden' }} />,
          label: (
            <span className="flex items-center justify-between gap-6">
              <span className="max-w-56 truncate">{view.name}</span>
              <Button
                type="text"
                size="small"
                icon={<DeleteOutlined />}
                aria-label={t('views.delete', { name: view.name })}
                onClick={(event) => {
                  // 只删除，不同时切换到这个视图
                  event.stopPropagation();
                  setViews(removeView(pageKey, view.id));
                }}
              />
            </span>
          ),
          onClick: () => {
            if (view.search !== current) replaceSearch(view.search);
          },
        }))
      : [{ key: 'empty', disabled: true, label: t('views.empty') }]),
    { type: 'divider' as const },
    {
      key: 'save',
      icon: <SaveOutlined />,
      // 没有任何筛选时没什么可存的
      disabled: !current,
      label: t('views.saveCurrent'),
      onClick: () => {
        form.setFieldsValue({ name: active?.name ?? '' });
        setNaming(true);
      },
    },
  ];

  return (
    <>
      <Dropdown menu={{ items }} trigger={['click']}>
        <Button>
          {active ? active.name : t('views.button')} <DownOutlined />
        </Button>
      </Dropdown>
      <Modal
        title={t('views.saveCurrent')}
        open={naming}
        onOk={() => void save().catch(() => undefined)}
        onCancel={() => setNaming(false)}
        okText={t('common.save')}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item
            name="name"
            label={t('views.name')}
            extra={t('views.nameHint')}
            rules={[{ required: true, whitespace: true }, { max: 30 }]}
          >
            <Input
              autoFocus
              placeholder={t('views.namePlaceholder')}
              onPressEnter={() => void save().catch(() => undefined)}
            />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
