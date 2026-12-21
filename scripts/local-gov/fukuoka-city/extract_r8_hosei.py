#!/usr/bin/env python3
"""福岡市 令和8年度補正予算（6月補正・6月補正追加・9月補正、目/節/細節/事項）の抽出と鎖検算。

入力 PDF（リポジトリ外 `~/data/fukuoka-city/pdf/`）:
- R8nendo6gatsuhosei_setsumeisyo.pdf（6月補正）
- R8nendo6gatsuhosei_tsuika_setsumeisyo.pdf（6月補正追加）
- R8nendo9gatsuhosei_setsumeisyo.pdf（9月補正）

出力:
- public/data/local-gov/fukuoka-city/2026-supplementary-1.json
- public/data/local-gov/fukuoka-city/2026-supplementary-2.json
- public/data/local-gov/fukuoka-city/2026-supplementary-3.json
- scripts/local-gov/fukuoka-city/sources.json・public/data/local-gov/fukuoka-city/index.json を更新
"""
import argparse
import json
import os
import re
import subprocess
import sys
from collections import defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
LOCAL_GOV_DIR = os.path.dirname(HERE)
REPO_ROOT = os.path.dirname(os.path.dirname(LOCAL_GOV_DIR))
if LOCAL_GOV_DIR not in sys.path:
    sys.path.insert(0, LOCAL_GOV_DIR)
if HERE not in sys.path:
    sys.path.insert(0, HERE)

from common import general_fund, parse_util  # noqa: E402
from extract_r8_detail import (  # noqa: E402
    BUREAU_LINE_RE,
    KAN_HDR_RE,
    KOU_HDR_RE,
    NUM_PREFIX_RE,
    _append_revenue_setsu,
    _is_pr_header_word,
    _parse_cell_amount,
    _parse_expense_setsu,
    get_hlines_by_page,
    group_lines,
    join_multiline_cell,
    tsv_words_by_page,
)

PDF_DIR_DEFAULT = os.path.expanduser("~/data/fukuoka-city/pdf")
AMT_RE = re.compile(r"(?:△\s*[\d,]+|[\d,]+|[－-])")

ROUNDS: list[dict] = [
    {
        "file": "2026-supplementary-1.json",
        "label": "令和8年度 6月補正",
        "round": "6月補正",
        "kind": "定例",
        "pdf": "R8nendo6gatsuhosei_setsumeisyo.pdf",
        "source_id": "r8-hosei-6gatsu",
        "source_title": "令和8年度6月 一般会計及び特別会計補正予算案説明書",
        "source_url": "https://www.city.fukuoka.lg.jp/zaisei/zaisei/shisei/8nendor6gatsuhosei.html",
        "sha256": "2d59c9fb936436b9c221c7ca51bd41114528b05de4ca4d847f12cf93041b6dc5",
        "retrieved": "2026-12-04",
        "gen_rev": (5, 6),
        "gen_exp": (8, 11),
        "general_overrides": {22: 60_664_000},
        "specials": [
            {"id": "special:shisai-kanri", "name": "市債管理特別会計", "rev": (14, 14), "exp": (16, 17)},
        ],
    },
    {
        "file": "2026-supplementary-2.json",
        "label": "令和8年度 6月補正（追加）",
        "round": "6月補正（追加）",
        "kind": "定例",
        "pdf": "R8nendo6gatsuhosei_tsuika_setsumeisyo.pdf",
        "source_id": "r8-hosei-6gatsu-tsuika",
        "source_title": "令和8年度6月 一般会計補正予算案説明書（追加提出分）",
        "source_url": "https://www.city.fukuoka.lg.jp/zaisei/zaisei/shisei/8nendor6gatsuhosei_tsuika.html",
        "sha256": "c71356ceebdf7528ea4b4360888c988211ab6d014ec7a0e40cd2c8ca28278d16",
        "retrieved": "2026-12-22",
        "gen_rev": (5, 5),
        "gen_exp": (6, 7),
        "general_overrides": {},
        "specials": [],
    },
    {
        "file": "2026-supplementary-3.json",
        "label": "令和8年度 9月補正",
        "round": "9月補正",
        "kind": "定例",
        "pdf": "R8nendo9gatsuhosei_setsumeisyo.pdf",
        "source_id": "r8-hosei-9gatsu",
        "source_title": "令和8年度9月 一般会計及び特別会計補正予算案説明書",
        "source_url": "https://www.city.fukuoka.lg.jp/zaisei/zaisei/shisei/8nendor9gatsuhosei.html",
        "sha256": "b680302042a287f33c6686176cce5bcee3f0127cda031f8461afae99325e466f",
        "retrieved": "2026-12-22",
        "gen_rev": (5, 7),
        "gen_exp": (8, 13),
        "general_overrides": {},
        "specials": [
            {"id": "special:kokumin-kenko-hoken", "name": "国民健康保険事業特別会計", "rev": (16, 17), "exp": (18, 19)},
            {"id": "special:shisai-kanri", "name": "市債管理特別会計", "rev": (22, 23), "exp": (24, 25)},
        ],
    },
]


