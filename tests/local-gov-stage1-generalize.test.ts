import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBudgetFile } from '@/app/lib/local-gov/validate';
import { buildLocalGraph } from '@/app/lib/local-gov/graph';
import { simpleDisplay } from '@/app/lib/local-gov/graph-view';
import { previousBoxValues, simpleBoxBreakdown } from '@/app/lib/local-gov/breakdown';
import { nameSourceCounts, valueNotes } from '@/app/lib/local-gov/summary';
import { localSiteConfigFor } from '@/app/lib/local-gov/site';
import { LOCAL_GOV_SCHEMA_VERSION, type LocalBudgetFile } from '@/types/local-gov';

const v = (n: number) => ({ v: n, src: 'text' as const });

function makeKanFile(): LocalBudgetFile {
  return {
    schema_version: LOCAL_GOV_SCHEMA_VERSION,
    gov_id: 'fukuoka-city',
    year: 2026,
    year_label: '令和8年度',
    basis: 'initial',
    granularity: 'kan',
    unit_source: '千円',
    accounts: [{ id: 'general', kind: 'general', name: '一般会計' }],
    rows: [
      {
        id: 'general/revenue/1',
        account: 'general',
        side: 'revenue',
        kan: { no: 1, name: '市税', name_src: 'text' },
        amount: v(500_000),
        previous: v(480_000),
        pages: [{ source: 'r8-setsumei1', page: 39 }],
      },
      {
        id: 'general/revenue/18',
        account: 'general',
        side: 'revenue',
        kan: { no: 18, name: '国庫支出金', name_src: 'text' },
        amount: v(200_000),
        previous: v(190_000),
        pages: [{ source: 'r8-setsumei1', page: 39 }],
      },
      {
        id: 'general/revenue/19',
        account: 'general',
        side: 'revenue',
        kan: { no: 19, name: '県支出金', name_src: 'text' },
        amount: v(100_000),
        previous: v(95_000),
        pages: [{ source: 'r8-setsumei1', page: 39 }],
      },
      {
        id: 'general/revenue/25',
        account: 'general',
        side: 'revenue',
        kan: { no: 25, name: '市債', name_src: 'text' },
        amount: v(100_000),
        previous: v(100_000),
        pages: [{ source: 'r8-setsumei1', page: 39 }],
      },
      {
        id: 'general/revenue/24',
        account: 'general',
        side: 'revenue',
        kan: { no: 24, name: '諸収入', name_src: 'text' },
        amount: v(100_000),
        previous: v(90_000),
        pages: [{ source: 'r8-setsumei1', page: 39 }],
      },
      {
        id: 'general/expense/1',
        account: 'general',
        side: 'expense',
        kan: { no: 1, name: '議会費', name_src: 'text' },
        amount: v(200_000),
        previous: v(195_000),
        funding: { national: v(0), bond: v(0), other: v(50_000), general: v(150_000) },
        pages: [{ source: 'r8-setsumei1', page: 40 }],
      },
      {
        id: 'general/expense/3',
        account: 'general',
        side: 'expense',
        kan: { no: 3, name: 'こども育成費', name_src: 'text' },
        amount: v(800_000),
        previous: v(760_000),
        funding: { national: v(300_000), bond: v(100_000), other: v(20_000), general: v(380_000) },
        pages: [{ source: 'r8-setsumei1', page: 40 }],
      },
    ],
    general_fund: {
      rows: [
        { label: '市税', amount: 500_000, basis: 'revenue_kan', kan: 1 },
        { label: '諸収入（宝くじ収入など）', amount: 30_000, basis: 'matched', kan: 24 },
      ],
      flows: [
        { kan: 1, kan_name: '市税', funding: 'general', amount: 500_000 },
        { kan: 18, kan_name: '国庫支出金', funding: 'national', amount: 200_000 },
        { kan: 19, kan_name: '県支出金', funding: 'national', amount: 100_000 },
        { kan: 24, kan_name: '諸収入', funding: 'general', amount: 30_000 },
        { kan: 24, kan_name: '諸収入', funding: 'other', amount: 70_000 },
        { kan: 25, kan_name: '市債', funding: 'bond', amount: 100_000 },
      ],
      total: 530_000,
      notes: ['総括表の注に記載の一般財源内訳を使用'],
      checked_on: '2026-12-21',
    },
    checks: { rows: 7, all_ok: 7, rules: { funding: 2 } },
  };
}

