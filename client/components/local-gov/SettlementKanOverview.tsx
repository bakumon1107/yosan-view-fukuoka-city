'use client';

/**
 * 款・会計単位の決算（granularity === 'kan'）の充実表示。
 * 予算ページでは見えない 4 つの視点（執行率・繰越・不用／歳出の節別（性質）／R6→R7 実績前年度比／歳入の調定・未済・収支差引）を
 * 1 円単位の原資料データから一覧で見せる。
 */
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import type { LocalBudgetFile, LocalGovExternalLinks, Yen } from '@/types/local-gov';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';

type TabKey = 'expense' | 'setsu' | 'revenue';

const PERSONNEL_SETSU_NOS = new Set([1, 2, 3, 4]);

function pct(num: number, den: number): string {
  if (!(den > 0)) return '—';
  return `${((num / den) * 100).toFixed(1)}%`;
}

function YoYBadge({ current, previous }: { current: Yen; previous: Yen | null | undefined }) {
  if (previous == null) return <span className="text-mirai-text-muted">—</span>;
  const diff = current - previous;
  if (diff === 0) return <span className="text-mirai-text-muted">±0%</span>;
  const sign = diff > 0 ? '+' : '△';
  const rate = previous > 0 ? `${sign}${((Math.abs(diff) / previous) * 100).toFixed(1)}%` : '—';
  const color = diff > 0 ? 'text-emerald-700' : 'text-red-700';
  return (
    <span className={`inline-flex flex-col items-end leading-tight ${color}`}>
      <span className="font-medium tabular-nums">{rate}</span>
      <span className="text-[11px] tabular-nums opacity-85">
        {sign}
        {formatBudgetFromYen(Math.abs(diff))}
      </span>
    </span>
  );
}

