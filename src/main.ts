import './styles.css';
import { clear, el } from './dom';
import * as record from './screens/record';
import * as history from './screens/history';
import * as graph from './screens/graph';
import * as more from './screens/more';

type Screen = { title: string; render: () => HTMLElement };

const SCREENS: { path: string; label: string; screen: Screen }[] = [
  { path: '/record', label: '記録', screen: record },
  { path: '/history', label: '履歴', screen: history },
  { path: '/graph', label: 'グラフ', screen: graph },
  { path: '/more', label: 'その他', screen: more },
];

const DEFAULT_PATH = '/record';

function currentPath(): string {
  const path = location.hash.replace(/^#/, '');
  return SCREENS.some((s) => s.path === path) ? path : DEFAULT_PATH;
}

/** 「12/17（水）」の形。 */
function today(now: Date = new Date()): string {
  const week = ['日', '月', '火', '水', '木', '金', '土'][now.getDay()] ?? '';
  return `${now.getMonth() + 1}/${now.getDate()}（${week}）`;
}

function nav(path: string): HTMLElement {
  return el(
    'nav',
    { class: 'nav', 'aria-label': 'メニュー' },
    SCREENS.map(({ path: p, label }) =>
      el('a', { href: `#${p}`, text: label, 'aria-current': p === path ? 'page' : undefined }),
    ),
  );
}

function draw(root: HTMLElement): void {
  const path = currentPath();
  const entry = SCREENS.find((s) => s.path === path) ?? SCREENS[0]!;
  clear(root);
  root.append(
    el('header', { class: 'head' }, [
      el('h1', { text: entry.screen.title }),
      el('span', { class: 'sub', text: today() }),
    ]),
    entry.screen.render(),
    nav(path),
  );
  document.title = `${entry.screen.title}｜ペチカ`;
  window.scrollTo(0, 0);
}

function start(): void {
  const root = document.getElementById('app');
  if (!root) return;
  if (!SCREENS.some((s) => s.path === location.hash.replace(/^#/, ''))) {
    location.replace(`#${DEFAULT_PATH}`);
  }
  draw(root);
  window.addEventListener('hashchange', () => draw(root));
}

start();

// 画面を端末に覚えさせて、圏外でも開けるようにする。
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {
      /* 登録できなくてもアプリは動く */
    });
  });
}
