/**
 * 地方版の基金（/local/<自治体>/funds）の組み立て。純粋な関数だけ（画面・取得は持たない）。
 * 設計: docs/local-gov/tasks/20261120_1200_地方版の基金の設計.md
 *
 * 予算の積み立て・取り崩しを、名前で基金に結ぶ（一般会計と特別会計の両方。2026-11-29 に特別会計の中まで広げた。
 * 設計: docs/local-gov/tasks/20261129_2158_基金のR8試算と予算現額の内訳の設計.md 1章）:
 * - 取り崩し: 歳入の目「〇〇基金繰入金」・「〇〇基金特別会計繰入金」（会計としての基金。市町村振興基金）
 * - 積み立て: 歳出の目・事項「〇〇基金積立金」、一般会計の目・事項「〇〇基金特別会計繰出金」
 * - 会計そのものが基金の特別会計（rules.fundAccounts）は、その会計の歳出「積立金」「基金積立金」を積み立てに数え、
 *   一般会計からその会計への繰出金は数えない（特別会計の積立金と同じお金なので、両方数えると重なる）
 * - 名前が基金と違う積み立て（公債管理特別会計の「県債元金償還金積立金」→ 減債基金）は rules.aliases で結ぶ
 */
import type { FundItem, LocalAudit, LocalBudgetFile, LocalFiscalFile, LocalFunds, Yen } from '@/types/local-gov';

export interface FundFlowRef {
  /** 目の行の ID */
  row: string;
  /** 予算の目・事項の名前 */
  label: string;
  amount: Yen;
  /** どの予算か（「当初」「9月補正（第3号）」など。補正後の出入りを回ごとに示す） */
  basis: string;
  /** 会計の ID と名前 */
  account: string;
  accountName: string;
}

export interface FundFlows {
  /** 基金の名前（「福岡県」を除く）→ 積み立て・取り崩し */
  byFund: Map<string, { deposit: FundFlowRef[]; withdraw: FundFlowRef[] }>;
  /** 額の読めない（null）積み立て・取り崩しがある基金 → その目・事項の名前（表の額は読めた分だけ。試算は出さない） */
  unknown: Map<string, string[]>;
}

/** 自治体ごとの基金の拾い方（名前の規則で結べないもの） */
export interface FundRules {
  /** 会計そのものが基金の特別会計: 会計 ID → 基金の名前 */
  fundAccounts: Record<string, string>;
  /** 名前が基金と違う目・事項 → 基金（会計を限る）。kind: 積み立てか取り崩しか */
  aliases: { account: string; name: string; fund: string; kind: 'deposit' | 'withdraw' }[];
  /** 名前の規則には当たるが、基金の出入りではない目（会計と名前） */
  ignore?: { account: string; name: string }[];
  /** 予算のどこが積み立て・取り崩しか確かめられていない基金 → 理由（次の年度末の試算を出さない） */
  noEstimate?: Record<string, string>;
  /** 基金の表の説明に足す、この自治体の拾い方の断り（名前の規則で結べないものの説明） */
  flowNote?: string;
  /** 予算を通らない積み立て（決算剰余金の編入など）の断り */
  outsideBudgetNote?: string;
}

const NO_RULES: FundRules = { fundAccounts: {}, aliases: [] };

/**
 * 福岡県の規則（R8 の当初・補正、R6 の決算で確かめた名前。2026-11-29）
 * - 財政調整基金特別会計・災害救助基金特別会計: 会計の歳出「積立金」「基金積立金」が基金への積み立て
 * - 公債管理特別会計: 事項「県債元金償還金積立金」「県債利子償還金積立金」が減債基金への積み立て（満期一括償還の分と運用益）
 * - 国民健康保険特別会計: 「財政安定化基金繰入金」「財政安定化基金積立金」は国民健康保険財政安定化基金
 * - 一般会計の「市町村振興基金特別会計繰入金」は数えない: 特別会計の諸収入（貸付金の利息など）を一般会計へ移すもので、
 *   基金の額は動かない（R6 決算で特別会計の一般会計繰出金 2,989万円、基金積立状況の R6・R7 の取崩額は 0）
 * - 公共用地先行取得事業特別会計の歳出「積立金」は土地開発基金への積み立て（R6 決算概要説明書の説明「土地開発基金積立金」）
 * - 県営住宅敷金積立基金: 住宅管理特別会計の「県営住宅敷金管理費」と基金の出入りの関係を確かめていないので試算しない
 */
