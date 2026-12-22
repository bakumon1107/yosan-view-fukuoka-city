'use client';

/**
 * 地方版の「入りやすい入口」コンポーネント（3つの方向性を統合）:
 * 1. 「暮らしのテーマから探す」クイックカード（行政用語ではなく生活の言葉＋アイコンからサンキー図へ）
 * 2. 「ここが気になる」3つの注目ポイントカード（最大支出・最大増加・基金/決算執行状況）
 * 3. 「用語のやさしいガイド」（一般会計・款・扶助費・繰越などの平易なひとこと訳）
 *
 * 自治体固有のハードコードは一切せず、すべて LocalBudgetFile / LocalGovIndex から動的に計算する。
 */
import Link from 'next/link';
import { useMemo } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  GraduationCap,
  HeartHandshake,
  HelpCircle,
  Landmark,
  PiggyBank,
  ShieldCheck,
  Sparkles,
  Store,
  TrainFront,
  TrendingUp,
} from 'lucide-react';
import type { LocalBudgetFile, LocalGovIndex, Yen } from '@/types/local-gov';
import { formatBudgetFromYen } from '@/client/lib/formatBudget';

interface ThemeDef {
  id: string;
  label: string;
  hint: string;
  pattern: RegExp;
  Icon: React.ComponentType<{ className?: string }>;
  cardClass: string;
  iconClass: string;
}

const LIFE_THEMES: ThemeDef[] = [
  {
    id: 'kids-edu',
    label: '子育て・教育',
    hint: '保育園・児童手当・小中学校',
    pattern: /こども|児童|教育/,
    Icon: GraduationCap,
    cardClass: 'border-rose-200/80 bg-rose-50/60 hover:border-rose-400',
    iconClass: 'bg-rose-100 text-rose-700',
  },
  {
    id: 'health-welfare',
    label: '医療・福祉',
    hint: '高齢・障がい・生活支援・医療',
    pattern: /保健|福祉|民生|衛生/,
    Icon: HeartHandshake,
    cardClass: 'border-teal-200/80 bg-teal-50/60 hover:border-teal-400',
    iconClass: 'bg-teal-100 text-teal-700',
  },
  {
    id: 'city-transit',
    label: '道路・まち・交通',
    hint: '道路・公園・都市計画・港湾',
    pattern: /土木|都市計画|港湾|空港|建築|住宅/,
    Icon: TrainFront,
    cardClass: 'border-sky-200/80 bg-sky-50/60 hover:border-sky-400',
    iconClass: 'bg-sky-100 text-sky-700',
  },
  {
    id: 'work-culture',
    label: 'しごと・観光・農林',
    hint: '中小企業・観光・文化・農林水産',
    pattern: /経済|観光|文化|商工|労働|農林|水産/,
    Icon: Store,
    cardClass: 'border-amber-200/80 bg-amber-50/60 hover:border-amber-400',
    iconClass: 'bg-amber-100 text-amber-700',
  },
  {
    id: 'env-safety',
    label: 'ごみ・環境・防災',
    hint: 'ごみ収集・環境・消防・警察・防災',
    pattern: /環境|消防|警察|災害/,
    Icon: ShieldCheck,
    cardClass: 'border-emerald-200/80 bg-emerald-50/60 hover:border-emerald-400',
    iconClass: 'bg-emerald-100 text-emerald-700',
  },
  {
    id: 'debt',
    label: '借金の返済',
    hint: '過去の市債・県債の元利返済',
    pattern: /公債/,
    Icon: Landmark,
    cardClass: 'border-slate-200/90 bg-slate-50/80 hover:border-slate-400',
    iconClass: 'bg-slate-200/80 text-slate-700',
  },
];

