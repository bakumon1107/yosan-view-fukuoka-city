'use client';

/**
 * 「データについて」の資料と画面の関連図。
 * 上に資料のまとまり（点数つき）を並べ、その下に画面ごとのカードで「元の資料」と、その資料を何に使うかを出す。
 * 資料に乗せる・フォーカスすると、その資料を元にしている画面のカードと、カードの中のその資料を濃くする（資料どうしのつながりが見える）。
 * 設計: docs/local-gov/tasks/20261206_1538_関連図を資料どうしのつながりと画面の図にする設計.md
 */
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import type { SourceMap, ViewId, ViewOrigin } from '@/app/lib/local-gov/source-map';
import type { SourceUse } from '@/types/local-gov';

/** まとまりの色（印・枠・面）。強い色は「来た見方」の画面だけに使う */
const GROUP_COLOR: Record<SourceUse, string> = {
  initial: '#8b7fd0',
  supplementary: '#c08ad3',
  settlement: '#6fa6d6',
  names: '#8c96a1',
  fund: '#45a58b',
  indicator: '#d0954a',
  audit: '#d07d7d',
};

export function SourceViewCards({
  gov,
  map,
  origin,
  checkLine,
  onPickGroup,
}: {
  gov: string;
  map: SourceMap;
  /** 来た見方（その基準の画面のカードを強調し、画面の行き先の年度・かんたんの図の基準に使う） */
  origin: ViewOrigin;
  /** 検算の結果の一言（「目 1,107 件のうち 1,107 件で、行った検算がすべて一致」など） */
  checkLine?: string;
  /** 資料のまとまりを押したとき（資料の一覧を絞り込んで、そこへ移る） */
  onPickGroup: (use: SourceUse) => void;
}) {
  const [active, setActive] = useState<SourceUse | null>(null);
  const current: ViewId = origin.basis;
  const hover = (use: SourceUse) => ({
    onMouseEnter: () => setActive(use),
    onMouseLeave: () => setActive(null),
    onFocus: () => setActive(use),
    onBlur: () => setActive(null),
  });

  return (
    <div className="space-y-4">
      {/* 資料のまとまり */}
      <div>
        <p className="mb-2 text-[11px] font-bold tracking-wide text-mirai-text-muted">県などの資料（押すと下の一覧でその資料に色を付けます）</p>
        <div className="flex flex-wrap gap-2">
          {map.groups.map(g => (
            <button
              key={g.use}
              type="button"
              onClick={() => onPickGroup(g.use)}
              title={g.how}
              className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition motion-safe:hover:-translate-y-0.5 hover:shadow-md ${
                active && active !== g.use ? 'opacity-40' : ''
              }`}
              style={{ background: `${GROUP_COLOR[g.use]}1f`, borderColor: `${GROUP_COLOR[g.use]}80` }}
              {...hover(g.use)}
            >
              <Mark color={GROUP_COLOR[g.use]} />
              {g.label}
              <span className="tabular-nums" style={{ color: GROUP_COLOR[g.use] }}>
                {g.count}
                <span className="ml-0.5 text-[10px] font-normal text-mirai-text-muted">点</span>
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* 画面ごとのカード */}
      <div>
        <p className="mb-2 text-[11px] font-bold tracking-wide text-mirai-text-muted">このサイトの画面と、その元の資料</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {map.views.map(v => {
            const isCurrent = v.id === current;
            const uses = active ? v.parts.some(p => p.use === active) : true;
            return (
              <div
                key={v.id}
                className={`flex flex-col overflow-hidden rounded-2xl border transition ${
                  isCurrent ? 'border-primary shadow-md' : 'border-primary/25'
                } ${uses ? '' : 'opacity-35'}`}
              >
                <Link
                  href={v.href(gov, origin)}
                  className={`flex items-center gap-2 px-3 py-2 text-sm font-bold transition hover:brightness-95 ${
                    isCurrent ? 'bg-primary text-white' : 'bg-primary/[0.08] text-mirai-text'
                  }`}
                >
                  <span aria-hidden className="flex h-6 w-6 shrink-0 items-center justify-center">
                    <ViewIcon id={v.id} />
                  </span>
                  <span className="min-w-0 flex-1">
                    {v.label}
                    {isCurrent && <span className="ml-2 text-[10px] font-normal text-white/85">今見ているデータ</span>}
                  </span>
                  <span aria-hidden className={isCurrent ? 'text-white/85' : 'text-primary-accent'}>
                    →
                  </span>
                </Link>
                <ul className="flex-1 space-y-1 bg-card px-3 py-2">
                  {v.parts.map((p, i) => {
                    const g = map.groups.find(x => x.use === p.use)!;
                    const lit = active === p.use;
                    return (
                      <li key={`${p.use}-${i}`} className="flex items-center gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => onPickGroup(p.use)}
                          title={g.how}
                          className={`flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-bold transition ${
                            lit ? 'ring-2 ring-offset-1' : ''
                          }`}
                          style={{
                            background: lit ? `${GROUP_COLOR[p.use]}40` : `${GROUP_COLOR[p.use]}1a`,
                            borderColor: `${GROUP_COLOR[p.use]}80`,
                            ['--tw-ring-color' as string]: GROUP_COLOR[p.use],
                          }}
                          {...hover(p.use)}
                        >
                          <Mark color={GROUP_COLOR[p.use]} />
                          {g.label}
                        </button>
                        <span className="text-mirai-text-muted">{p.role}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      </div>

      {checkLine && (
        <p className="flex items-center gap-2 rounded-full bg-primary/10 px-4 py-2 text-xs">
          <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-[11px] text-white">
            ✓
          </span>
          <span>
            読み取った数字は、資料の合計と突き合わせる検算で確かめています（合わない箇所が残ったデータは、画面に注意を出します）。{checkLine}
          </span>
        </p>
      )}
    </div>
  );
}

function Mark({ color }: { color: string }) {
  return <span aria-hidden className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />;
}

const ICON = { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

function ViewIcon({ id }: { id: ViewId }): ReactNode {
  if (id === 'funds')
    return (
      <svg {...ICON}>
        <ellipse cx="8" cy="4" rx="5" ry="2" />
        <path d="M3 4v4c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8v4c0 1.1 2.2 2 5 2s5-.9 5-2V8" />
      </svg>
    );
  if (id === 'indicators')
    return (
      <svg {...ICON}>
        <path d="M2 13.5h12M4 11V8M7 11V5M10 11V7M13 11V3" />
      </svg>
    );
  // サンキー図の見方（当初・補正後・決算・かんたん）: 流れる帯
  return (
    <svg {...ICON}>
      <path d="M1.5 3.5c6 0 6 6 13 6M1.5 7c5 0 6 5.5 13 5.5M1.5 11c4 0 6-7.5 13-7.5" />
    </svg>
  );
}
