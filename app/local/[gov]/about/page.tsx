'use client';

/**
 * 地方版の「データについて」（/local/<自治体>/about）。説明と出典: 検算の方法と結果、画像で確かめて直した値の一覧、
 * 名前の出典ごとの件数、資料の一覧（URL・SHA256・取得日）。
 * 設計: docs/local-gov/tasks/20261106_1327_地方版サンキー図の画面とグラフの設計.md 4.2
 */
import Link from 'next/link';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { LocalPageLoading } from '@/client/components/local-gov/LocalPageLoading';
import { LocalHeaderSpacer } from '@/client/components/local-gov/LocalHeaderSpacer';
import { useLocalBudget, yearFromQuery } from '@/client/hooks/useLocalBudget';
import { PartialNotice } from '@/client/components/local-gov/PartialNotice';
import { ValueSourceMark } from '@/client/components/local-gov/ValueSourceMark';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';
import {
  fundingNotes,
  nameSourceCounts,
  noAmountPrintedCount,
  valueNotes,
  unreadAmountRows,
  valueSourceCounts,
  zeroAmountRows,
} from '@/app/lib/local-gov/summary';
import type { Basis, MokuRow, SourceUse, ValueSource } from '@/types/local-gov';
import { SOURCE_GROUP_LABEL, buildSourceMap, sourceInGroup } from '@/app/lib/local-gov/source-map';
import { SourceViewCards } from '@/client/components/local-gov/SourceViewCards';
import {
  NAME_SOURCE_ORDER,
  NAME_SRC_LABEL,
  VALUE_SOURCE_ORDER,
  VALUE_SRC_LABEL,
} from '@/client/lib/local-gov-labels';

const NAME_LEVELS = [
  ['kan', '款'],
  ['kou', '項'],
  ['moku', '目'],
  ['setsu', '節'],
  ['item', '説明欄の事項'],
  ['sub', '細節'],
] as const;


/** 額（円）。欠測（null・ない）は 0 円と区別して missing（既定は「—」。目の額は「読めない」） */
function amountOrDash(v: number | null | undefined, missing = '—') {
  return v != null ? formatBudgetFromYen(v) : missing;
}

/** 確定した読み取り（text・ocr）以外の値の出典の印（詳細パネルと同じ考え方。設計書 4.4） */
function srcNote(src: ValueSource) {
  return <ValueSourceMark src={src} className="text-amber-700" />;
}

export default function LocalGovAboutPage() {
  return (
    <Suspense fallback={<LocalPageLoading />}>
      <LocalGovAboutContent />
    </Suspense>
  );
}

