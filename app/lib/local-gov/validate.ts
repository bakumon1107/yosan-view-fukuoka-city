/**
 * 地方版の正規化データ（LocalBudgetFile）の検証。純粋関数（HTTP・React なし）。
 * 設計: docs/local-gov/tasks/20261106_0841_共通JSON形式の設計.md 6章
 *
 * 自治体のパイプラインが書き出したファイルを、共通の規則で確かめる。
 * どの自治体でも成り立つべき規則（型・ID・参照・行の中の合計）だけを置く。
 * 自治体固有の照合（予算書・計上額調との一致など）はパイプライン側（scripts/local-gov/<自治体>/）で行う。
 */
import {
  GENERAL_FUND_BASES,
  LOCAL_GOV_SCHEMA_VERSION,
  NAME_SOURCES,
  SETSU_NO_SOURCES,
  VALUE_SOURCES,
  type LocalBudgetFile,
  type LocalFiscalFile,
  type LocalFunds,
  type LocalFundsFile,
  type LocalGovIndex,
  type MokuRow,
  type NameWithSource,
  type Value,
} from '@/types/local-gov';

export interface ValidationResult {
  errors: string[];
  /** 推定（src: inferred）の値の数。1つでもあれば index の status は partial でなければならない */
  inferredCount: number;
}

const BASES = ['initial', 'supplementary', 'settlement'];
const SIDES = ['revenue', 'expense'];

function vOf(x: Value | undefined): number | null {
  return x === undefined ? null : x.v;
}

function sumKnown(values: (Value | undefined)[]): number | null {
  let s = 0;
  for (const x of values) {
    const v = vOf(x);
    if (v === null) return null;
    s += v;
  }
  return s;
}

export function expectedRowId(
  row: Pick<MokuRow, 'account' | 'side' | 'kan' | 'kou' | 'moku' | 'enterprise_section'>,
  granularity: LocalBudgetFile['granularity'] = 'moku'
): string {
  if (granularity === 'kan') {
    return `${row.account}/${row.side}/${row.kan.no}`;
  }
  // 公営企業会計は款の番号が条（第3条 収益的・第4条 資本的）ごとに振り直されるので、条を ID に入れる
  if (row.enterprise_section) {
    const art = row.enterprise_section === '収益的' ? 3 : 4;
    return `${row.account}/${row.side}/${art}-${row.kan.no}-${row.kou?.no}-${row.moku?.no}`;
  }
  return `${row.account}/${row.side}/${row.kan.no}-${row.kou?.no}-${row.moku?.no}`;
}