def pdftotext_page(pdf_path: str, page: int) -> str:
    res = subprocess.run(
        ["pdftotext", "-enc", "UTF-8", "-layout", "-f", str(page), "-l", str(page), pdf_path, "-"],
        check=True,
        capture_output=True,
        text=True,
    )
    return res.stdout


def parse_hosei_revenue_summary(text: str) -> tuple[dict[int, tuple[int, int, int]], tuple[int, int, int]]:
    by_kan: dict[int, tuple[int, int, int]] = {}
    totals = None
    for raw in text.splitlines():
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
        before, amount, after = (parse_util.parse_amount_sen(a) for a in amts)
        if before + amount != after:
            raise ValueError(f"歳入 {no}款: 補正前 + 補正額 != 計")
        by_kan[no] = (before, amount, after)
    if totals is None:
        raise ValueError("歳入補正総括表の合計行が見つからない")
    return by_kan, totals


def parse_hosei_expense_summary(text: str) -> tuple[dict[int, tuple[int, ...]], tuple[int, ...]]:
    by_kan: dict[int, tuple[int, ...]] = {}
    totals = None
    for raw in text.splitlines():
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
        vals = tuple(parse_util.parse_amount_sen(a) for a in amts)
        before, amount, after, nat, bond, other, gen = vals
        if before + amount != after:
            raise ValueError(f"歳出 {no}款: 補正前 + 補正額 != 計")
        if nat + bond + other + gen != amount:
            raise ValueError(f"歳出 {no}款: 財源合計 != 補正額")
        by_kan[no] = vals
    if totals is None:
        raise ValueError("歳出補正総括表の合計行が見つからない")
    return by_kan, totals


