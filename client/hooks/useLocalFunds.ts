'use client';

/**
 * 独立した基金ファイル（index.json の funds が指す funds.json）を読む。
 * ファイルのない自治体（決算ファイル内の funds を使う福岡県など）は none を返す。
 * 設計: docs/local-gov/tasks/20261221_1340_段階2_基金の汎用化設計.md
 */
import { useEffect, useState } from 'react';
import { withBasePath } from '@/app/lib/local-gov/site-edition';
import { LOCAL_GOV_SCHEMA_VERSION, type LocalFundsFile, type LocalGovIndex } from '@/types/local-gov';

export type LocalFundsState =
  | { status: 'loading' }
  | { status: 'none' }
  | { status: 'error'; message: string }
  | { status: 'ready'; file: LocalFundsFile; index: LocalGovIndex };

const GOV_ID = /^[a-z0-9-]+$/;
const FILE_NAME = /^[a-z0-9-]+\.json$/;

export function useLocalFunds(gov: string): LocalFundsState {
  const [state, setState] = useState<LocalFundsState>({ status: 'loading' });
  useEffect(() => {
    if (!GOV_ID.test(gov)) {
      setState({ status: 'error', message: '自治体の指定が正しくありません' });
      return;
    }
    let cancelled = false;
    setState({ status: 'loading' });
    (async () => {
      try {
        const base = withBasePath(`/data/local-gov/${gov}`);
        const indexRes = await fetch(`${base}/index.json`);
        if (!indexRes.ok) throw new Error('この自治体のデータはまだありません');
        const index = (await indexRes.json()) as LocalGovIndex;
        if (!index.funds || !FILE_NAME.test(index.funds)) {
          if (!cancelled) setState({ status: 'none' });
          return;
        }
        const res = await fetch(`${base}/${index.funds}`);
        if (!res.ok) throw new Error('基金のデータを読み込めませんでした');
        const file = (await res.json()) as LocalFundsFile;
        if (file.schema_version !== LOCAL_GOV_SCHEMA_VERSION) throw new Error('データの形式の版がこの画面と合いません');
        if (!cancelled) setState({ status: 'ready', file, index });
      } catch (e) {
        if (!cancelled) setState({ status: 'error', message: e instanceof Error ? e.message : String(e) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [gov]);
  return state;
}
