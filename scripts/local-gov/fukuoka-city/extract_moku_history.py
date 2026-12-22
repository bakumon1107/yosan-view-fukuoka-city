#!/usr/bin/env python3
"""福岡市 当初予算の目・事項 過去推移（R5〜R8: 2023〜2026年度）の抽出と検算。

入力:
- public/data/local-gov/fukuoka-city/2026-initial.json（R8・検証済み）
- ~/data/fukuoka-city/pdf/history/reiwa{7,6,5}nentousho_setsumeisho1.pdf（R7・R6・R5 一般会計）

出力:
- public/data/local-gov/fukuoka-city/moku-history.json（LocalMokuHistoryFile）
- public/data/local-gov/fukuoka-city/index.json の moku_history・sources を更新
"""
import argparse
import hashlib
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
LOCAL_GOV_DIR = os.path.dirname(HERE)
REPO_ROOT = os.path.dirname(os.path.dirname(LOCAL_GOV_DIR))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
if LOCAL_GOV_DIR not in sys.path:
    sys.path.insert(0, LOCAL_GOV_DIR)

from extract_r8_detail import parse_expense_detail, parse_revenue_detail  # noqa: E402
from extract_r8_initial import parse_setsumeisho_expense, parse_setsumeisho_revenue, pdftotext_page  # noqa: E402

HISTORY_PDF_DIR_DEFAULT = os.path.expanduser("~/data/fukuoka-city/pdf/history")

PAST_YEARS = [
    {
        "year": 2023,
        "label": "令和5年度",
        "source_id": "r5-setsumeisho1",
        "title": "令和5年度 一般会計及び特別会計予算案説明書（その一）",
        "url": "https://www.city.fukuoka.lg.jp/zaisei/zaisei/shisei/5Ntoushoyosanan.html",
        "pdf": "reiwa5nentousho_setsumeisho1.pdf",
        "summary_rev_page": 39,
        "summary_exp_page": 40,
        "rev_pages": (41, 133),
        "exp_pages": (134, 487),
    },
    {
        "year": 2024,
        "label": "令和6年度",
        "source_id": "r6-setsumeisho1",
        "title": "令和6年度 一般会計及び特別会計予算案説明書（その一）",
        "url": "https://www.city.fukuoka.lg.jp/zaisei/zaisei/shisei/6Ntoushoyosanan_2.html",
        "pdf": "reiwa6nentousho_setsumeisho1.pdf",
        "summary_rev_page": 39,
        "summary_exp_page": 40,
        "rev_pages": (41, 139),
        "exp_pages": (140, 493),
    },
    {
        "year": 2025,
        "label": "令和7年度",
        "source_id": "r7-setsumeisho1",
        "title": "令和7年度 一般会計及び特別会計予算案説明書（その一）",
        "url": "https://www.city.fukuoka.lg.jp/zaisei/zaisei/shisei/7Ntoushoyosanan_2.html",
        "pdf": "reiwa7nentousho_setsumeisho1.pdf",
        "summary_rev_page": 38,
        "summary_exp_page": 39,
        "rev_pages": (40, 138),
        "exp_pages": (139, 494),
    },
]


def _entry_key(r: dict) -> str:
    return f"{r.get('account', 'general')}/{r['side']}/{r['kan']['name']}/{r['kou']['name']}/{r['moku']['name']}"


def _record_rows(entries: dict, year: int, rows: list[dict]) -> None:
    yk = str(year)
    for r in rows:
        if r.get("account", "general") != "general" or not r.get("kou") or not r.get("moku"):
            continue
        v = r["amount"]["v"]
        if v is None:
            continue
        k = _entry_key(r)
        ent = entries.setdefault(k, {"years": {}})
        ent["years"][yk] = ent["years"].get(yk, 0) + v
        # 親レベルの事項（parent なし）の推移も名前で名寄せして記録する
        for it in r.get("items") or []:
            if it.get("parent") is not None:
                continue
            iv = it["amount"]["v"]
            if iv is None:
                continue
            items_map = ent.setdefault("items", {})
            item_years = items_map.setdefault(it["name"], {})
            item_years[yk] = item_years.get(yk, 0) + iv
        # 節・細節（18. 負担金、補助及び交付金 などの個別内訳を含む）の推移を名前で名寄せして記録する
        for s in r.get("setsu") or []:
            sv = s["amount"]["v"]
            if sv is None:
                continue
            setsu_map = ent.setdefault("setsu", {})
            s_ent = setsu_map.setdefault(s["name"], {"years": {}})
            s_ent["years"][yk] = s_ent["years"].get(yk, 0) + sv
            for sb in s.get("sub") or []:
                sbv = sb["amount"]["v"]
                if sbv is None:
                    continue
                sub_map = s_ent.setdefault("sub", {})
                sb_years = sub_map.setdefault(sb["name"], {})
                sb_years[yk] = sb_years.get(yk, 0) + sbv


