/**
 * 地方版（local-gov）の共通 JSON 形式の型。
 * 設計: docs/local-gov/tasks/20261106_0841_共通JSON形式の設計.md
 *
 * 自治体ごとのデータパイプライン（scripts/local-gov/<自治体>/）が export で書き出し、
 * 共通のグラフ生成と画面がこれを読む。金額はすべて円の整数。
 */

/** 円の整数（千円の資料は ×1000 して持つ） */
export type Yen = number;

export const LOCAL_GOV_SCHEMA_VERSION = 1 as const;

/** 値の出典。画面で推計・修正の印を出すために値ごとに持つ */
export type ValueSource =
  | 'text' // テキスト PDF から抽出
  | 'ocr' // スキャン画像の OCR
  | 'textlayer' // 発行元が付けた文字層（OCR との突き合わせで採用）
  | 'correction' // 画像で確かめて修正表で直した
  | 'blank-as-zero' // 空欄を 0 とみなした（|本年度 − 前年度| = |比較| が成り立つときだけ）
  | 'inferred'; // 検算の式から逆算（裏付けのない推定。原則使わない）

export const VALUE_SOURCES: readonly ValueSource[] = ['text', 'ocr', 'textlayer', 'correction', 'blank-as-zero', 'inferred'];

export interface Value {
  v: Yen | null;
  src: ValueSource;
  /** 同じ値を出した読み取りの数（OCR の資料だけ。多数決） */
  agree?: number;
  /** 修正表の根拠など */
  note?: string;
}

export type AccountKind = 'general' | 'special' | 'enterprise';

export interface Account {
  /** 'general' / 'special:<slug>' / 'enterprise:<slug>' */
  id: string;
  kind: AccountKind;
  name: string;
  /** 公営企業会計だけ（公開前のサンキー図の足しと公営企業会計の設計 4.3） */
  enterprise?: {
    /**
     * 資本的収入が資本的支出に足りない額と、その補填財源の内訳（予算書の本体の第4条の文言。円）。
     * amount = items の合計 = 資本的支出 − 資本的収入。足りなくない会計にはない
     */
    capital_shortfall?: { amount: Yen; items: { name: string; amount: Yen }[]; source: { source: string; page: number } };
  };
}

export type Side = 'revenue' | 'expense';
export type Basis = 'initial' | 'supplementary' | 'settlement';

export interface NumberedName {
  no: number;
  name: string;
  /** 名前の出典（NameSource）。金額と違って名前は検算で確かめられないので、どこから取ったかを残す */
  name_src?: NameSource;
  /** name_src が search のとき、名前が見つかった資料の id（index.json の sources の id） */
  name_evidence?: string[];
}

/**
 * 名前の出典。強い順に
 * text: テキスト PDF の資料そのもの（計上額調など）/ reference: 別資料・別年度のテキスト（R6 決算・節番号の正式な節名）と照合 /
 * search: 手元のテキスト資料の全文に同じ名前がある（name_evidence に資料）/ readings: 独立した読み取りの2つ以上が一致 /
 * correction: 画像で確かめて修正表に記録 / ocr: 裏付けなし（画面で印を付ける）
 */
export type NameSource = 'text' | 'reference' | 'search' | 'readings' | 'correction' | 'ocr';
export const NAME_SOURCES: readonly NameSource[] = ['text', 'reference', 'search', 'readings', 'correction', 'ocr'];

/**
 * 節番号の出典。ocr: 説明書の OCR（旧 OCR を含む）/ textlayer: 発行元の文字層 / correction: 画像で確かめて修正表に記録 /
 * text: テキスト PDF の説明書（R8 の補正予算のうちテキストの回）
 */
export type SetsuNoSource = 'ocr' | 'textlayer' | 'correction' | 'text';
export const SETSU_NO_SOURCES: readonly SetsuNoSource[] = ['ocr', 'textlayer', 'correction', 'text'];

/** 名前とその出典（事項・節・細節） */
export interface NameWithSource {
  name: string;
  name_src?: NameSource;
  name_evidence?: string[];
}

