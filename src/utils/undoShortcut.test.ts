import { describe, expect, it } from 'vitest';
import { isTypingTarget, isUndoShortcut, undoShortcutLabel } from './undoShortcut';

const key = (init: Partial<KeyboardEvent>) =>
  ({ key: 'z', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...init }) as KeyboardEvent;
const el = (tagName: string, isContentEditable = false) => ({ tagName, isContentEditable }) as unknown as EventTarget;

describe('撤销快捷键', () => {
  it('Ctrl+Z 与 ⌘+Z 都算撤销，Shift 组合（重做）和单按 Z 不算', () => {
    expect(isUndoShortcut(key({ ctrlKey: true }))).toBe(true);
    expect(isUndoShortcut(key({ key: 'Z', metaKey: true }))).toBe(true);
    expect(isUndoShortcut(key({ ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isUndoShortcut(key({}))).toBe(false);
  });

  it('焦点在输入框里时让给输入框自己的撤销', () => {
    expect(isTypingTarget(el('INPUT'))).toBe(true);
    expect(isTypingTarget(el('TEXTAREA'))).toBe(true);
    expect(isTypingTarget(el('DIV', true))).toBe(true);
    expect(isTypingTarget(el('BUTTON'))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });

  it('按系统显示快捷键', () => {
    expect(undoShortcutLabel('MacIntel')).toBe('⌘Z');
    expect(undoShortcutLabel('Win32')).toBe('Ctrl+Z');
  });
});