def _verify_general_year(pdf_path: str, cfg: dict) -> list[dict]:
    rev_summary, _, rev_tot = parse_setsumeisho_revenue(pdftotext_page(pdf_path, cfg["summary_rev_page"]))
    exp_summary, exp_tot = parse_setsumeisho_expense(pdftotext_page(pdf_path, cfg["summary_exp_page"]))

    rev_rows = parse_revenue_detail(pdf_path, cfg["rev_pages"][0], cfg["rev_pages"][1], account_id="general", source_id=cfg["source_id"])
    exp_rows = parse_expense_detail(pdf_path, cfg["exp_pages"][0], cfg["exp_pages"][1], account_id="general", source_id=cfg["source_id"])

    rev_sum = sum(r["amount"]["v"] for r in rev_rows if r["amount"]["v"] is not None)
    exp_sum = sum(r["amount"]["v"] for r in exp_rows if r["amount"]["v"] is not None)
    if rev_sum != rev_tot[0]:
        raise ValueError(f"{cfg['label']} 歳入合計不一致: rows={rev_sum:,} != summary={rev_tot[0]:,}")
    if exp_sum != exp_tot[0]:
        raise ValueError(f"{cfg['label']} 歳出合計不一致: rows={exp_sum:,} != summary={exp_tot[0]:,}")
    if rev_sum != exp_sum:
        raise ValueError(f"{cfg['label']} 歳入 != 歳出: {rev_sum:,} != {exp_sum:,}")

    # 款別一致検算
    for kan_row in exp_summary:
        kan_no = kan_row["kan"]["no"]
        want = kan_row["amount"]["v"]
        got = sum(r["amount"]["v"] for r in exp_rows if r["kan"]["no"] == kan_no)
        if got != want:
            raise ValueError(f"{cfg['label']} 歳出 {kan_no}款 不一致: {got:,} != {want:,}")
    for kan_row in rev_summary:
        kan_no = kan_row["kan"]["no"]
        want = kan_row["amount"]["v"]
        got = sum(r["amount"]["v"] for r in rev_rows if r["kan"]["no"] == kan_no)
        if got != want:
            raise ValueError(f"{cfg['label']} 歳入 {kan_no}款 不一致: {got:,} != {want:,}")

    print(f"OK: {cfg['label']} 一般会計 rev={len(rev_rows)} rows, exp={len(exp_rows)} rows, total={exp_sum:,} yen")
    return rev_rows + exp_rows


def export_moku_history(history_pdf_dir: str, out_dir: str) -> None:
    entries: dict = {}
    new_sources: list[dict] = []

    for cfg in PAST_YEARS:
        pdf_path = os.path.join(history_pdf_dir, cfg["pdf"])
        rows = _verify_general_year(pdf_path, cfg)
        _record_rows(entries, cfg["year"], rows)
        sha = hashlib.sha256(open(pdf_path, "rb").read()).hexdigest()
        new_sources.append({
            "id": cfg["source_id"],
            "title": cfg["title"],
            "url": cfg["url"],
            "sha256": sha,
            "retrieved": "2026-12-22",
            "use": ["initial"],
        })

    # R8 (2026) は既存の 2026-initial.json から取り込む
    with open(os.path.join(out_dir, "2026-initial.json"), encoding="utf-8") as f:
        r8 = json.load(f)
    _record_rows(entries, 2026, r8["rows"])

    # 2年分以上あるものだけを残してもよいが、新設（R8のみ）も「R8新設」と分かるよう全件保持する
    # ただし items は空なら省いてサイズを抑える
    for ent in entries.values():
        if "items" in ent and not ent["items"]:
            del ent["items"]
        if "setsu" in ent and not ent["setsu"]:
            del ent["setsu"]

    history_file = {
        "schema_version": 1,
        "gov_id": "fukuoka-city",
        "years": [2023, 2024, 2025, 2026],
        "entries": dict(sorted(entries.items())),
    }

    out_path = os.path.join(out_dir, "moku-history.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(history_file, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")

    # sources.json & index.json を更新
    sources_path = os.path.join(HERE, "sources.json")
    with open(sources_path, encoding="utf-8") as f:
        sources = json.load(f)
    new_ids = {s["id"] for s in new_sources}
    sources = [s for s in sources if s["id"] not in new_ids] + new_sources
    with open(sources_path, "w", encoding="utf-8") as f:
        json.dump(sources, f, ensure_ascii=False, indent=2)
        f.write("\n")

    index_path = os.path.join(out_dir, "index.json")
    with open(index_path, encoding="utf-8") as f:
        index = json.load(f)
    index["moku_history"] = "moku-history.json"
    index["sources"] = sources
    with open(index_path, "w", encoding="utf-8") as f:
        json.dump(index, f, ensure_ascii=False, indent=2)
        f.write("\n")

    multi = sum(1 for e in entries.values() if len(e["years"]) >= 2)
    size_kb = os.path.getsize(out_path) / 1024
    print(f"OK: moku-history.json ({len(entries)} entries, {multi} multi-year, {size_kb:.1f} KB)")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--history-pdf-dir", default=HISTORY_PDF_DIR_DEFAULT)
    p.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "public", "data", "local-gov", "fukuoka-city"))
    args = p.parse_args()
    export_moku_history(args.history_pdf_dir, args.out_dir)


if __name__ == "__main__":
    main()
