import type { Page } from '@playwright/test';
import { expect, navigate, signIn, test } from './fixtures';

// 临时诊断：主题切回浅色后哪一层 CSS 变量没跟上（定位完即删除）
const dump = (page: Page) =>
  page.evaluate(() => {
    const chain = (sel: string) => {
      const out: string[] = [];
      let n = document.querySelector(sel) as HTMLElement | null;
      const v0 = n ? getComputedStyle(n).getPropertyValue('--ant-color-bg-container') : 'missing';
      while (n) {
        const cls = [...n.classList].filter((c) => c.startsWith('css-var') || c === 'pro' || c.startsWith('ant-pro-'));
        const own = getComputedStyle(n).getPropertyValue('--ant-color-bg-container');
        if (cls.some((c) => c.startsWith('css-var'))) out.push(`${n.tagName}.${cls.join('.')} => ${own}`);
        n = n.parentElement;
      }
      return { self: v0, chain: out };
    };
    const styles = [...document.querySelectorAll('style')]
      .filter((s) => (s.textContent || '').includes('--ant-color-bg-container:'))
      .map((s) => {
        const t = s.textContent || '';
        const m = t.match(/--ant-color-bg-container:([^;]+)/);
        const attrs = [...s.attributes].map((a) => `${a.name}=${a.value}`).join(' ');
        return `${attrs} | sel=${t.slice(0, 60)} | bg=${m?.[1]}`;
      });
    return {
      td: chain('.ant-table-tbody > tr.ant-table-row > td'),
      input: chain('.ant-pro-query-filter .ant-input-affix-wrapper'),
      th: getComputedStyle(document.querySelector('.ant-table-thead th')!).backgroundColor,
      styles,
    };
  });

test('诊断：主题来回切换的 CSS 变量', async ({ page }) => {
  await signIn(page);
  await navigate(page, '/system/users');
  await expect(page.locator('.ant-table-tbody > tr.ant-table-row').first()).toBeVisible();
  console.warn('DIAG light0', JSON.stringify(await dump(page), null, 1));
  await page.locator('button[data-tour="theme"]').click();
  await page.waitForTimeout(1500);
  console.warn('DIAG dark', JSON.stringify(await dump(page), null, 1));
  await page.locator('button[data-tour="theme"]').click();
  await page.waitForTimeout(1500);
  console.warn('DIAG light1', JSON.stringify(await dump(page), null, 1));
});
