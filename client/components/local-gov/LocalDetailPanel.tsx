'use client';

/**
 * 選んだ目の詳細（表示専用）。本年度・前年度・増減、財源内訳、説明欄の事項、節、出典（PDF のページ）、値・名前の出典の印。
 * 設計: docs/local-gov/tasks/20261106_1327_地方版サンキー図の画面とグラフの設計.md 4.2・4.4
 */
import { useEffect, useMemo, useState } from 'react';
import type {
  EvaluationMetric,
  EvaluationProject,
  LocalEvaluationProjectsFile,
  LocalGovIndex,
  LocalMokuHistoryFile,
  MokuRow,
  NameSource,
  Value,
  Yen,
} from '@/types/local-gov';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';
import { formatSignedYen } from '@/client/lib/local-gov-yen';
import { NAME_SRC_LABEL } from '@/client/lib/local-gov-labels';
import { ValueSourceMark } from './ValueSourceMark';
import { FUNDING_KINDS, fundingLabel, isOcrName } from '@/app/lib/local-gov/graph';
import { mokuHistoryKey } from '@/client/hooks/useLocalMokuHistory';

function eraShort(year: number): string {
  return year >= 2019 ? `R${year - 2018}` : `H${year - 1988}`;
}

function MokuHistoryChart({ years, values }: { years: number[]; values: Record<string, Yen> }) {
  const pts = years.map(y => ({ year: y, label: eraShort(y), v: values[String(y)] ?? null }));
  const present = pts.filter(p => p.v !== null);
  if (present.length < 2) return null;
  const max = Math.max(...present.map(p => p.v ?? 0), 1);
  const first = present[0];
  const last = present[present.length - 1];
  const diff = (last.v ?? 0) - (first.v ?? 0);
  const pct = first.v && first.v > 0 ? `${diff >= 0 ? '+' : '△'}${((Math.abs(diff) / first.v) * 100).toFixed(1)}%` : null;

  return (
    <section className="rounded-xl border border-mirai-border/70 bg-mirai-surface/50 p-3">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h3 className="text-xs font-bold text-mirai-text-muted">
          当初予算の推移（{first.label}〜{last.label}）
        </h3>
        {pct && (
          <span className={`text-[11px] font-bold tabular-nums ${diff > 0 ? 'text-emerald-700' : diff < 0 ? 'text-red-700' : 'text-mirai-text-muted'}`}>
            {first.label}比 {pct}
          </span>
        )}
      </div>
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${pts.length}, minmax(0, 1fr))` }}>
        {pts.map((p, idx) => {
          const h = p.v != null ? Math.max(6, Math.round((p.v / max) * 44)) : 0;
          const isLast = idx === pts.length - 1;
          return (
            <div key={p.year} className="flex flex-col items-center">
              <span className="mb-1 text-[10px] leading-tight text-mirai-text-secondary tabular-nums">
                {p.v != null ? formatBudgetFromYen(p.v) : '—'}
              </span>
              <div className="flex h-12 w-full items-end justify-center">
                {p.v != null ? (
                  <div
                    className={`w-6 rounded-t-md transition-all ${isLast ? 'bg-primary-accent' : 'bg-primary/45'}`}
                    style={{ height: `${h}px` }}
                  />
                ) : (
                  <div className="h-0.5 w-4 bg-mirai-border" />
                )}
              </div>
              <span className={`mt-1 text-[11px] ${isLast ? 'font-bold text-foreground' : 'text-mirai-text-muted'}`}>{p.label}</span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function ItemHistorySpark({ years, values }: { years: number[]; values: Record<string, Yen> | undefined }) {
  if (!values) return null;
  const pts = years.map(y => ({ year: y, label: eraShort(y), v: values[String(y)] ?? null }));
  const present = pts.filter(p => p.v !== null);
  if (present.length < 2) return null;
  const max = Math.max(...present.map(p => p.v ?? 0), 1);
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-2 text-[11px] text-mirai-text-muted tabular-nums">
      <span className="inline-flex h-3.5 items-end gap-0.5" aria-hidden="true">
        {pts.map((p, i) => (
          <span
            key={p.year}
            className={`w-1.5 rounded-t-sm ${i === pts.length - 1 ? 'bg-primary-accent' : 'bg-primary/40'}`}
            style={{ height: p.v != null ? `${Math.max(2, Math.round((p.v / max) * 14))}px` : '1px' }}
          />
        ))}
      </span>
      <span>
        {pts
          .filter(p => p.v != null)
          .map(p => `${p.label} ${formatBudgetFromYen(p.v!)}`)
          .join(' → ')}
      </span>
    </div>
  );
}


function yen(v: Value | undefined) {
  return v && v.v !== null ? formatBudgetFromYen(v.v) : '—';
}

function Mark({ v }: { v: Value | undefined }) {
  return <ValueSourceMark src={v?.src} />;
}

function NameMark({ src }: { src?: NameSource }) {
  // 名前の出典がない名前も裏付けがないので、ocr と同じに扱う（設計書 4.4。図の印・「データについて」の件数と同じ）
  if (!isOcrName(src)) return null;
  return <span className="ml-1 text-[10px] text-amber-700" title={NAME_SRC_LABEL.ocr}>※名前は読み取り</span>;
}

/**
 * layout: side = 縦に1列（スマートフォンの下からのシート）。below = 図の下に横長で置く（広い画面。左に名前・金額・財源内訳・出典、
 * 中に説明欄の事項、右に節の3列）。横に置くと図が縮んで名前が重なったので、広い画面は図の下に出す（2026-11-14 ユーザー決定）
 * side ではこの部品はスクロールしない。置く側が高さの決まった overflow-y-auto の枠で包むこと
 * （SidePanelChrome の中身は切り取るだけ。包まないと下が切れる）
 */
function MetricBadge({ prefix, m }: { prefix: string; m?: EvaluationMetric }) {
  if (!m || m.dir === 'none') return null;
  const arrow = m.dir === 'up' ? '↑' : m.dir === 'down' ? '↓' : '→';
  const cls =
    m.dir === 'up'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : m.dir === 'down'
        ? 'bg-red-50 text-red-700 border-red-200'
        : 'bg-slate-50 text-slate-600 border-slate-200';
  return (
    <span className={`inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0 text-[10px] font-bold tabular-nums ${cls}`}>
      <span>{prefix}</span>
      <span>{arrow}</span>
      {m.label && <span className="font-medium">{m.label}</span>}
    </span>
  );
}

const GENERIC_WORDS = new Set(['推進', '事業', '経費', '管理', '対策', '運営', '支援', '施設', '整備', '事務', '総務', '一般', '特別', '関係', '活動', '補助', '助成']);

function extractKeywords(row: MokuRow): string[] {
  const raw = [row.moku?.name ?? '', ...(row.items ?? []).map(i => i.name)].join(' ');
  const tokens = raw.match(/[一-龥ぁ-んァ-ヶーA-Za-z0-9]{2,}/g) ?? [];
  const out = new Set<string>();
  for (const t of tokens) {
    const clean = t.replace(/(?:事業|経費|費|等|推進|対策|運営|管理|支援|助成|補助)$/, '');
    if (clean.length >= 2 && !GENERIC_WORDS.has(clean)) out.add(clean);
  }
  return [...out];
}

function rankBureauProjects(projects: EvaluationProject[], row: MokuRow): EvaluationProject[] {
  const kws = extractKeywords(row);
  const mokuCore = (row.moku?.name ?? '').replace(/費$/, '');
  return [...projects]
    .map(p => {
      const hay = `${p.name} ${p.dept ?? ''}`;
      let score = 0;
      if (mokuCore.length >= 2 && hay.includes(mokuCore)) score += 10;
      for (const kw of kws) {
        if (hay.includes(kw)) score += 3;
      }
      if (p.kpi?.dir === 'down') score += 0.6;
      else if (p.kpi?.dir === 'up') score += 0.4;
      return { p, score };
    })
    .sort((a, b) => b.score - a.score)
    .map(x => x.p);
}

export function LocalDetailPanel({
  row,
  index,
  accountName,
  layout = 'side',
  history,
  evaluationProjects,
}: {
  row: MokuRow;
  index: LocalGovIndex;
  accountName: string;
  layout?: 'side' | 'below';
  history?: LocalMokuHistoryFile | null;
  evaluationProjects?: LocalEvaluationProjectsFile | null;
}) {
  const [showAllEval, setShowAllEval] = useState(false);
  useEffect(() => {
    setShowAllEval(false);
  }, [row.id]);
  const histKey = mokuHistoryKey(row);
  const histEntry = history && histKey ? history.entries[histKey] ?? null : null;
  const diff = row.amount.v !== null && row.previous?.v != null ? row.amount.v - row.previous.v : null;
  const sources = new Map(index.sources.map(s => [s.id, s]));
  // 説明欄の事項は、親の事項の下に内訳（入れ子の事項）を字下げして並べる。
  // 内訳にも見ておきたいものがある（議会費の「各種負担金等」の内訳の「議員連盟補助金」「政務活動費交付金」など）
  const items = row.items ?? [];
  const topItems = items.map((it, i) => ({ it, i })).filter(({ it }) => it.parent === undefined);
  // 親の事項ごとの内訳を一度だけまとめる（親ごとに全件をなめ直さない）
  const children = new Map<number, { it: (typeof items)[number]; j: number }[]>();
  items.forEach((it, j) => {
    if (it.parent !== undefined) children.set(it.parent, [...(children.get(it.parent) ?? []), { it, j }]);
  });
  const childrenOf = (i: number) => children.get(i) ?? [];

  const head = (
      <div>
        <p className="text-xs text-mirai-text-muted">
          {/* 全会計の見方では同じ名前の款（公債費・予備費など）が複数の会計にあるので、会計の名前も出す */}
          {accountName}
          {/* 公営企業会計の目は条（収益的収支・資本的収支）で款の番号が振り直されるので、条も出す */}
          {row.enterprise_section && ` ／ ${row.enterprise_section === '収益的' ? '収益的収支（第3条）' : '資本的収支（第4条）'}`} ／{' '}
          {row.kan.name}{row.kou ? ` ／ ${row.kou.name}` : ''}
        </p>
        <h2 className="text-base font-bold">
          {row.moku?.name ?? row.kan.name}
          <NameMark src={(row.moku ?? row.kan).name_src} />
          {row.added_in && <span className="ml-1 text-[11px] font-normal text-primary-accent">{row.added_in}で新設</span>}
        </h2>
        <p className="text-[11px] text-mirai-text-muted">名前の出典: {NAME_SRC_LABEL[isOcrName((row.moku ?? row.kan).name_src) ? 'ocr' : (row.moku ?? row.kan).name_src!]}</p>
      </div>
  );

  // 決算の目（予算現額がある）: 支出済額・予算現額（とその内訳）・翌年度繰越額・不用額と執行率（支出済額 ÷ 予算現額）。
  // 執行率は翌年度へ繰り越した分で下がるので、繰越を除いた率（支出済額 ÷（予算現額 − 翌年度繰越額））も並べる
  // （設計: docs/local-gov/tasks/20261129_2158_基金のR8試算と予算現額の内訳の設計.md 4章。当初比として読まないよう、内訳も出す）
  const settlement = row.budget_current !== undefined;
  const rate = settlement && row.budget_current?.v ? (row.amount.v ?? 0) / row.budget_current.v : null;
  const carried = row.carried_over?.v ?? 0;
  const rateExCarry =
    rate !== null && carried > 0 && row.budget_current?.v && row.budget_current.v - carried > 0
      ? (row.amount.v ?? 0) / (row.budget_current.v - carried)
      : null;
  const parts = row.budget_parts;
  const partRows: [string, Value | undefined, string][] = parts
    ? [
        ['当初予算額', parts.initial, '当初予算'],
        ['補正予算額', parts.supplementary, '年度中の補正（減額は △）'],
        ['前年度からの繰越', parts.carried_in, '継続費及び繰越事業費繰越額（前の年度から繰り越した予算）'],
        ['予備費と流用', parts.reserve_and_transfer, '予備費支出及び流用増減額（減は △）'],
        ...(parts.elastic ? ([['弾力条項', parts.elastic, '弾力条項適用額']] as [string, Value, string][]) : []),
      ]
    : [];
  const settlementAmounts = settlement && (
      <table className="w-full text-sm">
        <tbody>
          <tr>
            <th className="py-0.5 text-left font-normal text-mirai-text-muted">支出済額</th>
            <td className="text-right font-bold">{yen(row.amount)}<Mark v={row.amount} /></td>
          </tr>
          <tr>
            <th className="py-0.5 text-left font-normal text-mirai-text-muted">予算現額</th>
            <td className="text-right">{yen(row.budget_current)}<Mark v={row.budget_current} /></td>
          </tr>
          {/* 予算現額の内訳（決算事項別明細書）。字下げで小さく */}
          {partRows.map(([label, v, title]) => (
            <tr key={label} className="text-xs text-mirai-text-muted">
              <th className="py-0 pl-3 text-left font-normal" title={title}>{label}</th>
              <td className="text-right">{v && v.v !== null ? formatSignedYen(v.v) : '—'}</td>
            </tr>
          ))}
          <tr>
            <th className="py-0.5 text-left font-normal text-mirai-text-muted">翌年度繰越額</th>
            <td className="text-right">{yen(row.carried_over)}<Mark v={row.carried_over} /></td>
          </tr>
          <tr>
            <th className="py-0.5 text-left font-normal text-mirai-text-muted">不用額</th>
            <td className="text-right">{yen(row.unused)}<Mark v={row.unused} /></td>
          </tr>
          {rate !== null && (
            <tr>
              <th
                className="py-0.5 text-left font-normal text-mirai-text-muted"
                title="支出済額 ÷ 予算現額。予算現額には補正と前年度からの繰越を含み、翌年度へ繰り越した分は執行率を下げる"
              >
                執行率
              </th>
              <td className="text-right">{(rate * 100).toFixed(1)}%</td>
            </tr>
          )}
          {rateExCarry !== null && (
            <tr className="text-xs text-mirai-text-muted">
              {/* 「前年度からの繰越」の行と取り違えないよう、どの繰越かを書く（スマートフォンでは title が出ない） */}
              <th className="py-0 pl-3 text-left font-normal" title="支出済額 ÷（予算現額 − 翌年度繰越額）">翌年度繰越を除く</th>
              <td className="text-right">{(rateExCarry * 100).toFixed(1)}%</td>
            </tr>
          )}
        </tbody>
      </table>
  );

  // 決算の内容・不用額の内容（概要説明書の文）。部局をまたぐ目は部局ごとに文がある
  const explainLines = (e: { content?: string; unused?: string } | undefined) =>
    e && (
      <dl className="space-y-1 text-xs">
        {e.content && (
          <div>
            <dt className="text-mirai-text-muted">決算の内容（主な使い道）</dt>
            <dd>{e.content}</dd>
          </div>
        )}
        {e.unused && (
          <div>
            <dt className="text-mirai-text-muted">不用額の内容（主に余ったもの）</dt>
            <dd>{e.unused}</dd>
          </div>
        )}
      </dl>
    );
  const departments = row.by_department ?? [];
  const settlementExplain = settlement && (row.explanation || departments.length > 0) && (
        <section>
          <h3 className="mb-1 text-xs font-bold text-mirai-text-muted">{departments.length > 0 ? '部局ごとの決算' : '決算の内容'}</h3>
          {explainLines(row.explanation)}
          {departments.length > 0 && (
            <ul className="space-y-2">
              {departments.map(d => (
                <li key={d.name}>
                  <div className="flex justify-between gap-2">
                    <span className="font-bold">{d.name}</span>
                    <span className="shrink-0">{yen(d.amount)}<Mark v={d.amount} /></span>
                  </div>
                  {departments.length > 1 && (
                    <p className="text-[11px] text-mirai-text-muted">
                      予算現額 {yen(d.budget_current)}・繰越 {yen(d.carried_over)}・不用額 {yen(d.unused)}
                    </p>
                  )}
                  {explainLines(d.explanation)}
                </li>
              ))}
            </ul>
          )}
        </section>
  );

  // 補正後（当初 + Σ補正）の目: 補正後の額・当初の額・回ごとの補正額（before は当初の額。composeLatest が入れる）
  const latestAmounts = row.before !== undefined && (row.supplements !== undefined || row.added_in !== undefined) && (
      <table className="w-full text-sm">
        <tbody>
          <tr>
            <th className="py-0.5 text-left font-normal text-mirai-text-muted">補正後</th>
            <td className="text-right font-bold">{yen(row.amount)}<Mark v={row.amount} /></td>
          </tr>
          <tr>
            <th className="py-0.5 text-left font-normal text-mirai-text-muted">当初予算</th>
            <td className="text-right">{row.added_in ? '—（補正で新設）' : yen(row.before)}</td>
          </tr>
          {(row.supplements ?? []).map(s => (
            <tr key={s.round}>
              <th className="py-0.5 text-left font-normal text-mirai-text-muted">{s.round}</th>
              <td className="text-right">
                {/* 補正額が読めない（null）ときは「—」（0円と区別する） */}
                {s.amount.v === null ? '—' : `${s.amount.v >= 0 ? '+' : '△'}${formatBudgetFromYen(Math.abs(s.amount.v))}`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
  );

  const amounts = settlementAmounts || latestAmounts || (
      <table className="w-full text-sm">
        <tbody>
          <tr>
            <th className="py-0.5 text-left font-normal text-mirai-text-muted">本年度</th>
            <td className="text-right font-bold">{yen(row.amount)}<Mark v={row.amount} /></td>
          </tr>
          {/* 公営企業会計の予算実施計画には前年度の額がない（行を出すと「—」が並ぶだけ） */}
          {!row.enterprise_section && (
            <tr>
              <th className="py-0.5 text-left font-normal text-mirai-text-muted">前年度</th>
              <td className="text-right">{yen(row.previous)}<Mark v={row.previous} /></td>
            </tr>
          )}
          {diff !== null && (
            <tr>
              <th className="py-0.5 text-left font-normal text-mirai-text-muted">増減</th>
              <td className="text-right">{diff >= 0 ? '+' : '△'}{formatBudgetFromYen(Math.abs(diff))}</td>
            </tr>
          )}
        </tbody>
      </table>
  );

  const funding = row.funding && (
        <section>
          <h3 className="mb-1 text-xs font-bold text-mirai-text-muted">財源内訳</h3>
          <table className="w-full">
            <tbody>
              {FUNDING_KINDS.map(({ key }) => (
                <tr key={key}>
                  <th className="py-0.5 text-left font-normal">
                    {fundingLabel(key, index.gov.kind === 'municipality' ? '国県支出金' : '国庫支出金')}
                  </th>
                  <td className="text-right">{yen(row.funding![key])}<Mark v={row.funding![key]} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
  );

  const itemList = topItems.length > 0 && (
        <section>
          <h3 className="mb-1 text-xs font-bold text-mirai-text-muted">説明欄の事項</h3>
          <ul className="space-y-0.5">
            {topItems.map(({ it, i }) => (
              <li key={i}>
                <div className="flex justify-between gap-2">
                  <span>
                    {it.name}
                    {it.headcount !== undefined && <span className="text-mirai-text-muted">（{it.headcount}人）</span>}
                    <NameMark src={it.name_src} />
                    {it.added_in && <span className="ml-1 text-[10px] text-primary-accent">{it.added_in}で追加</span>}
                    {it.no_amount_printed && (
                      <span className="ml-1 text-[10px] text-amber-700" title="説明欄に事項が1つだけで金額が印字されていないため、目の額を当てています（事項の額としては検算していません）">
                        ※金額の記載なし（目の額）
                      </span>
                    )}
                  </span>
                  <span className="shrink-0">{yen(it.amount)}<Mark v={it.amount} /></span>
                </div>
                {history && histEntry?.items?.[it.name] && (
                  <ItemHistorySpark years={history.years} values={histEntry.items[it.name]} />
                )}
                {childrenOf(i).length > 0 && (
                  <ul className="mt-0.5 space-y-0.5 border-l border-mirai-border pl-3 text-xs text-mirai-text-secondary">
                    {childrenOf(i).map(({ it: c, j }) => (
                      <li key={j} className="flex justify-between gap-2">
                        <span>
                          {c.name}
                          {c.headcount !== undefined && <span className="text-mirai-text-muted">（{c.headcount}人）</span>}
                          <NameMark src={c.name_src} />
                        </span>
                        <span className="shrink-0">{yen(c.amount)}<Mark v={c.amount} /></span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </section>
  );

  const setsuList = row.setsu && row.setsu.length > 0 && (
        <section>
          <h3 className="mb-1 text-xs font-bold text-mirai-text-muted">
            節（{row.side === 'expense' ? '性質' : '内訳'}{settlement ? '。支出済額' : ''}）
          </h3>
          <ul className="space-y-1.5">
            {row.setsu.map((s, i) => {
              const sHist = histEntry?.setsu?.[s.name];
              return (
                <li key={i}>
                  <div className="flex justify-between gap-2">
                    <span>
                      {s.no !== null ? `${s.no} ` : ''}
                      {s.name}
                      <NameMark src={s.name_src} />
                    </span>
                    <span className="shrink-0">{yen(s.amount)}<Mark v={s.amount} /></span>
                  </div>
                  {history && sHist?.years && <ItemHistorySpark years={history.years} values={sHist.years} />}
                  {/* 細節（節の内訳。負担金・補助金・交付金や旅費の「普通旅費」「費用弁償」など） */}
                  {s.sub && s.sub.length > 0 && (
                    <ul className="mt-1 space-y-1 border-l border-mirai-border pl-3 text-xs text-mirai-text-secondary">
                      {s.sub.map((sb, j) => (
                        <li key={j}>
                          <div className="flex justify-between gap-2">
                            <span>
                              {sb.name}
                              <NameMark src={sb.name_src} />
                            </span>
                            <span className="shrink-0">{yen(sb.amount)}<Mark v={sb.amount} /></span>
                          </div>
                          {history && sHist?.sub?.[sb.name] && (
                            <ItemHistorySpark years={history.years} values={sHist.sub[sb.name]} />
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
  );

  const evalLink = index.external_links?.evaluation;
  const bureaus = useMemo(
    () =>
      (row.notes ?? [])
        .map(n => /^(.+?)所管$/.exec(n.trim())?.[1])
        .filter((b): b is string => Boolean(b)),
    [row.notes]
  );
  const matchedProjects = useMemo(() => {
    if (!evaluationProjects || bureaus.length === 0) return [];
    const set = new Set(bureaus);
    const own = evaluationProjects.projects.filter(p => set.has(p.bureau));
    return rankBureauProjects(own, row);
  }, [evaluationProjects, bureaus, row]);

  const INITIAL_EVAL_SHOW = 5;
  const visibleProjects = showAllEval ? matchedProjects : matchedProjects.slice(0, INITIAL_EVAL_SHOW);

  const evaluationBox = evalLink && (
    <section className="rounded-xl border border-teal-200/90 bg-mirai-surface-teal/35 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-bold text-primary-accent">
          {bureaus.length > 0 ? `${bureaus.join('・')}の事務事業評価` : '関連する事務事業評価'}
          {matchedProjects.length > 0 && <span className="ml-1 font-normal text-mirai-text-muted">（全{matchedProjects.length}事業）</span>}
        </h3>
        <a
          href={evalLink.url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[11px] font-medium text-primary-accent underline"
        >
          一覧を見る ↗
        </a>
      </div>
      {matchedProjects.length > 0 ? (
        <>
          <p className="mt-0.5 text-[11px] text-mirai-text-muted">
            押すと mirai-gikai の個別事業ページ（KPI・予算推移・効率分析）が開きます
          </p>
          <ul className="mt-2 space-y-1.5">
            {visibleProjects.map(p => (
              <li key={p.url}>
                <a
                  href={p.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex flex-col gap-1 rounded-lg border border-mirai-border/70 bg-card px-2.5 py-2 transition-colors hover:border-primary-accent hover:bg-mirai-surface-teal/40"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-bold leading-snug text-foreground group-hover:text-primary-accent group-hover:underline">
                      {p.name}
                    </span>
                    <span className="shrink-0 text-[11px] text-mirai-text-muted group-hover:text-primary-accent">↗</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {p.dept && <span className="text-[10px] text-mirai-text-muted">{p.dept}</span>}
                    <MetricBadge prefix="KPI" m={p.kpi} />
                    <MetricBadge prefix="効率" m={p.eff} />
                  </div>
                </a>
              </li>
            ))}
          </ul>
          {matchedProjects.length > INITIAL_EVAL_SHOW && (
            <button
              type="button"
              onClick={() => setShowAllEval(v => !v)}
              className="mt-2 w-full rounded-full border border-mirai-border bg-card py-1 text-xs font-medium text-primary-accent transition-colors hover:border-primary-accent hover:bg-mirai-surface-teal/50"
            >
              {showAllEval ? '折りたたむ' : `ほか ${matchedProjects.length - INITIAL_EVAL_SHOW} 件の事業をすべて表示`}
            </button>
          )}
        </>
      ) : (
        <>
          {evalLink.description && <p className="mt-0.5 text-[11px] text-mirai-text-muted">{evalLink.description}</p>}
          <div className="mt-2 flex flex-wrap gap-1.5">
            <a
              href={evalLink.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center rounded-full border border-primary-accent bg-card px-3 py-1 text-xs font-bold text-primary-accent transition-colors hover:bg-mirai-surface-teal"
            >
              {evalLink.label}を見る ↗
            </a>
          </div>
        </>
      )}
    </section>
  );

  const sourceList = (
      <section>
        <h3 className="mb-1 text-xs font-bold text-mirai-text-muted">出典</h3>
        <ul className="space-y-0.5 text-xs">
          {row.pages.map(p => {
            const s = sources.get(p.source);
            return (
              <li key={`${p.source}-${p.page}`}>
                {s ? (
                  <a className="text-primary-accent underline" href={`${s.url}#page=${p.page}`} target="_blank" rel="noreferrer">
                    {s.title} p.{p.page}
                  </a>
                ) : (
                  `${p.source} p.${p.page}`
                )}
              </li>
            );
          })}
        </ul>
      </section>
  );

  if (layout === 'below') {
    // 図の下に横長で置く。左に名前・金額・財源内訳・出典、中に説明欄の事項（決算は部局ごとの決算・決算の内容）、右に節。
    // 事項・節のない目（歳入の目など）は列を作らず、残りの列で幅を分ける
    const cols = [settlementExplain || itemList, setsuList].filter(Boolean);
    return (
      <div className={`grid gap-x-8 gap-y-4 p-4 text-sm text-mirai-text ${cols.length === 2 ? 'md:grid-cols-3' : cols.length === 1 ? 'md:grid-cols-2' : ''}`}>
        <div className="space-y-4">
          {head}
          {amounts}
          {history && histEntry && <MokuHistoryChart years={history.years} values={histEntry.years} />}
          {funding}
          {evaluationBox}
          {sourceList}
        </div>
        {cols.map((c, i) => (
          <div key={i}>{c}</div>
        ))}
      </div>
    );
  }
  return (
    // スクロールは置く側（page.tsx のシートの枠）が受け持つ（ここでも持つと二重になる）
    <div className="space-y-4 p-4 text-sm text-mirai-text">
      {head}
      {amounts}
      {history && histEntry && <MokuHistoryChart years={history.years} values={histEntry.years} />}
      {funding}
      {settlementExplain}
      {itemList}
      {setsuList}
      {evaluationBox}
      {sourceList}
    </div>
  );
}