export const FUND_RULES: Record<string, FundRules> = {
  'fukuoka-pref': {
    fundAccounts: { 'special:zaisei-chosei-kikin': '財政調整基金', 'special:saigai-kyujo-kikin': '災害救助基金' },
    aliases: [
      { account: 'special:kosai-kanri', name: '県債元金償還金積立金', fund: '減債基金', kind: 'deposit' },
      { account: 'special:kosai-kanri', name: '県債利子償還金積立金', fund: '減債基金', kind: 'deposit' },
      { account: 'special:kokumin-kenko-hoken', name: '財政安定化基金積立金', fund: '国民健康保険財政安定化基金', kind: 'deposit' },
      { account: 'special:kokumin-kenko-hoken', name: '財政安定化基金繰入金', fund: '国民健康保険財政安定化基金', kind: 'withdraw' },
      { account: 'special:kokyo-yochi-senko-shutoku', name: '積立金', fund: '土地開発基金', kind: 'deposit' },
    ],
    ignore: [{ account: 'general', name: '市町村振興基金特別会計繰入金' }],
    noEstimate: {
      県営住宅敷金積立基金: '敷金の出入り（住宅管理特別会計の県営住宅敷金管理費）と基金の積み立て・取り崩しの関係を確かめていない',
    },
    flowNote: '公債管理特別会計の県債償還金の積立金は減債基金に数えます',
    // R6: 財政調整基金の積立額 299.9億円（基金積立状況）のうち 59.2億円が R5 決算の剰余金の編入（決算概要説明書の「財政調整基金繰入額」）
    outsideBudgetNote:
      '財政調整基金への決算剰余金の積み立て（前年度の実質収支の2分の1以上。地方自治法第233条の2）は予算を通らないので、表の積み立てに出ません' +
      '（R6 の積み立て約 300億円のうち約 59億円がこの分でした）',
  },
  'fukuoka-city': {
    fundAccounts: {},
    aliases: [
      { account: 'general', name: '庁舎建設等資金積立金繰入金', fund: '庁舎建設等資金積立金', kind: 'withdraw' },
      { account: 'general', name: '庁舎建設等資金積立金', fund: '庁舎建設等資金積立金', kind: 'deposit' },
      { account: 'general', name: '環境市民ファンド繰入金', fund: '環境市民ファンド', kind: 'withdraw' },
      { account: 'general', name: '事業系ごみ資源化推進ファンド繰入金', fund: '事業系ごみ資源化推進ファンド', kind: 'withdraw' },
      { account: 'general', name: '土地開発基金費', fund: '土地開発基金', kind: 'deposit' },
      { account: 'general', name: 'スポーツ振興基金繰入金', fund: '福岡市スポーツ振興基金', kind: 'withdraw' },
      { account: 'general', name: '退職手当基金繰入金', fund: '福岡市職員退職手当基金', kind: 'withdraw' },
      { account: 'general', name: '港湾整備事業基金繰入金', fund: '港湾整備事業基金（一般会計）', kind: 'withdraw' },
      { account: 'general', name: '港湾整備事業基金積立金', fund: '港湾整備事業基金（一般会計）', kind: 'deposit' },
      { account: 'special:kowan-seibi', name: '港湾整備事業基金積立金', fund: '港湾整備事業基金（特別会計）', kind: 'deposit' },
      { account: 'general', name: '貝塚駅周辺土地区画整理事業等基金繰入金', fund: '貝塚駅周辺土地区画整理事業等基金（一般会計）', kind: 'withdraw' },
      { account: 'special:kaizuka-kukaku-seiri', name: '貝塚駅周辺土地区画整理事業等基金繰入金', fund: '貝塚駅周辺土地区画整理事業等基金（特別会計）', kind: 'withdraw' },
      { account: 'special:kaizuka-kukaku-seiri', name: '貝塚駅周辺土地区画整理事業基金積立金', fund: '貝塚駅周辺土地区画整理事業等基金（特別会計）', kind: 'deposit' },
    ],
    flowNote:
      '「庁舎建設等資金積立金」「環境市民ファンド」「事業系ごみ資源化推進ファンド」「土地開発基金費」など、名前に「基金」を含まない積立・繰入も対応する基金に結んでいます',
    outsideBudgetNote:
      '財政調整基金への決算剰余金の積み立て（前年度の実質収支の2分の1以上。地方自治法第233条の2）は予算を通らないので、表の積み立てに出ません',
  },
};

