/**
 * 地方版のサンキー図の「表示するグラフ」を、見方と選択から決める。純粋関数（HTTP・React なし）。
 * 設計: docs/local-gov/tasks/20261106_1327_地方版サンキー図の画面とグラフの設計.md 3.3・4.3
 *
 * - 最初は左の BASE_DEPTH 列（一般会計: 財源 → 款 → 項）を全体で出す
 * - 箱を選ぶと、選んだものに含まれる目だけから組み立て直したグラフ（buildLocalGraph の絞り込み）を作り、
 *   左の列ではその帯を元の色で重ね（ほかは灰色）、深い列（目・事項）は選んだものの分だけ開く
 * - 重ねる帯の値は組み立て直したグラフの値そのもの（按分しない）。帯の一部だけが選んだものに当たるとき
 *   （目を選んだときの 財源 → 款）は、その割合の太さで重ねる
 */
import type { LocalBudgetFile, LocalGraph } from '@/types/local-gov';
import { buildLocalGraph, edgeKey, type EnterpriseSection, type FundingKey, type LocalGraphFilter, type LocalGraphView } from './graph';
import { simpleFundingFlow } from './simple-flow';

/** 最初に出す列の数（深い列は選んだときだけ開く） */
export const BASE_DEPTH = 3;

export interface LocalGraphDisplay {
  /** 描くグラフ（左の列は全体、深い列は選んだものの分） */
  graph: LocalGraph;
  /** 選んだもの。なければ null */
  selected: { id: string; name: string; col: string } | null;
  /** 選んだときに元の色で重ねる帯の値（帯のキー → 値）。選んでいなければ空 */
  highlight: Map<string, number>;
  /** 選んだときに元の色で描く箱 */
  highlightNodes: Set<string>;
  /** 選んだ目の行の ID（詳細パネルに出す）。目・事項を選んだときだけ */
  row: string | null;
  /** 資料にない対応に色を付けなかったときの理由（図の上に出す）。なければ null */
  note: string | null;
  /** 列を絞ったとき（windowColumns）に外した左の列の数。列の色を広い幅と同じにするため、描画は元の列の位置で色を決める */
  colorOffset?: number;
  /**
   * 帯・箱を財源の色で塗る（かんたんの図の3列だけ。列の色の代わり）。funding: 帯のキー・財源の箱の ID → 財源、
   * estimated: 概算の帯のキー（縁を点線にする）。ない箱（歳入・歳出の款）は灰色
   */
  fundingColors?: {
    funding: Map<string, FundingKey>;
    estimated: Set<string>;
    groupedNames: string[];
    estimatedParts: { name: string; value: number }[];
    groupBelow: number;
  };
}

// 帯のキーは graph.ts と同じもの（描画・テストからはここ経由でも使える）
export { edgeKey };

/** 箱ごとの、入る色付きの帯の合計（into）と出る色付きの帯の合計（out）。まとめの順位・元の色の判定で使う */
function litTotals(graph: LocalGraph, highlight: Map<string, number>) {
  const into = new Map<string, number>();
  const out = new Map<string, number>();
  for (const e of graph.edges) {
    const h = highlight.get(edgeKey(e.source, e.target));
    if (!h) continue;
    into.set(e.target, (into.get(e.target) ?? 0) + h);
    out.set(e.source, (out.get(e.source) ?? 0) + h);
  }
  return { into, out };
}

/** 箱が選んだものに全部含まれるか（入る、左端は出る色付きの帯の合計が箱の額以上） */
function isWhole(id: string, value: number, lit: { into: Map<string, number>; out: Map<string, number> }) {
  const v = lit.into.has(id) ? lit.into.get(id)! : lit.out.get(id) ?? 0;
  return v > 0 && v >= value;
}

/** 右端の列の箱がこれより多ければ、上位だけを残して残りを「その他」にまとめる（設計書 4.3） */
export const TOP_N = 25;

/**
 * 右端の列（先へ帯の出ない箱）の箱が多いとき、金額の大きい上位 n 件（と keep の箱）を残し、残りを1つの「その他」にまとめる。
 * 帯は送り手ごとに足し合わせる。選んだ帯の重ね（highlight）も同じようにまとめる。途中の列はまとめない（先の帯が切れるため）
 */
