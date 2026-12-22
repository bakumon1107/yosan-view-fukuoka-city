#!/usr/bin/env python3
"""福岡市データの抽出・検算を手元の原本（~/data/fukuoka-city）で全部流し、
各ステップの出力要約（行数・会計数・総額・基金数・指標最新値）を期待値と比べる回帰テスト。

原本（PDF・総務省 Excel）はリポジトリに入れないので、置き場所を環境変数 FUKUOKA_CITY_DATA
（省略時は ~/data/fukuoka-city）で渡す。原本がない環境ではテストを飛ばして正常終了する。

    python3 -P scripts/local-gov/fukuoka-city/tests/regression.py          # 期待値と比べる
    python3 -P scripts/local-gov/fukuoka-city/tests/regression.py --update # 期待値を書き換える
    python3 -P -m pytest scripts/local-gov/fukuoka-city/tests              # pytest からも流れる
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
CITY_DIR = os.path.dirname(HERE)
REPO_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(CITY_DIR)))
PUBLIC_DATA = os.path.join(REPO_ROOT, "public", "data", "local-gov", "fukuoka-city")
EXPECTED = os.path.join(HERE, "expected", "regression.json")

DATA_DIR_DEFAULT = os.path.expanduser("~/data/fukuoka-city")


def _summarize_budget(path: str) -> dict:
    with open(path, encoding="utf-8") as f:
        d = json.load(f)
    gen_exp = sum(r["amount"]["v"] for r in d["rows"] if r["account"] == "general" and r["side"] == "expense" and r["amount"]["v"] is not None)
    gen_rev = sum(r["amount"]["v"] for r in d["rows"] if r["account"] == "general" and r["side"] == "revenue" and r["amount"]["v"] is not None)
    all_exp = sum(r["amount"]["v"] for r in d["rows"] if r["side"] == "expense" and r["amount"]["v"] is not None)
    summary = {
        "basis": d["basis"],
        "accounts": len(d["accounts"]),
        "rows": len(d["rows"]),
        "gen_exp": gen_exp,
        "gen_rev": gen_rev,
        "all_exp": all_exp,
        "checks_ok": d["checks"]["all_ok"],
        "checks_inferred": d["checks"].get("inferred", 0),
    }
    if "revenue_by_kan" in d:
        summary["revenue_by_kan"] = len(d["revenue_by_kan"])
        summary["revenue_collected"] = sum(r["amount"]["v"] for r in d["revenue_by_kan"] if r["amount"]["v"] is not None)
    if "settlement_by_setsu" in d:
        summary["settlement_by_setsu"] = len(d["settlement_by_setsu"])
    return summary


def run_all(data_dir: str) -> dict:
    pdf_dir = os.path.join(data_dir, "pdf")
    soumu_dir = os.path.join(data_dir, "soumu")
    if not os.path.isdir(pdf_dir) or not os.path.isdir(soumu_dir):
        return {}

    steps = [
        ("r8_detail", "extract_r8_detail.py", ["--pdf-dir", pdf_dir, "--out-dir", "{out}"]),
        ("r8_hosei", "extract_r8_hosei.py", ["--pdf-dir", pdf_dir, "--out-dir", "{out}"]),
        ("funds", "extract_funds.py", ["--pdf-dir", pdf_dir, "--out-dir", "{out}"]),
        ("r7_settlement", "extract_r7_settlement.py", ["--pdf-dir", pdf_dir, "--out-dir", "{out}"]),
        ("fiscal", "extract_fiscal.py", ["--soumu-dir", soumu_dir, "--pdf-dir", pdf_dir, "--out-dir", "{out}"]),
    ]

    with tempfile.TemporaryDirectory(prefix="fukuoka-city-reg-") as tmp:
        shutil.copy2(os.path.join(PUBLIC_DATA, "index.json"), os.path.join(tmp, "index.json"))
        stdout_by_step: dict[str, list[str]] = {}
        for name, script, raw_args in steps:
            args = [a.replace("{out}", tmp) for a in raw_args]
            res = subprocess.run(
                [sys.executable, os.path.join(CITY_DIR, script), *args],
                check=True,
                capture_output=True,
                text=True,
            )
            stdout_by_step[name] = [line.strip() for line in res.stdout.splitlines() if line.strip()]

        with open(os.path.join(tmp, "funds.json"), encoding="utf-8") as f:
            funds = json.load(f)["funds"]
        with open(os.path.join(tmp, "fiscal-indicators.json"), encoding="utf-8") as f:
            fiscal = json.load(f)

        return {
            "steps": stdout_by_step,
            "datasets": {
                fn: _summarize_budget(os.path.join(tmp, fn))
                for fn in (
                    "2026-initial.json",
                    "2026-supplementary-1.json",
                    "2026-supplementary-2.json",
                    "2026-supplementary-3.json",
                    "2025-settlement.json",
                )
            },
            "funds": {
                "as_of": funds["as_of"],
                "items": len(funds["items"]),
                "total_end": sum(it["end"] for it in funds["items"]),
            },
            "fiscal": {
                "years": len(fiscal["indicators"][0]["values"]),
                "reserve_years": len(fiscal.get("reserve", {}).get("history", [])),
                "audits": len(fiscal.get("audits", [])),
            },
        }


def test_regression() -> None:
    data_dir = os.environ.get("FUKUOKA_CITY_DATA", DATA_DIR_DEFAULT)
    if not os.path.isdir(os.path.join(data_dir, "pdf")):
        return
    actual = run_all(data_dir)
    with open(EXPECTED, encoding="utf-8") as f:
        expected = json.load(f)
    assert actual == expected, f"回帰テストの差分:\nactual={json.dumps(actual, ensure_ascii=False, indent=2)}\nexpected={json.dumps(expected, ensure_ascii=False, indent=2)}"


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--data-dir", default=os.environ.get("FUKUOKA_CITY_DATA", DATA_DIR_DEFAULT))
    p.add_argument("--update", action="store_true")
    args = p.parse_args()

    if not os.path.isdir(os.path.join(args.data_dir, "pdf")):
        print(f"SKIP: 原本ディレクトリが見つかりません ({args.data_dir}/pdf)")
        return

    actual = run_all(args.data_dir)
    if args.update:
        os.makedirs(os.path.dirname(EXPECTED), exist_ok=True)
        with open(EXPECTED, "w", encoding="utf-8") as f:
            json.dump(actual, f, ensure_ascii=False, indent=2)
            f.write("\n")
        print(f"UPDATED: {EXPECTED}")
        return

    with open(EXPECTED, encoding="utf-8") as f:
        expected = json.load(f)
    if actual != expected:
        print("FAIL: 期待値と一致しません", file=sys.stderr)
        print(json.dumps(actual, ensure_ascii=False, indent=2), file=sys.stderr)
        sys.exit(1)
    print(f"OK: 全 {len(actual['steps'])} ステップ・{len(actual['datasets'])} データセットが expected/regression.json と完全一致")


if __name__ == "__main__":
    main()
