import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { validateAgainstIndex, validateBudgetFile, validateFiscalFile, validateFundsFile } from '@/app/lib/local-gov/validate';
import { buildLocalGraph } from '@/app/lib/local-gov/graph';
import { simpleDisplay } from '@/app/lib/local-gov/graph-view';
import { enterpriseExpense, netTotal } from '@/app/lib/local-gov/totals';
import { previousBoxValues, simpleBoxBreakdown } from '@/app/lib/local-gov/breakdown';
import { composeLatest } from '@/app/lib/local-gov/supplement';
import { supplementDiffTree, withoutZero } from '@/app/lib/local-gov/supplement-diff';
import { fundProfiles, fundRows } from '@/app/lib/local-gov/funds';
import type { LocalBudgetFile, LocalFiscalFile, LocalFundsFile, LocalGovIndex } from '@/types/local-gov';

const DATA_DIR = path.join(__dirname, '..', 'public', 'data', 'local-gov', 'fukuoka-city');

test('福岡市の公開データ（R8 当初・一般会計）が検証を通り、3列のかんたん図と内訳表が描ける', () => {
  const index = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'index.json'), 'utf-8')) as LocalGovIndex;
  const file = JSON.parse(fs.readFileSync(path.join(DATA_DIR, '2026-initial.json'), 'utf-8')) as LocalBudgetFile;

  const v = validateBudgetFile(file);
  assert.deepEqual(v.errors, []);
  assert.equal(v.inferredCount, 0);
  assert.deepEqual(validateAgainstIndex(file, index, '2026-initial.json'), []);

  const disp = simpleDisplay(file, 'general', 0, '国県支出金');
  assert.ok(disp.fundingColors);
  assert.deepEqual(
    disp.graph.columns.map(c => c.key),
    ['revenue', 'funding', 'kan']
  );
  assert.equal(disp.graph.totals.gross, 1_131_811_000_000);
  assert.equal(disp.graph.nodes.find(n => n.id === 'funding:national')?.name, '国県支出金');
  assert.equal(disp.fundingColors.estimated.size, 0);

  // 内訳表（案B）: 一般財源・歳出の款・歳入の款
  const genBd = simpleBoxBreakdown(disp.graph, 'funding:general');
  assert.ok(genBd && genBd.items.length > 0);
  const kanBd = simpleBoxBreakdown(disp.graph, 'kan:general:expense:3');
  assert.ok(kanBd);
  assert.equal(
    kanBd.items.reduce((s, it) => s + it.value, 0),
    177_730_337_000
  );
  const revBd = simpleBoxBreakdown(disp.graph, 'revenue:諸収入');
  assert.ok(revBd);
  assert.equal(
    revBd.items.reduce((s, it) => s + it.value, 0),
    177_959_303_000
  );

  // 前年度比（前年度のみの款「自動車取得税交付金」を含む）
  const prev = previousBoxValues(file);
  assert.equal(prev.get('kan:general:expense:3'), 168_112_263_000);
  assert.equal(prev.get('revenue:自動車取得税交付金'), 1_000);

  // 段階5・7・8（詳しく・全会計・特別会計13会計・公営企業会計6会計）: 目・節・細節・事項・純計・公営企業会計まで展開できる
  assert.equal(file.granularity, undefined);
  assert.equal(file.accounts.length, 20);
  assert.equal(file.rows.length, 666);
  const gDetail = buildLocalGraph(file, { view: 'general', depth: 4, nationalFundingLabel: '国県支出金' });
  assert.equal(gDetail.totals.gross, 1_131_811_000_000);
  assert.ok(gDetail.nodes.some(n => n.col === 'moku' && n.row === 'general/expense/4-3-1'));
  const gItem = buildLocalGraph(file, { view: 'general', depth: 5, filter: { kan: 4, kou: 3, moku: 1 }, nationalFundingLabel: '国県支出金' });
  assert.equal(gItem.nodes.filter(n => n.col === 'item').length, 7);
  const gAll = buildLocalGraph(file, { view: 'all', depth: 2, nationalFundingLabel: '国県支出金' });
  assert.equal(gAll.totals.gross, 1_823_711_951_000);
  assert.equal(gAll.nodes.filter(n => n.col === 'account').length, 14);
  const nt = netTotal(file);
  assert.ok(nt);
  assert.equal(nt.gross, 1_823_711_951_000);
  assert.equal(nt.count, 20);
  assert.ok(nt.transfers > 0 && nt.net === nt.gross - nt.transfers);
  const gEnt = buildLocalGraph(file, { view: 'enterprise', depth: 3 });
  assert.equal(gEnt.totals.gross, 339_500_924_000);
  const entExp = enterpriseExpense(file);
  assert.ok(entExp);
  assert.equal(entExp.accounts, 6);
  assert.equal(entExp.revenueSection + entExp.capitalSection, 339_500_924_000);
});