export function aggregateTail(
  graph: LocalGraph,
  highlight: Map<string, number>,
  highlightNodes: Set<string>,
  n: number,
  keep: Set<string>,
  /** 最初の画面の列（深い列でない列）。この列が右端ならまとめない */
  entryCols: Set<string>
): { graph: LocalGraph; highlight: Map<string, number>; highlightNodes: Set<string> } {
  const hasOut = new Set(graph.edges.map(e => e.source));
  const lastCol = graph.columns.filter(c => graph.nodes.some(nd => nd.col === c.key)).at(-1)?.key;
  // まとめるのは選んで開いた深い列（最初の3列より右。一般会計の目・事項、全会計の項・目）だけ。
  // 最初の画面の右端（一般会計の項・全会計の款）は、選んで先を開く入口なのでまとめない
  if (!lastCol || entryCols.has(lastCol)) return { graph, highlight, highlightNodes };
  const tail = graph.nodes.filter(nd => nd.col === lastCol && !hasOut.has(nd.id));
  if (tail.length <= n + 1) return { graph, highlight, highlightNodes };
  // 上位は重ねる帯の額（選んだものの分。財源を選んだときはその財源の額）で選び、同じなら箱の額。
  // 箱の額で選ぶと、選んだ財源が多く入っている目が「その他」に入ってしまう（設計書 4.3）
  const litInto = litTotals(graph, highlight).into;
  const ranked = [...tail].sort((a, b) => (litInto.get(b.id) ?? 0) - (litInto.get(a.id) ?? 0) || b.value - a.value);
  const merged = new Set(ranked.slice(n).filter(nd => !keep.has(nd.id)).map(nd => nd.id));
  if (merged.size <= 1) return { graph, highlight, highlightNodes };
  const otherId = `other:${lastCol}`;
  const nodes = graph.nodes.filter(nd => !merged.has(nd.id));
  const otherValue = tail.filter(nd => merged.has(nd.id)).reduce((s, nd) => s + nd.value, 0);
  nodes.push({ id: otherId, col: lastCol, name: `その他 ${merged.size}件`, value: otherValue, flags: ['aggregate'] });

  const edges = new Map<string, LocalGraph['edges'][number]>();
  const hl = new Map(highlight);
  for (const e of graph.edges) {
    const target = merged.has(e.target) ? otherId : e.target;
    const k = edgeKey(e.source, target);
    const cur = edges.get(k);
    if (cur) cur.value += e.value;
    else edges.set(k, { source: e.source, target, value: e.value });
    if (target === otherId) {
      const h = highlight.get(edgeKey(e.source, e.target)) ?? 0;
      hl.delete(edgeKey(e.source, e.target));
      if (h > 0) hl.set(k, (hl.get(k) ?? 0) + h);
    }
  }
  const hn = new Set([...highlightNodes].filter(id => !merged.has(id)));
  const out = { ...graph, nodes, edges: [...edges.values()] };
  // 「その他」も、選んだものに全部が含まれるときだけ元の色（設計書 4.3。一部だけなら灰色のまま、帯だけ色付け）
  if (isWhole(otherId, otherValue, litTotals(out, hl))) hn.add(otherId);
  return { graph: out, highlight: hl, highlightNodes: hn };
}

/**
 * 箱の ID から絞り込みと開く深さを決める（graph.ts の ID の形に対応）。
 * 一般会計の財源は、各目のその財源の額で目まで絞り込む（財源内訳は目ごとに印字されているので按分にならない）。
 * 全会計の歳入の款は絞り込まない（どの歳出に使われたかは資料にない）ので null を返し、その箱から出る帯だけを重ねる。
 * 「その他」（other:）も絞り込まない（選べない箱）。設計書 3.3・4.3
 */