def parse_hosei_revenue_detail(
    pdf_path: str,
    p_start: int,
    p_end: int,
    source_id: str,
    account_id: str = "general",
) -> list[dict]:
    words_map = tsv_words_by_page(pdf_path, p_start, p_end)
    hlines_map = get_hlines_by_page(pdf_path, p_start, p_end)

    rows: list[dict] = []
    cur_kan: tuple[int, str] | None = None
    cur_kou: tuple[int, str] | None = None
    cur_row: dict | None = None

    for p in range(p_start, p_end + 1):
        words = [w for w in words_map.get(p, []) if 55 < w[1] < 795]
        hlines = hlines_map.get(p, [])
        if not hlines:
            continue
        bounds = [55.0] + hlines + [795.0]
        for bi in range(len(bounds) - 1):
            y0, y1 = bounds[bi], bounds[bi + 1]
            band = [w for w in words if y0 - 1.5 <= w[1] < y1 - 1.5]
            if not band:
                continue

            is_header = False
            for _, lws in group_lines(band):
                txt = parse_util.normalize_text("".join(w[4] for w in lws))
                if ("補正前の額" in txt and "補正額" in txt) or txt in ("区", "区分金額", "節", "説明") or txt.startswith("(2)歳入"):
                    is_header = True
                    continue
                m_kan = KAN_HDR_RE.match(txt)
                if m_kan and lws[0][0] < 90:
                    cur_kan = (int(m_kan.group(1)), m_kan.group(2).strip())
                    cur_row = None
                    is_header = True
                    continue
                m_kou = KOU_HDR_RE.match(txt)
                if m_kou and lws[0][0] < 100:
                    cur_kou = (int(m_kou.group(1)), m_kou.group(2).strip())
                    cur_row = None
                    is_header = True
                    continue
            if is_header or cur_kan is None or cur_kou is None:
                continue

            left_ws = [w for w in band if w[0] < 98 and w[4] != "千円"]
            left_txt = parse_util.normalize_text(join_multiline_cell(left_ws, num_x_max=40.0))
            if left_txt == "計":
                cur_row = None
                continue

            setsu_ws = [w for w in band if 292 <= w[0] < 426 and w[4] != "千円"]
            if left_txt:
                m_num = NUM_PREFIX_RE.match(left_txt)
                if not m_num:
                    raise ValueError(f"p.{p}: 歳入補正目の番号が取れない: {left_txt!r}")
                moku_no = int(m_num.group(1))
                moku_name = m_num.group(2).strip()
                before = _parse_cell_amount([w for w in band if 98 <= w[0] < 163 and w[4] != "千円"])
                amount = _parse_cell_amount([w for w in band if 163 <= w[0] < 226 and w[4] != "千円"])
                after = _parse_cell_amount([w for w in band if 226 <= w[0] < 292 and w[4] != "千円"])
                if before is None or amount is None or after is None:
                    raise ValueError(f"p.{p} {moku_name}: 補正前/補正額/計が欠落")
                if before + amount != after:
                    raise ValueError(f"p.{p} {moku_name}: 補正前({before}) + 補正額({amount}) != 計({after})")
                cur_row = {
                    "id": f"{account_id}/revenue/{cur_kan[0]}-{cur_kou[0]}-{moku_no}",
                    "account": account_id,
                    "side": "revenue",
                    "kan": {"no": cur_kan[0], "name": cur_kan[1], "name_src": "text"},
                    "kou": {"no": cur_kou[0], "name": cur_kou[1], "name_src": "text"},
                    "moku": {"no": moku_no, "name": moku_name, "name_src": "text"},
                    "before": {"v": before, "src": "text"},
                    "amount": {"v": amount, "src": "text"},
                    "after": {"v": after, "src": "text"},
                    "setsu": [],
                    "pages": [{"source": source_id, "page": p}],
                }
                rows.append(cur_row)
            if cur_row is not None and setsu_ws:
                _append_revenue_setsu(cur_row["setsu"], setsu_ws)

    for r in rows:
        if r["setsu"]:
            s_sum = sum(s["amount"]["v"] for s in r["setsu"])
            if s_sum != r["amount"]["v"]:
                raise ValueError(f"{r['id']}: 歳入節の合計 {s_sum:,} != 補正額 {r['amount']['v']:,}")
        else:
            del r["setsu"]
    return rows


