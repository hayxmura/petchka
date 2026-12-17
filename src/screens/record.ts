import { el } from '../dom';

export const title = '記録';

export function render(): HTMLElement {
  return el('div', { class: 'body' }, [
    el('div', { class: 'todo' }, [
      el('div', { text: '声で記録する画面は段階1で作ります。' }),
      el('div', { text: '種別のチップ、時刻、マイク、確認チップ、保存。' }),
    ]),
  ]);
}
