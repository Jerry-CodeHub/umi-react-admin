// @vitest-environment jsdom
import zhCN from '@/locales/zh-CN';
import { describe, expect, it } from 'vitest';
import { findPageSearch, GOTO_SHORTCUTS, isTypingTarget } from './keys';

const el = (html: string) => {
  const host = document.createElement('div');
  host.innerHTML = html;
  return host.firstElementChild as HTMLElement;
};

describe('键盘快捷键：输入中不抢键', () => {
  it.each([
    ['<input type="text" />', true],
    ['<input />', true],
    ['<input type="search" />', true],
    ['<textarea></textarea>', true],
    ['<select></select>', true],
    ['<div contenteditable="true"></div>', true],
    ['<div role="combobox"></div>', true],
    ['<input type="checkbox" />', false],
    ['<button>ok</button>', false],
    ['<div></div>', false],
  ])('%s → %s', (html, expected) => {
    expect(isTypingTarget(el(html))).toBe(expected);
  });

  it('富文本里的子节点也算在输入', () => {
    const editor = el('<div contenteditable="true"><p><b>x</b></p></div>');
    expect(isTypingTarget(editor.querySelector('b'))).toBe(true);
  });

  it('非元素目标（window / null）不算', () => {
    expect(isTypingTarget(null)).toBe(false);
    expect(isTypingTarget(window)).toBe(false);
  });
});

describe('「/」聚焦页面搜索框', () => {
  it('优先列表查询表单的第一个文本框，只在主内容区找', () => {
    document.body.innerHTML = `
      <header><input type="search" id="top" /></header>
      <main>
        <input type="search" id="page" />
        <div class="ant-pro-query-filter"><input type="text" id="disabled" disabled /><input type="text" id="first" /></div>
      </main>`;
    expect(findPageSearch()?.id).toBe('first');
  });

  it('没有查询表单时退回页面里的搜索框；都没有时返回 null', () => {
    document.body.innerHTML = '<header><input type="search" /></header><main><input type="search" id="page" /></main>';
    expect(findPageSearch()?.id).toBe('page');
    document.body.innerHTML = '<main><p>no search</p></main>';
    expect(findPageSearch()).toBeNull();
  });
});

describe('g + 字母直达', () => {
  it('字母不重复、菜单文案都存在', () => {
    const keys = GOTO_SHORTCUTS.map((item) => item.key);
    expect(new Set(keys).size).toBe(keys.length);
    GOTO_SHORTCUTS.forEach((item) => expect(zhCN).toHaveProperty(item.labelId));
  });
});
