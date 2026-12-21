'use client';

/**
 * 地方版の基金（/local/<自治体>/funds）。決算の基金の現在高と推移、当初予算の積み立て・取り崩しの予定。
 * 設計: docs/local-gov/tasks/20261120_1200_地方版の基金の設計.md
 *
 * ページは読み込みとレイアウトだけを持つ。組み立ては app/lib/local-gov/funds.ts（純粋関数）、描画は client/components/local-gov。
 * 残高（決算）と予定（予算）は時点が違うので、見出しで分けて示す。基金ごとの詳細グラフにだけ、最新の年度末（基金積立状況）と
 * 次の年度末の試算（最新の年度末 ＋ 予算の積み立て − 取り崩し）を出す（2026-11-29 ユーザー決定。
 * 設計: docs/local-gov/tasks/20261129_2158_基金のR8試算と予算現額の内訳の設計.md 2章）
 */
import Link from 'next/link';
import { Suspense, useEffect, useMemo, useRef } from 'react';
import { useParams } from 'next/navigation';
import { LocalPageLoading } from '@/client/components/local-gov/LocalPageLoading';
import { LocalHeaderSpacer } from '@/client/components/local-gov/LocalHeaderSpacer';
import { supplementDatasets, useLocalBudget } from '@/client/hooks/useLocalBudget';
import { useLocalFiscal } from '@/client/hooks/useLocalFiscal';
import { useLocalFunds } from '@/client/hooks/useLocalFunds';
import { ReserveOutlookChart } from '@/client/components/local-gov/ReserveOutlookChart';
import { FiscalIndicators } from '@/client/components/local-gov/FiscalIndicators';
import { FundsTrendChart, eraLabel } from '@/client/components/local-gov/FundsTrendChart';
import type { LocalGovIndex } from '@/types/local-gov';
import { FundsTable } from '@/client/components/local-gov/FundsTable';
import { auditsByFund, fundEstimate, fundFlows, fundProfiles, fundRows, fundRulesFor, mergeFlows } from '@/app/lib/local-gov/funds';
import { AuditsSection } from '@/client/components/local-gov/AuditsSection';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';
import { formatSignedYen } from '@/client/lib/local-gov-yen';

export default function LocalFundsPage() {
  return (
    <Suspense fallback={<LocalPageLoading />}>
      <LocalFundsContent />
    </Suspense>
  );
}

/** 決算の年度（西暦）の次の年度の和暦の名前（2024 → 令和7年度）。残高を更新する予定の年度の注記に使う */
function nextYearLabel(year: number): string {
  const y = year + 1;
  if (y >= 2019) return y === 2019 ? '令和元年度' : `令和${y - 2018}年度`;
  return y === 1989 ? '平成元年度' : `平成${y - 1988}年度`;
}

/** 資料の一覧（index.sources）の id を、資料へのリンクにして「・」でつなぐ。一覧にない id は文字だけ */
function SourceLinks({ ids, index, label }: { ids: string[]; index: LocalGovIndex; label: (id: string) => string }) {
  return (
    <>
      {ids.map((id, i) => {
        const src = index.sources.find(x => x.id === id);
        return (
          <span key={id}>
            {i > 0 && '・'}
            {src ? (
              <a href={src.url} className="text-primary-accent underline" target="_blank" rel="noreferrer" title={src.title}>
                {label(id)}
              </a>
            ) : (
              label(id)
            )}
          </span>
        );
      })}
    </>
  );
}

