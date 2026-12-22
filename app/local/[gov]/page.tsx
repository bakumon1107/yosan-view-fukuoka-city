'use client';

/**
 * 地方版のサンキー図（/local/<自治体>。例 /local/fukuoka-pref）。
 * 設計: docs/local-gov/tasks/20261106_1327_地方版サンキー図の画面とグラフの設計.md
 *
 * ページは状態（年度・見方・選択。URL のクエリに持つ）とデータの読み込み・レイアウトだけを持つ。
 * グラフの組み立ては app/lib/local-gov（純粋関数）、描画は client/components/local-gov。
 */
import Link from 'next/link';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { LocalPageLoading } from '@/client/components/local-gov/LocalPageLoading';
import { LocalHeaderSpacer } from '@/client/components/local-gov/LocalHeaderSpacer';
import { SidePanelChrome } from '@/client/components/SidePanelChrome';
import { SIDE_PANEL_WIDTH_MAX, SIDE_PANEL_WIDTH_MIN, useSidePanel } from '@/client/hooks/useSidePanel';
import { type BasisChoice, pickDataset, supplementDatasets, useLocalBudget, yearFromQuery } from '@/client/hooks/useLocalBudget';
import { useLocalMokuHistory } from '@/client/hooks/useLocalMokuHistory';
import { useLocalEvaluationProjects } from '@/client/hooks/useLocalEvaluationProjects';
import type { Basis } from '@/types/local-gov';
import { useIsLandscapePhone, useIsNarrow, useMediaQuery } from '@/client/hooks/useMediaQuery';
import { LocalSankeyChart } from '@/client/components/local-gov/LocalSankeyChart';
import { SimpleRanking } from '@/client/components/local-gov/SimpleRanking';
import { BoxBreakdown } from '@/client/components/local-gov/BoxBreakdown';
import { boxBreakdown, breakdownDeltas, previousBoxValues, previousOnlyKanIn, simpleBoxBreakdown } from '@/app/lib/local-gov/breakdown';
import { LocalDetailPanel } from '@/client/components/local-gov/LocalDetailPanel';
import { GeneralFundPanel } from '@/client/components/local-gov/GeneralFundPanel';
import { PartialNotice } from '@/client/components/local-gov/PartialNotice';
import { composeDisplay, selectionToFilter, simpleDisplay, windowColumns } from '@/app/lib/local-gov/graph-view';
import { enterpriseExpense, formatRatio, netTotal, personnelShare } from '@/app/lib/local-gov/totals';
import { boxDeltas, initialBoxIds, initialBoxValues, initialGross } from '@/app/lib/local-gov/supplement-diff';
import { SupplementDiffTable } from '@/client/components/local-gov/SupplementDiffTable';
import { SettlementKanOverview } from '@/client/components/local-gov/SettlementKanOverview';
import { LocalFriendlyEntry } from '@/client/components/local-gov/LocalFriendlyEntry';
import { fundingNotes, sourcesUsed } from '@/app/lib/local-gov/summary';
import type { LocalGraphView } from '@/app/lib/local-gov/graph';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';

// opens: 選んだときに開く列の案内（graph-view.ts の selectionToFilter の深さ。設計書 4.3・R6 決算の設計 4章）
// note: くわしくの図の列の並び。caveat: 列の並びに続けて出す断り（かんたんの図でも出す。かんたんの図は列が違うので note は出さない）
type ViewInfo = { key: LocalGraphView; label: string; note: string; caveat?: string; opens: string };
const VIEWS: Record<Basis, ViewInfo[]> = {
  initial: [
    { key: 'general', label: '一般会計', note: '財源 → 款 → 項 → 目 → 事項', opens: '財源・款を選ぶと目、項・目・事項を選ぶと事項まで開きます' },
    {
      key: 'all',
      label: '全会計',
      note: '歳入の款 → 会計 → 款 → 項 → 目',
      caveat: '（総計。会計間の繰入れの重複を含む）',
      opens: '会計を選ぶと項、款・項・目を選ぶと目まで開きます',
    },
    {
      key: 'enterprise',
      label: '公営企業会計',
      note: '収入の項・補填財源 → 会計・条 → 支出の項 → 目',
      opens: '会計・条、支出の項を選ぶと目まで開きます',
    },
  ],
  supplementary: [],
  settlement: [
    {
      key: 'general',
      label: '一般会計',
      note: '部局 → 款 → 項 → 目 → 節',
      caveat: '（帯は支出済額＝実際に使った額）',
      opens: '部局・款を選ぶと目、項・目・節を選ぶと節まで開きます',
    },
    {
      key: 'all',
      label: '全会計',
      note: '会計 → 款 → 項 → 目 → 節',
      caveat: '（総計。会計間の繰入れの重複を含む。帯は支出済額）',
      opens: '会計・款・項を選ぶと目、目・節を選ぶと節まで開きます',
    },
  ],
};
const BASIS_LABEL: Record<Basis, string> = { initial: '当初予算', supplementary: '補正予算', settlement: '決算' };
/** かんたんの3列で、スマートフォンの幅のとき「その他の収入」にまとめる歳入の款（歳入の合計のこの割合より小さい款） */
const SIMPLE_GROUP_BELOW = 0.01;
/** かんたん（見方の左2列と金額の大きい順の一覧）／くわしく（今までの図） */
type ChartMode = 'simple' | 'detail';

export default function LocalGovPage() {
  return (
    <Suspense fallback={<LocalPageLoading />}>
      <LocalGovContent />
    </Suspense>
  );
}