export function fundRulesFor(gov: string): FundRules {
  return FUND_RULES[gov] ?? NO_RULES;
}

const WITHDRAW_RE = /^(.+基金)(?:特別会計)?繰入金$/;
const DEPOSIT_ITEM_RE = /^(.+基金)積立金$/;
const DEPOSIT_MOKU_RE = /^(.+基金)特別会計繰出金$/;
/** 会計そのものが基金の特別会計の、積み立ての目・事項の名前 */
const ACCOUNT_DEPOSIT = new Set(['積立金', '基金積立金']);

/** 予算のファイルの名前（当初は「当初」、補正は回の名前） */
export function budgetBasisLabel(file: LocalBudgetFile): string {
  return file.basis === 'supplementary' ? file.supplementary?.round ?? '補正' : '当初';
}

/**
 * 予算のファイルから、基金ごとの積み立て・取り崩しを集める。金額が読めない（null）ものは額に入れず、unknown に記録する。
 * 補正のファイル（差分）にも使える（額は補正額。減額は負）
 */
export function fundFlows(file: LocalBudgetFile, rules: FundRules = NO_RULES): FundFlows {
  const byFund: FundFlows['byFund'] = new Map();
  const basis = budgetBasisLabel(file);
  const accountNames = new Map((file.accounts ?? []).map(a => [a.id, a.name]));
  const at = (name: string) => {
    let e = byFund.get(name);
    if (!e) byFund.set(name, (e = { deposit: [], withdraw: [] }));
    return e;
  };
  // 会計としての基金（rules.fundAccounts）の基金の名前。一般会計からの繰出金は数えない
  const accountFunds = new Set(Object.values(rules.fundAccounts));
  const alias = (account: string, name: string, kind: 'deposit' | 'withdraw') =>
    rules.aliases.find(a => a.account === account && a.name === name && a.kind === kind)?.fund ?? null;
  /** 歳出の目・事項の名前 → 積み立てる基金（数えないものは null） */
  const depositFund = (account: string, name: string): string | null => {
    const a = alias(account, name, 'deposit');
    if (a) return a;
    if (rules.fundAccounts[account] && ACCOUNT_DEPOSIT.has(name)) return rules.fundAccounts[account];
    const m = DEPOSIT_ITEM_RE.exec(name);
    if (m) return m[1];
    if (account === 'general') {
      const t = DEPOSIT_MOKU_RE.exec(name);
      // 特別会計の積立金で数える基金への繰出金は数えない（同じお金。重ねない）。ほかの基金への繰出金は積み立て
      if (t) return accountFunds.has(t[1]) ? '' : t[1];
    }
    return null;
  };
  const ignored = (account: string, name: string) => (rules.ignore ?? []).some(x => x.account === account && x.name === name);
  const unknown: FundFlows['unknown'] = new Map();
  const markUnknown = (fund: string, name: string) => unknown.set(fund, [...(unknown.get(fund) ?? []), name]);
  for (const r of file.rows) {
    if (!r.moku) continue;
    if (ignored(r.account, r.moku.name)) continue;
    // 0 円の目・事項は入れない（表の額は「—」なのに、内訳に「0円」と仮の目の番号が並ぶ。負の額＝補正の減額は入れる）
    const push = (fund: string, kind: 'deposit' | 'withdraw', label: string, amount: Yen) => {
      if (amount !== 0) at(fund)[kind].push({ row: r.id, label, amount, basis, account: r.account, accountName: accountNames.get(r.account) ?? r.account });
    };
    if (r.side === 'revenue') {
      const a = alias(r.account, r.moku.name, 'withdraw');
      const m = a ? null : WITHDRAW_RE.exec(r.moku.name);
      const fund = a ?? m?.[1];
      if (fund && r.amount.v != null) push(fund, 'withdraw', r.moku.name, r.amount.v);
      // 額の読めない取り崩しは 0 円として数えず、その基金の試算を出さない印を付ける
      else if (fund) markUnknown(fund, r.moku.name);
      continue;
    }
    // 目そのものが積み立ての目なら目の額で数える（額が読めた目だけ。事項はその内訳なので重ねない）。
    // 数えないと決めた繰出金（''）も、事項を重ねて数えないよう、ここで止める
    // 目の額が読めないとき（null）は、事項へ進んで読めた事項の額を数える
    const mf = depositFund(r.account, r.moku.name);
    if (mf === '') continue;
    if (mf !== null && r.amount.v != null) {
      push(mf, 'deposit', r.moku.name, r.amount.v);
      continue;
    }
    // 事項: 数えた事項の内訳（parent が数えた事項）は重ねない。親が基金の名前でない事項（「基金積立金」）なら内訳を数える
    const items = r.items ?? [];
    const match = (i: number) => depositFund(r.account, items[i].name);
    // 祖先（親・親の親…）に基金の積立金として数える事項があれば、その下（内訳）なので重ねない。並び順によらず親をたどる。
    // 数えないと決めた繰出金（''）の下も重ねない（特別会計の積立金と同じお金の内訳）
    const underCounted = (i: number) => {
      // 親子が輪になっている（データの誤り）ときは、自分に戻ったところで止める
      const seen = new Set<number>([i]);
      for (let p = items[i].parent; p !== undefined && !seen.has(p); p = items[p]?.parent) {
        seen.add(p);
        // 数えない繰出金（''）の下は、親の額が読めなくても重ねない（目の段で額によらず止めるのと同じ）。
        // 基金の名前の親は、額が読めて親で数えたときだけ下を重ねない
        const pm = items[p] ? match(p) : null;
        if (pm === '' || (pm !== null && items[p].amount.v != null)) return true;
      }
      return false;
    };
    let countedForMoku = false;
    const counted: { i: number; fund: string }[] = [];
    const pending: { i: number; fund: string }[] = [];
    items.forEach((it, i) => {
      if (underCounted(i)) return;
      const m = match(i);
      if (m && it.amount.v != null) {
        push(m, 'deposit', it.name, it.amount.v);
        counted.push({ i, fund: m });
        if (m === mf) countedForMoku = true;
      } else if (m) pending.push({ i, fund: m });
    });
    // 額の読めない事項は、その下（子・孫）で同じ基金の額を拾えたなら読めないとしない（内訳で額が決まった）
    const isAncestor = (a: number, j: number) => {
      const seen = new Set<number>([j]);
      for (let p = items[j].parent; p !== undefined && !seen.has(p); p = items[p]?.parent) {
        if (p === a) return true;
        seen.add(p);
      }
      return false;
    };
    for (const u of pending) {
      if (!counted.some(c => c.fund === u.fund && isAncestor(u.i, c.i))) markUnknown(u.fund, items[u.i].name);
    }
    // 目の額が読めず、事項からもその基金の額を拾えなかった
    if (mf && r.amount.v == null && !countedForMoku) markUnknown(mf, r.moku.name);
  }
  return { byFund, unknown };
}

