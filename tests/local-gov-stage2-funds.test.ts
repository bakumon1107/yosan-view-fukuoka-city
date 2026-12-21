import test from 'node:test';
import assert from 'node:assert/strict';
import { validateFundsFile } from '@/app/lib/local-gov/validate';
import { fundProfiles, fundRows } from '@/app/lib/local-gov/funds';
import { LOCAL_GOV_SCHEMA_VERSION, type LocalFundsFile, type LocalGovIndex } from '@/types/local-gov';

const SAMPLE_INDEX: LocalGovIndex = {
  schema_version: LOCAL_GOV_SCHEMA_VERSION,
  gov: { id: 'fukuoka-city', name: '福岡市', kind: 'municipality' },
  datasets: [],
  funds: 'funds.json',
  sources: [
    { id: 'r7-kikin', title: '基金の現況（令和7年度決算）', url: 'https://example.invalid/kikin.pdf', sha256: 'abc', retrieved: '2026-12-04' },
  ],
};

const SAMPLE_FUNDS: LocalFundsFile = {
  schema_version: LOCAL_GOV_SCHEMA_VERSION,
  gov_id: 'fukuoka-city',
  funds: {
    as_of: { year: 2025, label: '令和7年度末' },
    items: [
      {
        name: '財政調整基金',
        kind: 'stock',
        no: 1,
        holdings: [{ kind: '出納整理後', start: 36_615_418_000, change: 238_001_000, end: 36_853_419_000, closing_change: 0, after_closing: 36_853_419_000 }],
        end: 36_853_419_000,
        after_closing: 36_853_419_000,
        history: [
          { year: 2023, end: 36_622_529_000, src: 'text' },
          { year: 2024, end: 36_615_418_000, src: 'text' },
          { year: 2025, end: 36_853_419_000, src: 'text' },
        ],
        purpose: '財政の健全な運営を図るため',
        owner: '財政局財政部総務資金課',
      },
    ],
    totals: [
      { year: 2023, fiscal_adjustment: 36_622_529_000, debt_reduction: 0, other: 0, src: 'text' },
      { year: 2024, fiscal_adjustment: 36_615_418_000, debt_reduction: 0, other: 0, src: 'text' },
      { year: 2025, fiscal_adjustment: 36_853_419_000, debt_reduction: 0, other: 0, src: 'text' },
    ],
    statements: [{ year: 2025, label: '令和7年度', source: 'r7-kikin', src: 'text' }],
    notes: [],
    checks: { signs_fixed: 0, names_fixed: 0 },
  },
};

test('validateFundsFile は独立した基金ファイルの検算と index 照合を行う', () => {
  assert.deepEqual(validateFundsFile(SAMPLE_FUNDS, SAMPLE_INDEX), []);

  const badSource: LocalFundsFile = {
    ...SAMPLE_FUNDS,
    funds: { ...SAMPLE_FUNDS.funds, statements: [{ year: 2025, label: '令和7年度', source: 'missing', src: 'text' }] },
  };
  assert.ok(validateFundsFile(badSource, SAMPLE_INDEX).some(e => e.includes('sources にない')));
});

test('fundProfiles は balances がないとき FundItem の purpose・owner を使う', () => {
  const profiles = fundProfiles(undefined, SAMPLE_FUNDS.funds.items);
  assert.deepEqual(profiles.get('財政調整基金'), {
    purpose: '財政の健全な運営を図るため',
    owner: '財政局財政部総務資金課',
  });
  const rows = fundRows(SAMPLE_FUNDS.funds, null);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].deposit, 0);
});