export function selectionToFilter(
  view: LocalGraphView,
  id: string,
  basis: LocalBudgetFile['basis'] = 'initial'
): { filter: LocalGraphFilter; depth: number } | null {
  if (view === 'enterprise') return enterpriseSelection(id);
  if (basis === 'settlement') return settlementSelection(view, id);
  // 一般会計の財源: その財源の額で目まで追う（財源内訳は目ごとに印字。事項ごとの内訳はないので目まで）
  // （none は財源内訳のない目の「財源の記載なし」）
  let m = /^funding:(national|bond|other|general|none)$/.exec(id);
  if (m && view === 'general') return { filter: { funding: m[1] as FundingKey | 'none' }, depth: BASE_DEPTH + 1 };
  // 款・項・目・事項は歳出だけ（歳入の目は図に箱がない。全会計の歳入の款は revenue:<名前> で、下の null の扱い）
  m = /^kan:(.+):expense:(\d+)$/.exec(id);
  if (m) {
    // 一般会計の見方で款を選んだら目まで（事項まで開くと、R8 で農林水産業費 178件・教育費 160件などになる）。全会計の見方は目まで
    return { filter: { account: m[1], side: 'expense', kan: Number(m[2]) },
      depth: view === 'general' ? BASE_DEPTH + 1 : BASE_DEPTH + 2 };
  }
  m = /^kou:(.+):expense:(\d+)-(\d+)$/.exec(id);
  if (m) {
    return { filter: { account: m[1], side: 'expense', kan: Number(m[2]), kou: Number(m[3]) }, depth: BASE_DEPTH + 2 };
  }
  m = /^(?:moku|item):(.+)\/expense\/(\d+)-(\d+)-(\d+)(?::\d+)?$/.exec(id);
  if (m) {
    return { filter: { account: m[1], side: 'expense', kan: Number(m[2]), kou: Number(m[3]), moku: Number(m[4]) },
      depth: BASE_DEPTH + 2 };
  }
  m = /^account:(.+)$/.exec(id);
  if (m && view === 'all') return { filter: { account: m[1] }, depth: BASE_DEPTH + 1 };
  return null;
}

/**
 * 決算の選択（R6 決算の設計 4章）。列は 一般会計: 部局 → 款 → 項 → 目 → 節 / 全会計: 会計 → 款 → 項 → 目 → 節。
 * 一般会計: 部局・款を選ぶと目まで、項・目・節を選ぶと節まで。全会計: 会計・款・項を選ぶと目まで、目・節を選ぶと節まで
 * （全会計の項から節まで開くと、項によっては節が数百になる）。部局はその部局の額で目まで追う（節は部局ごとにない）
 */
function settlementSelection(view: LocalGraphView, id: string): { filter: LocalGraphFilter; depth: number } | null {
  const toMoku = BASE_DEPTH + 1;
  const toSetsu = BASE_DEPTH + 2;
  let m = /^department:(.+)$/.exec(id);
  if (m && view === 'general') return { filter: { department: m[1] }, depth: toMoku };
  m = /^account:(.+)$/.exec(id);
  if (m && view === 'all') return { filter: { account: m[1] }, depth: toMoku };
  m = /^kan:(.+):expense:(\d+)$/.exec(id);
  if (m) return { filter: { account: m[1], side: 'expense', kan: Number(m[2]) }, depth: toMoku };
  m = /^kou:(.+):expense:(\d+)-(\d+)$/.exec(id);
  if (m) {
    return { filter: { account: m[1], side: 'expense', kan: Number(m[2]), kou: Number(m[3]) },
      depth: view === 'general' ? toSetsu : toMoku };
  }
  m = /^(?:moku|setsu):(.+)\/expense\/(\d+)-(\d+)-(\d+)(?::\d+)?$/.exec(id);
  if (m) {
    return { filter: { account: m[1], side: 'expense', kan: Number(m[2]), kou: Number(m[3]), moku: Number(m[4]) }, depth: toSetsu };
  }
  return null;
}

const ART_SECTION: Record<string, EnterpriseSection> = { '3': '収益的', '4': '資本的' };

/**
 * 公営企業会計の見方の選択（公開前のサンキー図の足しの設計 4.4）。列は 収入の項・補填財源 → 会計・条 → 支出の項 → 目。
 * 会計・条・支出の項を選ぶと目まで開く。収入の項・補填財源・差の箱は絞り込まない（null。その箱の帯だけを重ねる）
 */