export function validateBudgetFile(file: LocalBudgetFile): ValidationResult {
  const errors: string[] = [];
  let inferredCount = 0;
  const err = (msg: string) => errors.push(msg);

  if (file.schema_version !== LOCAL_GOV_SCHEMA_VERSION) {
    err(`schema_version が ${LOCAL_GOV_SCHEMA_VERSION} でない（${String(file.schema_version)}）`);
    return { errors, inferredCount };
  }
  if (!Number.isInteger(file.year)) err(`year が整数でない（${file.year}）`);
  if (!BASES.includes(file.basis)) err(`basis が不正（${file.basis}）`);
  const granularity = file.granularity ?? 'moku';
  if (granularity !== 'moku' && granularity !== 'kan') err(`granularity が不正（${String(file.granularity)}）`);
  const isKanOnly = granularity === 'kan';
  if (file.basis === 'supplementary' && !file.supplementary) err('補正のファイルに supplementary（回・種別）がない');

  const accountIds = new Set<string>();
  for (const a of file.accounts) {
    if (accountIds.has(a.id)) err(`会計の ID が重複: ${a.id}`);
    accountIds.add(a.id);
  }

  const checkValue = (where: string, x: Value | undefined, required: boolean) => {
    if (x === undefined) {
      if (required) err(`${where}: 値がない`);
      return;
    }
    if (!VALUE_SOURCES.includes(x.src)) err(`${where}: 出典が不正（${String(x.src)}）`);
    if (x.src === 'inferred') inferredCount += 1;
    if (x.agree !== undefined && (!Number.isInteger(x.agree) || x.agree < 0)) {
      err(`${where}: 読み取りの一致の数が不正（${x.agree}）`);
    }
    if (x.v === null) {
      if (required) err(`${where}: 金額が不明（null）`);
      return;
    }
    if (!Number.isSafeInteger(x.v)) err(`${where}: 金額が整数でない（${x.v}）`);
  };

  // 名前の出典: 値が決まった中にあること。search（全文検索）なら見つかった資料（name_evidence）があること
  const checkName = (where: string, x: NameWithSource, required: boolean) => {
    if (required && !x.name) err(`${where}: 名前がない`);
    const ns = x.name_src;
    if (ns !== undefined && !NAME_SOURCES.includes(ns)) err(`${where}: 名前の出典が不正（${String(ns)}）`);
    if (ns === 'search' && !(x.name_evidence && x.name_evidence.length > 0 && x.name_evidence.every(s => !!s))) {
      err(`${where}: 全文検索で確かめた名前に、見つかった資料（name_evidence）がない`);
    }
  };

  const rowIds = new Set<string>();
  for (const row of file.rows) {
    const where = row.id;
    if (rowIds.has(row.id)) err(`目の ID が重複: ${row.id}`);
    rowIds.add(row.id);
    if (isKanOnly) {
      if (row.previous_only) err(`${where}: 款単位（granularity: 'kan'）の行に previous_only は付けない（previous_only_kan を使う）`);
      if (row.kou !== undefined || row.moku !== undefined) err(`${where}: 款単位の行に項・目がある`);
      if (row.items !== undefined || row.setsu !== undefined) err(`${where}: 款単位の行に事項・節がある`);
      if (row.id !== expectedRowId(row, 'kan')) err(`${where}: ID が款の番号と合わない（期待 ${expectedRowId(row, 'kan')}）`);
    } else if (row.previous_only) {
      // 前年度にだけあった目は番号がない（ID は …-<款>-<項>-p<n>）
      const prefix = `${row.account}/${row.side}/${row.kan.no}-${row.kou?.no}-p`;
      if (row.moku?.no !== null || !row.id.startsWith(prefix) || !/^\d+$/.test(row.id.slice(prefix.length)))
        err(`${where}: 前年度のみの目の ID・番号が合わない（期待 ${prefix}<n>・番号 null）`);
      if (row.amount.v !== 0) err(`${where}: 前年度のみの目の本年度が 0 でない`);
    } else if (row.id !== expectedRowId(row, 'moku')) err(`${where}: ID が款・項・目の番号と合わない（期待 ${expectedRowId(row, 'moku')}）`);
    if (!accountIds.has(row.account)) err(`${where}: 会計 ${row.account} が accounts にない`);
    if (!SIDES.includes(row.side)) err(`${where}: side が不正（${row.side}）`);
    checkName(`${where} kan`, row.kan, true);
    if (!isKanOnly) {
      if (!row.kou) err(`${where}: 項（kou）がない`);
      else checkName(`${where} kou`, row.kou, true);
      if (!row.moku) err(`${where}: 目（moku）がない`);
      else checkName(`${where} moku`, row.moku, true);
    }
    if (row.pages.length === 0) err(`${where}: 出典のページがない`);

    checkValue(`${where} amount`, row.amount, true);
    for (const k of ['previous', 'before', 'after', 'budget_current', 'carried_over', 'unused'] as const) {
      checkValue(`${where} ${k}`, row[k], false);
    }
    const amount = vOf(row.amount);

    if (row.funding) {
      const f = row.funding;
      for (const k of ['national', 'bond', 'other', 'general'] as const) checkValue(`${where} funding.${k}`, f[k], true);
      const s = sumKnown([f.national, f.bond, f.other, f.general]);
      if (s !== null && amount !== null && s !== amount) err(`${where}: 財源内訳の合計 ${s} ≠ 金額 ${amount}`);
    }
    if (row.items && row.items.length > 0) {
      row.items.forEach((it, i) => {
        checkValue(`${where} items[${i}]`, it.amount, true);
        checkName(`${where} items[${i}]`, it, false);
        // 入れ子は1段まで、親は子より前（画面の詳細パネルは「親の事項 → 内訳」の1段で表示する）
        // 整数かを先に確かめる（小数の parent で配列を引くと undefined になり、検証そのものが例外で止まる）
        if (it.parent !== undefined && (!Number.isInteger(it.parent) || it.parent < 0 || it.parent >= i
            || row.items![it.parent].parent !== undefined)) {
          err(`${where} items[${i}]: parent が不正（${it.parent}。前にある親の事項（入れ子は1段まで）を指すこと）`);
        }
      });
      const s = sumKnown(row.items.filter(it => it.parent === undefined).map(it => it.amount));
      if (s !== null && amount !== null && s !== amount) err(`${where}: 説明欄の事項の合計 ${s} ≠ 金額 ${amount}`);
    }
    if (row.setsu && row.setsu.length > 0) {
      row.setsu.forEach((st, i) => {
        checkValue(`${where} setsu[${i}]`, st.amount, true);
        checkName(`${where} setsu[${i}]`, st, false);
        if (st.no_src !== undefined && !SETSU_NO_SOURCES.includes(st.no_src)) {
          err(`${where} setsu[${i}]: 節番号の出典が不正（${String(st.no_src)}）`);
        }
        if (st.no === null && st.no_src !== undefined) err(`${where} setsu[${i}]: 番号がないのに番号の出典がある`);
        st.sub?.forEach((sb, j) => checkName(`${where} setsu[${i}].sub[${j}]`, sb, false));
        // 細節があるなら、その合計は節の額と一致する（細節の欠け・別の節への付け違いを見つける。R8 で実例）
        if (st.sub && st.sub.length > 0) {
          const ss = sumKnown(st.sub.map(sb => sb.amount));
          const sv = vOf(st.amount);
          if (ss !== null && sv !== null && ss !== sv) err(`${where} setsu[${i}]: 細節の合計 ${ss} ≠ 節の額 ${sv}`);
        }
      });
      const s = sumKnown(row.setsu.map(st => st.amount));
      if (s !== null && amount !== null && s !== amount) err(`${where}: 節の合計 ${s} ≠ 金額 ${amount}`);
    }
    if (file.basis === 'supplementary') {
      const b = vOf(row.before);
      const a = vOf(row.after);
      if (b === null || a === null) err(`${where}: 補正前の額・計がない`);
      else if (amount !== null && b + amount !== a) err(`${where}: 補正前 ${b} + 補正額 ${amount} ≠ 計 ${a}`);
    }
    // 予算現額 = 支出済額 + 翌年度繰越額 + 不用額 は歳出だけ（歳入は収入済額と予算現額の差が増減額で、繰越・不用額がない）
    if (file.basis === 'settlement' && row.side === 'expense') {
      const s = sumKnown([row.amount, row.carried_over, row.unused]);
      const bc = vOf(row.budget_current);
      if (s !== null && bc !== null && s !== bc) err(`${where}: 支出済 + 繰越 + 不用 ${s} ≠ 予算現額 ${bc}`);
    }
    // 予算現額の内訳（決算の歳出の目）: 当初 + 補正 + 前年度からの繰越 + 予備費と流用（+ 弾力条項）= 予算現額
    if (row.budget_parts) {
      const p = row.budget_parts;
      if (file.basis !== 'settlement' || row.side !== 'expense') err(`${where}: 予算現額の内訳は決算の歳出の目だけ`);
      for (const k of ['initial', 'supplementary', 'carried_in', 'reserve_and_transfer'] as const) checkValue(`${where} budget_parts.${k}`, p[k], true);
      // 弾力条項は特別会計で額があるときだけ書く（省略は可）。書いたなら額は必須（null だと和の確かめが黙って飛ぶ）
      if (p.elastic !== undefined) checkValue(`${where} budget_parts.elastic`, p.elastic, true);
      const s = sumKnown([p.initial, p.supplementary, p.carried_in, p.reserve_and_transfer, ...(p.elastic ? [p.elastic] : [])]);
      const bc = vOf(row.budget_current);
      if (s !== null && bc !== null && s !== bc) err(`${where}: 予算現額の内訳の合計 ${s} ≠ 予算現額 ${bc}`);
    }
    if (row.by_department && row.by_department.length > 0) {
      row.by_department.forEach((d, i) => {
        if (!d.name) err(`${where} by_department[${i}]: 部局の名前がない`);
        for (const k of ['amount', 'budget_current', 'carried_over', 'unused'] as const) {
          checkValue(`${where} by_department[${i}].${k}`, d[k], true);
        }
      });
      for (const k of ['amount', 'budget_current', 'carried_over', 'unused'] as const) {
        const s = sumKnown(row.by_department.map(d => d[k]));
        const want = vOf(row[k]);
        if (s !== null && want !== null && s !== want) err(`${where}: 部局の内訳の ${k} の合計 ${s} ≠ 目の値 ${want}`);
      }
    }
    if (row.transfer?.to_account && !accountIds.has(row.transfer.to_account)) {
      err(`${where}: 繰出し先の会計 ${row.transfer.to_account} が accounts にない`);
    }
  }

  (file.revenue_by_kan ?? []).forEach((r, i) => {
    const where = `revenue_by_kan[${i}] ${r.account} ${r.kan?.no}款`;
    if (!accountIds.has(r.account)) err(`${where}: 会計 ${r.account} が accounts にない`);
    checkName(`${where} kan`, r.kan, true);
    for (const k of ['amount', 'budget_current', 'assessed', 'deficit_loss', 'uncollected'] as const) checkValue(`${where} ${k}`, r[k], true);
    checkValue(`${where} overpaid`, r.overpaid, false);
    // 調定額 = 収入済額 − 過誤納金 + 不納欠損額 + 収入未済額
    const a = vOf(r.amount), d = vOf(r.deficit_loss), u = vOf(r.uncollected), s = vOf(r.assessed);
    const o = r.overpaid ? vOf(r.overpaid) : 0;
    if (a !== null && d !== null && u !== null && s !== null && o !== null && a - o + d + u !== s) {
      err(`${where}: 収入済 − 過誤納 + 不納欠損 + 収入未済 ${a - o + d + u} ≠ 調定額 ${s}`);
    }
  });
  if (file.revenue_by_kan && file.basis !== 'settlement') err('revenue_by_kan は決算のファイルだけ');

  // 前年度にだけあった款: 当初予算だけ。本年度の行に同じ会計・歳入歳出・款の名前があれば前年度にだけの款ではない
  // 公営企業会計は前年度の額を持たない（画面も数えない）。同じ会計・歳入歳出・款が2つあると前年度を二重に足す
  const enterpriseIds = new Set(file.accounts.filter(a => a.kind === 'enterprise').map(a => a.id));
  const onlyKeys = new Set<string>();
  (file.previous_only_kan ?? []).forEach((k, i) => {
    const where = `previous_only_kan[${i}] ${k.account} ${k.kan?.name}`;
    if (!accountIds.has(k.account)) err(`${where}: 会計 ${k.account} が accounts にない`);
    if (enterpriseIds.has(k.account)) err(`${where}: 公営企業会計には付けない（前年度の額を持たない）`);
    const key = `${k.account}/${k.side}/${k.kan?.name}`;
    if (onlyKeys.has(key)) err(`${where}: 同じ款が2つある`);
    onlyKeys.add(key);
    if (!SIDES.includes(k.side)) err(`${where}: side が不正（${k.side}）`);
    if (!k.kan?.name) err(`${where}: 款の名前がない`);
    checkValue(`${where} previous`, k.previous, true);
    if (!Array.isArray(k.pages) || k.pages.length === 0) err(`${where}: 出典のページがない`);
    if (file.rows.some(r => r.account === k.account && r.side === k.side && r.kan.name === k.kan?.name)) {
      err(`${where}: 本年度の行に同じ款がある`);
    }
  });
  if (file.previous_only_kan && file.basis !== 'initial') err('previous_only_kan は当初予算のファイルだけ');

  // 決算の歳出節別一覧（款単位の決算で節別合計だけ取れる場合。scope ごとの合計 = 当該会計の支出済額）
  if (file.settlement_by_setsu !== undefined) {
    if (file.basis !== 'settlement') err('settlement_by_setsu は決算のファイルだけ');
    if (!Array.isArray(file.settlement_by_setsu)) {
      err('settlement_by_setsu が一覧でない');
    } else {
      const seenSetsu = new Set<string>();
      const byScope = new Map<'general' | 'special', number>();
      file.settlement_by_setsu.forEach((s, i) => {
        const where = `settlement_by_setsu[${i}]`;
        if (s.scope !== 'general' && s.scope !== 'special') {
          err(`${where}: scope が general・special 以外（${String(s.scope)}）`);
          return;
        }
        if (!Number.isInteger(s.no) || s.no < 1) err(`${where}: 節番号が 1 以上の整数でない`);
        if (typeof s.name !== 'string' || !s.name) err(`${where}: 節名がない`);
        const key = `${s.scope}/${s.no}`;
        if (seenSetsu.has(key)) err(`${where}: ${key} が重複`);
        seenSetsu.add(key);
        checkValue(`${where} amount`, s.amount, true);
        if (s.previous !== undefined) checkValue(`${where} previous`, s.previous, true);
        if (!Array.isArray(s.pages) || s.pages.length === 0) err(`${where}: 出典のページがない`);
        byScope.set(s.scope, (byScope.get(s.scope) ?? 0) + (s.amount?.v ?? 0));
      });
      const enterpriseIds = new Set(file.accounts.filter(a => a.kind === 'enterprise').map(a => a.id));
      for (const [scope, sum] of byScope) {
        const want = file.rows
          .filter(r => r.side === 'expense' && (scope === 'general' ? r.account === 'general' : r.account !== 'general' && !enterpriseIds.has(r.account)))
          .reduce((acc, r) => acc + (r.amount.v ?? 0), 0);
        if (sum !== want) err(`settlement_by_setsu (${scope}): 節の合計 ${sum} ≠ 支出済額の合計 ${want}`);
      }
    }
  }

  // 一般財源の中身: 当初予算だけ。行の合計 = total = 一般会計の歳出の目の財源内訳の一般財源の合計。額は 0 以上の整数（円）
  const gf = file.general_fund;
  if (gf) {
    if (file.basis !== 'initial') err('general_fund は当初予算のファイルだけ');
    if (!Array.isArray(gf.notes) || gf.notes.some(n => typeof n !== 'string')) err('general_fund.notes が文字列の配列でない');
    gf.rows.forEach((r, i) => {
      if (!GENERAL_FUND_BASES.includes(r.basis)) err(`general_fund.rows[${i}]: basis が不正（${r.basis}）`);
      // 差し引きの款ごとの内訳: 各額は 0 以上の整数、合計 = 行の額
      if (r.split !== undefined) {
        if (!Array.isArray(r.split) || r.split.some(s => typeof s !== 'object' || s === null)) {
          err(`general_fund.rows[${i}] ${r.label}: split が { kan, amount } の配列でない`);
        } else {
          if (r.split.some(s => !Number.isInteger(s.amount) || s.amount < 0)) err(`general_fund.rows[${i}] ${r.label}: split に負・整数でない額がある`);
          const t = r.split.reduce((s, x) => s + x.amount, 0);
          if (t !== r.amount) err(`general_fund.rows[${i}] ${r.label}: split の合計 ${t} ≠ 行の額 ${r.amount}`);
        }
      }
      if (!Number.isInteger(r.amount) || r.amount < 0) err(`general_fund.rows[${i}] ${r.label}: 額が 0 以上の整数でない（${r.amount}）`);
      for (const id of r.refs ?? []) if (!rowIds.has(id)) err(`general_fund.rows[${i}] ${r.label}: 組み替えの元の目 ${id} がない`);
    });
    const sum = gf.rows.reduce((s, r) => s + r.amount, 0);
    if (sum !== gf.total) err(`general_fund: 行の合計 ${sum} ≠ total ${gf.total}`);
    // 一般財源の読めない（財源内訳がない・null の）一般会計の歳出の目は 0 円にせず誤りにする（足りない合計と照合して通さない）
    const expense = file.rows.filter(r => r.account === 'general' && r.side === 'expense');
    for (const r of expense) {
      if (r.funding?.general.v == null) err(`general_fund: ${r.id} の財源内訳の一般財源が読めない（一般財源の合計と照合できない）`);
    }
    const general = expense.reduce((s, r) => s + (r.funding?.general.v ?? 0), 0);
    if (gf.total !== general) err(`general_fund: total ${gf.total} ≠ 一般会計の歳出の財源内訳の一般財源の合計 ${general}`);
    // 歳入の款 → 財源 の帯（かんたんの図の3列）: 帯は正の整数。財源ごとの合計 = 歳出の財源内訳の合計、款ごとの合計 = 歳入の款の額
    if (gf.flows) {
      const fundingKeys = ['national', 'bond', 'other', 'general'] as const;
      const revenueByKan = new Map<number, number>();
      const kanName = new Map<number, string>();
      for (const r of file.rows) {
        if (r.account === 'general' && r.side === 'revenue') {
          revenueByKan.set(r.kan.no, (revenueByKan.get(r.kan.no) ?? 0) + (r.amount.v ?? 0));
          kanName.set(r.kan.no, r.kan.name);
        }
      }
      const byKan = new Map<number, number>();
      const byFunding = new Map<string, number>();
      gf.flows.forEach((f, i) => {
        if (!fundingKeys.includes(f.funding)) err(`general_fund.flows[${i}]: funding が不正（${f.funding}）`);
        if (!Number.isInteger(f.amount) || f.amount <= 0) err(`general_fund.flows[${i}] ${f.kan_name}: 額が正の整数でない（${f.amount}）`);
        if (!revenueByKan.has(f.kan)) err(`general_fund.flows[${i}]: 歳入の款 ${f.kan} がない`);
        // 図の箱の ID は名前（revenue:<款の名前>）なので、行の款の名前と同じであること（違うと全会計の見方の箱に当たらない）
        else if (kanName.get(f.kan) !== f.kan_name) err(`general_fund.flows[${i}]: 款の名前「${f.kan_name}」が歳入の ${f.kan}款「${kanName.get(f.kan)}」と違う`);
        byKan.set(f.kan, (byKan.get(f.kan) ?? 0) + f.amount);
        byFunding.set(f.funding, (byFunding.get(f.funding) ?? 0) + f.amount);
      });
      for (const [kan, v] of revenueByKan) {
        if ((byKan.get(kan) ?? 0) !== v) err(`general_fund.flows: 歳入の ${kan}款の帯の合計 ${byKan.get(kan) ?? 0} ≠ 款の額 ${v}`);
      }
      // 差し引きの split の款 = 概算の帯（estimated）の款。どちらも歳入にある款
      const rawSplit = gf.rows.find(r => r.basis === 'residual')?.split;
      // 0 円の分は帯にならないので比べない
      const splitKans = new Set(
        (Array.isArray(rawSplit) ? rawSplit : []).filter(s => s && typeof s === 'object' && s.amount > 0).map(s => s.kan)
      );
      const estKans = new Set(gf.flows.filter(f => f.estimated).map(f => f.kan));
      for (const k of splitKans) if (!revenueByKan.has(k)) err(`general_fund: 差し引きの split の ${k}款が歳入にない`);
      if (splitKans.size !== estKans.size || [...splitKans].some(k => !estKans.has(k))) {
        err(`general_fund: 差し引きの split の款（${[...splitKans].join('・')}）と概算の帯の款（${[...estKans].join('・')}）が違う`);
      }
      for (const k of fundingKeys) {
        const want = expense.reduce((s, r) => s + (r.funding?.[k].v ?? 0), 0);
        if ((byFunding.get(k) ?? 0) !== want) err(`general_fund.flows: ${k} の帯の合計 ${byFunding.get(k) ?? 0} ≠ 歳出の財源内訳の合計 ${want}`);
      }
    }
  }

  // 補正の回の「歳入の款 → 財源」の帯（増減。符号あり）: 補正のファイルだけ。財源ごとの合計 = その回の歳出の財源内訳の増減、
  // 款ごとの合計 = その回の歳入の款の増減（設計: かんたんの図を補正後に広げる設計 5章）
  const sf = file.supplementary_flows;
  if (sf !== undefined) {
    if (file.basis !== 'supplementary') err('supplementary_flows は補正のファイルだけ');
    if (!Array.isArray(sf)) err('supplementary_flows が一覧でない');
    else {
      const keys = ['national', 'bond', 'other', 'general'] as const;
      const kanName = new Map<number, string>();
      const revenueByKan = new Map<number, number>();
      for (const r of file.rows) {
        if (r.account === 'general' && r.side === 'revenue') {
          kanName.set(r.kan.no, r.kan.name);
          revenueByKan.set(r.kan.no, (revenueByKan.get(r.kan.no) ?? 0) + (r.amount.v ?? 0));
        }
      }
      const byKan = new Map<number, number>();
      const byFunding = new Map<string, number>();
      sf.forEach((f, i) => {
        if (typeof f !== 'object' || f === null) {
          err(`supplementary_flows[${i}]: 帯がオブジェクトでない`);
          return;
        }
        if (!keys.includes(f.funding)) err(`supplementary_flows[${i}]: funding が不正（${f.funding}）`);
        if (!Number.isInteger(f.amount) || f.amount === 0) err(`supplementary_flows[${i}]: 額が 0 以外の整数でない（${f.amount}）`);
        if (kanName.get(f.kan) !== f.kan_name) err(`supplementary_flows[${i}]: 歳入の ${f.kan}款「${f.kan_name}」がない・名前が違う`);
        if (f.estimated) err(`supplementary_flows[${i}]: 補正の帯に概算の印がある`);
        byKan.set(f.kan, (byKan.get(f.kan) ?? 0) + f.amount);
        byFunding.set(f.funding, (byFunding.get(f.funding) ?? 0) + f.amount);
      });
      for (const k of new Set([...revenueByKan.keys(), ...byKan.keys()])) {
        if ((byKan.get(k) ?? 0) !== (revenueByKan.get(k) ?? 0)) err(`supplementary_flows: 歳入の ${k}款の帯の合計 ${byKan.get(k) ?? 0} ≠ 款の増減 ${revenueByKan.get(k) ?? 0}`);
      }
      // 財源内訳の読めない（ない・null の）歳出の目・額の読めない歳入の目は 0 円にせず誤りにする（足りない額と照合して通さない。
      // general_fund の検証と同じ）
      const expense = file.rows.filter(r => r.account === 'general' && r.side === 'expense');
      for (const r of expense) {
        if (keys.some(k => r.funding?.[k]?.v == null)) err(`supplementary_flows: ${r.id} の財源内訳が読めない（帯と照合できない）`);
      }
      for (const r of file.rows) {
        if (r.account === 'general' && r.side === 'revenue' && r.amount.v == null) err(`supplementary_flows: ${r.id} の額が読めない（帯と照合できない）`);
      }
      for (const k of keys) {
        const want = expense.reduce((s, r) => s + (r.funding?.[k]?.v ?? 0), 0);
        if ((byFunding.get(k) ?? 0) !== want) err(`supplementary_flows: ${k} の帯の合計 ${byFunding.get(k) ?? 0} ≠ 歳出の財源内訳の増減 ${want}`);
      }
    }
  }

  // 基金: 決算のファイルだけ。共通の validateFundsData で検算する
  const funds = file.funds;
  if (funds) {
    if (file.basis !== 'settlement') err('funds は決算のファイルだけ');
    for (const e of validateFundsData(funds)) err(e);
  }

  // 公営企業会計: 行には条（enterprise_section）がある。補填財源の内訳の合計 = 不足額 = 資本的支出 − 資本的収入
  for (const a of file.accounts) {
    const isEnterprise = a.kind === 'enterprise';
    if (!isEnterprise && a.enterprise) err(`会計 ${a.id}: 公営企業会計でないのに enterprise がある`);
    if (!isEnterprise) continue;
    const own = file.rows.filter(r => r.account === a.id);
    if (own.some(r => !r.enterprise_section)) err(`会計 ${a.id}: 条（enterprise_section）のない行がある`);
    const capital = (side: 'revenue' | 'expense') =>
      own.filter(r => r.enterprise_section === '資本的' && r.side === side).reduce((s, r) => s + (r.amount.v ?? 0), 0);
    const gap = capital('expense') - capital('revenue');
    const cs = a.enterprise?.capital_shortfall;
    if (gap > 0 && !cs) err(`会計 ${a.id}: 資本的収支の不足 ${gap} の補填財源がない`);
    if (cs) {
      const nonNeg = (v: number) => Number.isSafeInteger(v) && v >= 0;
      if (!nonNeg(cs.amount)) err(`会計 ${a.id}: 補填財源の不足額が 0 以上の整数でない（${cs.amount}）`);
      const page = cs.source?.page;
      if (!cs.source?.source || !(Number.isInteger(page) && page > 0)) err(`会計 ${a.id}: 補填財源の出典（資料とページ）がない`);
      // JSON は型で守られないので、内訳がない・内訳の要素が崩れていても落ちずに失敗として返す
      if (!Array.isArray(cs.items)) err(`会計 ${a.id}: 補填財源の内訳がない`);
      const raw: unknown[] = Array.isArray(cs.items) ? cs.items : [];
      const items = raw.filter((x, i): x is { name: string; amount: number } => {
        const ok = typeof x === 'object' && x !== null;
        if (!ok) err(`会計 ${a.id}: 補填財源の内訳 ${i} が形になっていない`);
        return ok;
      });
      items.forEach((x, i) => {
        if (typeof x.name !== 'string' || x.name.trim() === '') err(`会計 ${a.id}: 補填財源の内訳 ${i} の名前がない（文字列でない）`);
        if (!nonNeg(x.amount)) err(`会計 ${a.id}: 補填財源の内訳「${x.name}」の額が 0 以上の整数でない（${x.amount}）`);
      });
      const sum = items.reduce((s, x) => s + (nonNeg(x.amount) ? x.amount : 0), 0);
      if (sum !== cs.amount || cs.amount !== gap) err(`会計 ${a.id}: 補填財源の内訳の合計 ${sum} / 不足額 ${cs.amount} / 資本的支出 − 収入 ${gap}`);
    }
  }
  for (const r of file.rows) {
    // 型は2つの値だけだが、JSON は型で守られない。ほかの値は ID の確かめで第4条に数えられて見逃されるので、ここで止める
    if (r.enterprise_section !== undefined && r.enterprise_section !== '収益的' && r.enterprise_section !== '資本的') {
      err(`${r.id}: 条（enterprise_section）が 収益的・資本的 のどちらでもない（${String(r.enterprise_section)}）`);
    }
    if (r.enterprise_section && !file.accounts.some(a => a.id === r.account && a.kind === 'enterprise')) {
      err(`${r.id}: 公営企業会計でない会計の行に条（enterprise_section）がある`);
    }
  }

  if (file.checks.rows !== file.rows.length) err(`checks.rows ${file.checks.rows} ≠ 目の行数 ${file.rows.length}`);
  if (file.checks.all_ok > file.checks.rows) err(`checks.all_ok ${file.checks.all_ok} が rows を超える`);

  return { errors, inferredCount };
}