/** 説明欄の ○事項 */
export interface Item extends NameWithSource {
  amount: Value;
  /** 入れ子の内訳は親の添字（items 配列の中の位置） */
  parent?: number;
  /** 「職員費 293人」の人数 */
  headcount?: number;
  /** 1事項で金額の記載なし（目の額を当てた） */
  no_amount_printed?: boolean;
  links?: { kind: '施策別資料' | '行政評価'; id: string; match: 'amount+name' | 'name' }[];
  /** 補正後（当初 + Σ補正）で、当初になく補正で加わった事項（その回の名前。例「9月補正（第3号）」） */
  added_in?: string;
}

export interface Setsu extends NameWithSource {
  /** 節の番号。読めなかったときは null（並び順の番号をこしらえない） */
  no: number | null;
  /** no の出典（no が null のときはない） */
  no_src?: SetsuNoSource;
  amount: Value;
  sub?: (NameWithSource & { amount: Value })[];
  /** 補正後で、当初になく補正で加わった節 */
  added_in?: string;
}

export interface Funding {
  national: Value; // 国庫支出金
  bond: Value; // 地方債
  other: Value; // その他
  general: Value; // 一般財源
}

/** 行（正規化データの1行）。通常は目単位、granularity: 'kan' のときは款単位（kou・moku を持たない）。階層は入れ子でなく項目として持つ */
export interface MokuRow {
  /** `<会計ID>/<歳入歳出>/<款>-<項>-<目>`（granularity: 'kan' のときは `<会計ID>/<歳入歳出>/<款>`）。その年度の番号 */
  id: string;
  account: string;
  side: Side;
  /** 公営企業会計だけ */
  enterprise_section?: '収益的' | '資本的';
  kan: NumberedName;
  /** 項（granularity: 'kan' のときは持たない） */
  kou?: NumberedName;
  /** 目。前年度にだけあった目（previous_only）は番号が印字されないので no は null（ID は `…-p<項の中の順>`）。granularity: 'kan' のときは持たない */
  moku?: Omit<NumberedName, 'no'> & { no: number | null };
  /**
   * 前年度にだけあった目（当初予算。本年度が空欄で番号の印字がない。R8 の知事選挙費など）。
   * 番号をこしらえると、補正で新しく設けた目と同じ番号になる（R8 8月専決「3 県議会議員補欠選挙費」）ので、ID を p<n> にする
   */
  previous_only?: true;
  /** 本年度（予算）／補正額（補正）／支出済額（決算） */
  amount: Value;
  previous?: Value; // 前年度（当初予算）
  before?: Value; // 補正前の額（補正）
  after?: Value; // 計（補正）
  budget_current?: Value; // 予算現額（決算）
  /**
   * 予算現額の内訳（決算の歳出の目。決算事項別明細書の目の行）。和は予算現額。
   * initial: 当初予算額 / supplementary: 補正予算額（減額は負） / carried_in: 前年度からの繰越（継続費及び繰越事業費繰越額） /
   * reserve_and_transfer: 予備費支出及び流用増減額（減は負） / elastic: 弾力条項適用額（特別会計。0 なら持たない）。
   * 設計: docs/local-gov/tasks/20261129_2158_基金のR8試算と予算現額の内訳の設計.md 3章
   */
  budget_parts?: { initial: Value; supplementary: Value; carried_in: Value; reserve_and_transfer: Value; elastic?: Value };
  carried_over?: Value; // 翌年度繰越額（決算）
  unused?: Value; // 不用額（決算）
  funding?: Funding; // 財源内訳（歳出）
  items?: Item[];
  setsu?: Setsu[];
  department?: { name: string; via: string };
  /**
   * 部局ごとの内訳（決算。1つの目が複数の部局にまたがる。R6 で 234目のうち 6目）。4列の合計は目の値と一致する。
   * 決算の内容・不用額の内容は部局ごとに資料にあるので、ここに持つ
   */
  by_department?: {
    name: string;
    amount: Value;
    budget_current: Value;
    carried_over: Value;
    unused: Value;
    explanation?: Explanation;
  }[];
  /** 決算の内容・不用額の内容（決算。部局の内訳がない目＝特別会計はここに持つ） */
  explanation?: Explanation;
  /** 会計間の繰出し・繰入れ（純計で重複を除くための印） */
  transfer?: { to_account?: string; from_account?: string };
  /** 「○○課所管」「事業費支弁職員 2人」などの注記 */
  notes?: string[];
  pages: { source: string; page: number }[];
  /** 補正後（当初 + Σ補正）で、当初になく補正で新しく設けた目（その回の名前） */
  added_in?: string;
  /** 補正後で、この目を動かした補正の回と補正額（古い順） */
  supplements?: { round: string; amount: Value }[];
}