def _parse_hosei_expense_items(
    bands: list[tuple[int, list[tuple[float, float, float, float, str]]]],
    moku_amount: int,
    pr_dx: float = 0.0,
) -> tuple[list[dict], list[str]]:
    items: list[dict] = []
    notes: list[str] = []
    in_related_rev = False
    first_unnumbered: str | None = None

    for _, ws in bands:
        exp_ws = [w for w in ws if w[0] >= 300 + pr_dx]
        for _, lws in group_lines(exp_ws):
            x0 = lws[0][0]
            txt = parse_util.normalize_text(" ".join(w[4] for w in lws))
            compact = re.sub(r"\s+", "", txt)
            m_bur = BUREAU_LINE_RE.match(txt) if x0 < 318 + pr_dx else None
            if m_bur:
                bname = re.sub(r"\s+", "", m_bur.group(1))
                if bname not in notes:
                    notes.append(bname)
                in_related_rev = False
                continue
            if compact == "関連歳入":
                in_related_rev = True
                continue
            if x0 < 318 + pr_dx:
                m_top = re.match(r"^(\d+)\.\s*(.+)$", txt)
                if m_top:
                    in_related_rev = False
                    body = m_top.group(2).strip()
                    m_amt = re.search(r"(△?\s*[\d,]+)\s*千円\s*$", body)
                    if m_amt:
                        name = re.sub(r"\s+", "", body[:m_amt.start()])
                        amt = parse_util.parse_amount_sen(m_amt.group(1))
                        items.append({"name": name, "name_src": "text", "amount": {"v": amt, "src": "text"}})
                    else:
                        name = re.sub(r"\s+", "", body)
                        items.append({"name": name, "name_src": "text", "amount": {"v": None, "src": "text"}})
                    continue
                if not in_related_rev and not items and first_unnumbered is None and not re.match(r"^\(\d+\)", compact):
                    first_unnumbered = compact
            if not in_related_rev and items and items[-1]["amount"]["v"] is None:
                m_amt = re.search(r"(△?\s*[\d,]+)\s*千円\s*$", txt)
                if m_amt and x0 < 340 + pr_dx:
                    extra = re.sub(r"\s+", "", txt[:m_amt.start()])
                    items[-1]["name"] += extra
                    items[-1]["amount"]["v"] = parse_util.parse_amount_sen(m_amt.group(1))

    if not items and first_unnumbered:
        items.append({
            "name": first_unnumbered,
            "name_src": "text",
            "amount": {"v": moku_amount, "src": "text"},
            "no_amount_printed": True,
        })
        return items, notes

    known_sum = sum(it["amount"]["v"] for it in items if it["amount"]["v"] is not None)
    if known_sum == moku_amount:
        for it in items:
            if it["amount"]["v"] is None:
                it["amount"]["v"] = 0
                it["no_amount_printed"] = True
        return items, notes

    if len(items) == 1 and items[0]["amount"]["v"] is None:
        items[0]["amount"]["v"] = moku_amount
        items[0]["no_amount_printed"] = True
        return items, notes

    raise ValueError(f"補正歳出の事項検算不一致: items={items}, moku_amount={moku_amount}")


