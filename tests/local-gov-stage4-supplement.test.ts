import test from 'node:test';
import assert from 'node:assert/strict';
import { composeLatest } from '@/app/lib/local-gov/supplement';
import { simpleDisplay } from '@/app/lib/local-gov/graph-view';
import { supplementDiffTree, withoutZero } from '@/app/lib/local-gov/supplement-diff';
import { validateBudgetFile } from '@/app/lib/local-gov/validate';
import { LOCAL_GOV_SCHEMA_VERSION, type LocalBudgetFile } from '@/types/local-gov';

const v = (n: number) => ({ v: n, src: 'text' as const });

test('granularity: kan の当初＋補正で補正後3列のかんたん図と増減の表が作れる', () => {
  const initial: LocalBudgetFile = {
    schema_version: LOCAL_GOV_SCHEMA_VERSION,
    gov_id: 'fukuoka-city',
    year: 2026,
    year_label: '令和8年度',
    basis: 'initial',
    granularity: 'kan',
    unit_source: '千円',
    accounts: [{ id: 'general', kind: 'general', name: '一般会計' }],
    rows: [
      { id: 'general/revenue/1', account: 'general', side: 'revenue', kan: { no: 1, name: '市税', name_src: 'text' }, amount: v(500_000), pages: [{ source: 's1', page: 1 }] },
      { id: 'general/revenue/19', account: 'general', side: 'revenue', kan: { no: 19, name: '県支出金', name_src: 'text' }, amount: v(100_000), pages: [{ source: 's1', page: 1 }] },
      {
        id: 'general/expense/4',
        account: 'general',
        side: 'expense',
        kan: { no: 4, name: '保健福祉費', name_src: 'text' },
        amount: v(600_000),
        funding: { national: v(100_000), bond: v(0), other: v(0), general: v(500_000) },
        pages: [{ source: 's1', page: 2 }],
      },
    ],
    general_fund: {
      rows: [{ label: '市税', amount: 500_000, basis: 'revenue_kan', kan: 1 }],
      flows: [
        { kan: 1, kan_name: '市税', funding: 'general', amount: 500_000 },
        { kan: 19, kan_name: '県支出金', funding: 'national', amount: 100_000 },
      ],
      total: 500_000,
      notes: [],
      checked_on: '2026-12-21',
    },
    checks: { rows: 3, all_ok: 3, rules: {} },
  };

  const sup: LocalBudgetFile = {
    schema_version: LOCAL_GOV_SCHEMA_VERSION,
    gov_id: 'fukuoka-city',
    year: 2026,
    year_label: '令和8年度',
    basis: 'supplementary',
    granularity: 'kan',
    supplementary: { round: '6月補正', kind: '定例' },
    unit_source: '千円',
    accounts: [{ id: 'general', kind: 'general', name: '一般会計' }],
    rows: [
      { id: 'general/revenue/19', account: 'general', side: 'revenue', kan: { no: 19, name: '県支出金', name_src: 'text' }, before: v(100_000), amount: v(50_000), after: v(150_000), pages: [{ source: 's2', page: 3 }] },
      {
        id: 'general/expense/4',
        account: 'general',
        side: 'expense',
        kan: { no: 4, name: '保健福祉費', name_src: 'text' },
        before: v(600_000),
        amount: v(50_000),
        after: v(650_000),
        funding: { national: v(50_000), bond: v(0), other: v(0), general: v(0) },
        pages: [{ source: 's2', page: 4 }],
      },
    ],
    supplementary_flows: [{ kan: 19, kan_name: '県支出金', funding: 'national', amount: 50_000 }],
    checks: { rows: 2, all_ok: 2, rules: {} },
  };

  assert.deepEqual(validateBudgetFile(sup).errors, []);
  const composed = composeLatest(initial, [sup]);
  assert.equal(composed.granularity, 'kan');
  assert.ok(composed.composed?.flows);

  const disp = simpleDisplay(composed, 'general', 0, '国県支出金');
  assert.ok(disp.fundingColors);
  assert.equal(disp.graph.totals.gross, 650_000);
  assert.equal(disp.graph.nodes.find(n => n.id === 'funding:national')?.value, 150_000);

  const tree = withoutZero(supplementDiffTree(composed, { side: 'expense', byAccount: false }));
  assert.equal(tree.length, 1);
  assert.equal(tree[0].name, '保健福祉費');
  assert.equal(tree[0].after - tree[0].before, 50_000);
});
