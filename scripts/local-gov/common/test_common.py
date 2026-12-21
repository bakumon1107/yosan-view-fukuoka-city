"""scripts/local-gov/common の単体テスト（kan 直接指定・差し引きなし・金額パース）。"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from common import general_fund, parse_util


def test_parse_amount_sen():
    assert parse_util.parse_amount_sen("426,320,009") == 426_320_009_000
    assert parse_util.parse_amount_sen("△ 336,000") == -336_000_000
    assert parse_util.parse_amount_sen("－") == 0
    assert parse_util.parse_amount_sen("１，０００") == 1_000_000


def test_build_kan_only_without_residual():
    rows = [
        {"id": "general/revenue/1", "account": "general", "side": "revenue",
         "kan": {"no": 1, "name": "市税"}, "amount": {"v": 500_000, "src": "text"}},
        {"id": "general/revenue/18", "account": "general", "side": "revenue",
         "kan": {"no": 18, "name": "国庫支出金"}, "amount": {"v": 200_000, "src": "text"}},
        {"id": "general/revenue/19", "account": "general", "side": "revenue",
         "kan": {"no": 19, "name": "県支出金"}, "amount": {"v": 100_000, "src": "text"}},
        {"id": "general/revenue/24", "account": "general", "side": "revenue",
         "kan": {"no": 24, "name": "諸収入"}, "amount": {"v": 100_000, "src": "text"}},
        {"id": "general/revenue/25", "account": "general", "side": "revenue",
         "kan": {"no": 25, "name": "市債"}, "amount": {"v": 100_000, "src": "text"}},
        {"id": "general/expense/1", "account": "general", "side": "expense",
         "kan": {"no": 1, "name": "議会費"}, "amount": {"v": 1_000_000, "src": "text"},
         "funding": {
             "national": {"v": 300_000, "src": "text"},
             "bond": {"v": 100_000, "src": "text"},
             "other": {"v": 70_000, "src": "text"},
             "general": {"v": 530_000, "src": "text"},
         }},
    ]
    table = {
        "確認日": "2026-12-21",
        "款そのもの": [1],
        "組み替え": [
            {"label": "諸収入（宝くじ収入など）", "kan": 24, "額": 30, "basis": "matched"},
        ],
        "歳入の款と財源": {"国庫支出金": "national", "県支出金": "national", "市債": "bond"},
        "注": ["総括表の注に記載の一般財源内訳"],
    }
    gf, fails = general_fund.build(rows, table)
    assert fails == []
    assert gf is not None
    assert gf["total"] == 530_000
    assert [r["basis"] for r in gf["rows"]] == ["revenue_kan", "matched"]
    assert not any(f.get("estimated") for f in gf["flows"])
    by_funding = {}
    for f in gf["flows"]:
        by_funding[f["funding"]] = by_funding.get(f["funding"], 0) + f["amount"]
    assert by_funding == {"national": 300_000, "bond": 100_000, "other": 70_000, "general": 530_000}


def test_build_kan_only_rejects_nonzero_residual_when_omitted():
    rows = [
        {"id": "general/revenue/1", "account": "general", "side": "revenue",
         "kan": {"no": 1, "name": "市税"}, "amount": {"v": 500_000, "src": "text"}},
        {"id": "general/expense/1", "account": "general", "side": "expense",
         "kan": {"no": 1, "name": "議会費"}, "amount": {"v": 510_000, "src": "text"},
         "funding": {
             "national": {"v": 0, "src": "text"},
             "bond": {"v": 0, "src": "text"},
             "other": {"v": 0, "src": "text"},
             "general": {"v": 510_000, "src": "text"},
         }},
    ]
    table = {"確認日": "2026-12-21", "款そのもの": [1], "組み替え": [], "注": []}
    gf, fails = general_fund.build(rows, table)
    assert gf is None
    assert any("差し引きなし指定" in msg for msg in fails)