/**
 * 予算のファイルと、自治体の index（資料の一覧・データの一覧）の突き合わせ。
 * 出典のページ（pages[].source）と、全文検索で確かめた名前の資料（name_evidence）が、資料の一覧にあること。
 * 画面は資料の一覧から PDF の URL を引くので、ない id があるとリンクが切れる。
 * fileName（ファイルの名前）で datasets の項目を特定する。同じ年度に補正が複数回あると、年度・基準だけでは決まらない
 */
export function validateAgainstIndex(file: LocalBudgetFile, index: LocalGovIndex, fileName: string): string[] {
  const errors: string[] = [];
  const ids = new Set(index.sources.map(s => s.id));
  if (file.gov_id !== index.gov.id) errors.push(`gov_id ${file.gov_id} が index の ${index.gov.id} と違う`);
  const ds = index.datasets.find(d => d.file === fileName);
  if (!ds) {
    errors.push(`index の datasets に ${fileName} がない`);
  } else if (ds.year !== file.year || ds.basis !== file.basis) {
    errors.push(`index の datasets の ${fileName} は ${ds.year}・${ds.basis} だが、ファイルは ${file.year}・${file.basis}`);
  } else if (ds.status === 'verified') {
    // verified と書けるのは、推定の値がなく、全検算が一致したときだけ（共通 JSON 形式の設計 3.1）
    const { inferredCount } = validateBudgetFile(file);
    if (inferredCount > 0) errors.push(`推定の値が ${inferredCount} 件あるのに、datasets の status が verified`);
    if (file.checks.all_ok < file.checks.rows) {
      errors.push(`全検算が一致しない目が ${file.checks.rows - file.checks.all_ok} 件あるのに、datasets の status が verified`);
    }
  }
  const checkEvidence = (where: string, ev: string[] | undefined) => {
    for (const id of ev ?? []) if (!ids.has(id)) errors.push(`${where}: 名前の資料 ${id} が index の sources にない`);
  };
  for (const a of file.accounts) {
    const src = a.enterprise?.capital_shortfall?.source?.source;
    if (src && !ids.has(src)) errors.push(`会計 ${a.id}: 補填財源の出典 ${src} が index の sources にない`);
  }
  for (const row of file.rows) {
    for (const p of row.pages) if (!ids.has(p.source)) errors.push(`${row.id}: 出典 ${p.source} が index の sources にない`);
    for (const level of ['kan', 'kou', 'moku'] as const) checkEvidence(`${row.id} ${level}`, row[level]?.name_evidence);
    row.items?.forEach((it, i) => checkEvidence(`${row.id} items[${i}]`, it.name_evidence));
    row.setsu?.forEach((s, i) => {
      checkEvidence(`${row.id} setsu[${i}]`, s.name_evidence);
      s.sub?.forEach((sb, j) => checkEvidence(`${row.id} setsu[${i}].sub[${j}]`, sb.name_evidence));
    });
  }
  for (const st of file.funds?.statements ?? []) {
    if (!ids.has(st.source)) errors.push(`funds: ${st.label} の調書 ${st.source} が index の sources にない`);
  }
  for (const k of file.previous_only_kan ?? []) {
    for (const p of k.pages) {
      if (!ids.has(p.source)) errors.push(`previous_only_kan ${k.account} ${k.kan.name}: 出典 ${p.source} が index の sources にない`);
    }
  }
  return errors;
}

