import { el } from '../dom';

export const title = '履歴';

export function render(): HTMLElement {
  return el('div', { class: 'body' }, [
    el('div', { class: 'todo' }, [
      el('div', { text: '履歴は段階1で作ります。' }),
      el('div', { text: '日ごとの合計kgと点火回数、行をタップして修正・削除。' }),
    ]),
  ]);
}
