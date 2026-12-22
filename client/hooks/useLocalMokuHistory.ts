'use client';

/**
 * 目・事項の複数年度推移（moku-history.json）の読み込みフック。
 * index.json に moku_history がない自治体では何も取得しない。
 */
import { useEffect, useState } from 'react';
import type { LocalGovIndex, LocalMokuHistoryFile, MokuRow } from '@/types/local-gov';
import { withBasePath } from '@/app/lib/local-gov/site-edition';

const cache = new Map<string, LocalMokuHistoryFile | null>();

export function mokuHistoryKey(row: MokuRow): string | null {
  if (!row.kou || !row.moku) return null;
  return `${row.account}/${row.side}/${row.kan.name}/${row.kou.name}/${row.moku.name}`;
}

export function useLocalMokuHistory(gov: string, index: LocalGovIndex | null): LocalMokuHistoryFile | null {
  const fileName = index?.moku_history ?? null;
  const cacheKey = fileName ? `${gov}/${fileName}` : null;
  const [data, setData] = useState<LocalMokuHistoryFile | null>(() => (cacheKey ? cache.get(cacheKey) ?? null : null));

  useEffect(() => {
    if (!cacheKey || !fileName) {
      setData(null);
      return;
    }
    if (cache.has(cacheKey)) {
      setData(cache.get(cacheKey) ?? null);
      return;
    }
    let cancelled = false;
    fetch(withBasePath(`/data/local-gov/${gov}/${fileName}`))
      .then(res => (res.ok ? (res.json() as Promise<LocalMokuHistoryFile>) : null))
      .then(json => {
        cache.set(cacheKey, json);
        if (!cancelled) setData(json);
      })
      .catch(() => {
        cache.set(cacheKey, null);
        if (!cancelled) setData(null);
      });
    return () => {
      cancelled = true;
    };
  }, [gov, fileName, cacheKey]);

  return data;
}