function LocalFundsContent() {
  const { gov } = useParams<{ gov: string }>();
  // 独立した基金ファイル（index.funds）がある自治体はそちらを使い、ない自治体（福岡県）は決算ファイル内の funds を使う
  const standaloneFunds = useLocalFunds(gov);
  const settlement = useLocalBudget(gov, undefined, 'settlement');
  const initial = useLocalBudget(gov, undefined, 'initial');
  // 三基金の推移と見込み・財政の指標（ファイルのない自治体・読み込めないときは区画を出さない）
  const fiscal = useLocalFiscal(gov);
  // 積み立て・取り崩しは補正後（当初＋補正の各回）で数える。その年度に補正のデータがないときだけ当初で数える
  // （補正のファイルを読めなかったときは、当初だけの額を補正後と取り違えないよう、読み込めなかったと知らせる）
  const latestBudget = useLocalBudget(gov, undefined, 'latest');
  const useStandalone = standaloneFunds.status === 'ready';
  const funds = useStandalone ? standaloneFunds.file.funds : settlement.status === 'ready' ? settlement.file.funds ?? null : null;
  const rules = fundRulesFor(gov);
  const hasMokuBudget = initial.status === 'ready' && initial.file.granularity !== 'kan';
  const budget = useMemo(() => {
    if (latestBudget.status === 'ready' && latestBudget.initial) {
      const files = [latestBudget.initial, ...(latestBudget.supplements ?? [])];
      return { status: 'ready' as const, year: latestBudget.dataset.year, rounds: files.length - 1, label: latestBudget.dataset.label,
        flows: mergeFlows(files.map(f => fundFlows(f, rules))) };
    }
    if (latestBudget.status === 'loading' || initial.status === 'loading') return { status: 'loading' as const };
    if (initial.status === 'error') return { status: 'error' as const, message: initial.message };
    if (supplementDatasets(initial.index, initial.dataset.year).length === 0) {
      return { status: 'ready' as const, year: initial.dataset.year, rounds: 0, label: initial.dataset.label, flows: fundFlows(initial.file, rules) };
    }
    return { status: 'error' as const, message: `補正予算のデータを読み込めませんでした（${latestBudget.status === 'error' ? latestBudget.message : ''}）` };
  }, [rules, latestBudget, initial]);
  const flows = budget.status === 'ready' && hasMokuBudget ? budget.flows : null;
  const rows = useMemo(() => (funds ? fundRows(funds, flows) : []), [funds, flows]);
  // 各基金の詳細グラフの、最新の年度末（基金積立状況）と次の年度末の試算。予算の読み込み中は出さない
  // （読み込み中に「予算を読み込めていない」と理由を出すと、失敗したように見える）
  const balances = fiscal.status === 'ready' ? fiscal.file.fund_balances : undefined;
  const estimates = useMemo(
    () =>
      budget.status === 'loading' || !hasMokuBudget
        ? undefined
        : new Map(rows.map(r => [r.name, fundEstimate(r, balances, budget.status === 'ready' ? budget.year : null, rules)])),
    [rows, balances, budget, rules, hasMokuBudget],
  );
  const profiles = useMemo(() => fundProfiles(balances, funds?.items), [balances, funds]);
  const auditList = fiscal.status === 'ready' ? fiscal.file.audits : undefined;
  const audits = useMemo(() => auditsByFund(auditList), [auditList]);

  // 「データについて」の関連図の「財政の指標」の箱は #indicators へ案内する。節はデータを読み終えるまでないので、
  // ブラウザの「#…」へのスクロールが効かない。読み終えてから一度だけ動かす（データについてのページと同じ）
  const fiscalReady = !!funds && fiscal.status === 'ready';
  const scrolledToHash = useRef(false);
  useEffect(() => {
    if (!fiscalReady || scrolledToHash.current || window.location.hash !== '#indicators') return;
    scrolledToHash.current = true;
    const el = document.getElementById('indicators');
    el?.scrollIntoView();
    el?.focus({ preventScroll: true });
  }, [fiscalReady]);

  if (standaloneFunds.status === 'loading' || (standaloneFunds.status === 'none' && settlement.status === 'loading')) {
    return <LocalPageLoading />;
  }
  const loadError =
    standaloneFunds.status === 'error'
      ? standaloneFunds.message
      : standaloneFunds.status === 'none' && settlement.status === 'error'
        ? settlement.message
        : null;
  const index = useStandalone ? standaloneFunds.index : settlement.status === 'ready' ? settlement.index : null;
  // ヘッダーは固定で重なるので、エラー・データなしのときも LocalHeaderSpacer を置いて下の余白を作る（ないと文言がヘッダーに隠れる）
  if (loadError || !funds || !index) {
    return (
      <div className="min-h-screen bg-mirai-surface">
        <LocalHeaderSpacer />
        <p className={`px-4 pt-4 text-sm ${loadError ? 'text-destructive' : ''}`}>
          {loadError ? `読み込めませんでした: ${loadError}` : 'この自治体の基金のデータはまだありません。'}
        </p>
      </div>
    );
  }

  const isMunicipality = index.gov.kind === 'municipality';
  const bondLabel = isMunicipality ? '市債' : '県債';
  const budgetLabel =
    budget.status === 'ready' ? `${budget.label}${budget.rounds > 0 ? `補正後（当初＋補正${budget.rounds}回）` : '当初予算'}` : '予算';
  // 表の列の見出しは狭いので短く（回数は表の上の文に出る）
  const budgetHead = budget.status === 'ready' ? `${budget.label}${budget.rounds > 0 ? '補正後' : '当初予算'}` : '予算';
  // 予算の予定は、予算を読めたときだけ額を出す（読み込み中・失敗を「予定なし（0円）」と見せない）
  const plan = budget.status;
  const latest = funds.totals[funds.totals.length - 1];
  const total = latest.fiscal_adjustment + latest.debt_reduction + latest.other;
  // 残高のある基金の数（調書に載るが額が「－」・0 の基金は数えない）
  const holding = funds.items.filter(f => f.end > 0).length;
  const deposit = rows.reduce((s, r) => s + r.deposit, 0);
  const withdraw = rows.reduce((s, r) => s + r.withdraw, 0);

  return (
    <div className="min-h-screen bg-mirai-surface">
      <LocalHeaderSpacer />
      <main className="mx-auto max-w-4xl space-y-6 px-4 pb-16 pt-4 text-mirai-text">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <h1 className="text-xl font-bold">{index.gov.name} 基金と財政の指標</h1>
          <Link href={`/local/${gov}`} className="text-sm text-primary-accent underline">
            予算・決算の流れ（サンキー図）へ
          </Link>
        </div>
        <p className="text-sm">
          基金は、特定の目的のために{index.gov.name}が積み立てているお金です。{funds.as_of.label}の現在高は、調書に載る {funds.items.length} 基金
          （うち残高のあるもの {holding}）の計 <b>{formatBudgetFromYen(total)}</b>。うち{bondLabel}（借金）の返済に備える減債基金が {formatBudgetFromYen(latest.debt_reduction)}、
          年度間の財源の調整に使う財政調整基金が {formatBudgetFromYen(latest.fiscal_adjustment)} です。
        </p>
        {/* 残高（決算）と予定（当初予算）は時点が違う。間の年度は残高も予定もないことを先に示す（設計: 公開前のサンキー図の足し 3章） */}
        {hasMokuBudget && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          時点に注意: 残高は{funds.as_of.label}（決算。財産に関する調書）、積み立て・取り崩しは{budgetLabel}の予定です。
          {/* 決算の次の年度が当初予算の年度より前のときだけ（間の年度の残高がない）、更新の予定を書く */}
          {initial.status === 'ready' && funds.as_of.year + 1 < initial.file.year &&
            `${nextYearLabel(funds.as_of.year)}末の残高は、${nextYearLabel(funds.as_of.year)}決算の調書が公表されたら（例年12月ごろ）更新します。`}
          {/* 基金ごとの詳細グラフは、調書の次の年度末（基金積立状況）と試算を出す。上の「残高は調書の年度」と食い違って見えないよう断る */}
          {balances && balances.year === funds.as_of.year + 1 &&
            `基金ごとの詳細グラフには、${nextYearLabel(funds.as_of.year)}末の残高（基金積立状況）も出します` +
              // 試算は、次の年度の予算を読めたときだけ描く（描かないときに試算に触れない）
              (budget.status === 'ready' && budget.year === balances.year + 1 ? '。その次の年度末のこのサイトの試算も出します。' : '。')}
        </p>
        )}

        {/* 読み込みの失敗は、データのない自治体（区画を出さない）と見分けられるように知らせる */}
        {fiscal.status === 'error' && (
          <p className="text-xs text-destructive">三基金の見込みと財政の指標を読み込めませんでした: {fiscal.message}</p>
        )}
        {fiscal.status === 'ready' && fiscal.file.reserve && (
          <section className="space-y-2">
            <h2 className="text-base font-bold">いざというときの蓄え（{fiscal.file.reserve.label}）</h2>
            <p className="text-xs text-mirai-text-muted">
              県が財政改革プランで目標を置いている、年度間の財源の調整に使える基金の合計（{fiscal.file.reserve.parts.join('＋')}）。
              交付税の精算に備える分と、県債の満期一括償還に備える分は含みません（下の推移のグラフの全額とは違います）。
              残高は各年度の基金積立状況（出納整理期間の分を含む）。基金積立状況の財政調整基金は、一般会計への貸付を含みません
              （下の推移と基金ごとの表は財産に関する調書の額で、貸付を含みます）
              {fiscal.file.reserve.outlook &&
                `。見込みは${fiscal.file.reserve.outlook.as_of}の県の見込みで、補正予算や決算で変わります（このサイトでは推計していません）`}
            </p>
            <ReserveOutlookChart file={fiscal.file} />
          </section>
        )}

        {/* 県の財政の全体を、基金の細部（推移・基金ごとの表）より先に見せる（2026-12-04 ユーザー決定） */}
        {fiscal.status === 'ready' && (
          <section id="indicators" tabIndex={-1} className="scroll-mt-24 space-y-2 outline-none">
            <h2 className="text-base font-bold">財政の指標（決算）</h2>
            <p className="text-xs text-mirai-text-muted">
              総務省「地方公共団体の主要財政指標一覧」の値。比べる線は{fiscal.file.peer_group?.label ?? '47都道府県'}の中央値です
              {isMunicipality ? '。' : '（平均だと東京都など飛び抜けた団体に引っぱられるため）。'}
              順位は良い方から数えています。最新の年度の決算の値は、総務省の一覧が出たら足します
            </p>
            <FiscalIndicators file={fiscal.file} govName={index.gov.name} govKind={index.gov.kind} />
          </section>
        )}

        <section className="space-y-2">
          <h2 className="text-base font-bold">年度末の現在高の推移（決算）</h2>
          <FundsTrendChart
            totals={funds.totals}
            bondLabel={bondLabel}
            captionNote={useStandalone ? '年度末（出納整理後）の現在高。' : undefined}
          />
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold">
            {hasMokuBudget ? `基金ごとの現在高（${funds.as_of.label}）と${budgetLabel}の予定` : `基金ごとの現在高（${funds.as_of.label}）`}
          </h2>
          {hasMokuBudget ? (
            <p className="text-xs text-mirai-text-muted">
              現在高は{funds.as_of.label}（決算）、積み立て・取り崩しは{budgetLabel}の予定で、時点が違います
              {plan === 'ready'
                ? `（${budgetLabel}の積み立て 計 ${formatSignedYen(deposit)}・取り崩し 計 ${formatSignedYen(withdraw)}）`
                : budget.status === 'loading'
                  ? '（予算を読み込み中）'
                  : `（予算を読み込めませんでした: ${budget.status === 'error' ? budget.message : ''}）`}
              。
              取り崩しは歳入「〇〇基金繰入金」、積み立ては歳出の「〇〇基金積立金」などを名前で結んだもの（一般会計と特別会計{rules.flowNote ? `。${rules.flowNote}` : ''}）。
              基金の名前を押すと、その基金の現在高の推移のグラフと内訳を開きます。
            </p>
          ) : (
            <p className="text-xs text-mirai-text-muted">
              基金の名前を押すと、設置目的・現在高の推移のグラフと内訳を開きます。
            </p>
          )}
          {rules.outsideBudgetNote && <p className="text-xs text-mirai-text-muted">{rules.outsideBudgetNote}。</p>}
          <FundsTable rows={rows} asOfLabel={funds.as_of.label} budgetLabel={budgetLabel} budgetHead={budgetHead} gov={gov} plan={plan} estimates={estimates}
            latest={budget.status === 'ready' && budget.rounds > 0} profiles={profiles} audits={audits} showPlan={hasMokuBudget}
            sourceUrl={id => (fiscal.status === 'ready' ? fiscal.index.sources.find(s => s.id === id)?.url : undefined)} />
        </section>

        {fiscal.status === 'ready' && fiscal.file.audits && fiscal.file.audits.length > 0 && (
          <AuditsSection audits={fiscal.file.audits} index={fiscal.index} />
        )}

        <section className="space-y-1 text-xs text-mirai-text-muted">
          <h2 className="text-sm font-bold text-mirai-text">資料と注意</h2>
          <ul className="list-disc space-y-1 pl-4">
            {funds.notes.map(n => (
              <li key={n}>{n}</li>
            ))}
            <li>
              {useStandalone ? '基金の現況（決算）' : '財産に関する調書（決算）'}:{' '}
              {funds.statements.map((s, i) => {
                const src = index.sources.find(x => x.id === s.source);
                return (
                  <span key={s.source}>
                    {i > 0 && '・'}
                    {src ? (
                      <a href={src.url} className="text-primary-accent underline" target="_blank" rel="noreferrer">
                        {s.label}
                      </a>
                    ) : (
                      s.label
                    )}
                    {(s.src === 'ocr' || s.partial) &&
                      `（${[s.src === 'ocr' ? '画像・OCR' : '', s.partial ? 'その年度に廃止した基金だけ' : ''].filter(Boolean).join('・')}）`}
                  </span>
                );
              })}
            </li>
            {fiscal.status === 'ready' && (
              <>
                {fiscal.file.reserve && (
                <li>
                  基金積立状況（三基金）:{' '}
                  <SourceLinks
                    ids={fiscal.file.reserve.history.map(h => h.source)}
                    index={fiscal.index}
                    label={id => `${eraLabel(fiscal.file.reserve!.history.find(h => h.source === id)!.year)}`}
                  />
                  {(() => {
                    // 見込みと目標の出典（別の資料のこともある。同じ資料は1つにまとめる）
                    const refs = [fiscal.file.reserve!.outlook, fiscal.file.reserve!.target].filter(
                      (r): r is NonNullable<typeof r> => r !== null
                    );
                    const ids = [...new Set(refs.map(r => r.source))];
                    if (ids.length === 0) return null;
                    return (
                      <>
                        。見込み・目標:{' '}
                        <SourceLinks
                          ids={ids}
                          index={fiscal.index}
                          label={id => {
                            const src = fiscal.index.sources.find(s => s.id === id);
                            const pages = [...new Set(refs.filter(r => r.source === id).map(r => r.page))].join('・');
                            // 当初予算の概要は資料の一覧の題に用途の断りが付いているので、短い名前にする
                            const name = id.endsWith('-gaiyou') ? '当初予算の概要' : src?.title ?? id;
                            return `${name}（PDF の ${pages} ページ目）`;
                          }}
                        />
                      </>
                    );
                  })()}
                </li>
                )}
                {fiscal.file.fund_balances && (
                  <li>
                    基金ごとの詳細グラフの{eraLabel(fiscal.file.fund_balances.year)}年度末は基金積立状況（
                    <SourceLinks
                      ids={[fiscal.file.fund_balances.source]}
                      index={fiscal.index}
                      label={() => `${eraLabel(fiscal.file.fund_balances!.year)}・PDF の ${fiscal.file.fund_balances!.page} ページ目`}
                    />
                    。出納閉鎖日の5月31日の額）
                    {/* 試算は、次の年度の予算を読めたときだけ描く（描かないときに試算の説明を出さない） */}
                    {budget.status === 'ready' && budget.year === fiscal.file.fund_balances.year + 1
                      ? `、${eraLabel(budget.year)}年度末はこのサイトの試算（${eraLabel(fiscal.file.fund_balances.year)}年度末 ＋ ${budgetLabel}の積み立て − 取り崩し）です。県の見込みではありません。`
                      : '。'}
                    基金積立状況の前年度末（{eraLabel(fiscal.file.fund_balances.year - 1)}年度末）が、調書の出納閉鎖日現在高（グラフの
                    {eraLabel(fiscal.file.fund_balances.year - 1)}の右の枠）と一致することを確かめています
                    {(() => {
                      // 数え方の違う基金（書き出しで理由を付けたもの）はデータから並べる
                      const differs = fiscal.file.fund_balances!.items.filter(i => i.differs).map(i => i.name);
                      return differs.length > 0 ? `（${differs.join('・')}は数え方が違うので、棒を出していません）` : '';
                    })()}
                    {fiscal.file.fund_balances.purpose_page !== undefined &&
                      `。基金ごとの設置目的と所管は、同じ資料の PDF の ${fiscal.file.fund_balances.purpose_page} ページ目の表です`}
                  </li>
                )}
                <li>
                  主要財政指標一覧（総務省）:{' '}
                  <SourceLinks
                    ids={[...new Set(fiscal.file.indicators.flatMap(i => i.values.map(v => v.source)))]}
                    index={fiscal.index}
                    label={id => {
                      const y = fiscal.file.indicators.flatMap(i => i.values).find(v => v.source === id)?.year;
                      return y ? eraLabel(y) : id;
                    }}
                  />
                  {gov === 'fukuoka-pref' && '。福岡県の値は、総務省の財政状況資料集（総括表）の値と突き合わせて確かめています'}
                </li>
              </>
            )}
          </ul>
        </section>
      </main>
    </div>
  );
}