/** 決算の目の説明（概要説明書の「決算の内容」「不用額の内容」の文） */
export interface Explanation {
  /** 決算の内容（主な使い道。例「人件費 運営費 財産管理費」） */
  content?: string;
  /** 不用額の内容（主に何が余ったか。例「人件費 （120,825千円）」） */
  unused?: string;
}

/** 決算の歳入（会計 × 款）。特別会計の歳入は資料に款までしかないので、一般会計もそろえて款の単位で持つ */
export interface RevenueByKan {
  account: string;
  kan: NumberedName;
  amount: Value; // 収入済額
  budget_current: Value; // 予算現額
  assessed: Value; // 調定額
  deficit_loss: Value; // 不納欠損額
  uncollected: Value; // 収入未済額
  /** 過誤納金（収入済額の内数）。調定額 = 収入済額 − 過誤納金 + 不納欠損額 + 収入未済額 */
  overpaid?: Value;
}

export interface CheckSummary {
  rows: number;
  all_ok: number;
  rules: Record<string, number>;
  external?: Record<string, string>;
  /**
   * agree_2plus: 多数決（OCR の資料の3つの読み取り）で、2通り以上が同じ値だった値の割合。
   * confirmed_by_image: 裏付けが1通り以下だったが、画像で確かめて修正表に記録した値の数
   */
  /**
   * name_engines: 名前の候補に使った読み取り（「データについて」で使った OCR と帰属の表示を出す。NDLOCR-Lite は CC BY 4.0）
   */
  readings?: { agree_2plus: number; confirmed_by_image?: number; name_engines?: string[] };
  corrections?: number;
}

/**
 * 一般財源の中身の行の根拠の強さ。revenue_kan: 歳入の款そのもの（データの歳入の目から足す）/
 * matched: 財源内訳の差と歳入の目・節が千円の位まで一致 / summed: 財源の名前ごとの足し上げから求めた額 / residual: 合計からの差し引き
 */
export type GeneralFundBasis = 'revenue_kan' | 'matched' | 'summed' | 'residual';
export const GENERAL_FUND_BASES: readonly GeneralFundBasis[] = ['revenue_kan', 'matched', 'summed', 'residual'];

export interface GeneralFundRow {
  label: string;
  /** 円 */
  amount: number;
  basis: GeneralFundBasis;
  /** revenue_kan の款の番号 */
  kan?: number;
  /** 組み替えの元の歳入の目の ID */
  refs?: string[];
  /** 差し引き（residual）の款ごとの内訳（款の番号・円。合計 = amount）。款ごとの概算で分けたもの（かんたんの図の点線の帯） */
  split?: { kan: number; amount: number }[];
}

/** 歳入の款 → 財源 の帯（かんたんの図の3列。general_fund.py の build_flows） */
export interface GeneralFundFlow {
  /** 一般会計の歳入の款の番号と名前 */
  kan: number;
  kan_name: string;
  funding: 'national' | 'bond' | 'other' | 'general';
  /** 円 */
  amount: number;
  /** 概算（差し引きを款ごとの概算で分けた帯） */
  estimated?: true;
}

export interface GeneralFund {
  rows: GeneralFundRow[];
  /** 歳入の款 → 財源 の帯。財源ごとの合計 = 歳出の財源内訳の合計、款ごとの合計 = 歳入の款の額（書き出しと validate.ts で確かめる） */
  flows?: GeneralFundFlow[];
  /** 円。一般会計の歳出の目の財源内訳の一般財源の合計と一致する */
  total: number;
  /** 組み替えの説明（「データについて」に出す） */
  notes: string[];
  /** 説明書で確かめた日 */
  checked_on: string;
}

/** 基金の区分（財産に関する調書の行。現金・有価証券・一般会計貸付金・美術作品・備蓄物資など）。円 */
export interface FundHolding {
  kind: string;
  /** 前年度末現在高 */
  start: Yen;
  /** 決算年度中増減高 */
  change: Yen;
  /** 決算年度末現在高（3月31日） */
  end: Yen;
  /** 出納整理期間中増高（4〜5月） */
  closing_change: Yen;
  /** 出納閉鎖日現在高（5月31日） */
  after_closing: Yen;
}