export function SettlementKanOverview({
  file,
  view,
  selectedId,
  onClearSelect,
  gov,
  evaluation,
}: {
  file: LocalBudgetFile;
  view: 'general' | 'all';
  selectedId?: string | null;
  onClearSelect?: () => void;
  gov?: string;
  evaluation?: LocalGovExternalLinks['evaluation'];
}) {
  const [tab, setTab] = useState<TabKey>('expense');

  useEffect(() => {
    if (!selectedId) return;
    if (selectedId.startsWith('revenue:')) setTab('revenue');
    else if (selectedId.startsWith('kan:') || selectedId.startsWith('account:')) setTab('expense');
  }, [selectedId]);

  const accountNames = useMemo(() => new Map(file.accounts.map(a => [a.id, a.name])), [file.accounts]);

  const expenseRows = useMemo(() => {
    const rows = file.rows.filter(r => r.side === 'expense' && (view === 'general' ? r.account === 'general' : true));
    return [...rows].sort((a, b) => (b.amount.v ?? 0) - (a.amount.v ?? 0));
  }, [file.rows, view]);

  const revenueRows = useMemo(() => {
    const rows = (file.revenue_by_kan ?? []).filter(r => (view === 'general' ? r.account === 'general' : true));
    return [...rows].sort((a, b) => (b.amount.v ?? 0) - (a.amount.v ?? 0));
  }, [file.revenue_by_kan, view]);

  const setsuRows = useMemo(() => {
    const src = file.settlement_by_setsu ?? [];
    const byNo = new Map<number, { no: number; name: string; amount: Yen; previous: Yen | null }>();
    for (const s of src) {
      if (view === 'general' && s.scope !== 'general') continue;
      const prev = byNo.get(s.no);
      const amt = s.amount.v ?? 0;
      const pAmt = s.previous?.v ?? null;
      if (!prev) {
        byNo.set(s.no, { no: s.no, name: s.name, amount: amt, previous: pAmt });
      } else {
        byNo.set(s.no, {
          no: s.no,
          name: prev.name,
          amount: prev.amount + amt,
          previous: prev.previous != null && pAmt != null ? prev.previous + pAmt : null,
        });
      }
    }
    return [...byNo.values()].sort((a, b) => b.amount - a.amount);
  }, [file.settlement_by_setsu, view]);

  const expTotals = useMemo(() => {
    let budget = 0;
    let spent = 0;
    let carried = 0;
    let unused = 0;
    let prevSum = 0;
    let hasPrev = false;
    for (const r of expenseRows) {
      budget += r.budget_current?.v ?? 0;
      spent += r.amount.v ?? 0;
      carried += r.carried_over?.v ?? 0;
      unused += r.unused?.v ?? 0;
      if (r.previous?.v != null) {
        prevSum += r.previous.v;
        hasPrev = true;
      }
    }
    return { budget, spent, carried, unused, prev: hasPrev ? prevSum : null };
  }, [expenseRows]);

  const revTotals = useMemo(() => {
    let budget = 0;
    let assessed = 0;
    let collected = 0;
    let deficit = 0;
    let uncollected = 0;
    for (const r of revenueRows) {
      budget += r.budget_current.v ?? 0;
      assessed += r.assessed.v ?? 0;
      collected += r.amount.v ?? 0;
      deficit += r.deficit_loss.v ?? 0;
      uncollected += r.uncollected.v ?? 0;
    }
    return { budget, assessed, collected, deficit, uncollected };
  }, [revenueRows]);

  const personnel = useMemo(() => {
    let cur = 0;
    let prev = 0;
    let hasPrev = true;
    for (const s of setsuRows) {
      if (!PERSONNEL_SETSU_NOS.has(s.no)) continue;
      cur += s.amount;
      if (s.previous != null) prev += s.previous;
      else hasPrev = false;
    }
    return { amount: cur, prev: hasPrev ? prev : null };
  }, [setsuRows]);

  const activeTab: TabKey =
    tab === 'setsu' && setsuRows.length === 0 ? 'expense' : tab === 'revenue' && revenueRows.length === 0 ? 'expense' : tab;

  const balance = revTotals.collected - expTotals.spent;
  const maxExp = expenseRows[0]?.amount.v ?? 1;
  const maxSetsu = setsuRows[0]?.amount ?? 1;
  const maxRev = revenueRows[0]?.amount.v ?? 1;

  // サンキー図で選んだ箱に対応する行（歳出の款/会計・歳入の款・歳入歳出差引）
  const selectedExpRow = useMemo(() => {
    if (!selectedId) return null;
    if (selectedId.startsWith('kan:')) {
      const m = /^kan:([^:]+):expense:(\d+)$/.exec(selectedId);
      if (m) return expenseRows.find(r => r.account === m[1] && r.kan.no === Number(m[2])) ?? null;
    }
    if (selectedId.startsWith('account:')) {
      const aid = selectedId.slice('account:'.length);
      if (aid !== 'general') return expenseRows.find(r => r.account === aid) ?? null;
    }
    return null;
  }, [selectedId, expenseRows]);

  const selectedRevRow = useMemo(() => {
    if (!selectedId || !selectedId.startsWith('revenue:')) return null;
    const name = selectedId.slice('revenue:'.length);
    return revenueRows.find(r => r.kan.name === name) ?? null;
  }, [selectedId, revenueRows]);

  const selectedSurplus = selectedId === 'kan:general:surplus';

  return (
    <div className="space-y-4">
      {/* サンキー図で選んだ箱の決算詳細カード */}
      {(selectedExpRow || selectedRevRow || selectedSurplus) && (
        <div className="rounded-2xl border-2 border-primary-accent bg-mirai-surface-teal/40 p-4 shadow-soft">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold">
              {selectedExpRow
                ? `選択中（歳出）：${
                    selectedExpRow.account === 'general'
                      ? selectedExpRow.kan.name
                      : accountNames.get(selectedExpRow.account) ?? selectedExpRow.kan.name
                  }`
                : selectedRevRow
                  ? `選択中（歳入）：${selectedRevRow.kan.name}`
                  : '選択中：歳入歳出差引（黒字）'}
            </h3>
            <div className="flex items-center gap-2">
              {selectedExpRow && selectedExpRow.account === 'general' && gov && (
                <Link
                  href={`/local/${gov}?mode=detail&sel=kan:general:expense:${selectedExpRow.kan.no}`}
                  className="rounded-full border border-primary-accent bg-card px-3 py-0.5 text-xs font-medium text-primary-accent hover:bg-mirai-surface-teal"
                >
                  予算側で「{selectedExpRow.kan.name}」の項・目・節を見る →
                </Link>
              )}
              {onClearSelect && (
                <button
                  type="button"
                  onClick={onClearSelect}
                  className="rounded-full border border-mirai-border bg-card px-3 py-0.5 text-xs"
                >
                  選択を外す
                </button>
              )}
            </div>
          </div>

          {selectedExpRow && (
            <div className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
              <div>
                <div className="text-xs text-mirai-text-muted">支出済額</div>
                <div className="font-bold tabular-nums">{formatBudgetFromYen(selectedExpRow.amount.v ?? 0)}</div>
              </div>
              <div>
                <div className="text-xs text-mirai-text-muted">予算現額（執行率）</div>
                <div className="font-medium tabular-nums">
                  {formatBudgetFromYen(selectedExpRow.budget_current?.v ?? 0)}（
                  {pct(selectedExpRow.amount.v ?? 0, selectedExpRow.budget_current?.v ?? 0)}）
                </div>
              </div>
              <div>
                <div className="text-xs text-mirai-text-muted">翌年度繰越額</div>
                <div className="tabular-nums">
                  {(selectedExpRow.carried_over?.v ?? 0) > 0 ? formatBudgetFromYen(selectedExpRow.carried_over?.v ?? 0) : '0円'}
                </div>
              </div>
              <div>
                <div className="text-xs text-mirai-text-muted">不用額</div>
                <div className="tabular-nums">
                  {(selectedExpRow.unused?.v ?? 0) > 0 ? formatBudgetFromYen(selectedExpRow.unused?.v ?? 0) : '0円'}
                </div>
              </div>
              <div>
                <div className="text-xs text-mirai-text-muted">前年度比</div>
                <div className="text-left">
                  <YoYBadge current={selectedExpRow.amount.v ?? 0} previous={selectedExpRow.previous?.v} />
                </div>
              </div>
            </div>
          )}

          {selectedRevRow && (
            <div className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
              <div>
                <div className="text-xs text-mirai-text-muted">収入済額</div>
                <div className="font-bold tabular-nums">{formatBudgetFromYen(selectedRevRow.amount.v ?? 0)}</div>
              </div>
              <div>
                <div className="text-xs text-mirai-text-muted">予算現額</div>
                <div className="tabular-nums">{formatBudgetFromYen(selectedRevRow.budget_current.v ?? 0)}</div>
              </div>
              <div>
                <div className="text-xs text-mirai-text-muted">調定額（調定比）</div>
                <div className="tabular-nums">
                  {formatBudgetFromYen(selectedRevRow.assessed.v ?? 0)}（
                  {pct(selectedRevRow.amount.v ?? 0, selectedRevRow.assessed.v ?? 0)}）
                </div>
              </div>
              <div>
                <div className="text-xs text-mirai-text-muted">不納欠損額</div>
                <div className="tabular-nums">{formatBudgetFromYen(selectedRevRow.deficit_loss.v ?? 0)}</div>
              </div>
              <div>
                <div className="text-xs text-mirai-text-muted">収入未済額</div>
                <div className="tabular-nums font-medium text-amber-700">
                  {formatBudgetFromYen(selectedRevRow.uncollected.v ?? 0)}
                </div>
              </div>
            </div>
          )}

          {selectedSurplus && (
            <div className="mt-3 text-sm tabular-nums">
              歳入 収入済額 <b>{formatBudgetFromYen(revTotals.collected)}</b> − 歳出 支出済額{' '}
              <b>{formatBudgetFromYen(expTotals.spent)}</b> ＝{' '}
              <b className="text-emerald-700">+{formatBudgetFromYen(balance)}</b>
              （ここから翌年度へ繰り越すべき財源を除いた額が実質収支です）
            </div>
          )}
        </div>
      )}
      {/* サマリーカード（4枚） */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-mirai-border bg-card p-4 shadow-soft">
          <div className="text-xs font-medium text-mirai-text-muted">
            歳出 支出済額（{view === 'general' ? '一般会計' : '全会計総計'}）
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold tabular-nums">{formatBudgetFromYen(expTotals.spent)}</span>
            <YoYBadge current={expTotals.spent} previous={expTotals.prev} />
          </div>
          <div className="mt-1.5 text-xs text-mirai-text-muted tabular-nums">
            予算現額 {formatBudgetFromYen(expTotals.budget)}（執行率 <b>{pct(expTotals.spent, expTotals.budget)}</b>）
          </div>
        </div>

        <div className="rounded-2xl border border-mirai-border bg-card p-4 shadow-soft">
          <div className="text-xs font-medium text-mirai-text-muted">翌年度繰越額・不用額</div>
          <div className="mt-1 text-xl font-bold tabular-nums">{formatBudgetFromYen(expTotals.carried + expTotals.unused)}</div>
          <div className="mt-1.5 text-xs text-mirai-text-muted tabular-nums">
            繰越 {formatBudgetFromYen(expTotals.carried)} ／ 不用 {formatBudgetFromYen(expTotals.unused)}
          </div>
        </div>

        <div className="rounded-2xl border border-mirai-border bg-card p-4 shadow-soft">
          <div className="text-xs font-medium text-mirai-text-muted">歳入 収入済額</div>
          <div className="mt-1 text-xl font-bold tabular-nums">{formatBudgetFromYen(revTotals.collected)}</div>
          <div className="mt-1.5 text-xs text-mirai-text-muted tabular-nums">
            調定比 {pct(revTotals.collected, revTotals.assessed)} ／ 収入未済 {formatBudgetFromYen(revTotals.uncollected)}
          </div>
        </div>

        <div className="rounded-2xl border border-mirai-border bg-card p-4 shadow-soft">
          <div className="text-xs font-medium text-mirai-text-muted">歳入歳出差引（形式収支）</div>
          <div className="mt-1 text-xl font-bold tabular-nums text-emerald-700">
            {balance >= 0 ? '+' : '△'}
            {formatBudgetFromYen(Math.abs(balance))}
          </div>
          <div className="mt-1.5 text-xs text-mirai-text-muted">
            収入済 − 支出済（翌年度繰越財源を引くと実質収支）
          </div>
        </div>
      </div>

      {/* タブ切替＋一覧テーブル */}
      <section className="rounded-2xl border border-mirai-border bg-card p-4 shadow-soft">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex flex-wrap gap-1.5" role="tablist" aria-label="決算の見方">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'expense'}
              onClick={() => setTab('expense')}
              className={`rounded-full border px-3 py-1 text-sm ${
                activeTab === 'expense' ? 'border-primary-accent bg-mirai-surface-teal font-bold' : 'border-mirai-border bg-card'
              }`}
            >
              歳出：{view === 'general' ? '款別（執行率・繰越・不用）' : '会計・款別（執行率・繰越・不用）'}
            </button>
            {setsuRows.length > 0 && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'setsu'}
                onClick={() => setTab('setsu')}
                className={`rounded-full border px-3 py-1 text-sm ${
                  activeTab === 'setsu' ? 'border-primary-accent bg-mirai-surface-teal font-bold' : 'border-mirai-border bg-card'
                }`}
              >
                歳出：節別（使い道の性質）
              </button>
            )}
            {revenueRows.length > 0 && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'revenue'}
                onClick={() => setTab('revenue')}
                className={`rounded-full border px-3 py-1 text-sm ${
                  activeTab === 'revenue' ? 'border-primary-accent bg-mirai-surface-teal font-bold' : 'border-mirai-border bg-card'
                }`}
              >
                歳入：款別（調定・収入済・未済）
              </button>
            )}
          </div>
          <span className="text-xs text-mirai-text-muted">金額の大きい順（1円単位の原資料から集計）</span>
        </div>

        {activeTab === 'expense' && (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-mirai-border text-left text-xs text-mirai-text-muted">
                  <th className="py-2 pr-3 font-medium">{view === 'general' ? '款（目的別）' : '会計・款'}</th>
                  <th className="py-2 px-2 text-right font-medium">支出済額（構成比）</th>
                  {expTotals.prev != null && <th className="py-2 px-2 text-right font-medium">前年度比</th>}
                  <th className="py-2 px-2 text-right font-medium">予算現額</th>
                  <th className="py-2 px-2 text-right font-medium">執行率</th>
                  <th className="py-2 px-2 text-right font-medium">翌年度繰越額</th>
                  <th className="py-2 pl-2 text-right font-medium">不用額</th>
                </tr>
              </thead>
              <tbody>
                {expenseRows.map(r => {
                  const spent = r.amount.v ?? 0;
                  const budget = r.budget_current?.v ?? 0;
                  const carried = r.carried_over?.v ?? 0;
                  const unused = r.unused?.v ?? 0;
                  const barW = maxExp > 0 ? Math.max(1, Math.round((spent / maxExp) * 100)) : 0;
                  const execRatio = budget > 0 ? (spent / budget) * 100 : null;
                  const label =
                    view === 'general'
                      ? r.kan.name
                      : r.account === 'general'
                        ? `一般会計：${r.kan.name}`
                        : accountNames.get(r.account) ?? r.kan.name;
                  const isSelected = selectedExpRow?.id === r.id;
                  return (
                    <tr
                      key={r.id}
                      className={`border-b border-mirai-border/60 ${
                        isSelected ? 'bg-mirai-surface-teal font-semibold' : 'hover:bg-mirai-surface-teal/30'
                      }`}
                    >
                      <td className="py-2 pr-3 font-medium">
                        <div>{label}</div>
                        <div className="mt-1 h-1.5 w-36 overflow-hidden rounded-full bg-mirai-border/40 sm:w-48">
                          <div className="h-full rounded-full bg-primary-accent/80" style={{ width: `${barW}%` }} />
                        </div>
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums">
                        <div className="font-semibold">{formatBudgetFromYen(spent)}</div>
                        <div className="text-[11px] text-mirai-text-muted">{pct(spent, expTotals.spent)}</div>
                      </td>
                      {expTotals.prev != null && (
                        <td className="py-2 px-2 text-right">
                          <YoYBadge current={spent} previous={r.previous?.v} />
                        </td>
                      )}
                      <td className="py-2 px-2 text-right tabular-nums text-mirai-text-muted">{formatBudgetFromYen(budget)}</td>
                      <td
                        className={`py-2 px-2 text-right tabular-nums font-medium ${
                          execRatio != null && execRatio < 80 ? 'text-amber-700' : ''
                        }`}
                      >
                        {pct(spent, budget)}
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums text-mirai-text-muted">
                        {carried > 0 ? formatBudgetFromYen(carried) : '—'}
                      </td>
                      <td className="py-2 pl-2 text-right tabular-nums text-mirai-text-muted">
                        {unused > 0 ? formatBudgetFromYen(unused) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-mirai-border font-bold">
                  <td className="py-2.5 pr-3">合計</td>
                  <td className="py-2.5 px-2 text-right tabular-nums">{formatBudgetFromYen(expTotals.spent)}</td>
                  {expTotals.prev != null && (
                    <td className="py-2.5 px-2 text-right">
                      <YoYBadge current={expTotals.spent} previous={expTotals.prev} />
                    </td>
                  )}
                  <td className="py-2.5 px-2 text-right tabular-nums">{formatBudgetFromYen(expTotals.budget)}</td>
                  <td className="py-2.5 px-2 text-right tabular-nums">{pct(expTotals.spent, expTotals.budget)}</td>
                  <td className="py-2.5 px-2 text-right tabular-nums">{formatBudgetFromYen(expTotals.carried)}</td>
                  <td className="py-2.5 pl-2 text-right tabular-nums">{formatBudgetFromYen(expTotals.unused)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}

        {activeTab === 'setsu' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-mirai-surface-teal/50 px-3 py-2 text-xs">
              <span>
                <b>人件費小計</b>（報酬・給料・職員手当等・共済費の合計）:{' '}
                <b className="tabular-nums">{formatBudgetFromYen(personnel.amount)}</b>（全体の{' '}
                <b>{pct(personnel.amount, expTotals.spent)}</b>）
              </span>
              {personnel.prev != null && (
                <span className="tabular-nums text-mirai-text-muted">
                  前年度 {formatBudgetFromYen(personnel.prev)}（
                  {personnel.amount >= personnel.prev ? '+' : '△'}
                  {formatBudgetFromYen(Math.abs(personnel.amount - personnel.prev))}）
                </span>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr className="border-b border-mirai-border text-left text-xs text-mirai-text-muted">
                    <th className="py-2 pr-3 font-medium">節（使い道の性質）</th>
                    <th className="py-2 px-2 text-right font-medium">支出済額（構成比）</th>
                    <th className="py-2 pl-2 text-right font-medium">前年度比</th>
                  </tr>
                </thead>
                <tbody>
                  {setsuRows.map(s => {
                    const barW = maxSetsu > 0 ? Math.max(1, Math.round((s.amount / maxSetsu) * 100)) : 0;
                    return (
                      <tr key={s.no} className="border-b border-mirai-border/60 hover:bg-mirai-surface-teal/30">
                        <td className="py-2 pr-3 font-medium">
                          <div>
                            <span className="mr-1.5 text-xs text-mirai-text-muted tabular-nums">{s.no}.</span>
                            {s.name}
                          </div>
                          <div className="mt-1 h-1.5 w-40 overflow-hidden rounded-full bg-mirai-border/40 sm:w-64">
                            <div className="h-full rounded-full bg-primary-accent/80" style={{ width: `${barW}%` }} />
                          </div>
                        </td>
                        <td className="py-2 px-2 text-right tabular-nums">
                          <div className="font-semibold">{formatBudgetFromYen(s.amount)}</div>
                          <div className="text-[11px] text-mirai-text-muted">{pct(s.amount, expTotals.spent)}</div>
                        </td>
                        <td className="py-2 pl-2 text-right">
                          <YoYBadge current={s.amount} previous={s.previous} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-mirai-border font-bold">
                    <td className="py-2.5 pr-3">合計</td>
                    <td className="py-2.5 px-2 text-right tabular-nums">{formatBudgetFromYen(expTotals.spent)}</td>
                    <td className="py-2.5 pl-2 text-right">
                      <YoYBadge current={expTotals.spent} previous={expTotals.prev} />
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {activeTab === 'revenue' && (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-mirai-border text-left text-xs text-mirai-text-muted">
                  <th className="py-2 pr-3 font-medium">{view === 'general' ? '歳入の款' : '会計・款'}</th>
                  <th className="py-2 px-2 text-right font-medium">収入済額（構成比）</th>
                  <th className="py-2 px-2 text-right font-medium">予算現額</th>
                  <th className="py-2 px-2 text-right font-medium">調定額</th>
                  <th className="py-2 px-2 text-right font-medium">不納欠損額</th>
                  <th className="py-2 pl-2 text-right font-medium">収入未済額</th>
                </tr>
              </thead>
              <tbody>
                {revenueRows.map(r => {
                  const collected = r.amount.v ?? 0;
                  const budget = r.budget_current.v ?? 0;
                  const assessed = r.assessed.v ?? 0;
                  const deficit = r.deficit_loss.v ?? 0;
                  const uncollected = r.uncollected.v ?? 0;
                  const barW = maxRev > 0 ? Math.max(1, Math.round((collected / maxRev) * 100)) : 0;
                  const label =
                    view === 'general'
                      ? r.kan.name
                      : r.account === 'general'
                        ? `一般会計：${r.kan.name}`
                        : accountNames.get(r.account) ?? r.kan.name;
                  const isSelected = selectedRevRow?.account === r.account && selectedRevRow?.kan.no === r.kan.no;
                  return (
                    <tr
                      key={`${r.account}/${r.kan.no}`}
                      className={`border-b border-mirai-border/60 ${
                        isSelected ? 'bg-mirai-surface-teal font-semibold' : 'hover:bg-mirai-surface-teal/30'
                      }`}
                    >
                      <td className="py-2 pr-3 font-medium">
                        <div>{label}</div>
                        <div className="mt-1 h-1.5 w-36 overflow-hidden rounded-full bg-mirai-border/40 sm:w-48">
                          <div className="h-full rounded-full bg-emerald-600/75" style={{ width: `${barW}%` }} />
                        </div>
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums">
                        <div className="font-semibold">{formatBudgetFromYen(collected)}</div>
                        <div className="text-[11px] text-mirai-text-muted">{pct(collected, revTotals.collected)}</div>
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums text-mirai-text-muted">{formatBudgetFromYen(budget)}</td>
                      <td className="py-2 px-2 text-right tabular-nums text-mirai-text-muted">{formatBudgetFromYen(assessed)}</td>
                      <td className="py-2 px-2 text-right tabular-nums text-mirai-text-muted">
                        {deficit > 0 ? formatBudgetFromYen(deficit) : '—'}
                      </td>
                      <td
                        className={`py-2 pl-2 text-right tabular-nums ${
                          uncollected > 0 ? 'text-amber-700 font-medium' : 'text-mirai-text-muted'
                        }`}
                      >
                        {uncollected > 0 ? formatBudgetFromYen(uncollected) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-mirai-border font-bold">
                  <td className="py-2.5 pr-3">合計</td>
                  <td className="py-2.5 px-2 text-right tabular-nums">{formatBudgetFromYen(revTotals.collected)}</td>
                  <td className="py-2.5 px-2 text-right tabular-nums">{formatBudgetFromYen(revTotals.budget)}</td>
                  <td className="py-2.5 px-2 text-right tabular-nums">{formatBudgetFromYen(revTotals.assessed)}</td>
                  <td className="py-2.5 px-2 text-right tabular-nums">{formatBudgetFromYen(revTotals.deficit)}</td>
                  <td className="py-2.5 pl-2 text-right tabular-nums">{formatBudgetFromYen(revTotals.uncollected)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      {evaluation && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-teal-200/80 bg-card/95 p-4 shadow-soft">
          <div>
            <div className="font-rounded text-sm font-bold text-foreground">個別事業の成果（KPI・効率）も見てみませんか？</div>
            {evaluation.description && <p className="mt-0.5 text-xs text-mirai-text-muted">{evaluation.description}</p>}
          </div>
          <a
            href={evaluation.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center rounded-full border border-primary-accent bg-mirai-surface-teal/70 px-4 py-1.5 text-sm font-bold text-primary-accent transition-colors hover:bg-mirai-surface-teal"
          >
            {evaluation.label}を見る ↗
          </a>
        </div>
      )}
    </div>
  );
}
