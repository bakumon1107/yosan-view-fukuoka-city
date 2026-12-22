'use client';

/**
 * 外部の事務事業評価サイトの個別事業一覧（evaluation-projects.json）の読み込みフック。
 * index.json に external_links.evaluation.projects_file がない自治体では何も取得しない。
 */
import { useEffect, useState } from 'react';
import { withBasePath } from '@/app/lib/local-gov/site-edition';
import type { LocalEvaluationProjectsFile, LocalGovIndex } from '@/types/local-gov';

const cache = new Map<string, LocalEvaluationProjectsFile | null>();

export function useLocalEvaluationProjects(gov: string, index: LocalGovIndex | null): LocalEvaluationProjectsFile | null {
  const fileName = index?.external_links?.evaluation?.projects_file ?? null;
  const cacheKey = fileName ? `${gov}/${fileName}` : null;
  const [data, setData] = useState<LocalEvaluationProjectsFile | null>(() => (cacheKey ? cache.get(cacheKey) ?? null : null));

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
      .then(res => (res.ok ? (res.json() as Promise<LocalEvaluationProjectsFile>) : null))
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