export interface FundYearValue {
  /** 年度（西暦。2024 = 令和6年度） */
  year: number;
  /** 年度末現在高（円） */
  end: Yen;
  src: 'text' | 'ocr';
}

export interface FundItem {
  /** 「福岡県」を除いた名前（「財政調整基金」） */
  name: string;
  /** stock: 積立基金 / operating: 定額の資金を運用する基金 */
  kind: 'stock' | 'operating';
  /** 調書の番号（積立・運用それぞれの中の順） */
  no: number;
  holdings: FundHolding[];
  /** 区分の合計（年度末・出納閉鎖日） */
  end: Yen;
  after_closing: Yen;
  history: FundYearValue[];
  /** 改称前の名前（推移はつないである） */
  renamed_from?: string[];
  /** 設置目的（基金概況調書などに直接載る自治体用） */
  purpose?: string;
  /** 所管課・所管局（基金概況調書などに直接載る自治体用） */
  owner?: string;
  /** 調書の額がすべて「－」（OCR の年度は額の行がない） */
  no_figures?: true;
}

export interface FundTotals {
  year: number;
  fiscal_adjustment: Yen;
  debt_reduction: Yen;
  other: Yen;
  src: 'text' | 'ocr';
}

/** 基金の現在高（決算のファイルだけ。財産に関する調書。地方版の基金の設計） */
export interface LocalFunds {
  as_of: { year: number; label: string };
  items: FundItem[];
  /** 年度ごとの全基金の年度末現在高の合計（廃止した基金を含む） */
  totals: FundTotals[];
  /** 取り込んだ調書（年度・sources.json の id・テキストか OCR か） */
  /** partial: その年度の間に廃止した基金だけを取り込んだ調書（ほかの基金は次の年度の調書の前年度末） */
  statements: { year: number; label: string; source: string; src: 'text' | 'ocr'; partial?: true }[];
  notes: string[];
  checks: { signs_fixed: number; names_fixed: number };
}

/** 前年度にだけあった款（LocalBudgetFile.previous_only_kan） */
export interface PreviousOnlyKan {
  account: string;
  side: Side;
  /** 番号は持たない（本年度の番号がない） */
  kan: { name: string };
  previous: Value;
  pages: { source: string; page: number }[];
}

/** 決算の歳出節別一覧（款単位の決算でも、審査意見書などから節別合計が取れる自治体用。1円単位） */
export interface SettlementSetsuRow {
  /** 'general'（一般会計）または 'special'（特別会計合計）。画面の一般会計／全会計に合わせて集計する */
  scope: 'general' | 'special';
  no: number;
  name: string;
  amount: Value;
  previous?: Value;
  pages: { source: string; page: number }[];
}