/** 予算のファイルごとの積み立て・取り崩しを1つにまとめる（当初 + 回ごとの補正 = 補正後） */
export function mergeFlows(list: FundFlows[]): FundFlows {
  const byFund: FundFlows['byFund'] = new Map();
  const unknown: FundFlows['unknown'] = new Map();
  for (const fl of list) {
    for (const [name, e] of fl.byFund) {
      const cur = byFund.get(name) ?? { deposit: [], withdraw: [] };
      byFund.set(name, { deposit: [...cur.deposit, ...e.deposit], withdraw: [...cur.withdraw, ...e.withdraw] });
    }
    for (const [name, labels] of fl.unknown) unknown.set(name, [...(unknown.get(name) ?? []), ...labels]);
  }
  return { byFund, unknown };
}

/** 各基金の詳細グラフの、最新の年度末（基金積立状況）と次の年度末の試算の棒 */
export interface FundEstimate {
  /** 最新の年度末の実績（基金積立状況。出納閉鎖日）。出さないときは null */
  latest: { year: number; end: Yen } | null;
  /** 次の年度末の試算 = latest + 予算の積み立て − 取り崩し。出せないときは null */
  estimate: { year: number; end: Yen; deposit: Yen; withdraw: Yen } | null;
  /** 棒を出さない・試算できない理由（両方出せるときは null） */
  reason: string | null;
}