function enterpriseSelection(id: string): { filter: LocalGraphFilter; depth: number } | null {
  const toMoku = BASE_DEPTH + 1;
  let m = /^esection:(enterprise:[^:]+):([34])$/.exec(id);
  if (m) return { filter: { account: m[1], section: ART_SECTION[m[2]] }, depth: toMoku };
  m = /^ekou:(enterprise:[^:]+):([34]):(\d+)-(\d+)$/.exec(id);
  if (m) {
    return { filter: { account: m[1], section: ART_SECTION[m[2]], side: 'expense', kan: Number(m[3]), kou: Number(m[4]) }, depth: toMoku };
  }
  m = /^moku:(enterprise:[^/]+)\/expense\/([34])-(\d+)-(\d+)-(\d+)$/.exec(id);
  if (m) {
    return {
      filter: { account: m[1], section: ART_SECTION[m[2]], side: 'expense', kan: Number(m[3]), kou: Number(m[4]), moku: Number(m[5]) },
      depth: toMoku,
    };
  }
  return null;
}

/** 資料にない対応に色を付けないときに、図の上に出す理由（設計書 3.3 の表） */
export const NOTE_ITEM_FUNDING = '事項ごとの財源は資料にないため、財源の帯は色を付けていません';
export const NOTE_REVENUE_UNKNOWN = '歳入のどれが使われたかは資料にないため、歳入の列は色を付けていません';
export const NOTE_EXPENSE_UNKNOWN = 'どの歳出に使われたかは資料にないため、会計から先は色を付けていません';
export const NOTE_ENTERPRISE_EXPENSE_UNKNOWN = 'どの支出に使われたかは資料にないため、会計・条から先は色を付けていません';
export const NOTE_ENTERPRISE_REVENUE_UNKNOWN = '収入・補填財源のどれが使われたかは資料にないため、収入の列は色を付けていません';
export const NOTE_SETSU_DEPARTMENT = '部局ごとの節は資料にないため、部局の帯は色を付けていません';

/**
 * 深い列で同じ列に同じ名前の箱が並ぶとき（款を選んだときの目「教職員費」2つ、項を選んだときの事項「職員費」など）は、
 * 上の箱の名前（目なら項、事項なら目）を添えて見分けられるようにする（設計書 3.2。全会計の款に会計の名前を添えるのと同じ考え方）
 */
function labelDuplicates(deep: LocalGraph['nodes'], all: LocalGraph['nodes'], edges: LocalGraph['edges']): LocalGraph['nodes'] {
  const count = new Map<string, number>();
  for (const n of deep) count.set(`${n.col}\u0000${n.name}`, (count.get(`${n.col}\u0000${n.name}`) ?? 0) + 1);
  // 公営企業会計の支出の項は、名前に「（会計・条）」「（会計・条・款-項）」が添えてあることがある。目のラベルに入れ子の括弧が
  // できないよう会計・条を外し、款-項の番号は残す（同じ会計・条の同じ名前の項の目を見分けるため。「給与費（医業費用・1-3）」）
  const parentLabel = (n: LocalGraph['nodes'][number]) =>
    n.col === 'ekou' ? n.name.replace(/（[^（）・]*・(?:収益|資本)(?:・([^（）]*))?）$/, (_, no?: string) => (no ? `・${no}` : '')) : n.name;
  const nameOf = new Map(all.map(n => [n.id, parentLabel(n)]));
  const parentOf = new Map(edges.map(e => [e.target, e.source]));
  return deep.map(n => {
    if ((count.get(`${n.col}\u0000${n.name}`) ?? 0) < 2) return n;
    const parent = nameOf.get(parentOf.get(n.id) ?? '');
    return parent ? { ...n, name: `${n.name}（${parent}）` } : n;
  });
}

/**
 * スマートフォンの幅で、連続する size 列だけを見せる（設計書 4.3）。何も選んでいなければ最初の列から、選んでいれば選んだ箱の列を
 * 真ん中にする（左端・右端では端から）。箱・帯の額と重ねる帯は変えず、見せない列の箱とそこにつながる帯を外すだけ
 */
