# ペチカ記録

母屋のペチカ（蓄熱式暖房）の記録用の、個人用iPhoneアプリ（PWA）。

- 仕様の正本は [SPEC.md](SPEC.md)
- 作業のルールは [CLAUDE.md](CLAUDE.md)
- 窓口（Apps Script）の立ち上げ方は [apps-script/手順.md](apps-script/手順.md)

## 動かす

```sh
npm install
npm run dev     # 開発
npm test        # テスト
npm run build   # 公開用に書き出す
```

公開は GitHub Pages（`main` に push すると自動）。

## 秘密情報について

Apps ScriptのURL・共有トークン・スプレッドシートIDは、**このリポジトリには入っていません**。
アプリの「その他 → 接続設定」から端末に入れ、localStorage にだけ置きます。