const FISCAL_KEYS = ['fiscal_capacity', 'current_balance', 'debt_service', 'future_burden'] as const;
/** 早期健全化基準のある指標（設計 3.3） */
const FISCAL_THRESHOLD_KEYS = new Set(['debt_service', 'future_burden']);

/**
 * 三基金の推移と見込み・財政の指標のファイル（LocalFiscalFile）の検証。index を渡すと出典の資料の id も確かめる。
 * 設計: docs/local-gov/tasks/20261128_1646_基金と財政の指標のタブの設計.md 3.3
 */
export function validateFiscalFile(file: LocalFiscalFile, index?: LocalGovIndex): string[] {
  const errors: string[] = [];
  const isYen = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0;
  if (file.schema_version !== LOCAL_GOV_SCHEMA_VERSION) errors.push(`schema_version ${file.schema_version}`);
  if (index && file.gov_id !== index.gov.id) errors.push(`gov_id ${file.gov_id} が index の ${index.gov.id} と違う`);
  const ids = index ? new Set(index.sources.map(s => s.id)) : null;
  const src = (where: string, id: string) => {
    if (ids && !ids.has(id)) errors.push(`${where}: 出典 ${id} が index の sources にない`);
  };
  if (file.peer_group !== undefined) {
    if (typeof file.peer_group?.label !== 'string' || !file.peer_group.label) errors.push('peer_group.label がない');
    if (!Number.isInteger(file.peer_group?.count) || file.peer_group.count < 1) errors.push('peer_group.count が 1 以上の整数でない');
  }
  const r = file.reserve;
  if (r !== undefined) {
    if (!Array.isArray(r?.history) || r.history.length === 0) {
      errors.push('reserve.history が空');
    } else {
      r.history.forEach((h, i) => {
        const where = `reserve.history ${h.year}`;
        if (i > 0 && h.year !== r.history[i - 1].year + 1) errors.push(`${where}: 年度が続いていない（前は ${r.history[i - 1].year}）`);
        if (!isYen(h.total)) errors.push(`${where}: total が円の整数でない`);
        if (!Array.isArray(h.parts) || h.parts.length !== r.parts.length) errors.push(`${where}: parts の数が内訳の名前（${r.parts.length}）と違う`);
        else if (!h.parts.every(isYen) || h.parts.reduce((s, x) => s + x, 0) !== h.total) errors.push(`${where}: parts の合計 ≠ total`);
        src(where, h.source);
      });
      const last = r.history[r.history.length - 1].year;
      if (r.outlook) {
        if (r.outlook.year !== last + 1) errors.push(`reserve.outlook: 年度 ${r.outlook.year} が最後の実績（${last}）の次でない`);
        if (!isYen(r.outlook.total)) errors.push('reserve.outlook: total が円の整数でない');
        src('reserve.outlook', r.outlook.source);
      }
      if (r.target) {
        if (!isYen(r.target.min) || !isYen(r.target.max) || r.target.min > r.target.max) errors.push('reserve.target: min ≦ max の円の整数でない');
        src('reserve.target', r.target.source);
      }
    }
  }
  const keys = (file.indicators ?? []).map(x => x.key);
  if (keys.length !== FISCAL_KEYS.length || !FISCAL_KEYS.every(k => keys.includes(k))) {
    errors.push(`indicators の種類がそろわない: ${keys.join(',')}`);
  }
  for (const ind of file.indicators ?? []) {
    const where = `indicators ${ind.key}`;
    if (FISCAL_THRESHOLD_KEYS.has(ind.key) !== (ind.threshold !== null)) errors.push(`${where}: threshold は実質公債費比率・将来負担比率だけ`);
    if (ind.threshold !== null && !Number.isFinite(ind.threshold)) errors.push(`${where}: threshold が数でない`);
    // 画面は単位で桁と % を、向きで良し悪しを決める（財政力指数だけ単位なし・高い方が良い）
    const [unit, good] = ind.key === 'fiscal_capacity' ? ['', 'high'] : ['%', 'low'];
    if (ind.unit !== unit || ind.good !== good) errors.push(`${where}: unit は '${unit}'・good は ${good}`);
    if (typeof ind.label !== 'string' || !ind.label) errors.push(`${where}: label がない`);
    const years = new Set<number>();
    for (const v of ind.values) {
      if (years.has(v.year)) errors.push(`${where} ${v.year}: 年度が重複`);
      years.add(v.year);
      if (![v.value, v.median].every(Number.isFinite)) errors.push(`${where} ${v.year}: 値・中央値が数でない`);
      if (!Number.isInteger(v.rank) || !Number.isInteger(v.of) || v.rank < 1 || v.rank > v.of) errors.push(`${where} ${v.year}: 順位が 1〜団体の数でない`);
      src(`${where} ${v.year}`, v.source);
    }
  }
  const fb = file.fund_balances;
  if (fb !== undefined) {
    if (!Number.isInteger(fb?.year) || !Array.isArray(fb?.items)) errors.push('fund_balances: year・items がない');
    else {
      // 出典のリンクの文（「PDF の N ページ目」）に使う
      if (!Number.isInteger(fb.page) || fb.page < 1) errors.push('fund_balances: page が 1 以上の整数でない');
      const names = new Set<string>();
      for (const it of fb.items) {
        if (typeof it !== 'object' || it === null) {
          errors.push('fund_balances: 基金の行がオブジェクトでない');
          continue;
        }
        const where = `fund_balances ${it.name}`;
        if (typeof it.name !== 'string' || !it.name) errors.push('fund_balances: 名前のない基金');
        if (names.has(it.name)) errors.push(`${where}: 名前が重複`);
        names.add(it.name);
        if (!isYen(it.end)) errors.push(`${where}: end が円の整数でない`);
        if (it.differs !== undefined && (typeof it.differs !== 'string' || !it.differs)) errors.push(`${where}: differs が文でない`);
        for (const k of ['purpose', 'owner'] as const) {
          if (it[k] !== undefined && (typeof it[k] !== 'string' || !it[k])) errors.push(`${where}: ${k} が文でない`);
        }
      }
      if (fb.purpose_page !== undefined && (!Number.isInteger(fb.purpose_page) || fb.purpose_page < 1)) {
        errors.push('fund_balances: purpose_page が 1 以上の整数でない');
      }
      if (fb.new_funds !== undefined) {
        if (!Array.isArray(fb.new_funds)) errors.push('fund_balances: new_funds が一覧でない');
        else if (fb.new_funds.some(n => typeof n?.name !== 'string' || !n.name || typeof n.purpose !== 'string' || !n.purpose || typeof n.owner !== 'string' || !n.owner)) {
          errors.push('fund_balances: new_funds に名前・目的・所管のない行');
        }
      }
      src('fund_balances', fb.source);
    }
  }
  if (file.audits !== undefined) {
    if (!Array.isArray(file.audits)) errors.push('audits が一覧でない');
    else {
      const ids = new Set<string>();
      const breakdownFunds = new Set<string>();
      const text = (v: unknown) => typeof v === 'string' && v.length > 0;
      for (const a of file.audits) {
        if (typeof a !== 'object' || a === null) {
          errors.push('audits: 行がオブジェクトでない');
          continue;
        }
        const where = `audits ${a.id}`;
        if (!text(a.id) || ids.has(a.id)) errors.push(`${where}: id がない・重複`);
        ids.add(a.id);
        if (!['会計検査院', '監査委員', '包括外部監査'].includes(a.body)) errors.push(`${where}: body が知らない機関`);
        if (![a.report, a.date, a.title, a.kind, a.summary].every(text)) errors.push(`${where}: report・date・title・kind・summary が文でない`);
        if (typeof a.finding !== 'boolean') errors.push(`${where}: finding が真偽でない`);
        if (a.amount !== undefined && (!isYen(a.amount) || a.amount === 0 || !text(a.amount_label))) errors.push(`${where}: amount が正の円の整数でない・amount_label がない`);
        if (!Number.isInteger(a.page) || a.page < 1) errors.push(`${where}: page が 1 以上の整数でない`);
        if (!Array.isArray(a.funds) || !a.funds.every(text)) errors.push(`${where}: funds が名前の一覧でない`);
        if (a.fund_note !== undefined && !text(a.fund_note)) errors.push(`${where}: fund_note が文でない`);
        const b = a.breakdown;
        // 詳細グラフに描く内数と注記が説明する内数を同じものにするため、内訳は1つの基金に1つまで
        if (b !== undefined && Array.isArray(a.funds) && a.funds.length === 1) {
          if (breakdownFunds.has(a.funds[0])) errors.push(`${where}: 基金 ${a.funds[0]} の breakdown が2つ以上ある`);
          breakdownFunds.add(a.funds[0]);
        }
        if (b !== undefined && !(Number.isInteger(b?.year) && isYen(b.checked) && isYen(b.unused) && b.unused > 0 && b.unused <= b.checked
          && text(b.checked_label) && text(b.unused_label) && Array.isArray(a.funds) && a.funds.length === 1)) {
          errors.push(`${where}: breakdown の額（0 < unused ≤ checked）・年度・ラベル・基金（1つ）がおかしい`);
        }
        src(where, a.source);
      }
    }
  }
  return errors;
}

