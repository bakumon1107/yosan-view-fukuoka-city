#!/usr/bin/env python3
"""福岡市 令和8年度一般会計当初予算（段階1: 総括表・款単位）の抽出と検算。

入力 PDF（リポジトリ外 `~/data/fukuoka-city/pdf/`）:
- reiwa8nentousho_setsumeisho1.pdf: 一般会計総括表（PDF p.39 歳入・p.40 歳出）
- reiwa8nentousho_yosanan.pdf: 予算書本体の一般会計総括表（PDF p.4 歳入・p.5 歳出。独立した突合せ検算用）

出力:
- public/data/local-gov/fukuoka-city/2026-initial.json（granularity: 'kan'）
- public/data/local-gov/fukuoka-city/index.json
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

# 金額トークン（カンマ付き整数、または「△ 1,234」「－」）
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


def parse_setsumeisho_revenue(text: str) -> tuple[list[dict], list[dict], tuple[int, int, int]]:
    """説明書 p.39（一般会計 歳入総括表）をパースする。
    返り値: (歳入の款一覧, previous_only_kan一覧, (歳入合計_本年度, 前年度, 比較))"""
    lines = text.splitlines()
    rows = []
    prev_only = []
    totals = None

    i = 0
    while i < len(lines):
        raw = lines[i]
        norm = parse_util.normalize_text(raw)

        # 合計行
        if "歳" in norm and "入" in norm and "合" in norm and "計" in norm:
            amts = AMT_RE.findall(norm)
            if len(amts) == 3:
                totals = tuple(parse_util.parse_amount_sen(a) for a in amts)
            i += 1
            continue

        # 款行: 半角 (１) ... または (▲) ...（「（１）総括」のような全角カッコの見出し行と区別する）
        if not raw.lstrip().startswith("("):
            i += 1
            continue
        m = re.match(r"^\s*\((\d+|▲)\)\s*(.*)$", norm)
        if m:
            tag, rest = m.group(1), m.group(2)
            amts = AMT_RE.findall(rest)
            if len(amts) != 3:
                raise ValueError(f"歳入総括表の金額列が3つでない: {raw!r}")
            first_amt_pos = rest.index(amts[0])
            name_part = clean_name(rest[:first_amt_pos])
            # 2行折り返し対応（12款のように数字の行の上下に名前が分かれる）
            if not name_part:
                prev_line = clean_name(lines[i - 1]) if i > 0 else ""
                next_line = clean_name(lines[i + 1]) if i + 1 < len(lines) else ""
                name_part = prev_line + next_line
            cur, prev, diff = (parse_util.parse_amount_sen(a) for a in amts)
            if cur - prev != diff:
                raise ValueError(f"歳入 {tag}款 {name_part}: 本年度 {cur} - 前年度 {prev} != 比較 {diff}")
            if tag == "▲":
                if cur != 0:
                    raise ValueError(f"前年度のみの款 {name_part} の本年度が 0 でない: {cur}")
                prev_only.append({
                    "account": "general",
                    "side": "revenue",
                    "kan": {"name": name_part},
                    "previous": {"v": prev, "src": "text"},
                    "pages": [{"source": "r8-setsumeisho1", "page": 39}],
                })
            else:
                no = int(tag)
                rows.append({
                    "id": f"general/revenue/{no}",
                    "account": "general",
                    "side": "revenue",
                    "kan": {"no": no, "name": name_part, "name_src": "text"},
                    "amount": {"v": cur, "src": "text"},
                    "previous": {"v": prev, "src": "text"},
                    "pages": [{"source": "r8-setsumeisho1", "page": 39}],
                })
        i += 1

    if totals is None:
        raise ValueError("歳入総括表の合計行が見つからない")
    return rows, prev_only, totals


def parse_setsumeisho_expense(text: str) -> tuple[list[dict], tuple[int, ...]]:
    """説明書 p.40（一般会計 歳出総括表）をパースする。
    返り値: (歳出の款一覧, (本年度, 前年度, 比較, 国県支出金, 地方債, その他, 一般財源))"""
    lines = text.splitlines()
    rows = []
    totals = None

    i = 0
    while i < len(lines):
        raw = lines[i]
        norm = parse_util.normalize_text(raw)
        if "（注）" in raw or "(注)" in norm:
            break

        if "歳" in norm and "出" in norm and "合" in norm and "計" in norm:
            amts = AMT_RE.findall(norm)
            if len(amts) == 7:
                totals = tuple(parse_util.parse_amount_sen(a) for a in amts)
            i += 1
            continue

        if not raw.lstrip().startswith("("):
            i += 1
            continue
        m = re.match(r"^\s*\((\d+)\)\s*(.*)$", norm)
        if m:
            no = int(m.group(1))
            rest = m.group(2)
            amts = AMT_RE.findall(rest)
            if len(amts) != 7:
                raise ValueError(f"歳出総括表の金額列が7つでない: {raw!r}")
            first_amt_pos = rest.index(amts[0])
            name_part = clean_name(rest[:first_amt_pos])
            if not name_part:
                prev_line = clean_name(lines[i - 1]) if i > 0 else ""
                next_line = clean_name(lines[i + 1]) if i + 1 < len(lines) else ""
                name_part = prev_line + next_line
            cur, prev, diff, nat, bond, other, gen = (parse_util.parse_amount_sen(a) for a in amts)
            if cur - prev != diff:
                raise ValueError(f"歳出 {no}款 {name_part}: 本年度 {cur} - 前年度 {prev} != 比較 {diff}")
            if nat + bond + other + gen != cur:
                raise ValueError(f"歳出 {no}款 {name_part}: 財源合計 {nat + bond + other + gen} != 本年度 {cur}")
            rows.append({
                "id": f"general/expense/{no}",
                "account": "general",
                "side": "expense",
                "kan": {"no": no, "name": name_part, "name_src": "text"},
                "amount": {"v": cur, "src": "text"},
                "previous": {"v": prev, "src": "text"},
                "funding": {
                    "national": {"v": nat, "src": "text"},
                    "bond": {"v": bond, "src": "text"},
                    "other": {"v": other, "src": "text"},
                    "general": {"v": gen, "src": "text"},
                },
                "pages": [{"source": "r8-setsumeisho1", "page": 40}],
            })
        i += 1

    if totals is None:
        raise ValueError("歳出総括表の合計行が見つからない")
    return rows, totals


CIRCLED_NUM = {
    **{chr(0x2474 + i): i + 1 for i in range(20)},  # ⑴..⒇ = 1..20
    **{chr(0x3251 + i): 21 + i for i in range(15)},  # ㉑..㉟ = 21..35
}


def parse_yosanan_summary(text: str) -> dict[int, tuple[str, int]]:
    """予算書本体（reiwa8nentousho_yosanan.pdf p.4・p.5）の一般会計総括表から {款番号: (名前, 金額円)} を抽出する。"""
    out: dict[int, tuple[str, int]] = {}
    for raw in text.splitlines():
        s = raw.strip()
        if not s or s[0] not in CIRCLED_NUM:
            continue
        no = CIRCLED_NUM[s[0]]
        rest = parse_util.normalize_text(s[1:])
        # 行末は「金額 [千円] ページ番号」
        m = re.search(r"([\d,]+)\s*(?:千円)?\s+\d+\s*$", rest)
        if not m:
            raise ValueError(f"予算書本体の総括表の行を解釈できない: {raw!r}")
        name = clean_name(rest[:m.start()])
        amt = parse_util.parse_amount_sen(m.group(1))
        out[no] = (name, amt)
    return out


def export_r8_initial(pdf_dir: str, out_dir: str) -> None:
    setsumei_pdf = os.path.join(pdf_dir, "reiwa8nentousho_setsumeisho1.pdf")
    yosanan_pdf = os.path.join(pdf_dir, "reiwa8nentousho_yosanan.pdf")

    rev_rows, prev_only, rev_totals = parse_setsumeisho_revenue(pdftotext_page(setsumei_pdf, 39))
    exp_rows, exp_totals = parse_setsumeisho_expense(pdftotext_page(setsumei_pdf, 40))

    # 1. 縦計の検算
    rev_cur_sum = sum(r["amount"]["v"] for r in rev_rows)
    rev_prev_sum = sum(r["previous"]["v"] for r in rev_rows) + sum(k["previous"]["v"] for k in prev_only)
    if (rev_cur_sum, rev_prev_sum, rev_cur_sum - rev_prev_sum) != rev_totals:
        raise ValueError(f"歳入縦計不一致: {(rev_cur_sum, rev_prev_sum)} != {rev_totals}")

    exp_cur_sum = sum(r["amount"]["v"] for r in exp_rows)
    exp_prev_sum = sum(r["previous"]["v"] for r in exp_rows)
    exp_nat_sum = sum(r["funding"]["national"]["v"] for r in exp_rows)
    exp_bond_sum = sum(r["funding"]["bond"]["v"] for r in exp_rows)
    exp_other_sum = sum(r["funding"]["other"]["v"] for r in exp_rows)
    exp_gen_sum = sum(r["funding"]["general"]["v"] for r in exp_rows)
    got_exp_totals = (exp_cur_sum, exp_prev_sum, exp_cur_sum - exp_prev_sum, exp_nat_sum, exp_bond_sum, exp_other_sum, exp_gen_sum)
    if got_exp_totals != exp_totals:
        raise ValueError(f"歳出縦計不一致: {got_exp_totals} != {exp_totals}")
    if rev_cur_sum != exp_cur_sum or rev_prev_sum != exp_prev_sum:
        raise ValueError(f"歳入・歳出合計不一致: 歳入({rev_cur_sum}, {rev_prev_sum}) != 歳出({exp_cur_sum}, {exp_prev_sum})")

    # 2. 予算書本体（議案）との独立突合せ検算
    y_rev = parse_yosanan_summary(pdftotext_page(yosanan_pdf, 4))
    y_exp = parse_yosanan_summary(pdftotext_page(yosanan_pdf, 5))
    if len(y_rev) != len(rev_rows):
        raise ValueError(f"予算書本体の歳入款数が不一致: {len(y_rev)} != {len(rev_rows)}")
    for r in rev_rows:
        no = r["kan"]["no"]
        yn, ya = y_rev[no]
        if yn != r["kan"]["name"] or ya != r["amount"]["v"]:
            raise ValueError(f"歳入 {no}款 予算書本体と不一致: 説明書=({r['kan']['name']}, {r['amount']['v']}) vs 本体=({yn}, {ya})")
    if len(y_exp) != len(exp_rows):
        raise ValueError(f"予算書本体の歳出款数が不一致: {len(y_exp)} != {len(exp_rows)}")
    for r in exp_rows:
        no = r["kan"]["no"]
        yn, ya = y_exp[no]
        if yn != r["kan"]["name"] or ya != r["amount"]["v"]:
            raise ValueError(f"歳出 {no}款 予算書本体と不一致: 説明書=({r['kan']['name']}, {r['amount']['v']}) vs 本体=({yn}, {ya})")

    rows = rev_rows + exp_rows

    # 3. 一般財源の内訳と 歳入の款 → 財源 の帯を生成・検算
    gf, fails = general_fund.build_for(HERE, 2026, "initial", rows)
    if fails or gf is None:
        raise ValueError("general_fund 検算失敗:\n" + "\n".join(fails))

    budget_file = {
        "schema_version": 1,
        "gov_id": "fukuoka-city",
        "year": 2026,
        "year_label": "令和8年度",
        "basis": "initial",
        "granularity": "kan",
        "unit_source": "千円",
        "accounts": [{"id": "general", "kind": "general", "name": "一般会計"}],
        "rows": rows,
        "previous_only_kan": prev_only,
        "general_fund": gf,
        "checks": {
            "rows": len(rows),
            "all_ok": len(rows),
            "rules": {
                "funding": len(exp_rows),
                "comparison": len(rows),
            },
            "external": {
                "説明書_予算書本体_歳入": f"全{len(rev_rows)}款・合計 {rev_cur_sum:,} 円 一致",
                "説明書_予算書本体_歳出": f"全{len(exp_rows)}款・合計 {exp_cur_sum:,} 円 一致",
                "歳出財源内訳_歳入振り分け": "国県支出金・地方債・その他・一般財源の4区分すべて差 0 円で一致",
            },
        },
    }

    with open(os.path.join(HERE, "sources.json"), encoding="utf-8") as f:
        sources = json.load(f)

    index_file = {
        "schema_version": 1,
        "gov": {
            "id": "fukuoka-city",
            "name": "福岡市",
            "kind": "municipality",
        },
        "datasets": [
            {
                "year": 2026,
                "label": "令和8年度",
                "basis": "initial",
                "file": "2026-initial.json",
                "status": "verified",
            }
        ],
        "sources": sources,
    }

    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, "2026-initial.json"), "w", encoding="utf-8") as f:
        json.dump(budget_file, f, ensure_ascii=False, indent=2)
        f.write("\n")
    with open(os.path.join(out_dir, "index.json"), "w", encoding="utf-8") as f:
        json.dump(index_file, f, ensure_ascii=False, indent=2)
        f.write("\n")

    print(f"OK: {len(rev_rows)} revenue kans + {len(exp_rows)} expense kans, total={rev_cur_sum:,} yen, flows={len(gf['flows'])}")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--pdf-dir", default=PDF_DIR_DEFAULT)
    p.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "public", "data", "local-gov", "fukuoka-city"))
    args = p.parse_args()
    export_r8_initial(args.pdf_dir, args.out_dir)


if __name__ == "__main__":
    main()