export interface LocalBudgetFile {
  schema_version: typeof LOCAL_GOV_SCHEMA_VERSION;
  gov_id: string;
  year: number;
  year_label: string;
  basis: Basis;
  /** 行の単位。省略時は 'moku'（目単位）。総括表など款までしかないデータは 'kan'（項・目を持たない） */
  granularity?: 'moku' | 'kan';
  supplementary?: { round: string; kind: '定例' | '追加提案' | '専決'; bill_no?: string; date?: string };
  unit_source: '千円' | '円';
  accounts: Account[];
  rows: MokuRow[];
  /** 決算の歳入（会計 × 款）。決算の行は歳出の目だけなので、歳入はここに持つ */
  revenue_by_kan?: RevenueByKan[];
  /** 決算の歳出節別（款単位の決算で節別合計だけ取れる場合。scope ごとの合計 = 当該会計の支出済額） */
  settlement_by_setsu?: SettlementSetsuRow[];
  /**
   * 前年度にだけあった款（当初予算）。本年度は空欄で、款の番号も明細のページもなく、総括表にだけ載るので行にしない
   * （項・目をこしらえない）。前年度の額にだけ使う（R8: 県営埠頭施設整備運営事業特別会計の財産収入 2,530千円）。
   * 設計: docs/local-gov/tasks/20261128_1339_前年度にだけあった款をデータに足す設計.md
   */
  previous_only_kan?: PreviousOnlyKan[];
  checks: CheckSummary;
  /**
   * 一般会計の歳出の財源内訳の「一般財源」の中身（当初予算。組み替えを調べた年度だけ。一般財源の中身の設計）。
   * 補正後（composed）では外す（一般財源の額が変わる）。説明文だけ composed.funding_notes に残る
   */
  general_fund?: GeneralFund;
  /**
   * 補正の回の「歳入の款 → 財源」の帯（補正のファイルだけ。額はその回の増減で符号あり。書き出しが財源ごとの合計を
   * 歳出の財源内訳の増減と照合したもの。作れない回は書かない）。設計: docs/local-gov/tasks/20261204_1614_かんたんの図を補正後に広げる設計.md
   */
  supplementary_flows?: GeneralFundFlow[];
  /** 基金の現在高と推移（決算のファイルだけ） */
  funds?: LocalFunds;
  /**
   * 補正後（当初 + Σ補正）として画面で組み立てたデータだけに付く（ファイルには書かない。app/lib/local-gov/supplement.ts）。
   * basis は 'initial' のまま（図の組み立ては当初と同じ）。rows の amount は補正後の額、before は当初の額
   */
  composed?: {
    through: string;
    rounds: { round: string; kind: string }[];
    /** 当初の general_fund.notes（財源内訳と歳入の款の違いの説明。補正後でも当てはまる。general_fund 自体は外す） */
    funding_notes?: string[];
    /**
     * 補正後の「歳入の款 → 財源」の帯（当初の general_fund.flows ＋ 各回の supplementary_flows。かんたんの図の3列）。
     * 合計の照合が通ったときだけ置く（通らなければ、かんたんの図は今の2列）
     */
    flows?: GeneralFundFlow[];
    /** 当初の差し引きの款ごとの概算（かんたんの図の凡例の概算の分。補正で変わらない） */
    estimated_parts?: { kan: number; amount: number }[];
  };
}

/**
 * 資料の使い道（「データについて」の資料と設計書の関連図がまとまりごとに数える）。
 * 設計: docs/local-gov/tasks/20261206_1337_データについてのページに資料と設計書の関連図を載せる設計.md 3.2。
 * 福岡県の書き出しの SOURCE_USE_RULES と同じ値
 */
export type SourceUse = 'initial' | 'supplementary' | 'settlement' | 'names' | 'fund' | 'indicator' | 'audit';
export const SOURCE_USES: readonly SourceUse[] = ['initial', 'supplementary', 'settlement', 'names', 'fund', 'indicator', 'audit'];

export interface SourceDocument {
  id: string;
  title: string;
  url: string;
  sha256: string;
  retrieved: string;
  /** 使い道（1つ以上。決算の資料は決算と名前の裏付けの両方）。ない自治体のデータでは関連図の上段を出さない */
  use?: SourceUse[];
}

export interface AboutMethodDoc {
  /** 「数字の作り方」の説明本文 */
  summary: string;
  /** 検算項目の箇条書き（省略可） */
  checks?: string[];
  /** 検算の箇条書きの前の導入文（省略時は既定文言） */
  checks_intro?: string;
}

/** 自治体ごとの「データについて」画面の資料・検算説明（index.json の about で外出しする。省略時は既定文言） */
export interface LocalGovAboutConfig {
  initial?: AboutMethodDoc;
  settlement?: AboutMethodDoc;
  enterprise?: AboutMethodDoc;
  funding_intro?: string;
}

/** 関連する外部サイトへのリンク（自治体ごとに index.json で設定。省略時は表示しない） */
export interface LocalGovExternalLinks {
  /** 事務事業評価・KPI 分析ページなど */
  evaluation?: {
    /** ボタン・見出しのラベル（例: '事務事業分析（R7・277事業）'） */
    label: string;
    /** 短い説明 */
    description?: string;
    /** 一覧ページの URL */
    url: string;
    /** 所管局で絞り込むクエリキー（例: 'bureau'。省略時はそのまま url へ遷移） */
    bureau_param?: string;
    /** 個別事業一覧 JSON のファイル名（LocalEvaluationProjectsFile。設定すると目の詳細パネルに個別事業への直リンクを並べる） */
    projects_file?: string;
  };
}

export interface EvaluationMetric {
  dir: 'up' | 'flat' | 'down' | 'none';
  label?: string;
}