export function windowColumns(display: LocalGraphDisplay, size = 3): LocalGraphDisplay {
  const { graph } = display;
  const present = graph.columns.filter(c => graph.nodes.some(n => n.col === c.key)).map(c => c.key);
  if (present.length <= size) return display;
  const selCol = display.selected ? present.indexOf(display.selected.col) : -1;
  // 左端の列の箱（一般会計の財源など）を選んだときは、開いた列の右端までを見せる（財源で絞った目の列は、右の箱を押すと
  // 財源の絞り込みが外れてたどれないため）。それ以外は選んだ箱の列を真ん中に
  // 公営企業会計の会計・条（2列目）を選んだときも、開いた目の列まで見せる（真ん中にすると目の列が外れ、目が見えない）
  const start =
    selCol === 0 || display.selected?.col === 'esection'
      ? present.length - size
      : Math.max(0, Math.min(selCol >= 0 ? selCol - 1 : 0, present.length - size));
  const keep = new Set(present.slice(start, start + size));
  const nodes = graph.nodes.filter(n => keep.has(n.col));
  const ids = new Set(nodes.map(n => n.id));
  return {
    ...display,
    colorOffset: graph.columns.findIndex(c => keep.has(c.key)),
    graph: {
      ...graph,
      columns: graph.columns.filter(c => keep.has(c.key)),
      nodes,
      edges: graph.edges.filter(e => ids.has(e.source) && ids.has(e.target)),
    },
  };
}

/**
 * かんたんの図の列の数（見方の左から。一般会計は 財源 → 款、全会計は 歳入の款 → 会計。公営企業会計の見方には出さない）。
 * 一般会計の予算（当初・補正後）で歳入の款 → 財源の帯があるときは、左に歳入の款を足して3列（simpleDisplay）
 */
export const SIMPLE_DEPTH = 2;

/**
 * 款単位の一般会計決算（granularity === 'kan'、部局内訳なし）のかんたん 3 列サンキー図:
 * 歳入の款（収入済額）→ 一般会計 → 歳出の款（支出済額）＋ 歳入歳出差引（黒字）。
 * 按分や推計は一切行わず、1 円単位の収入済額・支出済額・差引をそのまま結ぶ。
 */
function simpleKanSettlementGraph(file: LocalBudgetFile, groupBelow: number): LocalGraph | null {
  if (file.basis !== 'settlement' || file.granularity !== 'kan' || !file.revenue_by_kan?.length) return null;
  const revRows = file.revenue_by_kan
    .filter(r => r.account === 'general' && (r.amount.v ?? 0) > 0)
    .sort((a, b) => (b.amount.v ?? 0) - (a.amount.v ?? 0));
  const expRows = file.rows
    .filter(r => r.account === 'general' && r.side === 'expense' && (r.amount.v ?? 0) > 0)
    .sort((a, b) => (b.amount.v ?? 0) - (a.amount.v ?? 0));
  if (revRows.length === 0 || expRows.length === 0) return null;

  const revTotal = revRows.reduce((s, r) => s + (r.amount.v ?? 0), 0);
  const expTotal = expRows.reduce((s, r) => s + (r.amount.v ?? 0), 0);
  const hubVal = Math.max(revTotal, expTotal);
  const hubId = 'account:general';
  const nodes: LocalGraph['nodes'] = [];
  const edges: LocalGraph['edges'] = [];

  const threshold = groupBelow > 0 ? revTotal * groupBelow : 0;
  let otherRev = 0;
  for (const r of revRows) {
    const v = r.amount.v ?? 0;
    if (threshold > 0 && v < threshold) {
      otherRev += v;
      continue;
    }
    const id = `revenue:${r.kan.name}`;
    nodes.push({ id, col: 'revenue', name: r.kan.name, value: v });
    edges.push({ source: id, target: hubId, value: v });
  }
  if (otherRev > 0) {
    const id = 'revenue:その他の収入';
    nodes.push({ id, col: 'revenue', name: 'その他の収入', value: otherRev });
    edges.push({ source: id, target: hubId, value: otherRev });
  }
  if (expTotal > revTotal) {
    const id = 'revenue:歳入不足差引';
    const diff = expTotal - revTotal;
    nodes.push({ id, col: 'revenue', name: '歳入歳出差引（不足）', value: diff });
    edges.push({ source: id, target: hubId, value: diff });
  }

  nodes.push({ id: hubId, col: 'account', name: '一般会計', value: hubVal });

  for (const r of expRows) {
    const v = r.amount.v ?? 0;
    const id = `kan:general:expense:${r.kan.no}`;
    nodes.push({ id, col: 'kan', name: r.kan.name, value: v });
    edges.push({ source: hubId, target: id, value: v });
  }
  if (revTotal > expTotal) {
    const id = 'kan:general:surplus';
    const surplus = revTotal - expTotal;
    nodes.push({ id, col: 'kan', name: '歳入歳出差引（黒字）', value: surplus });
    edges.push({ source: hubId, target: id, value: surplus });
  }

  return {
    schema_version: file.schema_version,
    gov_id: file.gov_id,
    year: file.year,
    basis: 'settlement',
    columns: [
      { key: 'revenue', label: '歳入の款（収入済額）' },
      { key: 'account', label: '一般会計' },
      { key: 'kan', label: '歳出の款（支出済額）・差引' },
    ],
    nodes,
    edges,
    totals: { gross: expTotal },
  };
}

