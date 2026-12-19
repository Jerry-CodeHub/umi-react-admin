import { usePreferences } from '@/hooks/usePreferences';
import { useThemeMode } from '@/hooks/useThemeMode';
import { useIntl } from '@umijs/max';
import { Drawer, Segmented, Switch, theme, Typography } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';

/** 账户菜单「偏好设置」派发这个事件打开面板（与快捷键说明、命令面板同一模式） */
export const OPEN_PREFERENCES_EVENT = 'umi-react-admin:open-preferences';

const Row = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => {
  const { token } = theme.useToken();
  return (
    <div
      className="flex items-center justify-between gap-4 py-3"
      style={{ borderBottom: `1px solid ${token.colorSplit}` }}
    >
      <div className="min-w-0">
        <div style={{ color: token.colorText }}>{label}</div>
        {hint ? (
          <Typography.Text type="secondary" className="text-xs">
            {hint}
          </Typography.Text>
        ) : null}
      </div>
      {children}
    </div>
  );
};

/**
 * 偏好设置面板（重构方案第 1 期，参考 Vben Admin 的偏好抽屉，只保留真正改变使用体验的四项）：
 * 主题、密度、内容宽度、动效。改动即时生效并持久化，无需「保存」按钮。
 */
export default function PreferencesDrawer() {
  const intl = useIntl();
  const t = (id: string) => intl.formatMessage({ id });
  const [open, setOpen] = useState(false);
  const { dark, setMode } = useThemeMode();
  const { prefs, update } = usePreferences();

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_PREFERENCES_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_PREFERENCES_EVENT, onOpen);
  }, []);

  return (
    <Drawer title={t('prefs.title')} open={open} onClose={() => setOpen(false)} size={360} destroyOnHidden>
      <Row label={t('prefs.theme')}>
        <Segmented
          aria-label={t('prefs.theme')}
          value={dark ? 'realDark' : 'light'}
          options={[
            { label: t('prefs.theme.light'), value: 'light' },
            { label: t('prefs.theme.dark'), value: 'realDark' },
          ]}
          onChange={(value) => setMode(value as 'light' | 'realDark')}
        />
      </Row>
      <Row label={t('prefs.density')} hint={t('prefs.density.hint')}>
        <Segmented
          aria-label={t('prefs.density')}
          value={prefs.density}
          options={[
            { label: t('prefs.density.default'), value: 'default' },
            { label: t('prefs.density.compact'), value: 'compact' },
          ]}
          onChange={(value) => update({ density: value as 'default' | 'compact' })}
        />
      </Row>
      <Row label={t('prefs.contentWidth')} hint={t('prefs.contentWidth.hint')}>
        <Segmented
          aria-label={t('prefs.contentWidth')}
          value={prefs.contentWidth}
          options={[
            { label: t('prefs.contentWidth.fluid'), value: 'Fluid' },
            { label: t('prefs.contentWidth.fixed'), value: 'Fixed' },
          ]}
          onChange={(value) => update({ contentWidth: value as 'Fluid' | 'Fixed' })}
        />
      </Row>
      <Row label={t('prefs.motion')} hint={t('prefs.motion.hint')}>
        <Switch aria-label={t('prefs.motion')} checked={prefs.motion} onChange={(motion) => update({ motion })} />
      </Row>
    </Drawer>
  );
}
