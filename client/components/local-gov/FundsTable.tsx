'use client';

/**
 * 基金ごとの表（表示専用）: 決算の年度末現在高と、予算の積み立て・取り崩しの予定。行を開くと、その基金の年度末現在高の
 * 推移の大きめのグラフ、区分（現金・有価証券・一般会計への貸付など）、積み立て・取り崩しの元の予算の目。
 * 設計: docs/local-gov/tasks/20261120_1200_地方版の基金の設計.md 4章
 */
import Link from 'next/link';
import { Fragment, useState } from 'react';
import { visibleBreakdown, type FundEstimate, type FundProfile, type FundRow } from '@/app/lib/local-gov/funds';
import type { LocalAudit } from '@/types/local-gov';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';
import { formatManYen, formatSignedYen } from '@/client/lib/local-gov-yen';
import { FundHistoryChart } from './FundHistoryChart';
import { eraLabel } from './FundsTrendChart';

// 負の額（補正で減額した積み立て・取り崩しの計など）は △ で出す
const yen = (v: number) => (v === 0 ? '—' : formatSignedYen(v));

function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 60},${18 - (v / max) * 16}`).join(' ');
  return (
    <svg width="60" height="20" aria-hidden="true" className="inline-block align-middle">
      <polyline points={pts} fill="none" className="stroke-primary-accent" strokeWidth={1.5} />
    </svg>
  );
}

interface Props {
  rows: FundRow[];
  asOfLabel: string;
  budgetLabel: string;
  gov: string;
  /** 予算（補正後。補正がなければ当初）の読み込みの状態。ready のときだけ予定の額を出す（読み込み中・失敗を「予定なし」と見せない） */
  plan: 'loading' | 'error' | 'ready';
  /** 額が補正後のとき true（目へのリンクを補正後の見方で開く。当初の見方では額が違い、補正で設けた目は箱がない） */
  latest?: boolean;
  /** 列の見出しの時点（短い名前。省略時は budgetLabel） */
  budgetHead?: string;
  /** 基金の名前 → 詳細グラフの最新の年度末と次の年度末の試算 */
  estimates?: Map<string, FundEstimate>;
  /** 基金の名前 → 設置目的・所管 */
  profiles?: Map<string, FundProfile>;
  /** 基金の名前 → 関わる外部の検査・監査 */
  audits?: Map<string, LocalAudit[]>;
  /** 出典の id → リンク（なければ文字だけ） */
  sourceUrl?: (id: string) => string | undefined;
  /** 予算の予定（積み立て・取り崩し）列を出すか。款単位データのみの段階では false（既定 true） */
  showPlan?: boolean;
}

/** 行を開いたときの、外部の検査・監査の1件 */
function AuditNote({ a, estimate, lastStatementYear, sourceUrl }: {
  a: LocalAudit;
  estimate?: FundEstimate;
  /** 調書の最後の年度（詳細グラフが内数を描くかの判定に使う） */
  lastStatementYear: number | null;
  sourceUrl?: (id: string) => string | undefined;
}) {
  const url = sourceUrl?.(a.source);
  const inner = visibleBreakdown(a.breakdown, estimate, lastStatementYear);
  const where = `${a.report}（PDF の ${a.page} ページ目）`;
  return (
    <div className={`space-y-0.5 rounded-lg border px-2 py-1.5 ${a.finding ? 'border-amber-300 bg-amber-50 text-amber-950' : 'border-mirai-border bg-card'}`}>
      <p>
        <b>{a.body}</b>（{a.kind}）: {a.summary}
      </p>
      {a.amount !== undefined && (
        <p>
          {a.amount_label} <b>{formatManYen(a.amount)}</b>
        </p>
      )}
      {a.fund_note && <p className="text-[11px]">※{a.fund_note}</p>}
      {/* 斜線の分の出入り（国への返納など）はまだ予算に出ていないので、試算に入っていないことを断る。
          詳細グラフが内数と試算を描く条件（内数は最新の年度末と同じ年度で棒を超えない・試算はその次の年度）と同じときだけ */}
      {inner && estimate?.latest && estimate.estimate && estimate.estimate.year === estimate.latest.year + 1 && (
        <p className="text-[11px]">
          ※{eraLabel(estimate.estimate.year)}年度末の試算には、斜線の分（{formatManYen(inner.unused)}）が基金から出ていくことは入っていません
        </p>
      )}
      <p className="text-[11px]">
        出典:{' '}
        {url ? (
          <a href={url} className="text-primary-accent underline" target="_blank" rel="noreferrer">
            {where}
          </a>
        ) : (
          where
        )}
      </p>
    </div>
  );
}

/** 額の列の見出し（「現在高」＋2行目に時点）。長い見出しが変なところで折り返さないよう、行を分けて小さく出す */
function AmountHead({ label, when }: { label: string; when: string }) {
  return (
    <th className="px-1 py-1 text-right align-bottom font-normal">
      <span className="block font-bold text-mirai-text">{label}</span>
      <span className="block text-[10px] leading-tight">{when}</span>
    </th>
  );
}

export function FundsTable({
  rows,
  asOfLabel,
  budgetLabel,
  budgetHead = budgetLabel,
  gov,
  plan,
  estimates,
  latest = false,
  profiles,
  audits,
  sourceUrl,
  showPlan = true,
}: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const planCell = (v: number) => (plan === 'ready' ? yen(v) : plan === 'loading' ? '…' : '?');
  // 額の列: 小さい画面でも横にはみ出さないよう、表の幅は画面に合わせ（最小幅を付けない）、基金の名前の列を早めに折り返す。
  // 推移の小さい折れ線はスマートフォンの幅では出さない（行を開くと大きいグラフが出る）
  // とても狭い画面（320px 前後）では額が列に収まらないので、表に最小幅を付けて横にずらせるようにする（390px 前後なら収まる）。
  // 推移の列はスマートフォンの幅では幅 0 の col にし、セルは隠さず中身だけ隠す（セルを display:none にすると、table-fixed で
  // 後ろのセルが1列ずつ前の col に当たり、積み立ての列が幅 0 になって重なった。2026-11-28 に公開後に見つけて直した）
  const num = 'whitespace-nowrap px-1 py-1.5 text-right tabular-nums';
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[340px] table-fixed text-[11px] sm:text-sm">
        <colgroup>
          {showPlan ? (
            <>
              <col className="w-[35%] sm:w-[34%]" />
              <col className="w-[22%] sm:w-[17%]" />
              <col className="w-0 sm:w-[13%]" />
              <col className="w-[21.5%] sm:w-[18%]" />
              <col className="w-[21.5%] sm:w-[18%]" />
            </>
          ) : (
            <>
              <col className="w-[65%] sm:w-[58%]" />
              <col className="w-[35%] sm:w-[24%]" />
              <col className="w-0 sm:w-[18%]" />
            </>
          )}
        </colgroup>
        <thead>
          <tr className="text-xs text-mirai-text-muted">
            <th className="py-1 text-left align-bottom font-normal">基金</th>
            <AmountHead label="現在高" when={`${asOfLabel}`} />
            {/* セルは隠さず（display:none にすると列がずれ、右の列が幅 0 の col に当たる）、中身だけをスマートフォンで隠す */}
            <th className="overflow-hidden p-0 py-1 text-center align-bottom font-normal">
              <span className="hidden sm:inline">推移</span>
            </th>
            {showPlan && <AmountHead label="積み立て" when={budgetHead} />}
            {showPlan && <AmountHead label="取り崩し" when={budgetHead} />}
          </tr>
        </thead>
        <tbody>
          {rows.map(r => {
            const isOpen = open === r.name;
            const profile = profiles?.get(r.name);
            const checks = audits?.get(r.name) ?? [];
            // 指摘をした機関の名前で印を付ける（会計検査院のほか、監査委員・包括外部監査の指摘もありうる）
            const flaggedBy = [...new Set(checks.filter(a => a.finding).map(a => a.body))];
            // 詳細グラフの棒の中に描く内数（指摘に、調べた分と使う見込みのない分があるとき）
            const inner = checks.find(a => a.breakdown)?.breakdown;
            // 詳細グラフを出すか（調書の年度がすべて 0 円でも、基金積立状況の最新の年度末が正なら出す: R7 末・R8 末の試算の棒を描ける）。
            // 出さないときは、内数の注記（「斜線の分」）も出さない（AuditNote に調書の最後の年度を渡さない）
            const chartShown = !!r.fund && !r.fund.no_figures && r.fund.history.length > 1 &&
              (r.fund.history.some(h => h.end > 0) || (estimates?.get(r.name)?.latest?.end ?? 0) > 0);
            return (
              <Fragment key={r.name}>
                <tr className="border-t border-mirai-border align-top">
                  <td className="break-words py-1.5 pr-1">
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpen(isOpen ? null : r.name)}
                      className="text-left text-primary-accent underline-offset-2 hover:underline"
                    >
                      <span aria-hidden="true" className="mr-0.5 inline-block w-3 text-[10px] text-mirai-text-muted">{isOpen ? '▼' : '▶'}</span>
                      {r.name}
                    </button>
                    {r.fund?.kind === 'operating' && <span className="ml-1 text-[10px] text-mirai-text-muted">運用基金</span>}
                    {flaggedBy.length > 0 && (
                      <span className="ml-1 inline-block rounded border border-amber-400 bg-amber-50 px-1 text-[10px] leading-tight text-amber-900">
                        ⚠ {flaggedBy.join('・')}の指摘
                      </span>
                    )}
                    {profile && <span className="block text-[10px] text-mirai-text-muted">{profile.owner}</span>}
                    {!r.fund && (
                      <span className="block text-[10px] text-mirai-text-muted">
                        {asOfLabel}の調書に同じ名前の基金がない（その後に設けたか、名前が違う）
                      </span>
                    )}
                    {/* 額の読めない積み立て・取り崩しがある（表の額は読めた分だけ） */}
                    {r.unknown && r.unknown.length > 0 && (
                      <span className="block text-[10px] text-mirai-text-muted">額の読めない予定あり（{r.unknown.join('・')}）</span>
                    )}
                    {r.fund?.renamed_from && (
                      <span className="block text-[10px] text-mirai-text-muted">旧 {r.fund.renamed_from.join('・')}</span>
                    )}
                  </td>
                  <td className={`${num} font-bold`}>{r.fund ? (r.fund.no_figures ? '記載なし' : yen(r.fund.end)) : '—'}</td>
                  <td className="overflow-hidden p-0 py-1.5 text-center">
                    <span className="hidden sm:inline">{r.fund && <Spark values={r.fund.history.map(h => h.end)} />}</span>
                  </td>
                  {showPlan && <td className={num}>{planCell(r.deposit)}</td>}
                  {showPlan && <td className={num}>{planCell(r.withdraw)}</td>}
                </tr>
                {isOpen && (
                  <tr className="bg-mirai-surface">
                    <td colSpan={showPlan ? 5 : 3} className="space-y-3 px-2 py-3 text-xs">
                      {profile && (
                        <p>
                          <span className="text-mirai-text-muted">設置目的: </span>
                          {profile.purpose}
                        </p>
                      )}
                      {checks.map(a => (
                        <AuditNote key={a.id} a={a} estimate={estimates?.get(r.name)} sourceUrl={sourceUrl}
                          lastStatementYear={chartShown && r.fund ? r.fund.history[r.fund.history.length - 1].year : null} />
                      ))}
                      {/* その基金の年度末現在高の推移（大きめの棒グラフ） */}
                      {/* 調書の年度がすべて 0 円でも、基金積立状況の最新の年度末が正ならグラフを出す（R7 末・R8 末の試算の棒を描ける） */}
                      {chartShown && r.fund && (
                        <div className="rounded-xl bg-card p-2">
                          <FundHistoryChart name={r.name} history={r.fund.history} estimate={estimates?.get(r.name)} budgetLabel={budgetLabel}
                            closingEnd={r.fund.after_closing} inner={inner} />
                        </div>
                      )}
                      {r.fund && (
                        <div className="overflow-x-auto">
                        <table className="w-full min-w-[420px]">
                          <thead>
                            <tr className="text-mirai-text-muted">
                              <th className="text-left font-normal">区分</th>
                              <th className="text-right font-normal">前年度末</th>
                              <th className="text-right font-normal">年度中の増減</th>
                              <th className="text-right font-normal">年度末</th>
                              <th className="text-right font-normal">出納閉鎖日（5月31日）</th>
                            </tr>
                          </thead>
                          <tbody>
                            {r.fund.holdings.map(h => (
                              <tr key={h.kind}>
                                <td>{h.kind}</td>
                                <td className="text-right">{yen(h.start)}</td>
                                <td className="text-right">{h.change < 0 ? `△${formatBudgetFromYen(-h.change)}` : yen(h.change)}</td>
                                <td className="text-right">{yen(h.end)}</td>
                                <td className="text-right">{yen(h.after_closing)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        </div>
                      )}
                      {plan !== 'ready' ? (
                        <p className="text-mirai-text-muted">
                          {plan === 'loading' ? '予算を読み込み中です' : '予算を読み込めなかったので、予定は分かりません'}
                        </p>
                      ) : r.refs.length > 0 ? (
                        <ul className="list-disc pl-4">
                          {r.refs.map(x => (
                            <li key={`${x.basis}-${x.row}-${x.label}`}>
                              {/* サンキー図で選べるのは一般会計の歳出の目（特別会計の目は全会計の見方でないと箱がない） */}
                              {x.account === 'general' && x.row.includes('/expense/') ? (
                                <Link href={`/local/${gov}?${latest ? 'basis=latest&' : ''}sel=${encodeURIComponent(`moku:${x.row}`)}`} className="text-primary-accent underline">
                                  {x.label}
                                </Link>
                              ) : (
                                x.label
                              )}{' '}
                              {formatSignedYen(x.amount)}
                              <span className="text-mirai-text-muted">
                                （{x.basis}・{x.accountName}の{x.row.includes('/expense/') ? '歳出' : '歳入'}の目 {x.row.split('/').pop()}）
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-mirai-text-muted">{budgetLabel}に積み立て・取り崩しの予定はありません</p>
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