/**
 * 基金ごとの最新の年度末と次の年度末の試算（設計 2章）。budgetYear は積み立て・取り崩しを数えた予算の年度。
 * 試算できない: 基金積立状況にない・数え方が違う（differs）・予算の出入りを確かめていない（rules.noEstimate）・
 * 額の読めない出入りがある（row.unknown）・予算の年度が次の年度でない・試算が 0 円未満（拾えていない出入りがある）
 */
export function fundEstimate(
  row: Pick<FundRow, 'name' | 'deposit' | 'withdraw' | 'unknown'>,
  balances: LocalFiscalFile['fund_balances'] | undefined,
  budgetYear: number | null,
  rules: FundRules = NO_RULES,
): FundEstimate {
  const none = (reason: string): FundEstimate => ({ latest: null, estimate: null, reason });
  if (!balances) return none('基金積立状況を取り込んでいない');
  const b = balances.items.find(i => i.name === row.name);
  // 調書にない基金（調書の後に設けた基金）は書き出しで結んでいないので、ここにも来る
  if (!b) return none('基金積立状況の基金に結んでいない（載っていない、または調書の後に設けた基金）');
  if (b.differs) return none(b.differs);
  const latest = { year: balances.year, end: b.end };
  const unknown = rules.noEstimate?.[row.name];
  if (unknown) return { latest, estimate: null, reason: unknown };
  // 額の読めない出入りがあれば、読めた分だけで試算しない（0 円として数えると試算が外れる）
  if (row.unknown && row.unknown.length > 0) {
    return { latest, estimate: null, reason: `予算の額が読めない積み立て・取り崩しがある（${row.unknown.join('・')}）` };
  }
  if (budgetYear === null) return { latest, estimate: null, reason: '予算を読み込めていない' };
  if (budgetYear !== balances.year + 1) {
    // 予算は読めたが、基金積立状況の次の年度の予算でない（新しい年度の予算を足し、基金積立状況がまだ出ていないときなど）
    const era = (y: number) => (y >= 2019 ? `令和${y === 2019 ? '元' : y - 2018}年度` : `平成${y - 1988}年度`);
    return { latest, estimate: null, reason: `予算（${era(budgetYear)}）が基金積立状況（${era(balances.year)}末）の次の年度でない` };
  }
  const end = b.end + row.deposit - row.withdraw;
  if (end < 0) return { latest, estimate: null, reason: '試算が 0 円未満になる（予算から拾えていない出入りがある）' };
  return { latest, estimate: { year: budgetYear, end, deposit: row.deposit, withdraw: row.withdraw }, reason: null };
}

export interface FundRow {
  name: string;
  /** 決算の基金（なければ予算にだけある、決算の年度より後に設けた基金） */
  fund: FundItem | null;
  deposit: Yen;
  withdraw: Yen;
  refs: FundFlowRef[];
  /** 額の読めない積み立て・取り崩しの目・事項の名前（あれば deposit・withdraw は読めた分だけ。試算は出さない） */
  unknown?: string[];
}