/** LocalFunds（決算ファイル内の funds または独立した funds.json）の共通検算 */
export function validateFundsData(funds: LocalFunds): string[] {
  const errors: string[] = [];
  const err = (msg: string) => errors.push(msg);
  const isYen = (n: unknown) => Number.isInteger(n);
  for (const f of funds.items) {
    for (const h of f.holdings) {
      if (![h.start, h.change, h.end, h.closing_change, h.after_closing].every(isYen)) err(`funds ${f.name} ${h.kind}: 額が整数でない`);
      if (h.start + h.change !== h.end) err(`funds ${f.name} ${h.kind}: 前年度末 + 増減 ≠ 年度末`);
      if (h.end + h.closing_change !== h.after_closing) err(`funds ${f.name} ${h.kind}: 年度末 + 出納整理 ≠ 出納閉鎖日`);
    }
    if (f.holdings.reduce((s, h) => s + h.end, 0) !== f.end) err(`funds ${f.name}: 区分の年度末の合計 ≠ end`);
    if (f.holdings.reduce((s, h) => s + h.after_closing, 0) !== f.after_closing) err(`funds ${f.name}: 区分の出納閉鎖日の合計 ≠ after_closing`);
    const last = f.history.find(h => h.year === funds.as_of.year);
    if (!last || last.end !== f.end) err(`funds ${f.name}: 推移の ${funds.as_of.year} 年度の値が年度末現在高と違う`);
    // 過年度の推移も1円単位の整数（合計の比較は ≧ なので、端数があっても通ってしまう）
    for (const h of f.history) if (!isYen(h.end) || h.end < 0) err(`funds ${f.name} ${h.year}: 推移の額が 0 以上の整数でない`);
  }
  for (const t of funds.totals) {
    if (![t.fiscal_adjustment, t.debt_reduction, t.other].every(n => isYen(n) && n >= 0)) {
      err(`funds.totals ${t.year}: 額が 0 以上の整数でない`);
    }
    const current = funds.items.reduce((s, f) => s + (f.history.find(h => h.year === t.year)?.end ?? 0), 0);
    if (t.fiscal_adjustment + t.debt_reduction + t.other < current) err(`funds.totals ${t.year}: 合計が今ある基金の推移の合計より小さい`);
  }
  return errors;
}

