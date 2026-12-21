/**
 * 「データについて」の資料と画面の関連図。
 * 資料のまとまり（index.json の sources[].use）と、サイトの画面ごとの「元の資料」を作る純関数。
 * 1つの資料のまとまりが複数の画面の元になる（当初予算は補正後の図・基金の試算にも使う）ことで、資料どうしのつながりを見せる。
 * 設計: docs/local-gov/tasks/20261206_1538_関連図を資料どうしのつながりと画面の図にする設計.md
 */
import type { SourceDocument, SourceUse } from '@/types/local-gov';

export type ViewId = 'initial' | 'latest' | 'settlement' | 'simple' | 'funds' | 'indicators';

/** 資料のまとまり。how は箱に乗せたときの説明（どう読み取ったか） */
export const SOURCE_GROUP_LABEL: Record<SourceUse, { label: string; how: string }> = {
  initial: {
    label: '当初予算',
    how: '予算に関する説明書・予算書の本体・当初予算計上額調。スキャン画像の PDF を、読み方の違う複数の OCR で読み、合わないものは画像を見て確かめます',
  },
  supplementary: { label: '補正予算', how: '補正予算の議案と説明書（回ごと）。文字の入った PDF から取り出し、文字のない部分は OCR で読みます' },
  settlement: { label: '決算', how: '歳入歳出決算概要説明書・事項別明細書。文字の入った PDF から、印字された数字をそのまま取り出します' },
  names: {
    label: '名前の裏付け',
    how: '読み取った款・項・目や事項の名前を、これらの資料の文字の中から探して裏付けます（決算の資料も含みます）',
  },
  fund: { label: '基金', how: '財産に関する調書・基金積立状況（過去の年度の分も）。文字の入った PDF から取り出し、古い年度は OCR で読みます' },
  indicator: { label: '財政の指標', how: '総務省の主要財政指標一覧・財政状況資料集（Excel）から、数字をそのまま取り出します' },
  audit: { label: '監査・検査', how: '会計検査院の決算検査報告・監査委員の意見書・包括外部監査の報告書。該当の箇所を読み、基金に関わる指摘を拾います' },
};

/** 並び順（つながる資料を近くに置く） */
export const GROUP_ORDER: readonly SourceUse[] = ['initial', 'supplementary', 'names', 'settlement', 'fund', 'audit', 'indicator'];

/** 来た見方（「データについて」を開いたサンキー図の基準と年度）。画面の箱の行き先と、強調する箱を決める */
export interface ViewOrigin {
  basis: 'initial' | 'latest' | 'settlement';
  year: number;
  /** 補正予算のデータがある年度（index.json の datasets）。当初から補正後の図へ年度を引き継ぐのは、その年度に補正があるときだけ */
  supplementYears?: readonly number[];
}

/** 当初と補正後は同じ年度の予算（サンキー図のページも、この2つの切り替えでは年度を引き継ぐ） */
const sameYears = (a: ViewOrigin['basis'], b: ViewOrigin['basis']) => a === b || (a !== 'settlement' && b !== 'settlement');

/** サンキー図のクエリ。来た見方と同じ年度の基準なら年度も付ける（決算と予算は年度が違うので付けず、その基準の最新の年度を開く） */
function sankeyHref(gov: string, basis: ViewOrigin['basis'], from: ViewOrigin, mode?: 'simple') {
  const q = new URLSearchParams({ basis });
  // 補正のない年度の補正後の図へは年度を付けない（補正後の図は、補正のある最新の年度を開く）
  const noSupplement = basis === 'latest' && from.basis !== 'latest' && !(from.supplementYears ?? []).includes(from.year);
  if (sameYears(basis, from.basis) && !noSupplement) q.set('year', String(from.year));
  if (mode) q.set('mode', mode);
  return `/local/${gov}?${q.toString()}`;
}

/** 画面の元の資料の1つ。role は、その画面でその資料を何に使うか */
export interface ViewPart {
  use: SourceUse;
  role: string;
}

export interface ViewDef {
  id: ViewId;
  label: string;
  href: (gov: string, from: ViewOrigin) => string;
  /** その画面の元の資料 */
  parts: ViewPart[];
  /**
   * 主な資料。これがない自治体ではその画面を出さない（基金の資料がないのに、試算に使う当初予算だけで基金を出さない）。
   * ないもの（かんたんの図）は、元の資料のどれか1つがあれば出す
   */
  main?: SourceUse;
}

