import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { validateAgainstIndex, validateBudgetFile } from '@/app/lib/local-gov/validate';
import { simpleDisplay } from '@/app/lib/local-gov/graph-view';
import { previousBoxValues, simpleBoxBreakdown } from '@/app/lib/local-gov/breakdown';
import type { LocalBudgetFile, LocalGovIndex } from '@/types/local-gov';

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
});