const GLOSSARY: { term: string; desc: string }[] = [
  { term: '一般会計', desc: '福祉・教育・道路・防災など、ふだんの暮らしのサービスを広くまかなう中心の財布です。' },
  { term: '特別会計', desc: '国民健康保険や介護保険など、特定の収入と支出を分けて管理する専用の財布です。' },
  { term: '公営企業会計', desc: '水道・下水道・地下鉄など、利用料金などで独立採算をめざす事業の財布です。' },
  { term: '補正予算', desc: '年度の途中で状況が変わったときに、当初予算に金額を足したり減らしたりする予算です。' },
  { term: '執行率・繰越・不用', desc: '決算で「予算のうち何％を実際に使ったか（執行率）」「翌年に回した額（繰越）」「使わずに残った額（不用）」を表します。' },
  { term: '扶助費', desc: '児童手当・生活保護・医療費助成など、市民の暮らしを直接支えるために給付されるお金です。' },
];

interface KanAgg {
  no: number;
  name: string;
  amount: Yen;
  previous: Yen | null;
  budget: Yen;
}

export function LocalFriendlyEntry({
  file,
  index,
  gov,
  onSelectKan,
}: {
  file: LocalBudgetFile;
  index: LocalGovIndex;
  gov: string;
  onSelectKan: (kanId: string) => void;
}) {
  // 一般会計の歳出を款ごとに集計（当初・補正後・決算すべて同じロジックで動く）
  const { kans, totalAmount, totalBudget, totalRevCollected } = useMemo(() => {
    const map = new Map<number, KanAgg>();
    let tot = 0;
    let bud = 0;
    for (const r of file.rows) {
      if (r.account !== 'general' || r.side !== 'expense') continue;
      const v = r.amount.v ?? 0;
      const b = r.budget_current?.v ?? 0;
      const p = r.previous?.v ?? null;
      tot += v;
      bud += b;
      const cur = map.get(r.kan.no);
      if (!cur) {
        map.set(r.kan.no, { no: r.kan.no, name: r.kan.name, amount: v, previous: p, budget: b });
      } else {
        cur.amount += v;
        cur.budget += b;
        cur.previous = cur.previous != null && p != null ? cur.previous + p : null;
      }
    }
    const revTot = (file.revenue_by_kan ?? [])
      .filter(r => r.account === 'general')
      .reduce((s, r) => s + (r.amount.v ?? 0), 0);
    return {
      kans: [...map.values()].sort((a, b) => b.amount - a.amount),
      totalAmount: tot,
      totalBudget: bud,
      totalRevCollected: revTot,
    };
  }, [file]);

  // 1. 暮らしのテーマカード（データに存在する款だけを自動グルーピング）
  const themeCards = useMemo(() => {
    return LIFE_THEMES.map(theme => {
      const matched = kans.filter(k => theme.pattern.test(k.name) && k.amount > 0);
      if (matched.length === 0) return null;
      const sum = matched.reduce((s, k) => s + k.amount, 0);
      const topKan = matched[0];
      return { theme, sum, matched, topKan };
    }).filter((x): x is NonNullable<typeof x> => x !== null);
  }, [kans]);

  // 2. 注目ポイント（最大支出・最大増加）
  const topKan = kans[0] ?? null;
  const biggestGrowth = useMemo(() => {
    let best: { kan: KanAgg; diff: Yen; pct: number | null } | null = null;
    for (const k of kans) {
      if (k.previous == null) continue;
      const diff = k.amount - k.previous;
      if (diff <= 0) continue;
      if (!best || diff > best.diff) {
        best = { kan: k, diff, pct: k.previous > 0 ? (diff / k.previous) * 100 : null };
      }
    }
    return best;
  }, [kans]);

  const latestPop = index.gov.population?.at(-1) ?? null;
  const perCapita = latestPop && latestPop.value > 0 && totalAmount > 0 ? Math.round(totalAmount / latestPop.value) : null;

  if (kans.length === 0) return null;

  const isSettlement = file.basis === 'settlement';
  const execPct = isSettlement && totalBudget > 0 ? ((totalAmount / totalBudget) * 100).toFixed(1) : null;
  const surplus = isSettlement && totalRevCollected > 0 ? totalRevCollected - totalAmount : null;

  return (
    <section aria-label="暮らしのテーマと注目ポイント" className="mb-4 space-y-3">
      {/* 1. 注目ポイント（3枚特集カード） */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {topKan && (
          <button
            type="button"
            onClick={() => onSelectKan(`kan:general:expense:${topKan.no}`)}
            className="group flex flex-col justify-between rounded-3xl border border-teal-200/80 bg-card/95 p-4 text-left shadow-soft transition-all hover:-translate-y-0.5 hover:border-primary-accent"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-2.5 py-0.5 text-xs font-bold text-teal-800">
                  <Sparkles className="h-3.5 w-3.5" />
                  いちばん大きな使い道
                </span>
                <ArrowUpRight className="h-4 w-4 text-mirai-text-muted transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-primary-accent" />
              </div>
              <div className="font-rounded mt-2 text-lg font-bold text-foreground">{topKan.name}</div>
              <div className="font-rounded mt-0.5 text-2xl font-bold tabular-nums text-primary-accent">
                {formatBudgetFromYen(topKan.amount)}
              </div>
            </div>
            <p className="mt-2 text-xs text-mirai-text-muted">
              一般会計全体の <b className="text-foreground">{((topKan.amount / totalAmount) * 100).toFixed(1)}%</b> を占めます。押すと中身を見られます
            </p>
          </button>
        )}

        {biggestGrowth ? (
          <button
            type="button"
            onClick={() => onSelectKan(`kan:general:expense:${biggestGrowth.kan.no}`)}
            className="group flex flex-col justify-between rounded-3xl border border-amber-200/90 bg-card/95 p-4 text-left shadow-soft transition-all hover:-translate-y-0.5 hover:border-amber-500"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-800">
                  <TrendingUp className="h-3.5 w-3.5" />
                  前年度からいちばん増えた
                </span>
                <ArrowUpRight className="h-4 w-4 text-mirai-text-muted transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-amber-700" />
              </div>
              <div className="font-rounded mt-2 text-lg font-bold text-foreground">{biggestGrowth.kan.name}</div>
              <div className="font-rounded mt-0.5 text-2xl font-bold tabular-nums text-emerald-700">
                +{formatBudgetFromYen(biggestGrowth.diff)}
                {biggestGrowth.pct != null && <span className="ml-1.5 text-sm">（+{biggestGrowth.pct.toFixed(1)}%）</span>}
              </div>
            </div>
            <p className="mt-2 text-xs text-mirai-text-muted">
              総額は <b className="text-foreground">{formatBudgetFromYen(biggestGrowth.kan.amount)}</b>。押すと内訳をたどれます
            </p>
          </button>
        ) : (
          <div className="flex flex-col justify-between rounded-3xl border border-amber-200/80 bg-card/95 p-4 shadow-soft">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-800">
                <BookOpen className="h-3.5 w-3.5" />
                見方のコツ
              </span>
              <div className="font-rounded mt-2 text-base font-bold text-foreground">気になる箱を押してみよう</div>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-mirai-text-muted">
              下の図の四角を押すと、そのお金がどこから来て何の事業に使われたかを詳しくたどれます。
            </p>
          </div>
        )}

        {isSettlement && execPct ? (
          <div className="flex flex-col justify-between rounded-3xl border border-sky-200/90 bg-card/95 p-4 shadow-soft">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-bold text-sky-800">
                <Sparkles className="h-3.5 w-3.5" />
                予算どおり使えた？
              </span>
              <div className="font-rounded mt-2 text-lg font-bold text-foreground">
                執行率 <span className="text-2xl text-sky-800 tabular-nums">{execPct}%</span>
              </div>
              {surplus != null && (
                <div className="font-rounded mt-0.5 text-sm font-bold tabular-nums text-emerald-700">
                  歳入歳出差引 {surplus >= 0 ? '+' : '△'}
                  {formatBudgetFromYen(Math.abs(surplus))}
                </div>
              )}
            </div>
            <p className="mt-2 text-xs text-mirai-text-muted">
              下の表で、款ごとの執行率・翌年度繰越・不用額や、性質別（節別）の内訳を見られます
            </p>
          </div>
        ) : (
          <Link
            href={`/local/${gov}/funds`}
            className="group flex flex-col justify-between rounded-3xl border border-sky-200/90 bg-card/95 p-4 text-left shadow-soft transition-all hover:-translate-y-0.5 hover:border-sky-500"
          >
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-bold text-sky-800">
                  <PiggyBank className="h-3.5 w-3.5" />
                  貯金と財政の体力
                </span>
                <ArrowUpRight className="h-4 w-4 text-mirai-text-muted transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-sky-700" />
              </div>
              <div className="font-rounded mt-2 text-lg font-bold text-foreground">基金と財政の指標</div>
              <div className="mt-1 text-xs leading-relaxed text-mirai-text-muted">
                {index.gov.name}の「貯金（基金）」の残高推移と、他の自治体と比べた財政の健全度を見られます
              </div>
            </div>
            {perCapita != null && (
              <p className="mt-2 text-xs text-mirai-text-muted">
                参考：1人あたり約 <b className="text-foreground tabular-nums">{Math.round(perCapita / 10000)}万円</b>（人口割りの目安）
              </p>
            )}
          </Link>
        )}
      </div>

      {/* 2. 暮らしのテーマから探す */}
      <div className="rounded-3xl border border-mirai-border/60 bg-card/95 p-4 shadow-soft sm:p-5">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="font-rounded text-base font-bold text-foreground">暮らしのテーマから探す</h2>
            <p className="text-xs text-mirai-text-muted">気になるテーマを押すと、下の図で該当するお金の流れが開きます</p>
          </div>
          {perCapita != null && latestPop && (
            <span className="rounded-full bg-mirai-surface px-3 py-1 text-xs text-mirai-text-muted tabular-nums">
              市民1人あたり目安 <b className="text-foreground">約{Math.round(perCapita / 10000)}万円</b>（{latestPop.as_of}人口）
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          {themeCards.map(({ theme, sum, topKan: tk }) => {
            const Icon = theme.Icon;
            return (
              <button
                key={theme.id}
                type="button"
                onClick={() => onSelectKan(`kan:general:expense:${tk.no}`)}
                className={`flex flex-col justify-between rounded-2xl border p-3 text-left transition-all hover:-translate-y-0.5 ${theme.cardClass}`}
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-xl ${theme.iconClass}`}>
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="font-rounded text-sm font-bold leading-tight text-foreground">{theme.label}</span>
                  </div>
                  <p className="mt-1.5 text-[11px] leading-snug text-mirai-text-muted">{theme.hint}</p>
                </div>
                <div className="mt-2.5 border-t border-black/5 pt-1.5">
                  <div className="font-rounded text-sm font-bold tabular-nums text-foreground">{formatBudgetFromYen(sum)}</div>
                  <div className="text-[11px] text-mirai-text-muted tabular-nums">全体の {((sum / totalAmount) * 100).toFixed(1)}%</div>
                </div>
              </button>
            );
          })}
        </div>

        {/* 3. 用語のやさしいガイド（折りたたみ） */}
        <details className="mt-3 border-t border-mirai-border/40 pt-2.5 text-xs text-mirai-text-muted">
          <summary className="inline-flex cursor-pointer select-none items-center gap-1.5 font-medium text-mirai-text-muted hover:text-foreground">
            <HelpCircle className="h-3.5 w-3.5 text-primary-accent" />
            むずかしい言葉のやさしいガイド（一般会計・扶助費・執行率など）
          </summary>
          <dl className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {GLOSSARY.map(g => (
              <div key={g.term} className="rounded-xl bg-mirai-surface/70 p-2.5">
                <dt className="font-rounded font-bold text-foreground">{g.term}</dt>
                <dd className="mt-0.5 leading-relaxed text-mirai-text-muted">{g.desc}</dd>
              </div>
            ))}
          </dl>
        </details>
      </div>
    </section>
  );
}