export interface EvaluationProject {
  name: string;
  bureau: string;
  dept?: string;
  url: string;
  kpi?: EvaluationMetric;
  eff?: EvaluationMetric;
}

/** 外部の事務事業評価サイトの個別事業一覧（evaluation-projects.json） */
export interface LocalEvaluationProjectsFile {
  schema_version: typeof LOCAL_GOV_SCHEMA_VERSION;
  gov_id: string;
  year: number;
  year_label: string;
  source_url: string;
  projects: EvaluationProject[];
}

export interface LocalGovIndex {
  schema_version: typeof LOCAL_GOV_SCHEMA_VERSION;
  gov: {
    id: string;
    name: string;
    kind: 'prefecture' | 'municipality';
    population?: { value: number; as_of: string; source: string }[];
  };
  /** ファイルがあるデータだけ（latest = 当初 + Σ補正 は画面で組み立てるので書かない。共通 JSON 形式の設計 3.1・5章） */
  datasets: { year: number; label: string; basis: Basis; file: string; status: 'verified' | 'partial' }[];
  /** 基金一覧・推移の独立ファイル（LocalFundsFile。決算ファイルに funds がない自治体で使う） */
  funds?: string;
  /** 三基金の推移と見込み・財政の指標のファイル（LocalFiscalFile。ないときは画面の区画を出さない） */
  fiscal?: string;
  /** 「データについて」画面の自治体固有の資料・検算説明（省略時は既定文言） */
  about?: LocalGovAboutConfig;
  /** 関連する外部サイトへのリンク（事務事業評価など。省略時は表示しない） */
  external_links?: LocalGovExternalLinks;
  /** 目・事項の過去推移ファイル（LocalMokuHistoryFile。省略時は推移グラフを出さない） */
  moku_history?: string;
  sources: SourceDocument[];
}

/** 1つの目（およびその説明欄の事項・節・細節）の年度別予算額推移 */
export interface MokuHistoryEntry {
  /** 西暦年度（文字列）→ 目の本年度予算額（円） */
  years: Record<string, Yen>;
  /** 親レベルの事項名 → { 西暦年度: 事項額（円） } */
  items?: Record<string, Record<string, Yen>>;
  /** 節名 → { years: 節額推移, sub?: { 細節名: 細節額推移 } }（18. 負担金、補助及び交付金 などの内訳を含む） */
  setsu?: Record<string, { years: Record<string, Yen>; sub?: Record<string, Record<string, Yen>> }>;
}

/** 目・事項の複数年度推移ファイル（moku-history.json） */
export interface LocalMokuHistoryFile {
  schema_version: typeof LOCAL_GOV_SCHEMA_VERSION;
  gov_id: string;
  /** 収録年度（昇順。例: [2023, 2024, 2025, 2026]） */
  years: number[];
  /** キー: `${account}/${side}/${kan.name}/${kou.name}/${moku.name}` */
  entries: Record<string, MokuHistoryEntry>;
}

/** 独立した基金ファイル（funds.json。決算ファイルがない段階でも基金タブを表示するための入れ物） */
export interface LocalFundsFile {
  schema_version: typeof LOCAL_GOV_SCHEMA_VERSION;
  gov_id: string;
  funds: LocalFunds;
}

/**
 * 三基金（財源調整分）の推移と見込み・財政の指標（fiscal-indicators.json）。
 * 設計: docs/local-gov/tasks/20261128_1646_基金と財政の指標のタブの設計.md 3章。金額は円
 */