function LocalGovContent() {
  const { gov } = useParams<{ gov: string }>();
  const searchParams = useSearchParams();
  const qv = searchParams.get('view');
  const selectedId = searchParams.get('sel');
  // 当初・補正後・決算（URL の basis。なければ当初予算）と年度（西暦。なければその種類で最新の年度）
  const qb = searchParams.get('basis');
  const basis: BasisChoice = qb === 'settlement' || qb === 'latest' ? qb : 'initial';
  const year = yearFromQuery(searchParams.get('year'));
  const state = useLocalBudget(gov, year, basis);
  const mokuHistory = useLocalMokuHistory(gov, state.status === 'ready' ? state.index : null);
  const evaluationProjects = useLocalEvaluationProjects(gov, state.status === 'ready' ? state.index : null);
  // 款までしかないデータ（段階1〜4の総括表ベース）は「かんたん」固定で、箱・一覧を押すと下に内訳の表を開く（設計: 段階1 5章）
  const kanOnly = state.status === 'ready' && state.file.granularity === 'kan';
  const nationalFundingLabel = state.status === 'ready' && state.index.gov.kind === 'municipality' ? '国県支出金' : '国庫支出金';
  // 公営企業会計の見方は、当初予算（補正を足していない）で公営企業会計のあるデータだけ（予算実施計画は当初予算だけ。設計 4.4）。
  // ない年度・補正後・決算で URL に view=enterprise があれば一般会計の見方にする
  const enterpriseOk =
    state.status === 'ready' && state.file.basis === 'initial' && !state.file.composed && state.file.accounts.some(a => a.kind === 'enterprise');
  const hasMultipleAccounts = state.status === 'ready' && state.file.accounts.length > 1;
  const view: LocalGraphView = qv === 'all' && (!kanOnly || hasMultipleAccounts) ? 'all' : qv === 'enterprise' && enterpriseOk ? 'enterprise' : 'general';
  const panel = useSidePanel({ side: 'right' });
  const isNarrow = useIsNarrow();
  // スマートフォンの横向き（設計: スマートフォンのサンキー図と簡易表示 2.1）。縦と同じく3列だけを描く
  const landscapePhone = useIsLandscapePhone();
  const compact = isNarrow || landscapePhone;
  // かんたんを既定にする画面: 縦のスマートフォンと、指で操作する横の画面（パソコンの高さの低いウィンドウは、3列にはするが
  // 最初の図はくわしくのまま）
  // （これらの判定は初回の描画では false だが、図はデータを読み終えてから描くので、くわしく → かんたんとちらつくことはない）
  const touch = useMediaQuery('(pointer: coarse)');
  const simpleFirstNow = isNarrow || (landscapePhone && touch);
  // 既定はデータを読み終えたときに一度だけ決める（URL に mode がないまま、ウィンドウの幅を変えたり画面を回したりしたときに、
  // かんたんとくわしくが勝手に入れ替わらないように）
  const [simpleFirstDecided, setSimpleFirstDecided] = useState<boolean | null>(null);
  useEffect(() => {
    if (state.status === 'ready' && simpleFirstDecided === null) setSimpleFirstDecided(simpleFirstNow);
  }, [state.status, simpleFirstDecided, simpleFirstNow]);
  const simpleFirst = simpleFirstDecided ?? simpleFirstNow;
  // かんたん／くわしく（URL の mode。なければ、スマートフォンで何も選んでいないときはかんたん。同 2.3）。
  // 公営企業会計の見方にはかんたんを出さない（右の列の会計・条は金額を出さない列で、かんたんの図にならない）
  const simpleOk = view !== 'enterprise';
  const qm = searchParams.get('mode');
  const mode: ChartMode = kanOnly
    ? 'simple'
    : !simpleOk
      ? 'detail'
      : qm === 'simple' || qm === 'detail'
        ? qm
        : simpleFirst && !selectedId
          ? 'simple'
          : 'detail';
  const simple = mode === 'simple';

  // 年度・見方・選択・かんたん／くわしくは URL のクエリに持つ（共有できる）
  const setQuery = useCallback(
    (next: { basis?: BasisChoice; year?: number | null; view?: LocalGraphView; sel?: string | null; mode?: ChartMode }) => {
      // 今の URL から組み立てる（Next.js は履歴の書き換えを少し遅れて useSearchParams に映すので、続けて押すと前の変更を消してしまう）
      const q = new URLSearchParams(window.location.search);
      // 今の種類・見方・見え方も、描画の時点の値でなく今の URL から求める（上の basis・view・mode と同じ決め方）
      const qbNow = q.get('basis');
      const basis: BasisChoice = qbNow === 'settlement' || qbNow === 'latest' ? qbNow : 'initial';
      const qvNow = q.get('view');
      // 公営企業会計の見方は当初予算だけ（種類を替えた直後で、描画の時点の enterpriseOk が前の種類のファイルのものでも当てはまるように）
      const view: LocalGraphView =
        qvNow === 'all' ? 'all' : qvNow === 'enterprise' && enterpriseOk && basis === 'initial' ? 'enterprise' : 'general';
      const simpleOk = view !== 'enterprise';
      const qmNow = q.get('mode');
      const mode: ChartMode = !simpleOk
        ? 'detail'
        : qmNow === 'simple' || qmNow === 'detail'
          ? qmNow
          : simpleFirst && !q.get('sel')
            ? 'simple'
            : 'detail';
      if (next.basis !== undefined) {
        if (next.basis === 'initial') q.delete('basis');
        else q.set('basis', next.basis);
        // 予算と決算は年度も箱の ID も違うので、年度と選択は外す（それぞれ最新の年度を開く）。
        // 当初と補正後は同じ年度・同じ目の ID なので、年度と選択を残す（同じ目の当初と補正後を見比べられる）
        const budgetPair = (b: BasisChoice) => b === 'initial' || b === 'latest';
        if (!(budgetPair(next.basis) && budgetPair(basis))) {
          q.delete('year');
          q.delete('sel');
        }
      }
      if (next.year === null) {
        // 年度を外す（その種類で最新の年度を開く。選択は残す）
        q.delete('year');
      } else if (next.year !== undefined) {
        q.set('year', String(next.year));
        q.delete('sel');
      }
      if (next.view !== undefined) {
        q.set('view', next.view);
        q.delete('sel');
      }
      if (next.sel !== undefined) {
        if (next.sel) q.set('sel', next.sel);
        else q.delete('sel');
      }
      if (next.mode !== undefined) {
        q.set('mode', next.mode);
      } else if (!q.has('mode') && simpleOk && (next.view ?? view) !== 'enterprise') {
        // URL に mode がなく、今の見え方が変えた後の既定と違うときは、今の見え方を残す
        // （スマートフォンで、くわしくの図で選びを外したときに、かんたんへ戻らないように）。
        // 公営企業会計の見方（かんたんがない）から出るとき・へ入るときは残さない（行き帰りの向きで結果が変わらないように）
        const nextDefault: ChartMode = simpleFirst && !q.get('sel') ? 'simple' : 'detail';
        if (nextDefault !== mode) q.set('mode', mode);
      }
      // 同じページの中でクエリだけを変えるので、ブラウザの履歴だけを書き換える（Next.js は useSearchParams をこれに合わせる）。
      // router.replace だと押すたびに画面のデータ（index.txt）を取りに行き、通信が失敗すると Next.js 15.5 が
      // `…/index.txt?…` へ移動して中身の文字をそのまま出していた（静的に書き出したサイトでの不具合）。取りに行かなければ起きない
      // 第1引数は Next.js の説明どおり null（Next.js が自分の状態を補う）
      window.history.replaceState(null, '', `?${q.toString()}`);
    },
    [simpleFirst, enterpriseOk]
  );

  // かんたんの図では選択を使わない（URL に sel が残っていても、くわしくへ戻るまで効かせない）
  const display = useMemo(
    () => (state.status === 'ready' ? composeDisplay(state.file, view, simple ? null : selectedId, nationalFundingLabel) : null),
    [state, view, selectedId, simple, nationalFundingLabel]
  );
  // かんたんの図は見方の左2列だけ。スマートフォン（縦・横）のくわしくの図は、選んだ箱の列を真ん中にした3列だけを描く（設計書 4.3）
  const shown = useMemo(() => {
    // かんたんの3列（当初・補正後・款単位決算）: PC でもスマホでも 1% 未満の細かい歳入の款を「その他の収入」にまとめて見やすくする
    if (state.status === 'ready' && simple) return simpleDisplay(state.file, view, SIMPLE_GROUP_BELOW, nationalFundingLabel);
    return display && compact ? windowColumns(display) : display;
  }, [state, simple, view, display, compact, nationalFundingLabel]);
  // かんたんの図・一覧で押した箱の扱い: 款のみのデータは下に内訳を開く（sel のみ切替）。通常はくわしくの図でその箱を選ぶ
  const openDetail = (id: string) =>
    kanOnly
      ? setQuery({ sel: id === selectedId ? null : id })
      : id.startsWith('revenue:') && view === 'general'
        ? setQuery({ mode: 'detail', view: 'all', sel: id })
        : setQuery({ mode: 'detail', sel: id });
  const row = useMemo(
    () => (state.status === 'ready' && display?.row ? state.file.rows.find(r => r.id === display.row) ?? null : null),
    [state, display]
  );
  // 一般会計の見方で「一般財源」の箱を選んだときは、目の詳細の代わりに一般財源の中身の表を出す（当初予算で中身を調べた年度だけ。
  // 補正後は一般財源の額が変わるので composeLatest が general_fund を外し、表は出ない）
  const fund =
    state.status === 'ready' && (!simple || kanOnly) && view === 'general' && selectedId === 'funding:general'
      ? state.file.general_fund ?? null
      : null;
  // 目以外の箱（財源・款・項・歳入の款・会計など）を選んだときは、その箱から右へ出る内訳の表を出す
  // （設計: 選んだ箱の内訳の表と前年度比 2.1。一般財源は中身の表の下に足す）。款のみのデータではかんたんの図の箱からも開く
  const isKanSettlement = state.status === 'ready' && state.file.basis === 'settlement' && kanOnly;
  const breakdown = useMemo(() => {
    if (state.status !== 'ready') return null;
    if (isKanSettlement) return null;
    if (kanOnly) return shown && selectedId ? simpleBoxBreakdown(shown.graph, selectedId) : null;
    return display?.selected && !display.row
      ? boxBreakdown(state.file, view, display.selected.id, display.selected.col, nationalFundingLabel)
      : null;
  }, [state, isKanSettlement, kanOnly, shown, selectedId, view, display, nationalFundingLabel]);
  // 箱ごとの前年度の額（同 2.2）。当初予算（補正を足していない）だけ。補正後・決算は前年度の額がない
  const previous = useMemo(() => {
    if (state.status !== 'ready' || state.file.basis !== 'initial' || state.file.composed) return undefined;
    const m = previousBoxValues(state.file);
    return m.size > 0 ? m : undefined;
  }, [state]);
  const hasDetail = !!row || !!fund || !!breakdown;
  // 広い幅では詳細は図の下。図が縦に長い（一般会計で約1,400px）ので、選んだときに自動で動かすと押した箱が画面から消える。
  // 「選択中」の行のボタンを押したときだけ詳細まで動かす
  const detailRef = useRef<HTMLElement>(null);
  const chartRef = useRef<HTMLDivElement>(null);
  const scrollToChart = useCallback(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    chartRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }, []);
  // キーボード・読み上げで使う人が図の箱をすべてたどらずに済むよう、フォーカスも詳細へ移す
  const scrollToDetail = useCallback(() => {
    // 動きを減らす設定の人には、なめらかに動かさずに跳ぶ
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    detailRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    detailRef.current?.focus({ preventScroll: true });
  }, []);
  // 内訳の表で目を押すと表が目の詳細に替わり、押したボタンが消える。フォーカスを詳細（狭い幅は下からのシートの中身）へ移す
  // （内訳から内訳へ替わるときは BoxBreakdown が見出しへ移す）
  const sheetRef = useRef<HTMLDivElement>(null);
  const focusRowDetail = useRef(false);
  useEffect(() => {
    if (!focusRowDetail.current || !row) return;
    focusRowDetail.current = false;
    (detailRef.current ?? sheetRef.current)?.focus({ preventScroll: true });
  }, [row]);
  // 下からのシートは選び直しても同じ枠でスクロールするので、中身が替わったら上へ戻す（前の位置のまま開かないように）。
  // 選んだ箱が同じでも、予算・決算や年度を切り替えると中身（row・breakdown・fund）が替わる
  useEffect(() => {
    sheetRef.current?.scrollTo({ top: 0 });
  }, [selectedId, row, breakdown, fund]);
  // 選んだ箱の前年度に入っている、前年度にだけあった款（本年度の行がない。内訳の表に断り書きを出す）
  const previousOnly = useMemo(
    () => (previous && breakdown && state.status === 'ready' ? previousOnlyKanIn(state.file, breakdown.parent.id) : undefined),
    [previous, breakdown, state]
  );
  // 全会計の純計（会計間の繰入れを除く。設計: 公開前のサンキー図の足し 2章）。繰入れの印のないファイル（決算）は null
  const net = useMemo(() => (state.status === 'ready' && view === 'all' ? netTotal(state.file) : null), [state, view]);
  // 公営企業会計の見方の見出し（第3条・第4条の支出の合計）
  const ent = useMemo(() => (state.status === 'ready' && view === 'enterprise' ? enterpriseExpense(state.file) : null), [state, view]);
  // 補正後の見方: 当初の図の箱の額（当初のファイルから同じ見方を組み立てる）、箱ごとの増減、見出しの総計の増減
  // （設計: 補正後予算の当初からの増減の表示 3章。当初のファイルは補正後を組み立てるときに読んだもの）
  const initialValues = useMemo(
    () => (state.status === 'ready' && state.initial && view !== 'enterprise' ? initialBoxValues(state.initial, view, simple) : null),
    [state, view, simple]
  );
  // 当初予算のファイルにある箱の ID（「新」の判定。データを読んだときに一度だけ）
  const initialIds = useMemo(() => (state.status === 'ready' && state.initial ? initialBoxIds(state.initial) : null), [state]);
  const deltas = useMemo(
    () =>
      initialValues && initialIds && shown
        ? boxDeltas(shown.graph, initialValues, initialIds, shown.fundingColors?.groupedNames)
        : undefined,
    [initialValues, initialIds, shown]
  );
  const breakdownDelta = useMemo(
    () => (initialValues && initialIds && breakdown ? breakdownDeltas(breakdown, initialValues, initialIds) : undefined),
    [initialValues, initialIds, breakdown]
  );
  // 当初の総計は見方ごとに一度だけ求める（選ぶたびに当初の図を組み立て直さない）
  const initialTotal = useMemo(
    () => (state.status === 'ready' && state.initial && view !== 'enterprise' ? initialGross(state.initial, view) : null),
    [state, view]
  );
  const totalDelta = initialTotal !== null && display ? display.graph.totals.gross - initialTotal : null;
  // 選んだ款・項・目のうち人件費の節の割合（同 3章）。財源・部局・歳入の箱を選んだときは出さない
  const personnel = useMemo(() => {
    if (state.status !== 'ready' || !display?.selected) return null;
    // 事項・節を選んだとき: 絞り込みは目までになるので、目全体の額を事項・節の名前の横に出してしまう。出さない
    if (/^(item|setsu):/.test(display.selected.id)) return null;
    const sel = selectionToFilter(view, display.selected.id, state.file.basis);
    return sel ? personnelShare(state.file, sel.filter) : null;
  }, [state, view, display]);
  // 出典は、この年度のデータの目が参照している資料（年度ごとに資料が違う）。全目をなめるので、データが変わったときだけ求める
  // （ウィンドウの幅を変えている間は、パネルの幅の計算でページが描き直され続ける）
  const sourceTitles = useMemo(() => {
    if (state.status !== 'ready') return '';
    const used = new Set(sourcesUsed(state.file));
    return state.index.sources.filter(s => used.has(s.id)).map(s => s.title).join('・');
  }, [state]);

  if (state.status === 'loading') return <LocalPageLoading />;
  if (state.status === 'error') {
    // ヘッダーは固定で重なるので、エラーのときも LocalHeaderSpacer を置いて下の余白を作る（ないと文言がヘッダーに隠れる）
    return (
      <div className="min-h-screen bg-mirai-surface">
        <LocalHeaderSpacer />
        <p className="px-4 pt-4 text-sm text-destructive">{state.message}</p>
      </div>
    );
  }
  const { index, dataset, file } = state;
  // 年度の切り替え（同じ基準のデータが2年度以上あるときだけ出す）
  // 補正後の見方では、補正のデータがある年度だけ（ない年度を選ぶと組み立てられない）
  const years = [...new Set(index.datasets.filter(d => d.basis === dataset.basis).map(d => d.year))].filter(
    y => !file.composed || supplementDatasets(index, y).length > 0
  );
  // 補正後に足した補正のデータのどれかが「検算が一部合わない」なら、当初が検算済みでも注意を出す
  const partial = dataset.status === 'partial' || (!!file.composed && supplementDatasets(index, file.year).some(d => d.status === 'partial'));
  // 当初・補正後・決算の切り替え（その種類のデータがあるものだけ。それぞれ最新の年度のラベル）。
  // 補正後は、当初予算の最新の年度に補正のデータがあるときだけ
  const latestInitial = pickDataset(index, 'initial');
  const bases: { basis: BasisChoice; ds: NonNullable<ReturnType<typeof pickDataset>> }[] = [];
  for (const b of ['initial', 'latest', 'settlement'] as const) {
    const ds =
      b === 'latest'
        ? latestInitial && supplementDatasets(index, latestInitial.year).length > 0
          ? latestInitial
          : undefined
        : pickDataset(index, b);
    if (ds) bases.push({ basis: b, ds });
  }
  // 見出しの基準の名前（補正後はどの回までを足したか）
  const basisTitle = file.composed ? `補正後予算（${file.composed.through}まで）` : BASIS_LABEL[file.basis];
  const views = VIEWS[file.basis].filter(
    v => (v.key !== 'enterprise' || enterpriseOk) && (v.key !== 'all' || !kanOnly || hasMultipleAccounts)
  );
  // 見方のボタンの横の説明の書き出し（くわしく: 列の並び＋断り、かんたん: 断りだけ。空のときは後ろの文の「。」を付けない）
  const viewInfo = views.find(v => v.key === view);
  const lead = simple ? viewInfo?.caveat ?? '' : `${viewInfo?.note ?? ''}${viewInfo?.caveat ?? ''}`;
  // 「データについて」へのリンク。今の見方・選択（クエリ全体）を back で渡し、「← サンキー図に戻る」で同じ表示に戻れるようにする
  const aboutHref = (hash = '') =>
    `/local/${gov}/about?year=${file.year}${file.basis === 'settlement' ? '&basis=settlement' : ''}` +
    `&back=${encodeURIComponent(searchParams.toString())}${hash}`;
  // 詳細に出す会計の名前（図の下・下からのシートの両方で使う）
  const accountName = row ? file.accounts.find(a => a.id === row.account)?.name ?? row.account : '';
  // 選んだ箱の内訳の表（図の下・下からのシートの両方で使う）。行を押すとその箱を選ぶ
  const breakdownView = breakdown && (
    <BoxBreakdown
      breakdown={breakdown}
      deltas={breakdownDelta}
      parentDelta={deltas?.get(breakdown.parent.id)}
      previous={previous}
      previousOnly={previousOnly}
      onSelect={id => {
        focusRowDetail.current = true;
        setQuery({ sel: id });
      }}
    />
  );

  return (
    <div className="min-h-screen">
      <LocalHeaderSpacer />
      {/* 広い幅では詳細を図の下に置くので、図の幅は選んでも変わらない（横のパネルで図が縮み名前が重なった。2026-11-14 ユーザー決定） */}
      {/* 狭い幅で詳細パネル（画面の下から 45dvh）が出ているときは、図の下端と出典の行がパネルの裏に隠れないよう下に余白を足す */}
      <main className="mx-auto max-w-[90rem] px-3 pb-16 pt-4 sm:px-6 sm:pt-6" style={{ paddingBottom: hasDetail && isNarrow ? '50dvh' : undefined }}>
        <header className="mb-4 rounded-3xl border border-mirai-border/60 bg-card/95 p-4 shadow-soft sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="mb-1.5 flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center rounded-full bg-mirai-surface-teal px-2.5 py-0.5 text-xs font-medium text-primary-accent">
                  公開資料ベース・非公式
                </span>
                <span className="text-xs text-mirai-text-muted">
                  {file.basis === 'settlement'
                    ? '予算の執行状況・性質別・歳入決算を1円単位で表示'
                    : 'お金の入り口から使い道までを推計なしでたどれます'}
                </span>
              </div>
              <h1 className="font-rounded text-2xl font-bold tracking-tight sm:text-3xl">
                {index.gov.name} {dataset.label}
                {basisTitle}
              </h1>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/local/${gov}/funds`}
                className="inline-flex items-center rounded-full border border-mirai-border bg-card px-3.5 py-1.5 text-sm font-medium text-foreground transition-colors hover:border-primary-accent hover:bg-mirai-surface-teal/60"
              >
                基金と財政の指標 →
              </Link>
              {index.external_links?.evaluation && (
                <a
                  href={index.external_links.evaluation.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center rounded-full border border-teal-300 bg-mirai-surface-teal/50 px-3.5 py-1.5 text-sm font-medium text-primary-accent transition-colors hover:border-primary-accent hover:bg-mirai-surface-teal"
                >
                  {index.external_links.evaluation.label} ↗
                </a>
              )}
              <Link
                href={aboutHref()}
                className="inline-flex items-center rounded-full border border-mirai-border bg-card px-3.5 py-1.5 text-sm font-medium text-mirai-text-muted transition-colors hover:border-primary-accent hover:text-foreground"
              >
                データについて
              </Link>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="text-xs font-medium text-mirai-text-muted">
              {/* 公営企業会計は全会計の見方に描かない（歳入と歳出が一致しない様式。設計書 3.2）ので、いつも「除く」と示す */}
              {view === 'enterprise'
                ? `公営企業会計（${ent?.accounts ?? 0}会計）の支出`
                : view === 'general'
                  ? '一般会計の歳出'
                  : '全会計の歳出（総計・公営企業会計を除く）'}
              {file.basis === 'settlement' ? '（支出済額）' : ''}
            </span>
            <span className="font-rounded text-2xl font-bold tabular-nums text-primary-accent sm:text-3xl">
              {formatBudgetFromYen(display?.graph.totals.gross ?? 0)}
            </span>
            {/* 補正後: 当初からの増減を短く（「当初から」は書かない。2026-11-27 ユーザー: 見出しが長くなる） */}
            {totalDelta !== null && totalDelta !== 0 && (
              <span className={`text-sm font-semibold tabular-nums ${totalDelta > 0 ? 'text-emerald-700' : 'text-red-700'}`}>
                （補正 {totalDelta > 0 ? '+' : '△'}
                {formatBudgetFromYen(Math.abs(totalDelta))}）
              </span>
            )}
            {ent && (
              <span className="text-xs text-mirai-text-muted tabular-nums">
                収益的支出 {formatBudgetFromYen(ent.revenueSection)}・資本的支出 {formatBudgetFromYen(ent.capitalSection)}
              </span>
            )}
            {net && (
              <span className="text-xs text-mirai-text-muted tabular-nums" title="資料に純計の数字はないため、このサイトでの計算です">
                純計 {formatBudgetFromYen(net.net)}（会計間の繰入れ {net.count} 件 {formatBudgetFromYen(net.transfers)} を除く）
              </span>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-mirai-border/40 pt-3.5">
            {bases.length > 1 && (
              <div role="group" aria-label="予算と決算" className="inline-flex overflow-hidden rounded-full border border-mirai-border bg-mirai-surface/60 p-0.5">
                {bases.map(({ basis: b, ds }) => (
                  <button
                    key={b}
                    type="button"
                    aria-pressed={basis === b}
                    onClick={() =>
                      // 補正のない年度を見ているときに補正後を選んだら、年度を外して補正のある最新の年度を開く
                      b === 'latest' && supplementDatasets(index, file.year).length === 0
                        ? setQuery({ basis: b, year: null })
                        : setQuery({ basis: b })
                    }
                    className={`rounded-full px-3.5 py-1 text-sm transition-colors ${
                      basis === b ? 'bg-primary-accent font-bold text-white shadow-sm' : 'text-foreground hover:bg-card/80'
                    }`}
                  >
                    {b === 'latest' ? '補正後予算' : BASIS_LABEL[b]}（{ds.label}）
                  </button>
                ))}
              </div>
            )}
            {years.length > 1 && (
              <select
                aria-label="年度"
                value={file.year}
                onChange={e => setQuery({ year: Number(e.target.value) })}
                className="rounded-full border border-mirai-border bg-card px-3.5 py-1.5 text-sm"
              >
                {years.map(y => (
                  <option key={y} value={y}>
                    {index.datasets.find(d => d.year === y && d.basis === dataset.basis)?.label ?? y}
                  </option>
                ))}
              </select>
            )}
            {simpleOk && !kanOnly && (
              <div role="group" aria-label="図の細かさ" className="inline-flex overflow-hidden rounded-full border border-mirai-border bg-mirai-surface/60 p-0.5">
                {(['simple', 'detail'] as const).map(m => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={mode === m}
                    onClick={() => setQuery({ mode: m })}
                    className={`rounded-full px-3.5 py-1 text-sm transition-colors ${
                      mode === m ? 'bg-primary-accent font-bold text-white shadow-sm' : 'text-foreground hover:bg-card/80'
                    }`}
                  >
                    {m === 'simple' ? 'かんたん' : 'くわしく'}
                  </button>
                ))}
              </div>
            )}
            {views.length > 1 &&
              views.map(v => (
                <button
                  key={v.key}
                  type="button"
                  onClick={() => setQuery({ view: v.key })}
                  className={`rounded-full border px-3.5 py-1.5 text-sm transition-colors ${
                    view === v.key
                      ? 'border-primary-accent bg-mirai-surface-teal font-bold text-primary-accent'
                      : 'border-mirai-border bg-card hover:bg-mirai-surface/70'
                  }`}
                  title={`${v.note}${v.caveat ?? ''}`}
                >
                  {v.label}
                </button>
              ))}
          </div>

          <details className="mt-3 text-xs text-mirai-text-muted">
            <summary className="cursor-pointer select-none font-medium text-mirai-text-muted hover:text-foreground">
              読み方のヒント・注記を開く
            </summary>
            <p className="mt-1.5 leading-relaxed">
              {/* 列の並び（「財源 → 款 → …」）はくわしくの図のもの。かんたんの図は列が違い、図の上に自分の列を書くので、
                  断り（総計・支出済額など）だけを出す。その後の断り書き（公営企業会計・歳入の資料）はどちらにも出す */}
              {lead}
              {view === 'all' && file.basis === 'initial' && (
                <>
                  。公営企業会計は含みません
                  {enterpriseOk && (
                    <>
                      （
                      <button type="button" className="text-primary-accent underline" onClick={() => setQuery({ view: 'enterprise' })}>
                        公営企業会計の見方
                      </button>
                      ）
                    </>
                  )}
                  {'。国庫支出金・地方債（県債・市債など）の額が一般会計の見方の財源と違うのは、全会計の分であることと、' +
                    '歳出の財源内訳の区分（国庫支出金・地方債・その他・一般財源）が歳入の款の区分と一致しないためです'}
                </>
              )}
              {view === 'enterprise' &&
                '。収益的収支（毎年の営業）と資本的収支（施設の建設・借金の返済）に分かれます。資本的収支の不足は、会計の中に留保した資金などで' +
                  '埋めます（予算書の第4条の補填財源）。収入には一般会計からの負担金・補助金を含みます（全会計の見方と重なります）。' +
                  '予算実施計画は目までなので、説明欄・財源内訳・節はありません'}
              {view !== 'enterprise' && file.basis !== 'settlement' && !(simple && shown?.fundingColors) && (fundingNotes(file).length > 0 || file.general_fund) && (
                <>
                  {view === 'all'
                    ? '（調べた内訳は'
                    : `${lead ? '。' : ''}左端の財源（歳出の財源内訳）は歳入の款の額と一致しません（${file.general_fund ? '「一般財源」の箱を押すと中身を表で見られます。' : ''}調べた内訳は`}
                  <Link href={aboutHref('#funding')} className="text-primary-accent underline">
                    データについて
                  </Link>
                  ）
                </>
              )}
              {file.basis === 'settlement' && (
                <>
                  {view === 'all' ? '。公営企業会計は含みません' : ''}
                  {simple && view === 'general' && !kanOnly && '。決算の資料には歳出の財源の内訳がないため、歳入から財源への流れは描けません（部局 → 款で見せます）'}
                  {kanOnly && '。審査意見書の1円単位の集計から、予算現額に対する執行率・繰越・不用・前年度比・節別（性質）・歳入決算を並べて見られます'}
                  。詳細は
                  <Link href={aboutHref('#revenue')} className="text-primary-accent underline">
                    データについて
                  </Link>
                </>
              )}
            </p>
          </details>
        </header>

        {/* 暮らしのテーマ＆3つの注目ポイント（一般会計の見方で、未選択のときに表示。押すと該当の款を開いて図へ移動） */}
        {view === 'general' && !selectedId && (
          <LocalFriendlyEntry
            file={file}
            index={index}
            gov={gov}
            onSelectKan={id => {
              if (kanOnly) setQuery({ sel: id });
              else setQuery({ mode: 'detail', sel: id });
              scrollToChart();
            }}
          />
        )}

        {/* 選択中の表示と、選択の解除（全部の流れを見る）を常に出す */}
        {partial && <PartialNotice govId={gov} year={file.year} basis={file.basis} />}

        <div ref={chartRef} className="mb-2 flex min-h-8 scroll-mt-20 flex-wrap items-center gap-2 text-sm">
          {simple ? (
            kanOnly && breakdown ? (
              <>
                <span>
                  選択中: <b>{breakdown.parent.name}</b>
                </span>
                <button
                  type="button"
                  className="rounded-full border border-mirai-border bg-card px-3 py-0.5 text-sm"
                  onClick={() => setQuery({ sel: null })}
                >
                  選択を外す
                </button>
                {hasDetail && !isNarrow && (
                  <button
                    type="button"
                    className="rounded-full border border-primary-accent bg-mirai-surface-teal px-3 py-0.5 text-sm font-bold"
                    onClick={scrollToDetail}
                  >
                    内訳を見る（図の下）↓
                  </button>
                )}
              </>
            ) : (
              <span className="text-mirai-text-muted">
                {shown?.graph.columns.map(c => c.label).join(' → ')}の大まかな流れ。
                {shown?.fundingColors &&
                  '左が収入、まん中が使い道の自由度（一般財源は使い道が自由、ほかは使い道が決まったお金や借金）、右が使い道です。'}
                {kanOnly
                  ? '四角（「その他」を除く）や一覧の名前を押すと、内訳を表で見られます'
                  : '四角（「その他」を除く）や一覧の名前を押すと、くわしい図でその流れを見られます'}
              </span>
            )
          ) : display?.selected ? (
            <>
              <span>
                選択中: <b>{display.selected.name}</b>
                {/* 補正後: 選んだ箱の当初 → 補正後（増減） */}
                {(() => {
                  const d = deltas?.get(display.selected.id);
                  const after = display.graph.nodes.find(n => n.id === display.selected!.id)?.value;
                  if (!d || after === undefined) return null;
                  return (
                    <span className="ml-2 text-xs text-mirai-text-muted">
                      {d.added
                        ? `補正で新しくできた項目（補正後 ${formatBudgetFromYen(after)}）`
                        : `当初 ${formatBudgetFromYen(after - d.delta)} → 補正後 ${formatBudgetFromYen(after)}`}
                      {!d.added && d.delta !== 0 && (
                        <span className={d.delta > 0 ? 'text-emerald-700' : 'text-red-700'}>
                          （{d.delta > 0 ? '+' : '△'}{formatBudgetFromYen(Math.abs(d.delta))}）
                        </span>
                      )}
                    </span>
                  );
                })()}
                {personnel && (
                  <span className="ml-2 text-xs text-mirai-text-muted">
                    うち人件費 {formatBudgetFromYen(personnel.personnel)}（{formatRatio(personnel.ratio)}。節の報酬・給料・職員手当等・共済費の合計）
                  </span>
                )}
              </span>
              <button
                type="button"
                className="rounded-full border border-mirai-border bg-card px-3 py-0.5 text-sm"
                onClick={() => setQuery({ sel: null })}
              >
                全部の流れを見る
              </button>
              {hasDetail && !isNarrow && (
                <button
                  type="button"
                  className="rounded-full border border-primary-accent bg-mirai-surface-teal px-3 py-0.5 text-sm font-bold"
                  onClick={scrollToDetail}
                >
                  詳細を見る（図の下）↓
                </button>
              )}
              {display.note && <span className="text-xs text-mirai-text-muted">{display.note}</span>}
            </>
          ) : (
            <span className="text-mirai-text-muted">四角を押すと、その流れに色を付けます（ほかは灰色。{views.find(v => v.key === view)?.opens}）</span>
          )}
          {/* 凡例は、図に読み取りのみの名前があるときだけ（決算は名前がすべて資料のテキストなので出さない） */}
          {shown?.graph.nodes.some(n => n.flags?.includes('name-ocr')) && (
            <span className="ml-auto text-xs text-mirai-text-muted">
              <span className="text-amber-700">※</span> 名前は読み取り（資料で裏付けが取れていない）
            </span>
          )}
        </div>

        <div className="overflow-x-auto rounded-3xl border border-mirai-border/60 bg-card p-3 shadow-soft sm:p-5">
          {shown && (
            <LocalSankeyChart
              display={shown}
              size={isNarrow ? 'narrow' : landscapePhone ? 'medium' : 'wide'}
              simple={simple}
              deltas={deltas}
              // かんたんの図で押したら、くわしくの図でその箱を選ぶ
              onSelect={id => (simple ? openDetail(id) : setQuery({ sel: id === selectedId ? null : id }))}
            />
          )}
        </div>

        {file.basis === 'settlement' && kanOnly && (view === 'general' || view === 'all') ? (
          <div className="mt-3">
            <SettlementKanOverview
              file={file}
              view={view}
              selectedId={selectedId}
              onClearSelect={() => setQuery({ sel: null })}
              gov={gov}
              evaluation={index.external_links?.evaluation}
            />
          </div>
        ) : (
          simple &&
          shown && (
            <div className="mt-3">
              <SimpleRanking
                graph={shown.graph}
                deltas={deltas}
                previous={previous}
                previousOnlyIn={previous ? id => previousOnlyKanIn(file, id) : undefined}
                note={kanOnly ? '名前を押すと、財源の内訳を表で見られます。' : undefined}
                onSelect={openDetail}
              />
            </div>
          )
        )}

        {/* 補正後: 当初からの増減の表（図の下に折りたたみ。歳出・歳入。2026-11-27 ユーザー決定） */}
        {file.composed && view !== 'enterprise' && (
          <div className="mt-3">
            <SupplementDiffTable file={file} byAccount={view === 'all'} gov={gov} year={file.year} />
          </div>
        )}

        {hasDetail && !isNarrow && (
          <section
            ref={detailRef}
            tabIndex={-1}
            aria-label={row ? '選んだ目の詳細' : fund ? '一般財源の中身と内訳' : '選んだ箱の内訳'}
            className="mt-3 scroll-mt-24 rounded-2xl bg-card shadow-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-accent"
          >
            {row ? (
              <LocalDetailPanel
                row={row}
                index={index}
                accountName={accountName}
                layout="below"
                history={mokuHistory}
                evaluationProjects={evaluationProjects}
              />
            ) : (
              <div className="max-w-2xl">
                {fund && <GeneralFundPanel fund={fund} aboutHref={aboutHref('#funding')} />}
                {breakdownView}
              </div>
            )}
          </section>
        )}

        <p className="mt-3 text-xs text-mirai-text-muted">
          出典: {sourceTitles}（{index.gov.name}）。
          {file.unit_source === '千円' ? '金額は資料に印字された数字（千円単位）を円に直したもの。' : '金額は資料に印字された数字（円単位）。'}帯は推計せず、印字された数字の合計で描いています。{' '}
          <Link href={aboutHref()} className="text-primary-accent underline">
            データについて（検算の方法と結果・資料の一覧）
          </Link>
        </p>
      </main>

      {hasDetail && isNarrow && (
        <SidePanelChrome
          side="right"
          width={panel.effectiveWidth}
          minWidth={SIDE_PANEL_WIDTH_MIN}
          maxWidth={SIDE_PANEL_WIDTH_MAX}
          onResizeStart={panel.onResizeStart}
          isResizing={panel.isResizing}
          onResetWidth={panel.resetWidth}
        >
          {/* シートの枠は中身を切り取るだけなので、ここで高さを決めてスクロールさせる（説明欄の事項が多い目で下が切れていた） */}
          <div ref={sheetRef} tabIndex={-1} className="h-full overflow-y-auto overscroll-contain focus:outline-none">
            {row ? (
              <LocalDetailPanel
                row={row}
                index={index}
                accountName={accountName}
                history={mokuHistory}
                evaluationProjects={evaluationProjects}
              />
            ) : (
              <>
                {fund && <GeneralFundPanel fund={fund} aboutHref={aboutHref('#funding')} />}
                {breakdownView}
              </>
            )}
          </div>
        </SidePanelChrome>
      )}
    </div>
  );
}
