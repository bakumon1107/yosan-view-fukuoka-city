import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { GROUP_ORDER, VIEWS, buildSourceMap, sourceInGroup, type ViewOrigin } from '../app/lib/local-gov/source-map';
import { SOURCE_USES, type LocalGovIndex, type SourceDocument } from '../types/local-gov';

const src = (id: string, use?: SourceDocument['use']): SourceDocument => ({
  id,
  title: id,
  url: `https://example.com/${id}.pdf`,
  sha256: '0',
  retrieved: '2026-11-06',
  ...(use ? { use } : {}),
});

test('関連図: 並び順はすべての使い道を1回ずつ持つ', () => {
  assert.deepEqual([...GROUP_ORDER].sort(), [...SOURCE_USES].sort());
});

test('関連図: まとまりごとに数え、資料のないまとまりは出さず、画面の元の資料からも外す', () => {
  const m = buildSourceMap([src('a', ['initial']), src('b', ['initial']), src('c', ['settlement', 'names'])]);
  assert.ok(m);
  assert.deepEqual(
    m.groups.map(g => [g.use, g.count]),
    [
      ['initial', 2],
      ['names', 1],
      ['settlement', 1],
    ],
  );
  // 主な資料（補正予算・基金・指標）がない画面は出さない（試算に使う当初予算だけで基金を出さない）
  assert.deepEqual(m.views.map(v => v.id), ['initial', 'settlement', 'simple']);
  assert.deepEqual(m.views.find(v => v.id === 'initial')!.parts.map(p => p.use), ['initial', 'names']);
  // かんたんの図は、あるものだけを元の資料に残す
  assert.deepEqual(m.views.find(v => v.id === 'simple')!.parts.map(p => p.use), ['initial', 'settlement']);
  // 基金の資料があれば、基金の画面に試算の当初予算も添える
  const f = buildSourceMap([src('a', ['initial']), src('k', ['fund'])])!;
  assert.deepEqual(f.views.find(v => v.id === 'funds')!.parts.map(p => p.use), ['fund', 'initial']);
  assert.equal(sourceInGroup(src('c', ['settlement', 'names']), 'names'), true);
  assert.equal(sourceInGroup(src('d'), 'names'), false);
});

test('関連図: 画面の行き先は来た見方の年度・基準を引き継ぐ', () => {
  const href = (id: string, from: ViewOrigin) => VIEWS.find(v => v.id === id)!.href('fukuoka-pref', from);
  const settle: ViewOrigin = { basis: 'settlement', year: 2024 };
  // 来た見方と同じ基準の図は年度を付ける。別の基準の図は付けない（その基準の最新の年度を開く）
  assert.equal(href('settlement', settle), '/local/fukuoka-pref?basis=settlement&year=2024');
  assert.equal(href('initial', settle), '/local/fukuoka-pref?basis=initial');
  // かんたんの図は来た見方の基準と年度で開く
  assert.equal(href('simple', settle), '/local/fukuoka-pref?basis=settlement&year=2024&mode=simple');
  assert.equal(href('simple', { basis: 'latest', year: 2026 }), '/local/fukuoka-pref?basis=latest&year=2026&mode=simple');
  assert.equal(href('indicators', settle), '/local/fukuoka-pref/funds#indicators');
  // 当初と補正後は同じ年度の予算なので、互いに年度を引き継ぐ
  const initial: ViewOrigin = { basis: 'initial', year: 2025, supplementYears: [2025] };
  assert.equal(href('latest', initial), '/local/fukuoka-pref?basis=latest&year=2025');
  // その年度に補正がなければ、補正後の図へは年度を付けない
  assert.equal(href('latest', { basis: 'initial', year: 2027, supplementYears: [2026] }), '/local/fukuoka-pref?basis=latest');
  assert.equal(href('initial', { basis: 'latest', year: 2025 }), '/local/fukuoka-pref?basis=initial&year=2025');
  assert.equal(href('settlement', initial), '/local/fukuoka-pref?basis=settlement');
});

test('関連図: データのない基準の図（補正後・決算）は出さない', () => {
  const sources = [src('a', ['initial']), src('b', ['names']), src('h', ['supplementary'])];
  const m = buildSourceMap(sources, new Set(['initial']));
  assert.ok(m);
  assert.deepEqual(m.views.map(v => v.id), ['initial', 'simple']);
  // 基準を渡さなければ、元の資料のある図をすべて出す
  assert.deepEqual(buildSourceMap(sources)!.views.map(v => v.id), ['initial', 'latest', 'simple']);
});

test('関連図: 使い道のない資料だけなら出さない', () => {
  assert.equal(buildSourceMap([src('a'), src('b')]), null);
  assert.equal(buildSourceMap([]), null);
});

test('関連図: 福岡県の公開データはすべての資料が使い道を持ち、どのまとまりもどれかの画面の元になる', t => {
  const file = path.join(__dirname, '..', 'public', 'data', 'local-gov', 'fukuoka-pref', 'index.json');
  if (!fs.existsSync(file)) {
    t.skip('fukuoka-pref data not present');
    return;
  }
  const index = JSON.parse(fs.readFileSync(file, 'utf-8')) as LocalGovIndex;
  for (const s of index.sources) {
    assert.ok(s.use && s.use.length > 0, `${s.id}: use がない`);
    for (const u of s.use) assert.ok(SOURCE_USES.includes(u), `${s.id}: 知らない use ${u}`);
  }
  const m = buildSourceMap(index.sources, new Set(index.datasets.map(d => d.basis)));
  assert.ok(m);
  assert.deepEqual(m.groups.map(g => g.use), [...GROUP_ORDER]);
  assert.equal(m.views.length, 6);
  for (const g of m.groups) assert.ok(m.views.some(v => v.parts.some(p => p.use === g.use)), `${g.use}: どの画面の元にもならない`);
  // 基金の資料は財産に関する調書と基金積立状況だけ（監査委員の基金の意見書は監査・検査）
  assert.equal(m.groups.find(g => g.use === 'fund')?.count, 21);
  assert.ok(!index.sources.find(s => s.id === 'r7-kansa-kikin')?.use?.includes('fund'));
});
