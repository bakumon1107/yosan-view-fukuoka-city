#!/usr/bin/env python3
"""福岡市 令和7年度決算（段階9: 1円単位・款/会計別）の抽出と検算。

入力 PDF（リポジトリ外 `~/data/fukuoka-city/pdf/R7kessann_i.pdf`）:
  令和7年度 福岡市一般会計・特別会計歳入歳出決算及び基金運用状況審査意見書（福岡市監査委員）
  - p.94-95（巻末 第2表）: 令和7年度 歳入一覧表（一般会計26款・特別会計13会計、1円単位）
  - p.100-101（巻末 第5表）: 令和7年度 歳出一覧表（一般会計16款・特別会計13会計、1円単位）

出力:
  - public/data/local-gov/fukuoka-city/2025-settlement.json（basis: 'settlement', granularity: 'kan'）
  - scripts/local-gov/fukuoka-city/sources.json および public/data/local-gov/fukuoka-city/index.json を更新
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

from common import parse_util  # noqa: E402

PDF_DIR_DEFAULT = os.path.expanduser("~/data/fukuoka-city/pdf")
PDF_NAME = "R7kessann_i.pdf"
SOURCE_ID = "r7-kessan-shinsa"
FILE_NAME = "2025-settlement.json"
SOURCE_SHA256 = "c5410dd45c48b79c08124835b92153635ae115877d846090649b333d4bcb3139"

SPECIAL_MAP: list[tuple[str, str, str]] = [
    ("後期高齢者医療", "special:kouki-koureisha-iryo", "後期高齢者医療特別会計"),
    ("国民健康保険事業", "special:kokumin-kenko-hoken", "国民健康保険事業特別会計"),
    ("介護保険事業", "special:kaigo-hoken", "介護保険事業特別会計"),
    ("母子父子寡婦福祉資金貸付事業", "special:boshi-fushi-kafu-fukushi-shikin", "母子父子寡婦福祉資金貸付事業特別会計"),
    ("企業等成長支援事業", "special:kigyo-seicho-shien", "企業等成長支援事業特別会計"),
    ("中央卸売市場", "special:chuo-oroshiuri-shijo", "中央卸売市場特別会計"),
    ("港湾整備事業", "special:kowan-seibi", "港湾整備事業特別会計"),
    ("市営渡船事業", "special:shiei-tosen", "市営渡船事業特別会計"),
    ("香椎駅周辺土地区画整理事業", "special:kashii-kukaku-seiri", "香椎駅周辺土地区画整理事業特別会計"),
    ("貝塚駅周辺土地区画整理事業", "special:kaizuka-kukaku-seiri", "貝塚駅周辺土地区画整理事業特別会計"),
    ("財産区", "special:zaisanku", "財産区特別会計"),
    ("市立病院機構病院事業債管理", "special:byoin-kiko-shisai-kanri", "市立病院機構病院事業債管理特別会計"),
    ("市債管理", "special:shisai-kanri", "市債管理特別会計"),
]

NUM_OR_DASH_RE = re.compile(r"(?:△\s*[\d,]+(?:\.\d+)?|[\d,]+(?:\.\d+)?|[－-])")


def pdftotext_page(pdf_path: str, page: int) -> str:
    res = subprocess.run(
        ["pdftotext", "-enc", "UTF-8", "-layout", "-f", str(page), "-l", str(page), pdf_path, "-"],
        check=True,
        capture_output=True,
        text=True,
    )
    return res.stdout


def parse_yen_token(tok: str) -> int:
    s = parse_util.normalize_text(tok).strip()
    if s in ("-", "－"):
        return 0
    neg = s.startswith("△")
    num = int(s.lstrip("△").strip().replace(",", ""))
    return -num if neg else num


def _data_lines(text: str, min_tokens: int) -> list[str]:
    """表のヘッダ・フッタを除いたデータ行だけを返す。"""
    out: list[str] = []
    for raw in text.splitlines():
        s = raw.strip()
        if not s:
            continue
        if re.match(r"^[－-]\s*\d+\s*[－-]$", s):
            continue
        if any(k in s for k in ("第２表", "第５表", "第６表", "第７表", "単位：円", "構成比", "予算現額", "調定額", "繰越明許費", "金額", "会計区分", "入済額", "対前年度", "７年度")):
            continue
        toks = NUM_OR_DASH_RE.findall(parse_util.normalize_text(s))
        if len(toks) >= min_tokens:
            out.append(raw)
    return out


def parse_table2_revenue(pdf_path: str) -> tuple[list[dict], tuple[int, int, int, int, int], tuple[int, int, int, int, int]]:
    """第2表（p.94-95）から一般会計26款＋特別会計13会計の歳入決算を抽出・検算する。"""
    left_lines = _data_lines(pdftotext_page(pdf_path, 94), 3)
    right_lines = _data_lines(pdftotext_page(pdf_path, 95), 7)
    if len(left_lines) != len(right_lines):
        raise ValueError(f"第2表の左右ページ行数が不一致: left={len(left_lines)} vs right={len(right_lines)}")

    special_by_label = {lbl: (aid, aname) for lbl, aid, aname in SPECIAL_MAP}
    rev_by_kan: list[dict] = []
    gen_total = None
    sp_total = None
    grand_total = None
    mode = "init"
    gen_kan_no = 0

    for lraw, rraw in zip(left_lines, right_lines):
        lnorm = parse_util.normalize_text(lraw)
        rnorm = parse_util.normalize_text(rraw)
        ltoks = NUM_OR_DASH_RE.findall(lnorm)
        rtoks = NUM_OR_DASH_RE.findall(rnorm)
        label = re.sub(r"\s+", "", lnorm[: lnorm.index(ltoks[0])])
        budget_cur = parse_yen_token(ltoks[-3])
        assessed = parse_yen_token(ltoks[-2])
        amount = parse_yen_token(ltoks[-1])
        deficit = parse_yen_token(rtoks[3])
        uncollected = parse_yen_token(rtoks[5])

        if amount + deficit + uncollected != assessed:
            raise ValueError(f"第2表 {label}: 収入済({amount}) + 不納欠損({deficit}) + 未済({uncollected}) != 調定({assessed})")

        if label.startswith("一般会計"):
            gen_total = (budget_cur, assessed, amount, deficit, uncollected)
            mode = "general"
            continue
        if label.startswith("(市税以外の収入計)") or label.startswith("（市税以外の収入計）"):
            continue
        if label == "特別会計":
            sp_total = (budget_cur, assessed, amount, deficit, uncollected)
            mode = "special"
            continue
        if label == "合計":
            grand_total = (budget_cur, assessed, amount, deficit, uncollected)
            continue

        if mode == "general":
            gen_kan_no += 1
            rev_by_kan.append({
                "account": "general",
                "kan": {"no": gen_kan_no, "name": label, "name_src": "text"},
                "budget_current": {"v": budget_cur, "src": "text"},
                "assessed": {"v": assessed, "src": "text"},
                "amount": {"v": amount, "src": "text"},
                "deficit_loss": {"v": deficit, "src": "text"},
                "uncollected": {"v": uncollected, "src": "text"},
                "pages": [{"source": SOURCE_ID, "page": 94}, {"source": SOURCE_ID, "page": 95}],
            })
        elif mode == "special":
            if label not in special_by_label:
                raise ValueError(f"第2表 未知の特別会計: {label!r}")
            aid, aname = special_by_label[label]
            rev_by_kan.append({
                "account": aid,
                "kan": {"no": 1, "name": aname, "name_src": "text"},
                "budget_current": {"v": budget_cur, "src": "text"},
                "assessed": {"v": assessed, "src": "text"},
                "amount": {"v": amount, "src": "text"},
                "deficit_loss": {"v": deficit, "src": "text"},
                "uncollected": {"v": uncollected, "src": "text"},
                "pages": [{"source": SOURCE_ID, "page": 94}, {"source": SOURCE_ID, "page": 95}],
            })

    assert gen_total is not None and sp_total is not None and grand_total is not None
    # 縦計検算
    for idx, name in enumerate(("予算現額", "調定額", "収入済額", "不納欠損額", "収入未済額")):
        key = ("budget_current", "assessed", "amount", "deficit_loss", "uncollected")[idx]
        g_sum = sum(r[key]["v"] for r in rev_by_kan if r["account"] == "general")
        s_sum = sum(r[key]["v"] for r in rev_by_kan if r["account"] != "general")
        if g_sum != gen_total[idx]:
            raise ValueError(f"第2表 一般会計 {name} 縦計不一致: {g_sum:,} != {gen_total[idx]:,}")
        if s_sum != sp_total[idx]:
            raise ValueError(f"第2表 特別会計 {name} 縦計不一致: {s_sum:,} != {sp_total[idx]:,}")
        if g_sum + s_sum != grand_total[idx]:
            raise ValueError(f"第2表 合計 {name} 不一致: {g_sum + s_sum:,} != {grand_total[idx]:,}")

    return rev_by_kan, gen_total, sp_total


def parse_table5_expense(pdf_path: str) -> tuple[list[dict], tuple[int, int, int, int], tuple[int, int, int, int]]:
    """第5表（p.100-101）から一般会計16款＋特別会計13会計の歳出決算を抽出・検算する。"""
    left_lines = _data_lines(pdftotext_page(pdf_path, 100), 4)
    right_lines = _data_lines(pdftotext_page(pdf_path, 101), 6)
    if len(left_lines) != len(right_lines):
        raise ValueError(f"第5表の左右ページ行数が不一致: left={len(left_lines)} vs right={len(right_lines)}")

    special_by_label = {lbl: (aid, aname) for lbl, aid, aname in SPECIAL_MAP}
    rows: list[dict] = []
    gen_total = None
    sp_total = None
    grand_total = None
    mode = "init"
    gen_kan_no = 0

    for lraw, rraw in zip(left_lines, right_lines):
        lnorm = parse_util.normalize_text(lraw)
        rnorm = parse_util.normalize_text(rraw)
        ltoks = NUM_OR_DASH_RE.findall(lnorm)
        rtoks = NUM_OR_DASH_RE.findall(rnorm)
        label = re.sub(r"\s+", "", lnorm[: lnorm.index(ltoks[0])])
        budget_cur = parse_yen_token(ltoks[-4])
        amount = parse_yen_token(ltoks[-3])
        carried_meikyo = parse_yen_token(rtoks[0])
        carried_jiko = parse_yen_token(rtoks[1])
        carried_over = parse_yen_token(rtoks[2])
        unused = parse_yen_token(rtoks[4])

        if carried_meikyo + carried_jiko != carried_over:
            raise ValueError(f"第5表 {label}: 明許({carried_meikyo}) + 事故({carried_jiko}) != 繰越計({carried_over})")
        if amount + carried_over + unused != budget_cur:
            raise ValueError(f"第5表 {label}: 支出済({amount}) + 繰越({carried_over}) + 不用({unused}) != 予算現額({budget_cur})")

        if label.startswith("一般会計"):
            gen_total = (budget_cur, amount, carried_over, unused)
            mode = "general"
            continue
        if label == "特別会計":
            sp_total = (budget_cur, amount, carried_over, unused)
            mode = "special"
            continue
        if label == "合計":
            grand_total = (budget_cur, amount, carried_over, unused)
            continue

        if mode == "general":
            gen_kan_no += 1
            rows.append({
                "id": f"general/expense/{gen_kan_no}",
                "account": "general",
                "side": "expense",
                "kan": {"no": gen_kan_no, "name": label, "name_src": "text"},
                "budget_current": {"v": budget_cur, "src": "text"},
                "amount": {"v": amount, "src": "text"},
                "carried_over": {"v": carried_over, "src": "text"},
                "unused": {"v": unused, "src": "text"},
                "pages": [{"source": SOURCE_ID, "page": 100}, {"source": SOURCE_ID, "page": 101}],
            })
        elif mode == "special":
            if label not in special_by_label:
                raise ValueError(f"第5表 未知の特別会計: {label!r}")
            aid, aname = special_by_label[label]
            rows.append({
                "id": f"{aid}/expense/1",
                "account": aid,
                "side": "expense",
                "kan": {"no": 1, "name": aname, "name_src": "text"},
                "budget_current": {"v": budget_cur, "src": "text"},
                "amount": {"v": amount, "src": "text"},
                "carried_over": {"v": carried_over, "src": "text"},
                "unused": {"v": unused, "src": "text"},
                "pages": [{"source": SOURCE_ID, "page": 100}, {"source": SOURCE_ID, "page": 101}],
            })

    assert gen_total is not None and sp_total is not None and grand_total is not None
    for idx, name in enumerate(("予算現額", "支出済額", "翌年度繰越額", "不用額")):
        key = ("budget_current", "amount", "carried_over", "unused")[idx]
        g_sum = sum(r[key]["v"] for r in rows if r["account"] == "general")
        s_sum = sum(r[key]["v"] for r in rows if r["account"] != "general")
        if g_sum != gen_total[idx]:
            raise ValueError(f"第5表 一般会計 {name} 縦計不一致: {g_sum:,} != {gen_total[idx]:,}")
        if s_sum != sp_total[idx]:
            raise ValueError(f"第5表 特別会計 {name} 縦計不一致: {s_sum:,} != {sp_total[idx]:,}")
        if g_sum + s_sum != grand_total[idx]:
            raise ValueError(f"第5表 合計 {name} 不一致: {g_sum + s_sum:,} != {grand_total[idx]:,}")

    return rows, gen_total, sp_total


def parse_table6_expense_prev(pdf_path: str) -> tuple[dict[tuple[str, str], tuple[int, int]], tuple[int, int], tuple[int, int]]:
    """第6表（p.102）から一般会計16款＋特別会計13会計の R7・R6 支出済額（1円単位）を抽出・検算する。"""
    lines = _data_lines(pdftotext_page(pdf_path, 102), 3)
    special_by_label = {lbl: (aid, aname) for lbl, aid, aname in SPECIAL_MAP}
    out: dict[tuple[str, str], tuple[int, int]] = {}
    gen_total = None
    sp_total = None
    grand_total = None
    mode = "init"

    for raw in lines:
        norm = parse_util.normalize_text(raw)
        toks = NUM_OR_DASH_RE.findall(norm)
        label = re.sub(r"\s+", "", norm[: norm.index(toks[0])])
        r7, r6 = parse_yen_token(toks[-3]), parse_yen_token(toks[-2])

        if label.startswith("一般会計"):
            gen_total = (r7, r6)
            mode = "general"
            continue
        if label == "特別会計":
            sp_total = (r7, r6)
            mode = "special"
            continue
        if label == "合計":
            grand_total = (r7, r6)
            continue

        if mode == "general":
            out[("general", label)] = (r7, r6)
        elif mode == "special":
            if r7 == 0 and r6 == 0:
                continue  # 廃止済み（集落排水事業など）
            if label not in special_by_label:
                raise ValueError(f"第6表 未知の特別会計: {label!r}")
            aid, aname = special_by_label[label]
            out[(aid, aname)] = (r7, r6)

    assert gen_total is not None and sp_total is not None and grand_total is not None
    for idx, ylbl in ((0, "R7"), (1, "R6")):
        g_sum = sum(v[idx] for (a, _), v in out.items() if a == "general")
        s_sum = sum(v[idx] for (a, _), v in out.items() if a != "general")
        if g_sum != gen_total[idx]:
            raise ValueError(f"第6表 一般会計 {ylbl} 縦計不一致: {g_sum:,} != {gen_total[idx]:,}")
        if s_sum != sp_total[idx]:
            raise ValueError(f"第6表 特別会計 {ylbl} 縦計不一致: {s_sum:,} != {sp_total[idx]:,}")
        if g_sum + s_sum != grand_total[idx]:
            raise ValueError(f"第6表 合計 {ylbl} 不一致: {g_sum + s_sum:,} != {grand_total[idx]:,}")
    return out, gen_total, sp_total


def parse_table7_setsu(pdf_path: str, exp_gen_spent: int, exp_sp_spent: int) -> list[dict]:
    """第7表（p.104-105）から一般会計・特別会計の歳出節別決算（1円単位）を抽出・検算する。"""
    t7_tok = re.compile(r"(?:△\s*[\d,]+(?:\.\d+)?|[\d,]+(?:\.\d+)?|[－-]|皆減|皆増|著増)")
    left_lines = _data_lines(pdftotext_page(pdf_path, 104), 6)
    right_lines = _data_lines(pdftotext_page(pdf_path, 105), 10)
    if len(left_lines) != len(right_lines):
        raise ValueError(f"第7表の左右ページ行数が不一致: left={len(left_lines)} vs right={len(right_lines)}")

    out: list[dict] = []
    gen_r7_sum = 0
    sp_r7_sum = 0
    saw_total = False

    for lraw, rraw in zip(left_lines, right_lines):
        lnorm = parse_util.normalize_text(lraw)
        rnorm = parse_util.normalize_text(rraw)
        ltoks = t7_tok.findall(lnorm)
        rtoks = t7_tok.findall(rnorm)
        m_head = re.match(r"^\s*(?:(\d+)\s+)?([^\d－-]+)", lnorm)
        if not m_head:
            raise ValueError(f"第7表 見出しが取れない: {lnorm!r}")
        no_str, raw_name = m_head.group(1), re.sub(r"\s+", "", m_head.group(2))
        if raw_name == "合計":
            g_tot = parse_yen_token(ltoks[-6])
            s_tot = parse_yen_token(rtoks[3])
            all_tot = parse_yen_token(rtoks[12])
            if g_tot != exp_gen_spent or s_tot != exp_sp_spent or g_tot + s_tot != all_tot:
                raise ValueError(f"第7表 合計行不一致: gen={g_tot:,} sp={s_tot:,} all={all_tot:,}")
            saw_total = True
            continue

        if not no_str:
            raise ValueError(f"第7表 節番号が取れない: {lnorm!r}")
        no = int(no_str)
        name = raw_name
        gen_r7, gen_r6 = parse_yen_token(ltoks[-6]), parse_yen_token(ltoks[-5])
        # 右ページ: 一般対前年度(3) + 特別R7,R6,R5(3) + 特別構成比(3) + 特別対前年度(3) + 合計R7,R6,R5(3) + ...
        sp_r7, sp_r6 = parse_yen_token(rtoks[3]), parse_yen_token(rtoks[4])
        tot_r7, tot_r6 = parse_yen_token(rtoks[12]), parse_yen_token(rtoks[13])
        if gen_r7 + sp_r7 != tot_r7 or gen_r6 + sp_r6 != tot_r6:
            raise ValueError(f"第7表 節{no} {name}: 一般+特別 != 合計 (R7: {gen_r7}+{sp_r7}!={tot_r7}, R6: {gen_r6}+{sp_r6}!={tot_r6})")

        gen_r7_sum += gen_r7
        sp_r7_sum += sp_r7
        if gen_r7 > 0 or gen_r6 > 0:
            out.append({
                "scope": "general",
                "no": no,
                "name": name,
                "amount": {"v": gen_r7, "src": "text"},
                "previous": {"v": gen_r6, "src": "text"},
                "pages": [{"source": SOURCE_ID, "page": 104}],
            })
        if sp_r7 > 0 or sp_r6 > 0:
            out.append({
                "scope": "special",
                "no": no,
                "name": name,
                "amount": {"v": sp_r7, "src": "text"},
                "previous": {"v": sp_r6, "src": "text"},
                "pages": [{"source": SOURCE_ID, "page": 105}],
            })

    if not saw_total:
        raise ValueError("第7表の合計行が見つからない")
    if gen_r7_sum != exp_gen_spent:
        raise ValueError(f"第7表 一般会計 縦計不一致: {gen_r7_sum:,} != {exp_gen_spent:,}")
    if sp_r7_sum != exp_sp_spent:
        raise ValueError(f"第7表 特別会計 縦計不一致: {sp_r7_sum:,} != {exp_sp_spent:,}")
    return out


def export_r7_settlement(pdf_dir: str, out_dir: str) -> None:
    pdf_path = os.path.join(pdf_dir, PDF_NAME)
    rev_by_kan, rev_gen, rev_sp = parse_table2_revenue(pdf_path)
    exp_rows, exp_gen, exp_sp = parse_table5_expense(pdf_path)
    prev_map, t6_gen, t6_sp = parse_table6_expense_prev(pdf_path)
    setsu_rows = parse_table7_setsu(pdf_path, exp_gen[1], exp_sp[1])

    # 第6表（前年度比較表）を全29行へ結合し、R7額の一致を1円単位で検証
    for r in exp_rows:
        key = (r["account"], r["kan"]["name"])
        if key not in prev_map:
            if r["amount"]["v"] == 0:
                continue  # 予備費など支出済0円の款は第6表に載らない
            raise ValueError(f"第6表に対応する行がない: {key}")
        r7, r6 = prev_map[key]
        if r7 != r["amount"]["v"]:
            raise ValueError(f"第5表と第6表の R7 支出済額が不一致 {key}: {r['amount']['v']:,} != {r7:,}")
        r["previous"] = {"v": r6, "src": "text"}

    # 予算現額の歳入・歳出一致検算（一般会計・特別会計それぞれ）
    if rev_gen[0] != exp_gen[0] or rev_sp[0] != exp_sp[0]:
        raise ValueError(f"予算現額の歳入・歳出不一致: 歳入=({rev_gen[0]}, {rev_sp[0]}) vs 歳出=({exp_gen[0]}, {exp_sp[0]})")

    accounts = [{"id": "general", "kind": "general", "name": "一般会計"}] + [
        {"id": aid, "kind": "special", "name": aname} for _, aid, aname in SPECIAL_MAP
    ]

    settlement_file = {
        "schema_version": 1,
        "gov_id": "fukuoka-city",
        "year": 2025,
        "year_label": "令和7年度",
        "basis": "settlement",
        "granularity": "kan",
        "unit_source": "円",
        "accounts": accounts,
        "rows": exp_rows,
        "revenue_by_kan": rev_by_kan,
        "settlement_by_setsu": setsu_rows,
        "checks": {
            "rows": len(exp_rows),
            "all_ok": len(exp_rows),
            "rules": {
                "budget_current_eq_sum": len(exp_rows),
                "revenue_assessed_eq_sum": len(rev_by_kan),
            },
            "external": {
                "審査意見書_第5表_歳出": f"一般会計16款（支出済 {exp_gen[1]:,} 円）・特別会計13会計（支出済 {exp_sp[1]:,} 円）1円単位で縦横一致",
                "審査意見書_第2表_歳入": f"一般会計26款（収入済 {rev_gen[2]:,} 円）・特別会計13会計（収入済 {rev_sp[2]:,} 円）1円単位で縦横一致",
                "審査意見書_第6表_前年度比較": f"R6支出済額（一般 {t6_gen[1]:,} 円・特別 {t6_sp[1]:,} 円）と全29行1円単位一致",
                "審査意見書_第7表_歳出節別": f"一般会計・特別会計の節別合計（{len(setsu_rows)} 行）が支出済額と1円単位一致",
            },
        },
    }

    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, FILE_NAME), "w", encoding="utf-8") as f:
        json.dump(settlement_file, f, ensure_ascii=False, indent=2)
        f.write("\n")

    sources_path = os.path.join(HERE, "sources.json")
    with open(sources_path, encoding="utf-8") as f:
        sources = json.load(f)
    src_entry = {
        "id": SOURCE_ID,
        "title": "令和7年度 福岡市一般会計・特別会計歳入歳出決算及び基金運用状況審査意見書",
        "url": "https://www.city.fukuoka.lg.jp/kansajimu/kansa1/shisei/kansa/documents/R7kessann_i.pdf",
        "sha256": SOURCE_SHA256,
        "retrieved": "2026-12-21",
        "use": ["settlement", "audit"],
    }
    sources = [s for s in sources if s["id"] != SOURCE_ID] + [src_entry]
    with open(sources_path, "w", encoding="utf-8") as f:
        json.dump(sources, f, ensure_ascii=False, indent=2)
        f.write("\n")

    index_path = os.path.join(out_dir, "index.json")
    with open(index_path, encoding="utf-8") as f:
        index = json.load(f)
    ds_entry = {
        "year": 2025,
        "label": "令和7年度",
        "basis": "settlement",
        "file": FILE_NAME,
        "status": "verified",
    }
    index["datasets"] = [d for d in index["datasets"] if d["file"] != FILE_NAME] + [ds_entry]
    index["sources"] = sources
    with open(index_path, "w", encoding="utf-8") as f:
        json.dump(index, f, ensure_ascii=False, indent=2)
        f.write("\n")

    print(
        f"OK: R7決算 {len(accounts)} accounts, {len(exp_rows)} expense rows (spent={exp_gen[1] + exp_sp[1]:,} yen), "
        f"{len(rev_by_kan)} revenue_by_kan (collected={rev_gen[2] + rev_sp[2]:,} yen)"
    )


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--pdf-dir", default=PDF_DIR_DEFAULT)
    p.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "public", "data", "local-gov", "fukuoka-city"))
    args = p.parse_args()
    export_r7_settlement(args.pdf_dir, args.out_dir)


if __name__ == "__main__":
    main()