test('granularity: kan の正規化データは検証を通り、kou/moku 混入はエラーになる', () => {
  const file = makeKanFile();
  const ok = validateBudgetFile(file);
  assert.deepEqual(ok.errors, []);

  const withKou: LocalBudgetFile = {
    ...file,
    rows: file.rows.map((r, i) => (i === 0 ? { ...r, kou: { no: 1, name: '市民税' } } : r)),
  };
  const bad = validateBudgetFile(withKou);
  assert.ok(bad.errors.some(e => e.includes('項・目がある')));
});

test('granularity: kan で3列のかんたん図・国県支出金ラベル・内訳表・前年度比が正しく動く', () => {
  const file = makeKanFile();
  const disp = simpleDisplay(file, 'general', 0, '国県支出金');
  assert.ok(disp.fundingColors, '3列の財源フロー図になる');
  assert.deepEqual(
    disp.graph.columns.map(c => c.key),
    ['revenue', 'funding', 'kan']
  );
  assert.equal(disp.graph.nodes.find(n => n.id === 'funding:national')?.name, '国県支出金');

  // 歳出の款を選ぶと、入る帯（財源内訳）が額の大きい順に出る
  const kanBd = simpleBoxBreakdown(disp.graph, 'kan:general:expense:3');
  assert.ok(kanBd);
  assert.equal(kanBd.childLabel, '財源');
  assert.deepEqual(
    kanBd.items.map(i => [i.name, i.value]),
    [
      ['一般財源', 380_000],
      ['国県支出金', 300_000],
      ['地方債', 100_000],
      ['その他', 20_000],
    ]
  );

  // 財源を選ぶと、歳出の款ごとの額が出る
  const fundBd = simpleBoxBreakdown(disp.graph, 'funding:general');
  assert.ok(fundBd);
  assert.deepEqual(
    fundBd.items.map(i => [i.name, i.value]),
    [
      ['こども育成費', 380_000],
      ['議会費', 150_000],
    ]
  );

  // 歳入の款を選ぶと、流れる財源ごとの額が出る
  const revBd = simpleBoxBreakdown(disp.graph, 'revenue:諸収入');
  assert.ok(revBd);
  assert.deepEqual(
    revBd.items.map(i => [i.name, i.value]),
    [
      ['その他', 70_000],
      ['一般財源', 30_000],
    ]
  );

  // 前年度比・要約が kou/moku なしでも落ちずに動く
  const prev = previousBoxValues(file);
  assert.equal(prev.get('kan:general:expense:3'), 760_000);
  assert.equal(prev.get('revenue:市税'), 480_000);
  assert.equal(nameSourceCounts(file).kan.text, 7);
  assert.deepEqual(nameSourceCounts(file).kou, {});
  assert.deepEqual(valueNotes(file), []);

  // buildLocalGraph が depth=3 でも kou なしで落ちない
  const g3 = buildLocalGraph(file, { view: 'general', depth: 3, nationalFundingLabel: '国県支出金' });
  assert.equal(g3.totals.gross, 1_000_000);
});

test('localSiteConfigFor は自治体 ID ごとに設定を切り替える', () => {
  const pref = localSiteConfigFor('fukuoka-pref');
  assert.equal(pref.govName, '福岡県');
  assert.equal(pref.nationalFundingLabel, '国庫支出金');

  const city = localSiteConfigFor('fukuoka-city');
  assert.equal(city.siteName, '予算ビュー＠福岡市');
  assert.equal(city.govName, '福岡市');
  assert.equal(city.nationalFundingLabel, '国県支出金');
  assert.equal(city.repositoryUrl, 'https://github.com/bakumon1107/yosan-view-fukuoka-city');
});