export interface LocalFiscalFile {
  schema_version: typeof LOCAL_GOV_SCHEMA_VERSION;
  gov_id: string;
  /** 比べる相手の集団（省略時は 47都道府県）。政令市なら { label: '20政令市', count: 20 } */
  peer_group?: { label: string; count: number };
  /** 三基金の推移と見込み（財政改革プラン等の目標がある自治体だけ） */
  reserve?: {
    /** 「財政調整基金等三基金（財源調整分）」 */
    label: string;
    /** 内訳の名前（history の parts の並び） */
    parts: string[];
    /** 年度末残高の実績（基金積立状況。出納整理期間の分を含む） */
    history: { year: number; total: Yen; parts: Yen[]; source: string; page: number }[];
    /** 県の公式の見込み（当初予算の概要。補正・決算で変わる） */
    outlook: { year: number; total: Yen; as_of: string; source: string; page: number } | null;
    /** 財政改革プランの目標（下限〜上限） */
    target: { year: number; min: Yen; max: Yen; plan: string; source: string; page: number } | null;
  };
  indicators: FiscalIndicator[];
  /**
   * 最新の年度の基金ごとの年度末残高（基金積立状況。出納閉鎖日）。各基金の詳細グラフの棒と、次の年度末の試算の元。
   * name は財産に関する調書の基金の名前（「福岡県」を除く）に結んだもの。調書の後に設けた基金は入れない。
   * differs: 調書と数え方が違う基金（棒を出さない理由）。設計: docs/local-gov/tasks/20261129_2158_基金のR8試算と予算現額の内訳の設計.md 2章
   */
  fund_balances?: {
    year: number;
    source: string;
    page: number;
    /** purpose: 設置目的・owner: 所管（「総務部 財政課」）。同じ資料の purpose_page ページ目の表から読む */
    items: { name: string; end: Yen; differs?: string; purpose?: string; owner?: string }[];
    purpose_page?: number;
    /** 調書の後に設けた基金（予算にだけある行）の設置目的。name は予算の積み立て・取り崩しから読んだ名前 */
    new_funds?: { name: string; purpose: string; owner: string }[];
  };
  /**
   * 外部の検査・監査の結果（手で書いた表を、書き出しが出典のページの文字で確かめたもの）。
   * 設計: docs/local-gov/tasks/20261204_0418_会計検査院の指摘と基金の設置目的の設計.md
   */
  audits?: LocalAudit[];
}

export interface LocalAudit {
  id: string;
  body: '会計検査院' | '監査委員' | '包括外部監査';
  /** 報告書の名前（「令和7年度決算検査報告」） */
  report: string;
  date: string;
  title: string;
  /** 種類（「不当事項」「改善の処置を要求したもの」「審査の意見」など） */
  kind: string;
  /** 指摘（直すよう求められた）なら true。指摘のない審査の結果は false */
  finding: boolean;
  ministry?: string;
  amount?: Yen;
  amount_label?: string;
  summary: string;
  source: string;
  page: number;
  /** 関係する基金（調書の名前） */
  funds: string[];
  /** 基金との結びつきの断り（報告に基金の名前がないときなど） */
  fund_note?: string;
  /** 基金の残高のうち、検査が調べた分と、そのうち使う見込みがないとされた分（年度末。詳細グラフの棒の中に描く） */
  breakdown?: { year: number; checked: Yen; checked_label: string; unused: Yen; unused_label: string };
}

export interface FiscalIndicator {
  key: 'fiscal_capacity' | 'current_balance' | 'debt_service' | 'future_burden';
  label: string;
  unit: '' | '%';
  /** 良い方の向き（順位を数える向き）。財政力指数は高い方、ほかは低い方 */
  good: 'high' | 'low';
  /** 早期健全化基準（実質公債費比率 25・将来負担比率 400。ほかは null） */
  threshold: number | null;
  /** median: 47都道府県の中央値。rank: 良い方から数えた順位。of: 値のある団体の数 */
  values: { year: number; value: number; median: number; rank: number; of: number; source: string }[];
}

/** 画面用のグラフ。正規化データから画面で組み立てる（app/lib/local-gov/graph.ts。ファイルにはしない） */
export interface LocalGraph {
  schema_version: typeof LOCAL_GOV_SCHEMA_VERSION;
  gov_id: string;
  year: number;
  basis: 'initial' | 'latest' | 'settlement';
  /** 列の一覧。見方ごとに app/lib/local-gov/graph.ts が決める（例: 財源 / 款 / 項 / 目 / 事項） */
  columns: {
    key: string;
    label: string;
    /** 箱のラベルに金額を出さない（真ん中の列で名前が長く、隣の列に重なるとき。金額はツールチップで見る） */
    hideAmount?: boolean;
  }[];
  nodes: { id: string; col: string; name: string; value: Yen; row?: string; flags?: string[] }[];
  edges: { source: string; target: string; value: Yen }[];
  /** gross: 総計。net: 純計（会計間の繰入れの重複を除いた額）。今は省く（純計は画面が app/lib/local-gov/totals.ts の netTotal で計算する） */
  totals: { gross: Yen; net?: Yen };
}
