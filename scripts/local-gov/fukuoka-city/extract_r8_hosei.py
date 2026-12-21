#!/usr/bin/env python3
"""福岡市 令和8年度6月補正予算（段階4: 総括表・款単位）の抽出と検算。

入力 PDF（リポジトリ外 `~/data/fukuoka-city/pdf/R8nendo6gatsuhosei_setsumeisyo.pdf`）:
- p.3: 一般会計 歳入総括表（補正前の額・補正額・計）
- p.4: 一般会計 歳出総括表（補正前の額・補正額・計・財源内訳・注の一般財源内訳）

出力:
- public/data/local-gov/fukuoka-city/2026-supplementary-1.json（granularity: 'kan'）
- public/data/local-gov/fukuoka-city/index.json の datasets・sources を更新
"""
import argparse
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
LOCAL_GOV_DIR = os.path.dirname(HERE)
REPO_ROOT = os.path.dirname(os.path.dirname(LOCAL_GOV_DIR))
if LOCAL_GOV_DIR not in sys.path:
    sys.path.insert(0, LOCAL_GOV_DIR)

from common import general_fund, parse_util  # noqa: E402

PDF_DIR_DEFAULT = os.path.expanduser("~/data/fukuoka-city/pdf")
PDF_NAME = "R8nendo6gatsuhosei_setsumeisyo.pdf"
SOURCE_ID = "r8-hosei-6gatsu"
FILE_NAME = "2026-supplementary-1.json"

AMT_RE = re.compile(r"(?:△\s*[\d,]+|[\d,]+|[－-])")


def pdftotext_page(pdf_path: str, page: int) -> str:
    res = subprocess.run(
        ["pdftotext", "-enc", "UTF-8", "-layout", "-f", str(page), "-l", str(page), pdf_path, "-"],
        check=True,
        capture_output=True,
        text=True,
    )
    return res.stdout


def clean_name(s: str) -> str:
    return re.sub(r"\s+", "", parse_util.normalize_text(s))


def parse_hosei_revenue(text: str) -> tuple[list[dict], tuple[int, int, int]]:
    lines = text.splitlines()
    rows = []
    totals = None
    for i, raw in enumerate(lines):
        norm = parse_util.normalize_text(raw)
        if "歳" in norm and "入" in norm and "合" in norm and "計" in norm:
            amts = AMT_RE.findall(norm)
            if len(amts) == 3:
                totals = tuple(parse_util.parse_amount_sen(a) for a in amts)
            continue
        if not raw.lstrip().startswith("("):
            continue
        m = re.match(r"^\s*\((\d+)\)\s*(.*)$", norm)
        if not m:
            continue
        no, rest = int(m.group(1)), m.group(2)
        amts = AMT_RE.findall(rest)
        if len(amts) != 3:
            raise ValueError(f"歳入補正総括表の金額列が3つでない: {raw!r}")
        name = clean_name(rest[:rest.index(amts[0])])
        if not name:
            name = clean_name(lines[i - 1]) + clean_name(lines[i + 1])
        before, amount, after = (parse_util.parse_amount_sen(a) for a in amts)
        if before + amount != after:
            raise ValueError(f"歳入 {no}款 {name}: 補正前({before}) + 補正額({amount}) != 計({after})")
        rows.append({
            "id": f"general/revenue/{no}",
            "account": "general",
            "side": "revenue",
            "kan": {"no": no, "name": name, "name_src": "text"},
            "before": {"v": before, "src": "text"},
            "amount": {"v": amount, "src": "text"},
            "after": {"v": after, "src": "text"},
            "pages": [{"source": SOURCE_ID, "page": 3}],
        })
    if totals is None:
        raise ValueError("歳入補正総括表の合計行が見つからない")
    return rows, totals


def parse_hosei_expense(text: str) -> tuple[list[dict], tuple[int, ...]]:
    lines = text.splitlines()
    rows = []
    totals = None
    for i, raw in enumerate(lines):
        norm = parse_util.normalize_text(raw)
        if "（注）" in raw or "(注)" in norm:
            break
        if "歳" in norm and "出" in norm and "合" in norm and "計" in norm:
            amts = AMT_RE.findall(norm)
            if len(amts) == 7:
                totals = tuple(parse_util.parse_amount_sen(a) for a in amts)
            continue
        if not raw.lstrip().startswith("("):
            continue
        m = re.match(r"^\s*\((\d+)\)\s*(.*)$", norm)
        if not m:
            continue
        no, rest = int(m.group(1)), m.group(2)
        amts = AMT_RE.findall(rest)
        if len(amts) != 7:
            raise ValueError(f"歳出補正総括表の金額列が7つでない: {raw!r}")
        name = clean_name(rest[:rest.index(amts[0])])
        if not name:
            name = clean_name(lines[i - 1]) + clean_name(lines[i + 1])
        before, amount, after, nat, bond, other, gen = (parse_util.parse_amount_sen(a) for a in amts)
        if before + amount != after:
            raise ValueError(f"歳出 {no}款 {name}: 補正前({before}) + 補正額({amount}) != 計({after})")
        if nat + bond + other + gen != amount:
            raise ValueError(f"歳出 {no}款 {name}: 財源合計 != 補正額({amount})")
        rows.append({
            "id": f"general/expense/{no}",
            "account": "general",
            "side": "expense",
            "kan": {"no": no, "name": name, "name_src": "text"},
            "before": {"v": before, "src": "text"},
            "amount": {"v": amount, "src": "text"},
            "after": {"v": after, "src": "text"},
            "funding": {
                "national": {"v": nat, "src": "text"},
                "bond": {"v": bond, "src": "text"},
                "other": {"v": other, "src": "text"},
                "general": {"v": gen, "src": "text"},
            },
            "pages": [{"source": SOURCE_ID, "page": 4}],
        })
    if totals is None:
        raise ValueError("歳出補正総括表の合計行が見つからない")
    return rows, totals


