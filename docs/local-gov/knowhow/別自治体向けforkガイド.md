# 別自治体向け Fork ガイド（予算ビュー地方版）

> このガイドは、地方版「予算ビュー」（[bakumon1107/yosan-view-fukuoka-pref](https://github.com/bakumon1107/yosan-view-fukuoka-pref) の `local-main` ブランチ）を別の都道府県・市区町村向けに fork して立ち上げるための手順書です。
> 福岡県版（スキャン PDF + OCR）と福岡市版（[yosan-view-fukuoka-city](https://github.com/bakumon1107/yosan-view-fukuoka-city)、テキスト PDF・全9段階）の実装経験をもとにまとめています。

---

## 0. 最初に確認すること（ライセンス・原則）

本リポジトリは本家「[政府予算ビュー](https://github.com/team-mirai-volunteer/rs-vis)」（AGPL-3.0）をもとに作成されています。fork して公開する際は、次を必ず守ってください。

1. **AGPL-3.0 第13条（ソースコード公開）**
   - 公開するサイトから、**あなた自身が稼働させている公開リポジトリの URL** へリンクしてください（`app/lib/local-gov/site.ts` の `repoUrl`）。本家の URL のままでは要件を満たしません。
2. **非公式の明記と独自サイト名**
   - 政党や自治体の公式サービスではないことを明記し、サイト名・説明・運営者連絡先を自分のものに変更してください（`app/lib/local-gov/site.ts`）。
3. **推計・按分をしない（検算 0 円一致の原則）**
   - 金額は自治体の公式資料に印字された数字だけを使い、**推計や按分はしません**。
   - すべてのデータファイルは `app/lib/local-gov/validate.ts`（`npm test`）で合計・財源内訳・補正の鎖・決算の収支を 1 円単位で検算し、誤差が 1 円でもあれば公開しません。
4. **原本 PDF・Excel はリポジトリに入れない**
   - 原本資料はリポジトリ外（例: `~/data/<自治体ID>/pdf/`）に置き、リポジトリには抽出スクリプト・正規化 JSON・`sources.json`（公式 URL と SHA-256）だけをコミットします。

---

## 1. fork する前の資料調査

作業を始める前に、[自治体データ調査の手順](./自治体データ調査の手順.md) に沿って対象自治体の公開資料を確認します。特に次の3点が作業量を大きく左右します。

| 確認項目 | 確認のしかた | 福岡市版での実例 |
|---|---|---|
| **予算案説明書がテキスト PDF かスキャンか** | `pdftotext -layout` で文字が抜けるか確認 | テキスト PDF だったため OCR 不要。`pdftotext -tsv` + `pdfplumber` の罫線で全目・節・事項を誤差 0 円で抽出できた |
| **総括表に款ごとの財源内訳があるか** | 説明書の冒頭（総括表）を見る | 総括表だけで段階1（かんたん3列図）が作れるため、明細を読む前に公開まで到達できた |
| **決算の 1 円単位表がどこにあるか** | 財政局のページだけでなく、**監査委員の「決算審査意見書」**の巻末一覧表も探す | 財政のあらましは千円丸め、局別決算説明資料は3局がスキャン画像だったが、監査委員の審査意見書巻末に全14会計の1円単位確定表があった |

---

## 2. リポジトリの用意

GitHub 上で [bakumon1107/yosan-view-fukuoka-pref](https://github.com/bakumon1107/yosan-view-fukuoka-pref) を fork し（リポジトリ名例: `yosan-view-<自治体ID>`）、手元に clone します。

```bash
git clone https://github.com/<あなたのアカウント>/yosan-view-<自治体ID>.git
cd yosan-view-<自治体ID>

# デフォルトリポジトリを自分の fork に設定（PR 作成先の誤爆防止）
gh repo set-default <あなたのアカウント>/yosan-view-<自治体ID>

# 本家（共通コア）を upstream として登録
git remote add upstream https://github.com/bakumon1107/yosan-view-fukuoka-pref.git
```

次に、福岡県のデータ・抽出スクリプトを外して自分の自治体用の場所を作ります。

```bash
rm -rf public/data/local-gov/fukuoka-pref scripts/local-gov/fukuoka-pref
mkdir -p public/data/local-gov/<自治体ID> scripts/local-gov/<自治体ID>
npm ci
```

---

## 3. 自治体設定と GitHub Pages の設定

### 3-1. `app/lib/local-gov/site.ts` に自治体を追加

`LOCAL_SITE_CONFIGS` に自分の自治体 ID（例: `'sapporo-city'`）のエントリを追加します。

- `govId`: URL・データディレクトリ名と一致させる（`/local/<govId>`、`public/data/local-gov/<govId>/`）
- `govName`: 自治体名（例: `'札幌市'`）
- `siteName`: サイト名（例: `'予算ビュー＠札幌市'`）
- `repoUrl`: **自分の公開リポジトリ URL**（AGPL-3.0 必須）
- `operator`: 運営者名・連絡先 URL

### 3-2. `.github/workflows/pages-local.yml` を書き換える

ワークフロー内の環境変数を自分の自治体向けに変更します。

```yaml
env:
  NEXT_PUBLIC_SITE_EDITION: local
  NEXT_PUBLIC_LOCAL_GOV_ID: <自治体ID>
  NEXT_PUBLIC_BASE_PATH: /yosan-view-<自治体ID>
```

### 3-3. GitHub Pages を有効化する

GitHub のリポジトリ設定 **Settings → Pages → Build and deployment → Source** を **GitHub Actions** に変更します。以降、`local-main` へ push すると自動で `validate` → `build` → `deploy` が走り、`https://<アカウント>.github.io/yosan-view-<自治体ID>/` に公開されます。

---

## 4. 段階的なデータ作成（小さく公開して広げる）

いきなり全明細（数百ページ）を読むのではなく、次の順で段階的に進めるのがおすすめです（福岡市版もこの順で構築しました）。

| 段階 | 作るファイル | 画面に出るもの |
|---|---|---|
| **段階1: 当初予算（かんたん）** | `2026-initial.json`（`granularity: "kan"`）＋ `index.json` | 一般会計の3列サンキー図（歳入の款 → 財源 → 歳出の款）とクリック時の内訳表 |
| **段階2: 基金** | `funds.json`（`index.json` に `"funds": "funds.json"`） | 基金残高の推移・設置目的・所管課 |
| **段階3: 財政の指標** | `fiscal-indicators.json`（`index.json` に `"fiscal": "fiscal-indicators.json"`） | 4指標の推移と全国/政令市などの中央値・順位（**ここで最初の公開が可能**） |
| **段階4: 補正予算（かんたん）** | `2026-supplementary-1.json`（`granularity: "kan"`） | 補正後のかんたん図と増減の表 |
| **段階5・6: 当初・補正（詳しく）** | `2026-initial.json`・`2026-supplementary-1.json` を目単位へ移行（`granularity` を省略） | 財源 → 款 → 項 → 目 → 事項のサンキー図、詳細パネル（節・細節・所管）※当初と補正は同時に目単位へ移行 |
| **段階7: 特別会計** | `2026-initial.json` に特別会計を追加（会計間繰入れに `transfer` を付与） | 全会計タブ（歳入の款 → 会計 → 款 → 項 → 目）と純計表示 |
| **段階8: 公営企業会計** | `2026-initial.json` に公営企業会計（第3条・第4条・補填財源）を追加 | 公営企業会計タブ（収益的・資本的収支と補填財源） |
| **段階9: 決算** | `2025-settlement.json`（`basis: "settlement"`） | 決算タブ（支出済額・翌年度繰越額・不用額・歳入決算） |

### 4-1. 共通ヘルパー（Python）

`scripts/local-gov/common/` に自治体非依存のユーティリティがあります。

- `parse_util.py`: 全角→半角正規化（`normalize_text`）、千円→円・`△` マイナス対応の金額パース（`parse_amount_sen`）
- `general_fund.py`: 歳入の款 → 財源4区分（国県支出金・地方債・その他・一般財源）の振り分け表（`funding/r8-initial.json`）からの `general_fund`・`supplementary_flows` 生成と 0 円一致検算

### 4-2. 「データについて」画面の説明文を `index.json` で外出しする

`public/data/local-gov/<自治体ID>/index.json` に `about` フィールドを書くと、コード（`app/local/[gov]/about/page.tsx`）を編集せずに自治体固有の資料名・検算説明を表示できます。

```json
"about": {
  "initial": {
    "summary": "〇〇市が公開している「令和8年度予算案説明書」（文字の入った PDF）から…",
    "checks": [
      "目ごとに: 財源内訳・節・細節・説明欄の事項の合計 = 本年度、本年度 − 前年度 = 比較",
      "予算書本体（第1表）の項の額と全項一致を確かめる"
    ]
  },
  "enterprise": {
    "summary": "公営企業会計は予算書本体（第3条・第4条）から款・項の予定額と補填財源を取り出しています。",
    "checks": ["款ごとの項の合計 = 款の額、補填財源 = 資本的支出 − 資本的収入"]
  },
  "settlement": {
    "summary": "〇〇市監査委員「決算審査意見書」巻末一覧表（1円単位）から取り出しています。",
    "checks": ["予算現額 = 支出済額 + 翌年度繰越額 + 不用額", "調定額 = 収入済額 + 不納欠損額 + 収入未済額"]
  },
  "funding_intro": "一般会計の見方の左端は歳出の財源内訳（国県支出金・地方債・その他・一般財源）…"
}
```

### 4-3. 参考実装

テキスト PDF 自治体（市区町村）の完全な実装例として、福岡市版リポジトリの抽出スクリプト一式を参照できます。

- `scripts/local-gov/fukuoka-city/extract_r8_detail.py`（一般会計＋特別会計13会計＋公営企業会計6会計）
- `scripts/local-gov/fukuoka-city/extract_r8_hosei.py`（6月補正）
- `scripts/local-gov/fukuoka-city/extract_funds.py`（基金36基金・38調書）
- `scripts/local-gov/fukuoka-city/extract_fiscal.py`（総務省 Excel からの財政指標・20政令市比較）
- `scripts/local-gov/fukuoka-city/extract_r7_settlement.py`（監査委員審査意見書からの1円単位決算）

### 4-4. スキャン画像 PDF が含まれる場合（福岡県版 OCR ノウハウの活用）

対象自治体の予算説明書や局別決算資料がスキャン画像 PDF の場合は、福岡県版で検証済みの OCR ノウハウ（[自治体データ調査の手順 6章](./自治体データ調査の手順.md#6-スキャン画像の表を-ocr-するとき福岡県-r8-予算説明書で検証)）を活用してください。

- **使うエンジン**: **`rapidocr`（3.x）の PP-OCRv6 small・日本語（`Rec.lang_type=japan`）** で数字・レイアウトを読み取り、日本語の名称確認に系統の違う **NDLOCR-Lite**（国立国会図書館、CC BY 4.0）を併用する。
- **使わないもの**: 古い中国語モデル（`rapidocr_onnxruntime` 1.4 / PP-OCRv4 中国語など）は日本の字形（総・繰・譲・災・県 など）を落としたり簡体字化するため**使わない**。
- **切り出し・検算の鉄則**: ページ一括ではなく罫線（OpenCV モルフォロジー）で**列ごとに切り出して OCR** し、300dpi・`det_limit_type="max", det_limit_side_len=2400, use_cls=False` で処理する。減額の `△` 落としや字欠けは必ず合計検算と別資料（予算書本体など）との突合せで検出する。
- **保存先**: OCR の中間結果や原本 PDF は `/tmp` に置かず、リポジトリ外の永続ディレクトリ（例: `~/data/<自治体ID>/`）に保存し、回帰テスト（[テストと回帰の運用](./テストと回帰の運用.md)）で再発を防ぐ。

---

## 5. 検証と公開

データを作ったら、自分の自治体用のテスト（例: `tests/local-gov-<自治体ID>.test.ts`）を追加し、`validateBudgetFile`・`validateAgainstIndex`・`validateFundsFile`・`validateFiscalFile` がすべてエラー 0 件・推定 0 件で通ることを確認します。

```bash
npm run typecheck
npm run lint
npm test
```

開発サーバーでの画面確認:

```bash
NEXT_PUBLIC_SITE_EDITION=local NEXT_PUBLIC_LOCAL_GOV_ID=<自治体ID> npm run dev
# → http://localhost:3000/local/<自治体ID>
```

---

## 6. 本家（upstream）の更新を取り込む

UI 改善やバグ修正を本家（`yosan-view-fukuoka-pref` の `local-main`）から取り込むときは、同梱の同期スクリプトを使います。自治体固有のデータ・抽出スクリプト・`site.ts`・`README.md`・ワークフローは上書きしません。

```bash
# まず差分だけ確認（安全）
bash scripts/local-gov/sync-upstream.sh --dry-run

# 問題なければ共通コアを取り込む
bash scripts/local-gov/sync-upstream.sh

# 検算・テストを通してコミット
npm run typecheck && npm run lint && npm test
git commit -m "chore: sync shared local-gov core from upstream"
```