test('福岡市の基金データ（R7 決算・38調書）が検証を通り、設置目的と所管が取れる', () => {
  const index = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'index.json'), 'utf-8')) as LocalGovIndex;
  const fundsFile = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'funds.json'), 'utf-8')) as LocalFundsFile;

  assert.equal(index.funds, 'funds.json');
  assert.deepEqual(validateFundsFile(fundsFile, index), []);
  assert.equal(fundsFile.funds.items.length, 38);

  const profiles = fundProfiles(undefined, fundsFile.funds.items);
  assert.equal(profiles.size, 38);
  for (const [name, p] of profiles) {
    assert.ok(!p.owner.includes('電話') && !p.owner.includes('条例'), `${name}: owner に余分な文字 (${p.owner})`);
    assert.ok(p.purpose.length >= 10, `${name}: purpose が短すぎる (${p.purpose})`);
  }
  assert.ok(profiles.get('財政調整基金')?.purpose.includes('財政の健全な運営'));
  assert.ok(profiles.get('市債管理基金')?.purpose.startsWith('本市の市債'));
  assert.equal(profiles.get('市債管理基金')?.owner, '財政局財政部総務資金課');

  const rows = fundRows(fundsFile.funds, null);
  assert.equal(rows.length, 38);
  assert.equal(rows[0].name, '市債管理基金');
});

test('福岡市の財政の指標データ（H28〜R7・20政令市比較）が検証を通る', () => {
  const index = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'index.json'), 'utf-8')) as LocalGovIndex;
  const fiscal = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'fiscal-indicators.json'), 'utf-8')) as LocalFiscalFile;

  assert.equal(index.fiscal, 'fiscal-indicators.json');
  assert.deepEqual(validateFiscalFile(fiscal, index), []);
  assert.deepEqual(fiscal.peer_group, { label: '20政令市', count: 20 });
  assert.equal(fiscal.indicators.length, 4);
  for (const ind of fiscal.indicators) {
    assert.equal(ind.values.length, 10);
    assert.equal(ind.values[0].year, 2016);
    assert.equal(ind.values[ind.values.length - 1].year, 2025);
  }
  assert.equal(fiscal.indicators.find(i => i.key === 'future_burden')?.threshold, 350);
});

test('福岡市の R8 6月補正データが検証を通り、補正後3列のかんたん図と増減の表が作れる', () => {
  const index = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'index.json'), 'utf-8')) as LocalGovIndex;
  const initial = JSON.parse(fs.readFileSync(path.join(DATA_DIR, '2026-initial.json'), 'utf-8')) as LocalBudgetFile;
  const sup = JSON.parse(fs.readFileSync(path.join(DATA_DIR, '2026-supplementary-1.json'), 'utf-8')) as LocalBudgetFile;

  assert.deepEqual(validateBudgetFile(sup).errors, []);
  assert.deepEqual(validateAgainstIndex(sup, index, '2026-supplementary-1.json'), []);

  const composed = composeLatest(initial, [sup]);
  assert.ok(composed.composed?.flows);
  const disp = simpleDisplay(composed, 'general', 0, '国県支出金');
  assert.ok(disp.fundingColors);
  assert.equal(disp.graph.totals.gross, 1_132_170_016_000);

  const tree = withoutZero(supplementDiffTree(composed, { side: 'expense', byAccount: false }));
  assert.equal(tree.length, 3);
  assert.equal(
    tree.reduce((s, n) => s + (n.after - n.before), 0),
    359_016_000
  );
  // 段階6・7（詳しく・目単位＋市債管理特別会計）: 補正後の目が当初+補正で合算される
  assert.equal(sup.granularity, undefined);
  assert.equal(sup.accounts.length, 2);
  const r431 = composed.rows.find(r => r.id === 'general/expense/4-3-1');
  assert.equal(r431?.amount.v, 26_450_408_000);
  const rShisai = composed.rows.find(r => r.id === 'special:shisai-kanri/expense/1-1-1');
  assert.equal(rShisai?.amount.v, 53_251_333_000);
});

test('福岡市の R7 決算データ（14会計・1円単位）が検証を通り、一般会計・全会計の図と歳入決算が読める', () => {
  const index = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'index.json'), 'utf-8')) as LocalGovIndex;
  const file = JSON.parse(fs.readFileSync(path.join(DATA_DIR, '2025-settlement.json'), 'utf-8')) as LocalBudgetFile;

  const v = validateBudgetFile(file);
  assert.deepEqual(v.errors, []);
  assert.equal(v.inferredCount, 0);
  assert.deepEqual(validateAgainstIndex(file, index, '2025-settlement.json'), []);
  assert.equal(file.accounts.length, 14);
  assert.equal(file.rows.length, 29);
  assert.equal(file.revenue_by_kan?.length, 39);

  const gGen = simpleDisplay(file, 'general', 0, '国県支出金');
  assert.equal(gGen.graph.totals.gross, 1_134_940_721_760);
  const gAll = simpleDisplay(file, 'all', 0, '国県支出金');
  assert.equal(gAll.graph.totals.gross, 1_788_782_842_669);
});
