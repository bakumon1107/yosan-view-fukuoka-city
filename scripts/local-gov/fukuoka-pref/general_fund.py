"""一般財源の中身と歳入の款 → 財源 の帯の生成（共通モジュール `scripts/local-gov/common/general_fund.py` を再エクスポート）。"""
import os
import sys

_LOCAL_GOV_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _LOCAL_GOV_DIR not in sys.path:
    sys.path.insert(0, _LOCAL_GOV_DIR)

from common.general_fund import (  # noqa: E402, F401
    FUNDING_KEYS,
    build,
    build_flows,
    build_for,
    build_supplementary_flows,
    table_path,
)