/** 画面。href は自治体の id と来た見方から組み立てる（basePath は Link が付ける） */
export const VIEWS: ViewDef[] = [
  {
    id: 'initial',
    label: '当初予算の図',
    href: (gov, from) => sankeyHref(gov, 'initial', from),
    main: 'initial',
    parts: [
      { use: 'initial', role: '金額と名前' },
      { use: 'names', role: '名前を確かめる' },
    ],
  },
  {
    id: 'latest',
    label: '補正後の図',
    href: (gov, from) => sankeyHref(gov, 'latest', from),
    main: 'supplementary',
    parts: [
      { use: 'initial', role: '当初の額' },
      { use: 'supplementary', role: '補正額を足す' },
      // 補正後は当初の目の名前をそのまま使う（名前は当初予算の書き出しで裏付け済み）
      { use: 'names', role: '名前を確かめる' },
    ],
  },
  {
    id: 'settlement',
    label: '決算の図',
    href: (gov, from) => sankeyHref(gov, 'settlement', from),
    main: 'settlement',
    parts:[{ use: 'settlement', role: '金額と名前' }],
  },
  {
    // かんたんの図は当初・補正後・決算のどれにもある。来た見方のかんたんの図を開く
    id: 'simple',
    label: 'かんたんの図',
    href: (gov, from) => sankeyHref(gov, from.basis, from, 'simple'),
    parts: [
      { use: 'initial', role: '当初予算の図と同じ' },
      { use: 'supplementary', role: '補正後の図と同じ' },
      { use: 'settlement', role: '決算の図と同じ' },
    ],
  },
  {
    id: 'funds',
    label: '基金',
    href: gov => `/local/${gov}/funds`,
    main: 'fund',
    parts: [
      { use: 'fund', role: '残高と出入り' },
      { use: 'initial', role: '今年度末の試算' },
      { use: 'supplementary', role: '今年度末の試算' },
      { use: 'audit', role: '指摘を添える' },
    ],
  },
  {
    id: 'indicators',
    label: '財政の指標',
    href: gov => `/local/${gov}/funds#indicators`,
    main: 'indicator',
    parts: [{ use: 'indicator', role: '指標の値' }],
  },
];

export interface SourceGroup {
  use: SourceUse;
  label: string;
  how: string;
  count: number;
}

export interface SourceMap {
  groups: SourceGroup[];
  /** 出す画面と、その元の資料（資料のあるまとまりだけ） */
  views: ViewDef[];
}

/** サンキー図の基準ごとの画面（データのない基準の画面は出さない） */
const BASIS_VIEW: Partial<Record<ViewId, 'initial' | 'supplementary' | 'settlement'>> = {
  initial: 'initial',
  latest: 'supplementary',
  settlement: 'settlement',
};

/**
 * 資料の一覧から関連図の資料のまとまりと画面を作る。使い道（use）のない資料しかない自治体は null（図を出さない）。
 * 資料が1点もないまとまりは出さず、画面の元の資料からも外す。元の資料が残らない画面は出さない。
 * bases（index.json の datasets にある基準）を渡すと、データのない基準の図（補正後・決算）を出さない
 */
export function buildSourceMap(sources: SourceDocument[], bases?: ReadonlySet<string>): SourceMap | null {
  const counts = new Map<SourceUse, number>();
  for (const s of sources) for (const u of new Set(s.use ?? [])) counts.set(u, (counts.get(u) ?? 0) + 1);
  if (counts.size === 0) return null;
  const groups = GROUP_ORDER.filter(u => counts.has(u)).map(u => ({ use: u, ...SOURCE_GROUP_LABEL[u], count: counts.get(u)! }));
  const hasBasis = (v: ViewId) => {
    const b = BASIS_VIEW[v];
    return !bases || !b || bases.has(b);
  };
  const views = VIEWS.filter(v => hasBasis(v.id) && (!v.main || counts.has(v.main)))
    .map(v => ({ ...v, parts: v.parts.filter(p => counts.has(p.use)) }))
    .filter(v => v.parts.length > 0);
  return { groups, views };
}

/** 資料がそのまとまりに入るか（資料の一覧で強調する行） */
export function sourceInGroup(s: SourceDocument, use: SourceUse): boolean {
  return (s.use ?? []).includes(use);
}