/** 独立した基金ファイル（LocalFundsFile）の検証。index を渡すと gov_id・出典の資料 id も確かめる */
export function validateFundsFile(file: LocalFundsFile, index?: LocalGovIndex): string[] {
  const errors: string[] = [];
  if (file.schema_version !== LOCAL_GOV_SCHEMA_VERSION) errors.push(`schema_version ${file.schema_version}`);
  if (index && file.gov_id !== index.gov.id) errors.push(`gov_id ${file.gov_id} が index の ${index.gov.id} と違う`);
  errors.push(...validateFundsData(file.funds));
  if (index) {
    const ids = new Set(index.sources.map(s => s.id));
    for (const st of file.funds.statements ?? []) {
      if (!ids.has(st.source)) errors.push(`funds: ${st.label} の調書 ${st.source} が index の sources にない`);
    }
  }
  return errors;
}

/** 会計・歳入歳出ごとの金額の合計（自治体のパイプライン側の照合や、グラフの生成で使う） */
export function totalsByAccount(file: LocalBudgetFile): Map<string, number> {
  const out = new Map<string, number>();
  for (const row of file.rows) {
    const k = `${row.account}/${row.side}`;
    out.set(k, (out.get(k) ?? 0) + (row.amount.v ?? 0));
  }
  return out;
}
