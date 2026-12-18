import type { Page } from '@playwright/test';
import { expect, navigate, signIn, test } from './fixtures';

/**
 * 重构第 0 期的三个回归：
 * 1. 主题来回切换后，表格行 / 输入框 / 复选框仍停留在上一个主题的底色（直到换路由才恢复）
 * 2. 「新建用户」弹窗表单与上方查询表单的字段 id 相同（部门 select 的可访问名称变成「部门 : * 部门」）
 * 3. 打开弹窗时滚动条消失，固定顶栏随视口变宽而右移（无头 Chromium 隐藏滚动条，这一条只在有滚动条时有意义）
 */

const LIGHT_BG = 'rgb(255, 255, 255)';
const DARK_BG = 'rgb(24, 25, 27)'; // 第 1 期中性色：appTheme neutralTokens 的深色 colorBgContainer #18191b

const toggleTheme = async (page: Page) => {
  await page.locator('button[data-tour="theme"]').click();
};

/**
 * 表格首行、查询表单关键字输入框、表头全选框三处「看到的」底色：单元格本身透明时向上找第一个不透明的祖先
 * （表格行的底色实际画在 .ant-table 容器上）
 */
const surfaces = (page: Page) =>
  page.evaluate(() => {
    const effective = (selector: string) => {
      let node = document.querySelector(selector);
      if (!node) return 'missing';
      while (node) {
        const color = getComputedStyle(node).backgroundColor;
        if (color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent') return color;
        node = node.parentElement;
      }
      return 'transparent';
    };
    return {
      row: effective('.ant-table-tbody > tr.ant-table-row > td'),
      keyword: effective('.ant-pro-query-filter .ant-input-affix-wrapper, .ant-pro-query-filter input.ant-input'),
      checkAll: effective('.ant-table-thead .ant-checkbox'),
    };
  });

const expectSurfaces = async (page: Page, color: string, step: string) => {
  await expect
    .poll(() => surfaces(page), { message: `${step}：表格行、关键字输入框、全选框都应为 ${color}` })
    .toEqual({ row: color, keyword: color, checkAll: color });
};

test.describe('第 0 期回归', () => {
  test('用户页内浅 → 深 → 浅，表格与表单底色跟随主题', async ({ page }) => {
    await signIn(page);
    await navigate(page, '/system/users');
    await expect(page.locator('.ant-table-tbody > tr.ant-table-row').first()).toBeVisible();
    await expectSurfaces(page, LIGHT_BG, '初始浅色');

    await toggleTheme(page);
    await expectSurfaces(page, DARK_BG, '切到深色');

    await toggleTheme(page);
    await expectSurfaces(page, LIGHT_BG, '切回浅色');
  });

  test('在工作台切深色、进用户页、再切回浅色，底色跟随主题', async ({ page }) => {
    await signIn(page);
    await navigate(page, '/dashboard');
    await toggleTheme(page);
    await navigate(page, '/system/users');
    await expect(page.locator('.ant-table-tbody > tr.ant-table-row').first()).toBeVisible();
    await expectSurfaces(page, DARK_BG, '深色进入用户页');

    await toggleTheme(page);
    await expectSurfaces(page, LIGHT_BG, '切回浅色');
  });

  test('新建用户弹窗的字段 id 与查询表单不重复', async ({ page }) => {
    await signIn(page);
    await navigate(page, '/system/users');
    await expect(page.locator('.ant-table-tbody > tr.ant-table-row').first()).toBeVisible();
    await page.getByRole('button', { name: /新建用户/ }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    const duplicates = await dialog.evaluate((root) =>
      [...root.querySelectorAll('input[id], textarea[id]')]
        .map((node) => node.id)
        .filter((id) => document.querySelectorAll(`[id="${CSS.escape(id)}"]`).length > 1),
    );
    expect(duplicates, '弹窗内表单控件的 id 在整页应唯一').toEqual([]);
  });

  test('打开弹窗时顶栏不横移', async ({ page }) => {
    await signIn(page);
    await navigate(page, '/system/users');
    await expect(page.locator('.ant-table-tbody > tr.ant-table-row').first()).toBeVisible();
    const themeButton = page.locator('button[data-tour="theme"]');
    const before = await themeButton.boundingBox();
    await page.getByRole('button', { name: /新建用户/ }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    const after = await themeButton.boundingBox();
    expect(after?.x, '弹窗打开前后顶栏按钮的横坐标应一致').toBeCloseTo(before?.x ?? 0, 0);
  });
});