function LocalGovAboutContent() {
  const { gov } = useParams<{ gov: string }>();
  // 予算か決算か（basis）と年度はサンキー図のページと同じクエリで受け取る。なければ当初予算の最新の年度
  const params = useSearchParams();
  const basis: Basis = params.get('basis') === 'settlement' ? 'settlement' : 'initial';
  const year = yearFromQuery(params.get('year'));
  // 来たときのサンキー図のクエリ（見方・選択）。クエリとして解釈し直してから使う（パスや「#」は付けさせない）
  const back = params.get('back');
  const state = useLocalBudget(gov, year, basis);
  const summary = useMemo(() => {
    if (state.status !== 'ready') return null;
    const f = state.file;
    return {
      notes: valueNotes(f),
      names: nameSourceCounts(f),
      values: valueSourceCounts(f),
      zero: zeroAmountRows(f),
      unread: unreadAmountRows(f),
      noAmount: noAmountPrintedCount(f),
    };
  }, [state]);

  // 資料と画面の関連図。資料に使い道（use）のある自治体だけ出す
  const readyIndex = state.status === 'ready' ? state.index : null;
  const sourceMap = useMemo(
    () => (readyIndex ? buildSourceMap(readyIndex.sources, new Set(readyIndex.datasets.map(d => d.basis))) : null),
    [readyIndex],
  );
  // 関連図の資料のまとまりを押したとき: 資料の一覧でそのまとまりの資料に色を付け、一覧へ移る
  const [picked, setPicked] = useState<SourceUse | null>(null);
  const pickGroup = useCallback((use: SourceUse) => {
    setPicked(use);
    requestAnimationFrame(() => {
      const el = document.getElementById('sources');
      el?.scrollIntoView({ behavior: 'smooth' });
      el?.focus({ preventScroll: true });
    });
  }, []);

  // データを読み終えるまで節がないので、ブラウザの「#…」へのスクロールが効かない。読み終えてから該当の節へ動かす
  // （一般会計・全会計の見方の「調べた内訳はデータについて」は #funding へ案内する）
  // 最初に読み終えたときだけ動かす（年度を変えて読み直したときに、読んでいた場所から「#…」へ戻さない）
  const ready = state.status === 'ready';
  const scrolledToHash = useRef(false);
  useEffect(() => {
    if (!ready || scrolledToHash.current || !window.location.hash) return;
    scrolledToHash.current = true;
    let id: string;
    try {
      id = decodeURIComponent(window.location.hash.slice(1));
    } catch {
      return; // 壊れた「#…」（%E0 など）は無視する
    }
    // 読み上げの位置も移すため、フォーカスも移す（移動先の節は tabIndex={-1}。タブ順には入れない）
    const el = document.getElementById(id);
    el?.scrollIntoView();
    el?.focus({ preventScroll: true });
  }, [ready]);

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
  // 同じ名前の款が複数の会計にあるので、0 円の目の一覧には会計の名前を添える
  const accountName = new Map(file.accounts.map(a => [a.id, a.name]));
  const c = file.checks;
  // 財源内訳と歳入の款の違い（組み替え）の説明は、一般財源の中身のデータに持つ（書き出しが組み替えの表から入れる）。
  // #funding の節は、説明か一般財源の中身があれば出す（中身の表の「データについて」のリンク先がなくならないように）
  const notes = fundingNotes(file);
  const showFunding = notes.length > 0 || !!file.general_fund;
  const isSettlement = file.basis === 'settlement';
  const isKanOnly = file.granularity === 'kan';
  const basisQuery = isSettlement ? '&basis=settlement' : '';
  // 図に箱を出さない行（0 円・額の読めない行）の一覧の1行。会計 ／ 歳入出 ／ 款（／ 項 ／ 目）と、額・予算現額・不用額・説明
  const rowLine = (r: MokuRow) => (
    <li key={r.id}>
      <span className="text-mirai-text-muted">
        {accountName.get(r.account) ?? r.account} ／ {r.side === 'revenue' ? '歳入' : '歳出'} ／ {r.kan.name}
        {r.kou ? ` ／ ${r.kou.name} ／` : ' ／'}
      </span>{' '}
      {isSettlement ? (
        <>
          {r.moku?.name ?? r.kan.name}（支出済額 {amountOrDash(r.amount.v, '読めない')}・予算現額 {amountOrDash(r.budget_current?.v)}・不用額{' '}
          {amountOrDash(r.unused?.v)}）
          {/* 図に箱がないので、決算の内容・不用額の内容はここで読めるようにする（部局ごとの説明も） */}
          {[r.explanation, ...(r.by_department ?? []).map(d => d.explanation)]
            .filter((e): e is NonNullable<typeof e> => !!e && !!(e.content || e.unused))
            .map((e, i) => (
              <span key={i} className="block pl-3 text-mirai-text-muted">
                {e.content && <>決算の内容: {e.content}</>}
                {e.content && e.unused && '／'}
                {e.unused && <>不用額の内容: {e.unused}</>}
              </span>
            ))}
        </>
      ) : (
        <>
          {r.moku?.name ?? r.kan.name}（本年度 {amountOrDash(r.amount.v, '読めない')}
          {srcNote(r.amount.src)}・前年度 {amountOrDash(r.previous?.v)}
          {r.previous && srcNote(r.previous.src)}）
        </>
      )}
    </li>
  );

  return (
    <div className="min-h-screen bg-mirai-surface">
      <LocalHeaderSpacer />
      <main className="mx-auto max-w-4xl space-y-6 px-4 pb-16 pt-4 text-sm text-mirai-text">
        <div>
          <Link
            href={back ? `/local/${gov}?${new URLSearchParams(back).toString()}` : `/local/${gov}?year=${file.year}${basisQuery}`}
            className="text-xs text-primary-accent underline"
          >
            ← サンキー図に戻る
          </Link>
          <h1 className="mt-1 text-xl font-bold">
            {index.gov.name} {dataset.label}
            {isSettlement ? '決算' : '当初予算'} データについて
          </h1>
        </div>

        {dataset.status === 'partial' && <PartialNotice govId={gov} year={file.year} basis={file.basis} linkToAbout={false} />}

        {isSettlement && index.about?.settlement ? (
          <section className="space-y-2 rounded-2xl bg-card p-4 shadow-soft">
            <h2 className="font-bold">数字の作り方</h2>
            <p>{index.about.settlement.summary}</p>
            {index.about.settlement.checks && index.about.settlement.checks.length > 0 && (
              <>
                <p>{index.about.settlement.checks_intro ?? '取り出した数字は、次の検算で確かめています（1円でも違えば止める）。'}</p>
                <ul className="list-disc space-y-0.5 pl-5">
                  {index.about.settlement.checks.map(item => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </>
            )}
          </section>
        ) : !isSettlement && index.about?.initial ? (
          <section className="space-y-2 rounded-2xl bg-card p-4 shadow-soft">
            <h2 className="font-bold">数字の作り方</h2>
            <p>{index.about.initial.summary}</p>
            {index.about.initial.checks && index.about.initial.checks.length > 0 && (
              <>
                <p>{index.about.initial.checks_intro ?? '取り出した数字は、次の検算で確かめています（1円でも違えば止める）。'}</p>
                <ul className="list-disc space-y-0.5 pl-5">
                  {index.about.initial.checks.map(item => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </>
            )}
            {file.accounts.some(a => a.kind === 'enterprise') && index.about.enterprise && (
              <>
                <p>{index.about.enterprise.summary}</p>
                {index.about.enterprise.checks && index.about.enterprise.checks.length > 0 && (
                  <ul className="list-disc space-y-0.5 pl-5">
                    {index.about.enterprise.checks.map(item => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>
        ) : isSettlement && isKanOnly ? (
          <section className="space-y-2 rounded-2xl bg-card p-4 shadow-soft">
            <h2 className="font-bold">数字の作り方</h2>
            <p>
              {index.gov.name}が公開している「一般会計・特別会計歳入歳出決算及び基金運用状況審査意見書」（文字の入った PDF）の巻末一覧表から、
              一般会計の款ごとおよび特別会計ごとの予算現額・支出済額・翌年度繰越額・不用額、ならびに歳入の予算現額・調定額・収入済額・不納欠損額・収入未済額を取り出しています。
              金額は資料に印字された{file.unit_source}単位の数字そのままで、推計や按分はしていません。図の帯は支出済額（実際に使った額）です。
            </p>
            <p>取り出した数字は、次の検算で確かめています（1円でも違えば止める）。</p>
            <ul className="list-disc space-y-0.5 pl-5">
              <li>歳出（一般会計の各款・各特別会計）: 予算現額 = 支出済額 + 翌年度繰越額 + 不用額、各会計の縦計 = 合計行</li>
              <li>歳入（一般会計の各款・各特別会計）: 調定額 = 収入済額 + 不納欠損額 + 収入未済額、各会計の縦計 = 合計行</li>
              <li>一般会計・特別会計それぞれの歳入と歳出の予算現額合計が一致することを確かめる</li>
            </ul>
          </section>
        ) : isSettlement ? (
          <section className="space-y-2 rounded-2xl bg-card p-4 shadow-soft">
            <h2 className="font-bold">数字の作り方</h2>
            {/* 決算の資料の説明は福岡県の資料に合わせたもの。2件目の自治体を載せるときに、資料の説明を index.json に移す */}
            <p>
              {index.gov.name}が公開している「歳入歳出決算概要説明書」と「歳入歳出決算事項別明細書」（どちらも文字の入った PDF）から、
              目（もく）ごとの予算現額・支出済額・翌年度繰越額・不用額、予算現額の内訳（当初予算額・補正予算額・前年度からの繰越・予備費と流用。
              特別会計は弾力条項適用額も）、
              部局ごとの内訳、節（報酬・給料・委託料などの性質）、
              「決算の内容」「不用額の内容」を取り出しています。金額は資料に印字された円単位の数字そのままで、推計や按分はしていません。
              図の帯は支出済額（実際に使った額）です。
            </p>
            <p>取り出した数字は、次の検算で確かめています（1円でも違えば止める）。</p>
            <ul className="list-disc space-y-0.5 pl-5">
              <li>目ごとに: 予算現額 = 支出済額 + 翌年度繰越額 + 不用額、節の支出済額の合計 = 目の支出済額、部局ごとの内訳の合計 = 目</li>
              <li>目ごとに: 予算現額 = 当初予算額 + 補正予算額 + 前年度からの繰越 + 予備費と流用（特別会計は + 弾力条項適用額）。会計ごとに予備費と流用の合計 = 0</li>
              <li>目の合計 = 項 = 款（款項目別明細表）。部局別の表の合計 = 款項目別明細表の目</li>
              <li>特別会計は会計ごとの合計を「特別会計歳入歳出決算一覧表」と突き合わせる</li>
            </ul>
          </section>
        ) : isKanOnly ? (
        <section className="space-y-2 rounded-2xl bg-card p-4 shadow-soft">
          <h2 className="font-bold">数字の作り方</h2>
          <p>
            {index.gov.name}が公開している予算案説明書の総括表および予算書の本体（文字の入った PDF）から、一般会計の款ごとの本年度・前年度・財源内訳を取り出しています。
            金額は資料に印字された{file.unit_source}単位の数字を円に直したもので、推計や按分はしていません。
          </p>
          <p>取り出した数字は、次の検算で確かめています（1円でも違えば止める）。</p>
          <ul className="list-disc space-y-0.5 pl-5">
            <li>歳出の款ごとに: 財源内訳の合計 = 本年度予算額、本年度 − 前年度 = 比較</li>
            <li>歳入・歳出の款ごとの額を予算書の本体（総括表）と突き合わせ、歳入合計 = 歳出合計を確かめる</li>
            <li>歳入の款 → 財源の振り分けの合計が、歳出の財源内訳の合計と一致することを確かめる</li>
          </ul>
        </section>
        ) : !c.readings ? (
        <section className="space-y-2 rounded-2xl bg-card p-4 shadow-soft">
          <h2 className="font-bold">数字の作り方</h2>
          <p>
            {index.gov.name}が公開している予算案説明書および予算書の本体（文字の入った PDF）から、目（もく）ごとの本年度・前年度・財源内訳・節・説明欄の事項を取り出しています。
            金額は説明書に印字された{file.unit_source}単位の数字を円に直したもので、推計や按分はしていません。
          </p>
          <p>取り出した数字は、次の検算で確かめています（1円でも違えば止める）。</p>
          <ul className="list-disc space-y-0.5 pl-5">
            <li>目ごとに: 説明欄の事項の合計・財源内訳の合計・節の合計（細節がある節は細節の合計）がそれぞれ本年度と一致し、本年度 − 前年度 = 比較</li>
            <li>目を足し上げた合計を、予算書の本体（議案）の項の額と説明書の総括表の款・合計額と突き合わせる</li>
            <li>歳入の款 → 財源の振り分けの合計が、歳出の財源内訳の合計と一致することを確かめる</li>
          </ul>
          {file.accounts.some(a => a.kind === 'enterprise') && (
            <>
              <p>
                上の説明は一般会計・特別会計のものです。公営企業会計（
                {file.accounts.filter(a => a.kind === 'enterprise').map(a => a.name).join('・')}
                ）は、予算書の本体（第3条・第4条）から款・項ごとの予定額と資本的収支の補填財源を取り出しています（前年度・財源内訳・節・説明欄はありません）。
              </p>
              <ul className="list-disc space-y-0.5 pl-5">
                <li>
                  公営企業会計の検算は、款ごとの項の合計 = 款の額、および資本的収支の補填財源の合計 = 不足額 = 資本的支出 − 資本的収入を確かめています
                </li>
              </ul>
            </>
          )}
        </section>
        ) : (
        <section className="space-y-2 rounded-2xl bg-card p-4 shadow-soft">
          <h2 className="font-bold">数字の作り方</h2>
          {/* 説明書・予算書の本体・計上額調などの説明は福岡県の資料に合わせたもの。2件目の自治体を載せるときに、資料の説明を index.json に移す */}
          <p>
            {index.gov.name}が公開している「予算に関する説明書」（スキャン画像の PDF）を文字認識（OCR）で読み取り、目（もく）ごとの本年度・前年度・財源内訳・節・説明欄の事項を取り出しています。
            金額は説明書に印字された千円単位の数字を円に直したもので、推計や按分はしていません。
          </p>
          <p>読み取った数字は、次の検算で確かめています。</p>
          <ul className="list-disc space-y-0.5 pl-5">
            <li>目ごとに: 説明欄の事項の合計・財源内訳の合計・節の合計がそれぞれ本年度と一致し、本年度 − 前年度 = 比較</li>
            <li>
              目を足し上げた合計を、予算書の本体（議案）の項の額と、当初予算計上額調（テキスト PDF）の款・会計の額と突き合わせる
              （どの単位で突き合わせたかと結果は、下の「検算の結果」）
            </li>
            <li>複数の読み取り（OCR 2種類と PDF の文字情報）で同じ値になるかを数える</li>
          </ul>
          {/* 公営企業会計は資料も検算も違う（上の説明は一般会計・特別会計のもの） */}
          {file.accounts.some(a => a.kind === 'enterprise') && (
            <>
              <p>
                上の説明は一般会計・特別会計のものです。公営企業会計（
                {file.accounts.filter(a => a.kind === 'enterprise').map(a => a.name).join('・')}
                {'）は、説明書の後半の「予算実施計画」から目ごとの予定額を取り出しています。額は PDF に付いている文字情報（予算書の本体と一致）、' +
                  '名前は文字情報・OCR・予算書の本体を比べ、合わないものは画像で確かめています。予算実施計画には前年度・財源内訳・節・説明欄がありません。'}
              </p>
              <ul className="list-disc space-y-0.5 pl-5">
                <li>
                  {'公営企業会計の検算は、項ごとの目の合計 = 予算書の本体の項の額だけです（説明欄・財源・節・比較の検算はありません）。' +
                    '資本的収支の不足の補填財源は予算書の本体（第4条）の内訳で、内訳の合計 = 不足額 = 資本的支出 − 資本的収入を確かめています'}
                </li>
              </ul>
            </>
          )}
        </section>
        )}

        {file.revenue_by_kan && file.revenue_by_kan.length > 0 && (
          <section id="revenue" className="scroll-mt-24 space-y-2 rounded-2xl bg-card p-4 shadow-soft">
            <h2 className="font-bold">歳入（会計・款ごと）</h2>
            <p className="text-xs text-mirai-text-muted">
              決算の図には歳入を描いていません（どの収入をどの歳出に使ったかは資料にないため）。歳入は款ごとの額をここに載せます。
              調定額 = 収入済額 − 過誤納金 + 不納欠損額 + 収入未済額。
            </p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-xs">
                <thead>
                  <tr className="text-mirai-text-muted">
                    <th className="py-1 text-left font-normal">会計・款</th>
                    <th className="py-1 text-right font-normal">収入済額</th>
                    <th className="py-1 text-right font-normal">予算現額</th>
                    <th className="py-1 text-right font-normal">調定額</th>
                    <th className="py-1 text-right font-normal">不納欠損額</th>
                    <th className="py-1 text-right font-normal">収入未済額</th>
                    <th className="py-1 text-right font-normal">過誤納金（内数）</th>
                  </tr>
                </thead>
                <tbody>
                  {file.revenue_by_kan.map(r => (
                    <tr key={`${r.account}-${r.kan.no}`} className="border-t border-mirai-border">
                      <td className="py-1">
                        <span className="text-mirai-text-muted">{accountName.get(r.account) ?? r.account} ／ </span>
                        {r.kan.name}
                      </td>
                      {/* 欠測（v が null）は 0 円と区別して「—」 */}
                      <td className="py-1 text-right font-bold">{amountOrDash(r.amount.v)}</td>
                      <td className="py-1 text-right">{amountOrDash(r.budget_current.v)}</td>
                      <td className="py-1 text-right">{amountOrDash(r.assessed.v)}</td>
                      <td className="py-1 text-right">{amountOrDash(r.deficit_loss.v)}</td>
                      <td className="py-1 text-right">{amountOrDash(r.uncollected.v)}</td>
                      {/* 過誤納金は行がないとき 0 円（印字がない＝過誤納金なし）。差額から求めた値は出典の印を付ける */}
                      <td className="py-1 text-right" title={r.overpaid?.note}>
                        {r.overpaid ? amountOrDash(r.overpaid.v) : formatBudgetFromYen(0)}
                        {r.overpaid && <ValueSourceMark src={r.overpaid.src} className="text-amber-700" />}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {showFunding && (
          <section
            id="funding"
            tabIndex={-1}
            className="scroll-mt-24 space-y-2 rounded-2xl bg-card p-4 shadow-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-accent"
          >
            <h2 className="font-bold">財源内訳と歳入の款の違い</h2>
            <p>
              {index.about?.funding_intro
                ? index.about.funding_intro
                : index.gov.kind === 'municipality'
                  ? '一般会計の見方の左端は歳出の財源内訳（国県支出金・地方債・その他・一般財源）、全会計の見方の左端は歳入の款（市税・国庫支出金・県支出金・市債・繰入金など）です。国県支出金や市債の額が2つの見方で違うのは、主に全会計の見方が特別会計の分も含むためです。一般会計だけで比べても、歳入では国庫支出金・県支出金・市債・繰入金などに入っているお金の一部を、歳出の財源内訳では一般財源として数えているため、額が合いません。'
                  : '一般会計の見方の左端は歳出の財源内訳（国庫支出金・地方債・その他・一般財源）、全会計の見方の左端は歳入の款（県税・国庫支出金・県債・繰入金など）です。国庫支出金や県債の額が2つの見方で違うのは、主に全会計の見方が特別会計の分も含むためです。一般会計だけで比べても、歳入では国庫支出金・県債・繰入金などに入っているお金の一部を、歳出の財源内訳では一般財源として数えているため、額が合いません。'}
              一般会計について説明書を読んで調べた結果は次のとおりです。どこまで確かめられたかは、それぞれの括弧の中に書いています（{index.gov.name}の資料。なぜ一般財源に数えるのかは説明書に書かれていません）。
            </p>
            {notes.length > 0 && (
              <ul className="list-disc space-y-0.5 pl-5">
                {notes.map(n => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
            {file.general_fund && (
              <p className="text-xs text-mirai-text-muted">
                サンキー図の当初予算・一般会計の見方で「一般財源」の箱を押すと、一般財源の中身を表で見られます（{file.general_fund.checked_on}{' '}
                に説明書で確認。補正後予算の見方では、補正で一般財源の額が変わるので表を出しません）。
              </p>
            )}
          </section>
        )}

        <section className="space-y-2 rounded-2xl bg-card p-4 shadow-soft">
          <h2 className="font-bold">検算の結果</h2>
          <ul className="list-disc space-y-0.5 pl-5">
            <li>
              {/* 公営企業会計の目は説明欄・財源・比較・節の検算がない（項ごとの合計だけ。下の「公営企業会計 と 予算書」の行）ので「行った検算」と書く */}
              {isKanOnly ? '款' : '目'} {c.rows} 件のうち、行った検算がすべて一致したもの <b>{c.all_ok} 件</b>
            </li>
            {c.external &&
              Object.entries(c.external).map(([k, v]) => (
                <li key={k}>
                  {k.replace(/_/g, ' と ')}: {v}
                </li>
              ))}
            {c.readings && (
              <li>
                2通り以上の読み取りで同じ値: {(c.readings.agree_2plus * 100).toFixed(2)}%（1通り以下で画像で確認した値{' '}
                {c.readings.confirmed_by_image ?? 0} 件）
              </li>
            )}
            {summary && (
              <li>
                {/* 数えている値は種類で違う（決算は支出済額と節。予算現額・繰越額・不用額・歳入の款は数えていない） */}
                {file.basis === 'settlement'
                  ? '値の出典（目の支出済額・節）'
                  : isKanOnly
                    ? '値の出典（款の本年度・前年度・財源内訳）'
                    : '値の出典（目の本年度・前年度・財源内訳・事項・節・細節）'}:{' '}
                {VALUE_SOURCE_ORDER.filter(k => summary.values[k]).map(k => `${VALUE_SRC_LABEL[k]} ${summary.values[k]}`).join('、')}
              </li>
            )}
            {summary && summary.noAmount > 0 && (
              <li>
                説明欄に事項が1つだけで金額が印字されていない目 {summary.noAmount} 件は、その事項に目の額を当てています（事項の額としては検算していません。画面に「金額の記載なし」と表示）
              </li>
            )}
          </ul>
        </section>

        {summary && (
          <section className="space-y-2 rounded-2xl bg-card p-4 shadow-soft">
            <h2 className="font-bold">名前の確かめ方</h2>
            <p>名前は検算では確かめられないため、名前ごとに裏付けの種類を持たせています。「読み取りのみ」の名前には画面で ※ を付けています。</p>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-mirai-text-muted">
                    <th className="py-1 text-left font-normal">名前</th>
                    {NAME_SOURCE_ORDER.map(k => (
                      <th key={k} className="px-1 text-right font-normal">
                        {NAME_SRC_LABEL[k]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {NAME_LEVELS.filter(([level]) => !isKanOnly || level === 'kan').map(([level, label]) => (
                    <tr key={level} className="border-t border-mirai-border">
                      <th className="py-1 text-left font-normal">{label}</th>
                      {NAME_SOURCE_ORDER.map(k => (
                        <td key={k} className={`px-1 text-right ${k === 'ocr' && summary.names[level][k] ? 'text-amber-700' : ''}`}>
                          {summary.names[level][k] ?? '—'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!isKanOnly && <p className="text-xs text-mirai-text-muted">款・項・目は目の行ごとの件数。</p>}
            {/* NDLOCR-Lite（CC BY 4.0）の帰属の表示。名前の読み取りに使ったデータ（checks.readings.name_engines）のときだけ */}
            {c.readings?.name_engines?.includes('NDLOCR-Lite') && (
              <p className="text-xs text-mirai-text-muted">
                名前の読み取りには、OCR 2種類（同じ系統で、同じ字を一緒に読み違えることがある）と PDF の文字情報に加えて、読み違い方の違う3つ目として
                国立国会図書館の{' '}
                <a href="https://github.com/ndl-lab/ndlocr-lite" className="text-primary-accent underline" target="_blank" rel="noopener noreferrer">
                  NDLOCR-Lite
                </a>
                （
                <a
                  href="https://creativecommons.org/licenses/by/4.0/deed.ja"
                  className="text-primary-accent underline"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  CC BY 4.0
                </a>
                ）の文字認識を使っています（目・説明欄の事項・節の区分の名前だけ。金額には使っていません）。
              </p>
            )}
          </section>
        )}

        {/* 決算や款のみのテキスト PDF から取るときは、読み取りの食い違いを直した値がない（0 件のときは節ごと出さない） */}
        {summary && !((file.basis === 'settlement' || isKanOnly) && summary.notes.length === 0) && (
          <section className="space-y-2 rounded-2xl bg-card p-4 shadow-soft">
            <h2 className="font-bold">読み取り以外の方法で決めた値（{summary.notes.length} 件）</h2>
            <p>
              読み取りで食い違った・読めなかった数字は、PDF の画像を見て確かめた値を使っています。空欄を 0 とみなした値（本年度・前年度・比較の関係が
              成り立つときだけ）もここに並べます。図や詳細パネルで見られない値（歳入の目など）も含みます。
            </p>
            <ul className="space-y-1 text-xs">
              {summary.notes.map((x, i) => (
                <li key={i}>
                  <span className="text-mirai-text-muted">{x.where}</span> {x.field}:{' '}
                  <b>{x.value === null ? '—' : formatBudgetFromYen(x.value)}</b>
                  <ValueSourceMark src={x.src} className="text-amber-700" />
                  {x.note && <span className="text-mirai-text-muted">（{x.note}）</span>}
                </li>
              ))}
            </ul>
          </section>
        )}

        {summary && summary.unread.length > 0 && (
          <section className="space-y-2 rounded-2xl bg-card p-4 shadow-soft">
            <h2 className="font-bold">額が読めない目（{summary.unread.length} 件）</h2>
            <p>
              {isSettlement ? '支出済額' : '本年度の額'}を資料から読めなかった目です（0 円とは限りません）。サンキー図には箱を出していません。
            </p>
            <ul className="space-y-1 text-xs">{summary.unread.map(rowLine)}</ul>
          </section>
        )}

        {summary && summary.zero.length > 0 && (
          <section className="space-y-2 rounded-2xl bg-card p-4 shadow-soft">
            <h2 className="font-bold">
              {isSettlement ? '支出のなかった目' : '本年度の計上がない目'}（{summary.zero.length} 件）
            </h2>
            <p>
              {isSettlement
                ? '支出済額が 0 円の目は、サンキー図には箱を出していません（高さのない箱になるため）。予算現額・不用額とあわせて、ここに並べます。'
                : '本年度が 0 円の目は、サンキー図には箱を出していません（高さのない箱になるため）。前年度の額とあわせて、ここに並べます。'}
            </p>
            <ul className="space-y-1 text-xs">{summary.zero.map(rowLine)}</ul>
          </section>
        )}

        {/* 資料と画面の関連図（設計: docs/local-gov/tasks/20261206_1538_関連図を資料どうしのつながりと画面の図にする設計.md）。
            ページの末尾、資料の一覧の直前に置く（資料を押すと、すぐ下の一覧へ移る） */}
        {sourceMap && (
          <section className="space-y-3 rounded-2xl bg-card p-4 shadow-soft">
            <h2 className="font-bold">資料と画面の関連図</h2>
            <p className="text-xs text-mirai-text-muted">
              {index.gov.name}などが公開している {index.sources.length} 点の資料を、使い道ごとにまとめています（1つの資料が2つのまとまりに入ることがあります）。
              1つの資料が、いくつもの画面の元になっています。資料に乗せると、その資料を使っている画面が分かります。
            </p>
            <SourceViewCards
              gov={gov}
              map={sourceMap}
              origin={{
                // 補正後の見方から来たときも、このページは当初予算のデータ（補正後は当初＋補正で組み立てるため）。
                // 来た見方はサンキー図のクエリ（back）の basis で見分ける
                basis: isSettlement ? 'settlement' : new URLSearchParams(back ?? '').get('basis') === 'latest' ? 'latest' : 'initial',
                year: file.year,
                supplementYears: index.datasets.filter(d => d.basis === 'supplementary').map(d => d.year),
              }}
              checkLine={`${dataset.label}${isSettlement ? '決算' : '当初予算'}では、目 ${c.rows.toLocaleString()} 件のうち ${c.all_ok.toLocaleString()} 件で、行った検算がすべて一致しています。`}
              onPickGroup={pickGroup}
            />
          </section>
        )}

        <section id="sources" tabIndex={-1} className="scroll-mt-24 space-y-2 rounded-2xl bg-card p-4 shadow-soft outline-none">
          <h2 className="font-bold">資料（{index.sources.length} 点）</h2>
          <p className="text-xs text-mirai-text-muted">
            {index.gov.name}のデータの作成と確認に使った資料です（名前の裏付けに別の年度の資料も使うため、年度で絞っていません）。
            SHA256 は取得した PDF のハッシュ値です。{index.gov.name}が資料を差し替えた場合は、この値で気づけるようにしています。
          </p>
          {picked && (
            <p className="flex flex-wrap items-center gap-2 rounded-full bg-primary/10 px-3 py-1 text-xs">
              「{SOURCE_GROUP_LABEL[picked].label}」の資料 {index.sources.filter(s => sourceInGroup(s, picked)).length} 点に色を付けています
              <button type="button" onClick={() => setPicked(null)} className="text-primary-accent underline">
                解除
              </button>
            </p>
          )}
          <ul className="space-y-1 text-xs">
            {index.sources.map(s => (
              <li key={s.id} className={picked && sourceInGroup(s, picked) ? '-mx-2 rounded-lg bg-primary/15 px-2 py-0.5' : undefined}>
                <a href={s.url} target="_blank" rel="noreferrer" className="text-primary-accent underline">
                  {s.title}
                </a>
                <span className="ml-2 text-mirai-text-muted">
                  取得 {s.retrieved}・SHA256 <span className="break-all font-mono">{s.sha256}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </div>
  );
}