/**
 * かんたんの図（設計: スマートフォンのサンキー図と簡易表示 2.3 案A）。見方の左の2列だけの、絞り込まない全体のグラフ。
 * 箱・帯の額はくわしくの図と同じ（推計しない）。選択はなく、箱を押すとくわしくの図でその箱を選ぶ（page.tsx）
 */
export function simpleDisplay(
  file: LocalBudgetFile,
  view: LocalGraphView,
  groupBelow = 0,
  nationalFundingLabel?: string
): LocalGraphDisplay {
  const empty = { selected: null, highlight: new Map(), highlightNodes: new Set<string>(), row: null, note: null };
  // 一般会計の予算で歳入の款 → 財源の帯（当初は general_fund.flows、補正後は composed.flows）があれば、歳入の款 → 財源 → 歳出の款の
  // 3列にし、財源の色で塗る（設計: かんたんの図に歳入から財源への振り分けを足す設計・かんたんの図を補正後に広げる設計）。ほかは今の2列
  if (view === 'general') {
    const kanSettle = simpleKanSettlementGraph(file, groupBelow);
    if (kanSettle) return { graph: kanSettle, ...empty };
    // 歳入の款の箱の ※ は、押すと開く全会計の見方の歳入の款の箱と同じにする
    const revenueFlags = new Map(fullGraph(file, 'all', 1, nationalFundingLabel).nodes.map(n => [n.id, n.flags]));
    const flow = simpleFundingFlow(file, fullGraph(file, view, SIMPLE_DEPTH, nationalFundingLabel), groupBelow, revenueFlags);
    if (flow) {
      return {
        graph: flow.graph,
        ...empty,
        fundingColors: {
          funding: flow.funding,
          estimated: flow.estimated,
          groupedNames: flow.groupedNames,
          estimatedParts: flow.estimatedParts,
          groupBelow: flow.groupBelow,
        },
      };
    }
  }
  return { graph: fullGraph(file, view, SIMPLE_DEPTH, nationalFundingLabel), ...empty };
}

/** fullGraph の覚え書き（データごとに、`見方:深さ:財源名` → グラフ） */
const fullCache = new WeakMap<LocalBudgetFile, Map<string, LocalGraph>>();
/**
 * 絞り込まない全体のグラフ（見方・深さごと）。最初の画面（depth = BASE_DEPTH）と、深い列の箱と帯の全体の額に使う。
 * データと見方と深さが同じなら選択によらず同じなので覚えておく（選ぶたびに全目を組み立て直さない）。
 * 正規化データは読み込んだ後に変えない前提（同じオブジェクトなら同じ結果）
 */
