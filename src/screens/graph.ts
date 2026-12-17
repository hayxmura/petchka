import { el } from '../dom';

export const title = 'グラフ';

export function render(): HTMLElement {
  return el('div', { class: 'body' }, [
    el('div', { class: 'todo' }, [
      el('div', { text: 'グラフは段階3で作ります。' }),
      el('div', { text: '壁・①・外気を重ねて、42℃と60℃の線を引きます。' }),
    ]),
  ]);
}