def parse_hosei_expense_detail(
    pdf_path: str,
    p_start: int,
    p_end: int,
    source_id: str,
    account_id: str = "general",
    is_special: bool = False,
) -> list[dict]:
    words_map = tsv_words_by_page(pdf_path, p_start, p_end)
    hlines_map = get_hlines_by_page(pdf_path, p_start, p_end, step=2)
    dx = 34.0 if is_special else 0.0
    pr_dx = 7.0 if is_special else 0.0

    rows: list[dict] = []
    cur_kan: tuple[int, str] | None = None
    cur_kou: tuple[int, str] | None = None
    cur_row: dict | None = None
    pr_bands_by_row: dict[str, list[tuple[int, list[tuple[float, float, float, float, str]]]]] = defaultdict(list)

    for p_left in range(p_start, p_end + 1, 2):
        p_right = p_left + 1
        l_words = [w for w in words_map.get(p_left, []) if 55 < w[1] < 795]
        r_words = [w for w in words_map.get(p_right, []) if 55 < w[1] < 795]
        l_hlines = hlines_map.get(p_left, [])
        if not l_hlines:
            continue
        bounds = [55.0] + l_hlines + [795.0]
        for bi in range(len(bounds) - 1):
            y0, y1 = bounds[bi], bounds[bi + 1]
            l_band = [w for w in l_words if y0 - 1.5 <= w[1] < y1 - 1.5]
            r_band = [w for w in r_words if y0 - 1.5 <= w[1] < y1 - 1.5]
            if not l_band and not r_band:
                continue

            is_header = False
            for _, lws in group_lines(l_band):
                txt = parse_util.normalize_text("".join(w[4] for w in lws))
                if any(k in txt for k in ("補正額の財源内訳", "特定財源", "国県支出金", "補正前の額")) or txt in ("千円", "(3)歳出"):
                    is_header = True
                    continue
                m_kan = KAN_HDR_RE.match(txt)
                if m_kan and lws[0][0] < 90 + dx:
                    cur_kan = (int(m_kan.group(1)), m_kan.group(2).strip())
                    cur_row = None
                    is_header = True
                    continue
                m_kou = KOU_HDR_RE.match(txt)
                if m_kou and lws[0][0] < 100 + dx:
                    cur_kou = (int(m_kou.group(1)), m_kou.group(2).strip())
                    cur_row = None
                    is_header = True
                    continue
            if is_header or cur_kan is None or cur_kou is None:
                continue

            left_ws = [w for w in l_band if w[0] < 96 + dx and w[4] != "千円"]
            left_txt = parse_util.normalize_text(join_multiline_cell(left_ws, num_x_max=40.0 + dx))
            if left_txt == "計":
                if cur_row is not None and r_band:
                    body_r = [w for w in r_band if not _is_pr_header_word(w)]
                    if body_r:
                        pr_bands_by_row[cur_row["id"]].append((p_right, body_r))
                cur_row = None
                continue

            if left_txt:
                m_num = NUM_PREFIX_RE.match(left_txt)
                if not m_num:
                    raise ValueError(f"p.{p_left}: 歳出補正目の番号が取れない: {left_txt!r}")
                moku_no = int(m_num.group(1))
                moku_name = m_num.group(2).strip()
                before = _parse_cell_amount([w for w in l_band if 96 + dx <= w[0] < 163 + dx])
                amount = _parse_cell_amount([w for w in l_band if 163 + dx <= w[0] < 226 + dx])
                after = _parse_cell_amount([w for w in l_band if 226 + dx <= w[0] < 292 + dx])
                if before is None or amount is None or after is None:
                    raise ValueError(f"p.{p_left} {moku_name}: 補正前/補正額/計が欠落")
                if before + amount != after:
                    raise ValueError(f"p.{p_left} {moku_name}: 補正前({before}) + 補正額({amount}) != 計({after})")
                cur_row = {
                    "id": f"{account_id}/expense/{cur_kan[0]}-{cur_kou[0]}-{moku_no}",
                    "account": account_id,
                    "side": "expense",
                    "kan": {"no": cur_kan[0], "name": cur_kan[1], "name_src": "text"},
                    "kou": {"no": cur_kou[0], "name": cur_kou[1], "name_src": "text"},
                    "moku": {"no": moku_no, "name": moku_name, "name_src": "text"},
                    "before": {"v": before, "src": "text"},
                    "amount": {"v": amount, "src": "text"},
                    "after": {"v": after, "src": "text"},
                    "pages": [{"source": source_id, "page": p_left}],
                }
                if not is_special:
                    nat = _parse_cell_amount([w for w in l_band if 292 <= w[0] < 364]) or 0
                    bond = _parse_cell_amount([w for w in l_band if 364 <= w[0] < 430]) or 0
                    other = _parse_cell_amount([w for w in l_band if 430 <= w[0] < 499]) or 0
                    gen = _parse_cell_amount([w for w in l_band if 499 <= w[0]]) or 0
                    if nat + bond + other + gen != amount:
                        raise ValueError(f"p.{p_left} {moku_name}: 財源合計 != 補正額({amount})")
                    cur_row["funding"] = {
                        "national": {"v": nat, "src": "text"},
                        "bond": {"v": bond, "src": "text"},
                        "other": {"v": other, "src": "text"},
                        "general": {"v": gen, "src": "text"},
                    }
                rows.append(cur_row)

            if cur_row is not None and r_band:
                body_r = [w for w in r_band if not _is_pr_header_word(w)]
                if body_r:
                    pr_bands_by_row[cur_row["id"]].append((p_right, body_r))

    for r in rows:
        bands = pr_bands_by_row.get(r["id"], [])
        setsu, s_err = _parse_expense_setsu(bands, r["amount"]["v"], pr_dx=pr_dx)
        if s_err:
            raise ValueError(f"{r['id']}: {s_err}")
        if setsu:
            r["setsu"] = setsu
        items, notes = _parse_hosei_expense_items(bands, r["amount"]["v"], pr_dx=pr_dx)
        if notes:
            r["notes"] = notes
        if items:
            r["items"] = items
    return rows