export function fullGraph(file: LocalBudgetFile, view: LocalGraphView, depth: number, nationalFundingLabel?: string): LocalGraph {
  let byKey = fullCache.get(file);
  if (!byKey) fullCache.set(file, (byKey = new Map()));
  const key = `${view}:${depth}:${nationalFundingLabel ?? ''}`;
  let g = byKey.get(key);
  if (!g) byKey.set(key, (g = buildLocalGraph(file, { view, depth, nationalFundingLabel })));
  return g;
}

/**
 * 元の色で描く箱を、選んだものに全部が含まれる箱（と選んだ箱）だけにする（設計書 4.3）。一部だけが含まれる箱は灰色のまま、
 * 帯だけを割合の太さで色付けする。判定は、描く箱の額と、その箱に入る（左端は出る）色付きの帯の合計を比べる
 * （例: 全会計で会計を選んだとき、ほかの会計の分も含む歳入の款の箱は灰色。目を選んだときの項・款の箱も同じ）
 */
function wholeNodesOnly(graph: LocalGraph, highlight: Map<string, number>, candidates: Set<string>, selectedId: string): Set<string> {
  const lit = litTotals(graph, highlight);
  const valueOf = new Map(graph.nodes.map(n => [n.id, n.value]));
  return new Set(
    [...candidates].filter(id => {
      if (id === selectedId) return true;
      const v = valueOf.get(id);
      return v !== undefined && isWhole(id, v, lit);
    })
  );
}

