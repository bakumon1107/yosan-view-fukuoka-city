# 予算ビュー＠福岡市

福岡市の予算を、歳入・財源・歳出のサンキー図でたどる**非公式**のビューアです。

**サイト: https://bakumon1107.github.io/yosan-view-fukuoka-city/**

> このサービスは政党チームみらいが運営しているものではありません。
> 数字は福岡市が公開している予算書・決算書等をもとにこのサイトで加工したものです。正確な数字は原資料をご確認ください。

---

## 見られるもの（段階1〜9・全段階対応）

| 画面 | 内容 |
|---|---|
| サンキー図（一般会計・全会計・公営企業会計／当初予算・補正後予算・決算） | 令和8年度当初予算・補正後（6月補正・6月追加・9月補正。一般会計のかんたん＋詳しく、全会計14会計＋純計、公営企業会計6会計：収益的・資本的収支と補填財源）および令和7年度決算（一般会計16款＋特別会計13会計、1円単位の支出済額・翌年度繰越額・不用額・歳入決算） |
| 基金と財政の指標 | 36基金（全38調書）の残高推移（R4〜R7年度末・出納整理後）・設置目的・所管課・福岡市固有の基金紐付け・監査委員の基金運用状況審査意見と、財政調整基金の推移・主要財政指標4項目（H28〜R7・20政令市の中央値と順位） |
| データについて | 数字の作り方・検算の方法と結果・使った資料の一覧 |

## 数字の作り方

- 予算（令和8年度当初・6月補正・6月追加・9月補正）は「一般会計及び特別会計予算案説明書（その一・その二）」「当初予算案（本体）」「6月・6月追加・9月補正予算案説明書」（文字の入った PDF）から、一般会計・特別会計13会計の目/節/細節/事項、および公営企業会計6会計の収益的・資本的収支（第3条・第4条）を取り出しています
- 決算（令和7年度）は福岡市監査委員「一般会計・特別会計歳入歳出決算及び基金運用状況審査意見書」（文字の入った PDF）の巻末一覧表（第2表・第5表）から、一般会計・特別会計13会計の1円単位の確定値を取り出しています
- 金額は資料に印字された数字そのまま（予算は千円→円、決算は1円単位）で、**推計や按分はしていません**
- 取り出した数字は、各段階の検算規則（財源内訳・節・細節・事項・予算書本体・補填財源・歳入→財源振り分け・予算現額＝支出済＋繰越＋不用・調定額＝収入済＋不納欠損＋未済）ですべて差 0 円を確かめています

資料ごとの URL はサイトの「データについて」と `public/data/local-gov/fukuoka-city/index.json` にあります。

---

## 開発

本家「[政府予算ビュー](https://github.com/team-mirai-volunteer/rs-vis)」（AGPL-3.0）および「[予算ビュー＠福岡県](https://github.com/bakumon1107/yosan-view-fukuoka-pref)」をもとに、福岡市版として作成したリポジトリです。
地方版のページだけを静的サイトとして書き出し、GitHub Pages に置きます（国版のページ・API は書き出しに含めません）。

```bash
npm ci
npm run dev        # 開発サーバー → http://localhost:3000/local/fukuoka-city
npm run lint && npm run typecheck && npm test

# 福岡市版の静的書き出し（公開と同じもの）
NEXT_PUBLIC_SITE_EDITION=local NEXT_PUBLIC_LOCAL_GOV_ID=fukuoka-city NEXT_PUBLIC_BASE_PATH=/yosan-view-fukuoka-city npx next build
NEXT_PUBLIC_LOCAL_GOV_ID=fukuoka-city node scripts/local-gov/assemble-pages.mjs

# 福岡市データの再抽出（原本 PDF はリポジトリ外 ~/data/fukuoka-city/pdf/）
python3 scripts/local-gov/fukuoka-city/extract_r8_detail.py
python3 scripts/local-gov/fukuoka-city/extract_r8_hosei.py
python3 scripts/local-gov/fukuoka-city/extract_r7_settlement.py
python3 scripts/local-gov/fukuoka-city/extract_fiscal.py

# Python 回帰テスト（原本がない環境では自動スキップ）
python3 -P scripts/local-gov/fukuoka-city/tests/regression.py
```

### 福岡県版からの同期記録

- 2026-12-21: `yosan-view-fukuoka-pref` の段階1汎用化（PR #39 / コミット `a372b41`）から複製し、県のデータ・スクリプトを除いて福岡市版（段階1）を構築
- 2026-12-21: `yosan-view-fukuoka-pref` の段階2汎用化（PR #40 / コミット `506176c`）を反映し、福岡市の基金データ（段階2）を追加
- 2026-12-21: `yosan-view-fukuoka-pref` の段階3汎用化（PR #41）を反映し、福岡市の財政の指標データ（段階3: H28〜R7・20政令市比較）を追加
- 2026-12-21: `yosan-view-fukuoka-pref` の段階4汎用化（PR #42）を反映し、福岡市の R8 6月補正データ（段階4）を追加
- 2026-12-21: `yosan-view-fukuoka-pref` の段階5・6汎用化（PR #43）を反映し、福岡市の R8 当初予算・6月補正を目単位の詳細データ（段階5・6）へ移行
- 2026-12-21: `yosan-view-fukuoka-pref` の段階7汎用化（PR #44）を反映し、福岡市の特別会計13会計（当初・6月補正の市債管理特別会計・純計）を追加（段階7）
- 2026-12-21: `yosan-view-fukuoka-pref` の段階8汎用化（PR #45）を反映し、福岡市の公営企業会計6会計（第3条・第4条および補填財源）を追加（段階8）
- 2026-12-21: `yosan-view-fukuoka-pref` の段階9汎用化（PR #46）を反映し、福岡市の令和7年度決算（14会計・1円単位）を追加（段階9）
- 2026-12-22: `yosan-view-fukuoka-pref`（PR #47・#48）を `scripts/local-gov/sync-upstream.sh` で取り込み、別自治体向け fork ガイドと `index.json` の `about` 外出しを反映
- 2026-12-22: `yosan-view-fukuoka-pref`（PR #49）を `scripts/local-gov/sync-upstream.sh` で取り込み、`FUND_RULES['fukuoka-city']` を反映。あわせて R8 補正（6月追加・9月）、財政調整基金推移（`reserve`）、基金運用状況審査意見（`audits`）、Python 回帰テストを追加

別自治体向けに fork して使いたい場合は [docs/local-gov/knowhow/別自治体向けforkガイド.md](docs/local-gov/knowhow/別自治体向けforkガイド.md) を参照してください。

---

## ライセンス・運営

- ライセンス: [GNU Affero General Public License v3.0](LICENSE)（本家と同じ）
- 運営: バクモン（連絡先: [X @bakumon0907](https://x.com/bakumon0907)）
- 利用規約・プライバシーポリシーはサイトのフッターから