def export_r8_hosei(pdf_dir: str, out_dir: str) -> None:
    pdf_path = os.path.join(pdf_dir, PDF_NAME)
    rev_all, rev_totals = parse_hosei_revenue(pdftotext_page(pdf_path, 3))
    exp_all, exp_totals = parse_hosei_expense(pdftotext_page(pdf_path, 4))

    # 1. 当初予算との鎖の検算（補正前の額 == 当初予算の額）
    with open(os.path.join(out_dir, "2026-initial.json"), encoding="utf-8") as f:
        initial = json.load(f)
    init_by_id = {r["id"]: r["amount"]["v"] for r in initial["rows"]}
    for r in rev_all + exp_all:
        want_before = init_by_id.get(r["id"])
        if want_before != r["before"]["v"]:
            raise ValueError(f"{r['id']}: 補正前({r['before']['v']}) != 当初({want_before})")

    # 2. 縦計検算
    if (
        sum(r["before"]["v"] for r in rev_all),
        sum(r["amount"]["v"] for r in rev_all),
        sum(r["after"]["v"] for r in rev_all),
    ) != rev_totals:
        raise ValueError("歳入補正の縦計が一致しない")
    if (
        sum(r["before"]["v"] for r in exp_all),
        sum(r["amount"]["v"] for r in exp_all),
        sum(r["after"]["v"] for r in exp_all),
        sum(r["funding"]["national"]["v"] for r in exp_all),
        sum(r["funding"]["bond"]["v"] for r in exp_all),
        sum(r["funding"]["other"]["v"] for r in exp_all),
        sum(r["funding"]["general"]["v"] for r in exp_all),
    ) != exp_totals:
        raise ValueError("歳出補正の縦計が一致しない")
    if rev_totals != exp_totals[:3]:
        raise ValueError("歳入・歳出の補正合計が一致しない")

    # 補正額がある款だけを差分行として持つ
    moved_rev = [r for r in rev_all if r["amount"]["v"] != 0]
    moved_exp = [r for r in exp_all if r["amount"]["v"] != 0]
    rows = moved_rev + moved_exp

    # 3. 歳入の款 → 財源 の帯を生成（p.4 の注に明記: 22款 繰入金 60,664千円 = 財政調整基金繰入金 → 一般財源）
    with open(general_fund.table_path(HERE, 2026, "initial"), encoding="utf-8") as f:
        table = json.load(f)
    flows, fails = general_fund.build_supplementary_flows(rows, table, general_overrides={22: 60_664_000})
    if fails or flows is None:
        raise ValueError("supplementary_flows 検算失敗:\n" + "\n".join(fails))

    sup_file = {
        "schema_version": 1,
        "gov_id": "fukuoka-city",
        "year": 2026,
        "year_label": "令和8年度",
        "basis": "supplementary",
        "granularity": "kan",
        "supplementary": {"round": "6月補正", "kind": "定例"},
        "unit_source": "千円",
        "accounts": [{"id": "general", "kind": "general", "name": "一般会計"}],
        "rows": rows,
        "supplementary_flows": flows,
        "checks": {
            "rows": len(rows),
            "all_ok": len(rows),
            "rules": {"funding": len(moved_exp), "before_plus_amount": len(rows)},
            "external": {
                "補正前_当初予算": f"全{len(rev_all) + len(exp_all)}款 一致",
                "歳出財源内訳_歳入振り分け": "国県支出金・地方債・その他・一般財源の4区分すべて差 0 円で一致",
            },
        },
    }

    with open(os.path.join(out_dir, FILE_NAME), "w", encoding="utf-8") as f:
        json.dump(sup_file, f, ensure_ascii=False, indent=2)
        f.write("\n")

    # sources.json と index.json を更新
    sources_path = os.path.join(HERE, "sources.json")
    with open(sources_path, encoding="utf-8") as f:
        sources = json.load(f)
    sup_source = {
        "id": SOURCE_ID,
        "title": "令和8年度6月 一般会計及び特別会計補正予算案説明書",
        "url": "https://www.city.fukuoka.lg.jp/shisei/zaisei-kifu/zaisei-yosan/yosan-r08.html",
        "sha256": "2d59c9fb936436b9c221c7ca51bd41114528b05de4ca4d847f12cf93041b6dc5",
        "retrieved": "2026-12-04",
        "use": ["supplementary"],
    }
    sources = [s for s in sources if s["id"] != SOURCE_ID] + [sup_source]
    with open(sources_path, "w", encoding="utf-8") as f:
        json.dump(sources, f, ensure_ascii=False, indent=2)
        f.write("\n")

    index_path = os.path.join(out_dir, "index.json")
    with open(index_path, encoding="utf-8") as f:
        index = json.load(f)
    ds_entry = {
        "year": 2026,
        "label": "令和8年度 6月補正",
        "basis": "supplementary",
        "file": FILE_NAME,
        "status": "verified",
    }
    index["datasets"] = [d for d in index["datasets"] if d["file"] != FILE_NAME] + [ds_entry]
    index["sources"] = sources
    with open(index_path, "w", encoding="utf-8") as f:
        json.dump(index, f, ensure_ascii=False, indent=2)
        f.write("\n")

    print(f"OK: 6月補正 {len(moved_rev)} revenue + {len(moved_exp)} expense kans, delta=+{rev_totals[1]:,} yen, flows={len(flows)}")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--pdf-dir", default=PDF_DIR_DEFAULT)
    p.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "public", "data", "local-gov", "fukuoka-city"))
    args = p.parse_args()
    export_r8_hosei(args.pdf_dir, args.out_dir)


if __name__ == "__main__":
    main()