export function composeDisplay(
  file: LocalBudgetFile,
  view: LocalGraphView,
  selectedId: string | null,
  nationalFundingLabel?: string
): LocalGraphDisplay {
  const base = fullGraph(file, view, BASE_DEPTH, nationalFundingLabel);
  const highlight = new Map<string, number>();
  const highlightNodes = new Set<string>();
  if (!selectedId) return { graph: base, selected: null, highlight, highlightNodes, row: null, note: null };

  const sel = selectionToFilter(view, selectedId, file.basis);
  const nodeOf = (g: LocalGraph) => g.nodes.find(n => n.id === selectedId);
  if (!sel) {
    // 絞り込まない箱（全会計の歳入の款・公営企業会計の収入・補填財源・差の箱）: その箱の帯だけを重ねる。
    // 出る帯のない右端の箱（公営企業会計の収益的収支の差）は、入る帯を重ねる
    const n = nodeOf(base);
    if (!n) return { graph: base, selected: null, highlight, highlightNodes, row: null, note: null };
    highlightNodes.add(n.id);
    const hasOut = base.edges.some(e => e.source === n.id);
    for (const e of base.edges) {
      const other = hasOut ? (e.source === n.id ? e.target : null) : e.target === n.id ? e.source : null;
      if (other === null) continue;
      highlight.set(edgeKey(e.source, e.target), e.value);
      highlightNodes.add(other);
    }
    // 収益的収支の不足（eshort:）も、会計・条のどの支出の項に入ったかは分からないので同じ断り書き
    const note =
      n.col === 'revenue' ? NOTE_EXPENSE_UNKNOWN : /^(erevenue|efill|eshort):/.test(n.id) ? NOTE_ENTERPRISE_EXPENSE_UNKNOWN : null;
    const lit = wholeNodesOnly(base, highlight, highlightNodes, n.id);
    return { graph: base, selected: { id: n.id, name: n.name, col: n.col }, highlight, highlightNodes: lit, row: null, note };
  }

  const focused = buildLocalGraph(file, { view, filter: sel.filter, depth: sel.depth, nationalFundingLabel });
  // 図にない箱を指す選択（書き出し直しで事項の番号が変わった URL・別の見方の ID など）は、選択なしに戻す（設計書 3.2）
  if (!focused.nodes.some(n => n.id === selectedId)) {
    return { graph: base, selected: null, highlight, highlightNodes, row: null, note: null };
  }
  const baseCols = new Set(base.columns.map(c => c.key));
  // 深い列（左の列にない列）は、選んだものに含まれる箱だけを足す。箱と帯は全体の額（絞り込まない同じ深さのグラフの値）で出し
  // （灰色の下地）、選んだものの分は重ねる帯で示す（設計書 3.3）。組み立て直したグラフの値をそのまま使うと、目を選んだときの項の箱が
  // その目の額になり、財源を選んだときの目の箱がその財源の額になって、箱の額に見えてしまう
  const full = fullGraph(file, view, sel.depth, nationalFundingLabel);
  const deepIds = new Set(focused.nodes.filter(n => !baseCols.has(n.col)).map(n => n.id));
  const deepNodes = full.nodes.filter(n => deepIds.has(n.id));
  const shown = new Set([...base.nodes.map(n => n.id), ...deepIds]);
  const deepEdges = full.edges.filter(e => deepIds.has(e.target) && shown.has(e.source));
  for (const e of focused.edges) highlight.set(edgeKey(e.source, e.target), e.value);
  for (const n of focused.nodes) highlightNodes.add(n.id);

  let note: string | null = null;
  // 事項（予算）・節（決算）を選んだら、款 → 項 → 目 → 事項／節 にその金額だけを重ねる（目に含まれるので按分にならない）。
  // 左端の財源・部局 → 款 は色を付けない（事項ごとの財源内訳・部局ごとの節は資料にない）。同じ目のほかの事項・節は灰色
  const leaf = /^(item|setsu):/.exec(selectedId)?.[1];
  const leafNode = leaf ? focused.nodes.find(n => n.id === selectedId) : undefined;
  if (leaf && leafNode) {
    highlight.clear();
    highlightNodes.clear();
    for (const e of focused.edges) {
      if (e.source.startsWith('funding:') || e.source.startsWith('department:')) continue;
      if (e.target.startsWith(`${leaf}:`) && e.target !== leafNode.id) continue;
      highlight.set(edgeKey(e.source, e.target), leafNode.value);
      highlightNodes.add(e.source);
      highlightNodes.add(e.target);
    }
    note = leaf === 'item' ? NOTE_ITEM_FUNDING : view === 'general' ? NOTE_SETSU_DEPARTMENT : null;
  } else if (view === 'all' && sel.filter.side === 'expense' && baseCols.has('revenue')) {
    // 予算の全会計の見方（左端が歳入の款）だけ。決算の全会計は歳入を描かないので、断り書きはいらない
    note = NOTE_REVENUE_UNKNOWN;
  } else if (view === 'enterprise' && sel.filter.side === 'expense') {
    // 公営企業会計で支出の項・目を選んだとき: どの収入が使われたかは資料にない
    note = NOTE_ENTERPRISE_REVENUE_UNKNOWN;
  }

  const graph: LocalGraph = {
    ...base,
    columns: focused.columns,
    nodes: [...base.nodes, ...deepNodes],
    edges: [...base.edges, ...deepEdges],
  };
  // 元の色で描く箱は、選んだものに全部が含まれる箱だけ（一部だけなら灰色のまま帯だけ色付け）
  const lit = wholeNodesOnly(graph, highlight, highlightNodes, selectedId);
  // 右端の深い列の箱が多ければ上位だけ残す（選んだ箱は残す）
  const agg = aggregateTail(graph, highlight, lit, TOP_N, new Set(selectedId ? [selectedId] : []), baseCols);
  // 同じ名前の深い箱への上の箱の名前は、まとめた後に図に残る箱だけで決める（片方が「その他」に入れば添えない）
  const isDeep = (nd: LocalGraph['nodes'][number]) => !baseCols.has(nd.col) && !nd.flags?.includes('aggregate');
  const shownDeep = agg.graph.nodes.filter(isDeep);
  const labeled = new Map(labelDuplicates(shownDeep, agg.graph.nodes, agg.graph.edges).map(nd => [nd.id, nd]));
  const finalGraph = { ...agg.graph, nodes: agg.graph.nodes.map(nd => labeled.get(nd.id) ?? nd) };
  const n = nodeOf(finalGraph);
  const selected = n ? { id: n.id, name: n.name, col: n.col } : null;
  // 目・事項を選んだら、その目を詳細パネルに出す
  return { ...agg, graph: finalGraph, selected, row: n?.row ?? null, note };
}
