import test from 'node:test';
import assert from 'node:assert/strict';
import { validateFiscalFile } from '@/app/lib/local-gov/validate';
import { reservePoints } from '@/app/lib/local-gov/fiscal';
import { LOCAL_GOV_SCHEMA_VERSION, type LocalFiscalFile, type LocalGovIndex } from '@/types/local-gov';

const INDEX: LocalGovIndex = {
  schema_version: LOCAL_GOV_SCHEMA_VERSION,
  gov: { id: 'fukuoka-city', name: '福岡市', kind: 'municipality' },
  datasets: [],
  fiscal: 'fiscal-indicators.json',
  sources: [
    { id: 'r7-shihyo', title: '総務省 令和7年度主要財政指標一覧（政令指定都市）', url: 'https://www.soumu.go.jp/main_content/001105492.xlsx', sha256: 'abc', retrieved: '2026-12-21' },
  ],
};

const FILE: LocalFiscalFile = {
  schema_version: LOCAL_GOV_SCHEMA_VERSION,
  gov_id: 'fukuoka-city',
  peer_group: { label: '20政令市', count: 20 },
  indicators: [
    { key: 'fiscal_capacity', label: '財政力指数', unit: '', good: 'high', threshold: null, values: [{ year: 2025, value: 0.9, median: 0.85, rank: 8, of: 20, source: 'r7-shihyo' }] },
    { key: 'current_balance', label: '経常収支比率', unit: '%', good: 'low', threshold: null, values: [{ year: 2025, value: 95.0, median: 97.0, rank: 6, of: 20, source: 'r7-shihyo' }] },
    { key: 'debt_service', label: '実質公債費比率', unit: '%', good: 'low', threshold: 25, values: [{ year: 2025, value: 10.0, median: 9.0, rank: 12, of: 20, source: 'r7-shihyo' }] },
    { key: 'future_burden', label: '将来負担比率', unit: '%', good: 'low', threshold: 350, values: [{ year: 2025, value: 140.0, median: 110.0, rank: 15, of: 20, source: 'r7-shihyo' }] },
  ],
};

test('reserve なし・peer_group ありの LocalFiscalFile が検証を通り、reservePoints は空になる', () => {
  assert.deepEqual(validateFiscalFile(FILE, INDEX), []);
  assert.deepEqual(reservePoints(FILE), []);

  const badPeer: LocalFiscalFile = { ...FILE, peer_group: { label: '', count: 0 } };
  const errs = validateFiscalFile(badPeer, INDEX);
  assert.ok(errs.some(e => e.includes('peer_group.label')));
  assert.ok(errs.some(e => e.includes('peer_group.count')));
});