def export_all_hosei(pdf_dir: str, out_dir: str) -> None:
    with open(os.path.join(out_dir, "2026-initial.json"), encoding="utf-8") as f:
        initial = json.load(f)
    running: dict[str, int] = {r["id"]: r["amount"]["v"] for r in initial["rows"]}

    with open(general_fund.table_path(HERE, 2026, "initial"), encoding="utf-8") as f:
        table = json.load(f)

    sources_path = os.path.join(HERE, "sources.json")
    with open(sources_path, encoding="utf-8") as f:
        sources = json.load(f)
    index_path = os.path.join(out_dir, "index.json")
    with open(index_path, encoding="utf-8") as f:
        index = json.load(f)

    for rd in ROUNDS:
        pdf_path = os.path.join(pdf_dir, rd["pdf"])
        sid = rd["source_id"]
        rev_sum_by_kan, rev_totals = parse_hosei_revenue_summary(pdftotext_page(pdf_path, 3))
        exp_sum_by_kan, exp_totals = parse_hosei_expense_summary(pdftotext_page(pdf_path, 4))

        rev_rows = parse_hosei_revenue_detail(pdf_path, rd["gen_rev"][0], rd["gen_rev"][1], sid)
        exp_rows = parse_hosei_expense_detail(pdf_path, rd["gen_exp"][0], rd["gen_exp"][1], sid)

        accounts = [{"id": "general", "kind": "general", "name": "一般会計"}]
        sp_all_rows: list[dict] = []
        sp_exp_rows_all: list[dict] = []
        for sp in rd["specials"]:
            accounts.append({"id": sp["id"], "kind": "special", "name": sp["name"]})
            sr = parse_hosei_revenue_detail(pdf_path, sp["rev"][0], sp["rev"][1], sid, account_id=sp["id"])
            se = parse_hosei_expense_detail(pdf_path, sp["exp"][0], sp["exp"][1], sid, account_id=sp["id"], is_special=True)
            for r in se:
                if r["moku"]["name"] == "一般会計繰出金":
                    r["transfer"] = {"to_account": "general"}
            for r in sr:
                if r["moku"]["name"] == "一般会計繰入金":
                    r["transfer"] = {"from_account": "general"}
            if sum(r["amount"]["v"] for r in sr) != sum(r["amount"]["v"] for r in se):
                raise ValueError(f"{rd['round']} {sp['id']}: 歳入・歳出補正額が一致しない")
            sp_all_rows.extend(sr + se)
            sp_exp_rows_all.extend(se)

        # 鎖検算（補正前の額 == 直前までの累計額。新設目は before == 0）
        for r in rev_rows + exp_rows + sp_all_rows:
            want_before = running.get(r["id"], 0)
            if want_before != r["before"]["v"]:
                raise ValueError(f"{rd['round']} {r['id']}: 補正前({r['before']['v']:,}) != 直前累計({want_before:,})")
            running[r["id"]] = r["after"]["v"]

        # 総括表との突合せ
        rev_delta_by_kan: dict[int, int] = defaultdict(int)
        for r in rev_rows:
            rev_delta_by_kan[r["kan"]["no"]] += r["amount"]["v"]
        for kno, (_, want_amt, _) in rev_sum_by_kan.items():
            if rev_delta_by_kan.get(kno, 0) != want_amt:
                raise ValueError(f"{rd['round']} 歳入 {kno}款: 明細計 != 総括表({want_amt})")

        exp_delta_by_kan: dict[int, list[int]] = defaultdict(lambda: [0, 0, 0, 0, 0])
        for r in exp_rows:
            acc = exp_delta_by_kan[r["kan"]["no"]]
            acc[0] += r["amount"]["v"]
            acc[1] += r["funding"]["national"]["v"]
            acc[2] += r["funding"]["bond"]["v"]
            acc[3] += r["funding"]["other"]["v"]
            acc[4] += r["funding"]["general"]["v"]
        for kno, (_, want_amt, _, wn, wb, wo, wg) in exp_sum_by_kan.items():
            got = tuple(exp_delta_by_kan.get(kno, [0, 0, 0, 0, 0]))
            if got != (want_amt, wn, wb, wo, wg):
                raise ValueError(f"{rd['round']} 歳出 {kno}款: 明細計 {got} != 総括表 {(want_amt, wn, wb, wo, wg)}")
        if rev_totals != exp_totals[:3]:
            raise ValueError(f"{rd['round']}: 歳入・歳出の補正合計が一致しない")

        gen_rows = rev_rows + exp_rows
        rows = gen_rows + sp_all_rows
        flows, fails = general_fund.build_supplementary_flows(gen_rows, table, general_overrides=rd["general_overrides"])
        if fails or flows is None:
            raise ValueError(f"{rd['round']} supplementary_flows 検算失敗:\n" + "\n".join(fails))

        sup_file = {
            "schema_version": 1,
            "gov_id": "fukuoka-city",
            "year": 2026,
            "year_label": "令和8年度",
            "basis": "supplementary",
            "supplementary": {"round": rd["round"], "kind": rd["kind"]},
            "unit_source": "千円",
            "accounts": accounts,
            "rows": rows,
            "supplementary_flows": flows,
            "checks": {
                "rows": len(rows),
                "all_ok": len(rows),
                "rules": {
                    "funding": len(exp_rows),
                    "before_plus_amount": len(rows),
                    "setsu": sum(1 for r in rows if r.get("setsu")),
                    "items": sum(1 for r in exp_rows + sp_exp_rows_all if r.get("items")),
                },
                "external": {
                    "補正前_直前予算": f"全{len(rows)}目 鎖検算一致",
                    "明細_総括表": f"一般会計（歳入{len(rev_rows)}目・歳出{len(exp_rows)}目・{rev_totals[1]:+,}円）・特別会計{len(rd['specials'])}会計 一致",
                    "歳出財源内訳_歳入振り分け": "一般会計の4財源区分すべて差 0 円で一致",
                },
            },
        }
        with open(os.path.join(out_dir, rd["file"]), "w", encoding="utf-8") as f:
            json.dump(sup_file, f, ensure_ascii=False, indent=2)
            f.write("\n")

        sup_source = {
            "id": sid,
            "title": rd["source_title"],
            "url": rd["source_url"],
            "sha256": rd["sha256"],
            "retrieved": rd["retrieved"],
            "use": ["supplementary"],
        }
        sources = [s for s in sources if s["id"] != sid] + [sup_source]
        ds_entry = {
            "year": 2026,
            "label": rd["label"],
            "basis": "supplementary",
            "file": rd["file"],
            "status": "verified",
        }
        index["datasets"] = [d for d in index["datasets"] if d["file"] != rd["file"]] + [ds_entry]
        print(f"OK: {rd['round']} {len(accounts)} accts, {len(rows)} rows, gen_delta={rev_totals[1]:+,} yen, flows={len(flows)}")

    # datasets を年度・種別順に整列（initial → supplementary 1..3 → settlement）
    order = {"2026-initial.json": 0, "2026-supplementary-1.json": 1, "2026-supplementary-2.json": 2, "2026-supplementary-3.json": 3, "2025-settlement.json": 4}
    index["datasets"].sort(key=lambda d: order.get(d["file"], 99))
    index["sources"] = sources
    with open(sources_path, "w", encoding="utf-8") as f:
        json.dump(sources, f, ensure_ascii=False, indent=2)
        f.write("\n")
    with open(index_path, "w", encoding="utf-8") as f:
        json.dump(index, f, ensure_ascii=False, indent=2)
        f.write("\n")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--pdf-dir", default=PDF_DIR_DEFAULT)
    p.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "public", "data", "local-gov", "fukuoka-city"))
    args = p.parse_args()
    export_all_hosei(args.pdf_dir, args.out_dir)


if __name__ == "__main__":
    main()