/** 決算の基金と予算の積み立て・取り崩しを並べる。決算の年度末現在高の多い順、予算にだけある基金は最後 */
export function fundRows(funds: LocalFunds, flows: FundFlows | null): FundRow[] {
  const sum = (xs: FundFlowRef[]) => xs.reduce((s, x) => s + x.amount, 0);
  const unknownOf = (name: string) => {
    const u = flows?.unknown.get(name);
    return u && u.length > 0 ? { unknown: u } : {};
  };
  const rows: FundRow[] = funds.items.map(f => {
    const fl = flows?.byFund.get(f.name);
    return { name: f.name, fund: f, deposit: fl ? sum(fl.deposit) : 0, withdraw: fl ? sum(fl.withdraw) : 0,
      refs: fl ? [...fl.deposit, ...fl.withdraw] : [], ...unknownOf(f.name) };
  });
  rows.sort((a, b) => (b.fund?.end ?? 0) - (a.fund?.end ?? 0));
  const known = new Set(funds.items.map(f => f.name));
  // 予算にだけある基金: 額の読めた出入りがある基金と、額の読めない出入りだけがある基金の両方（読めない予定があることを表で示す）
  const budgetOnly = new Set([...(flows?.byFund.keys() ?? []), ...(flows?.unknown.keys() ?? [])]);
  for (const name of budgetOnly) {
    if (known.has(name)) continue;
    const fl = flows?.byFund.get(name) ?? { deposit: [], withdraw: [] };
    rows.push({ name, fund: null, deposit: sum(fl.deposit), withdraw: sum(fl.withdraw), refs: [...fl.deposit, ...fl.withdraw], ...unknownOf(name) });
  }
  return rows;
}

export interface FundProfile {
  purpose: string;
  owner: string;
}

/**
 * 基金の名前 → 設置目的・所管。
 * 基金積立状況（balances）にある自治体はそちらを優先し、調書自体（items）に目的・所管がある自治体はその値をフォールバックとして使う
 */
export function fundProfiles(
  balances: LocalFiscalFile['fund_balances'] | undefined,
  items?: readonly FundItem[],
): Map<string, FundProfile> {
  const out = new Map<string, FundProfile>();
  for (const it of items ?? []) {
    if (it.purpose && it.owner) out.set(it.name, { purpose: it.purpose, owner: it.owner });
  }
  for (const i of balances?.items ?? []) {
    if (i.purpose && i.owner) out.set(i.name, { purpose: i.purpose, owner: i.owner });
  }
  for (const n of balances?.new_funds ?? []) out.set(n.name, { purpose: n.purpose, owner: n.owner });
  return out;
}

/**
 * 詳細グラフの最新の年度末の枠の中に、検査・監査の内数（breakdown）を描けるか。描けるなら breakdown、描けないなら null。
 * 枠は調書の最後の年度の次の年度のときだけ描く（FundHistoryChart）。内数は枠と同じ年度で、枠の額を超えないときだけ。
 * 表の行を開いたときの注記も同じ条件で出す（図に無い内数を文で説明しないように）
 */
export function visibleBreakdown(
  breakdown: LocalAudit['breakdown'] | undefined,
  estimate: Pick<FundEstimate, 'latest'> | undefined,
  lastStatementYear: number | null,
): NonNullable<LocalAudit['breakdown']> | null {
  const latest = estimate?.latest;
  if (!breakdown || !latest || lastStatementYear === null || latest.year !== lastStatementYear + 1) return null;
  return breakdown.year === latest.year && breakdown.checked <= latest.end ? breakdown : null;
}

/** 基金の名前 → その基金に関わる外部の検査・監査（指摘を先に） */
export function auditsByFund(audits: LocalAudit[] | undefined): Map<string, LocalAudit[]> {
  const out = new Map<string, LocalAudit[]>();
  for (const a of audits ?? []) {
    for (const name of a.funds) out.set(name, [...(out.get(name) ?? []), a]);
  }
  for (const xs of out.values()) xs.sort((a, b) => Number(b.finding) - Number(a.finding));
  return out;
}

/**
 * グラフの目盛りの間隔（円）。最大値を 4 本前後で区切れる 1・2・5 × 10^k にする
 * （基金ごとの推移のグラフ。基金の額は数百万円〜7,000億円と幅が広いので、決まった間隔にできない）
 */
export function niceStep(max: number): number {
  if (!(max > 0)) return 1;
  const raw = max / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  // 4 本の幅を 1・2・5 に寄せる（切り上げだけだと 2.5 → 5 で 2 本になるので、近い方へ寄せる）。
  // 1円より細かい目盛りにはしない（円の表示で同じ額が並んでしまう）
  return Math.max(1, (m <= 1.5 ? 1 : m <= 3 ? 2 : m <= 7 ? 5 : 10) * p);
}
