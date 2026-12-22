#!/usr/bin/env bash
# 予算ビュー（地方版）の共通コアを upstream（既定: upstream/local-main）から安全に取り込むスクリプト。
# 自治体固有のデータ（public/data/local-gov/）・抽出スクリプト・site.ts・README.md・ワークフローは上書きしない。
#
# 使い方:
#   bash scripts/local-gov/sync-upstream.sh --dry-run
#   bash scripts/local-gov/sync-upstream.sh [remote] [branch]
set -euo pipefail

DRY_RUN=0
if [[ "${1:-}" == "--dry-run" ]]; then
  DRY_RUN=1
  shift
fi

REMOTE="${1:-upstream}"
BRANCH="${2:-local-main}"
REF="${REMOTE}/${BRANCH}"

# 共通コアのパス一覧（site.ts と各自治体固有ディレクトリは意図的に除外）
SHARED_PATHS=(
  "app/local"
  "app/lib/local-gov/breakdown.ts"
  "app/lib/local-gov/fiscal.ts"
  "app/lib/local-gov/funds.ts"
  "app/lib/local-gov/graph-view.ts"
  "app/lib/local-gov/graph.ts"
  "app/lib/local-gov/simple-flow.ts"
  "app/lib/local-gov/source-map.ts"
  "app/lib/local-gov/summary.ts"
  "app/lib/local-gov/supplement-diff.ts"
  "app/lib/local-gov/supplement.ts"
  "app/lib/local-gov/totals.ts"
  "app/lib/local-gov/validate.ts"
  "client/components/local-gov"
  "client/hooks/useElementWidth.ts"
  "client/hooks/useLocalBudget.ts"
  "client/hooks/useLocalFiscal.ts"
  "client/hooks/useLocalFunds.ts"
  "client/hooks/useLocalMokuHistory.ts"
  "client/hooks/useLocalEvaluationProjects.ts"
  "client/hooks/useMediaQuery.ts"
  "client/lib/local-gov-labels.ts"
  "client/lib/local-gov-tooltip.ts"
  "client/lib/local-gov-yen.ts"
  "types/local-gov.ts"
  "scripts/local-gov/common"
  "scripts/local-gov/assemble-pages.mjs"
  "scripts/local-gov/pages-allowlist.mjs"
  "scripts/local-gov/sync-upstream.sh"
  "docs/local-gov/knowhow"
)

if ! git remote get-url "${REMOTE}" >/dev/null 2>&1; then
  echo "エラー: remote '${REMOTE}' が登録されていません。" >&2
  echo "  git remote add ${REMOTE} https://github.com/bakumon1107/yosan-view-fukuoka-pref.git" >&2
  exit 1
fi

git fetch "${REMOTE}" "${BRANCH}"

if [[ "${DRY_RUN}" -eq 1 ]]; then
  echo "=== DRY RUN: ${REF} との共通コア差分 ==="
  git diff --stat "HEAD..${REF}" -- "${SHARED_PATHS[@]}"
  echo ""
  echo "=== 参考: site.ts の差分（自動上書き対象外・必要なら手動反映） ==="
  git diff --stat "HEAD..${REF}" -- "app/lib/local-gov/site.ts" || true
  exit 0
fi

if [[ -n "$(git status --porcelain)" ]]; then
  echo "エラー: 作業ツリーに未コミットの変更があります。先に commit または stash してください。" >&2
  exit 1
fi

echo "共通コアを ${REF} から取り込みます..."
git checkout "${REF}" -- "${SHARED_PATHS[@]}"

echo ""
echo "取り込み完了。次に以下を実行して確認してください:"
echo "  git diff --stat --staged"
echo "  npm run typecheck && npm run lint && npm test"
echo ""
echo "※ app/lib/local-gov/site.ts は自治体設定を含むため自動上書きしていません。"
echo "  必要があれば 'git diff HEAD..${REF} -- app/lib/local-gov/site.ts' で差分を確認してください。"
