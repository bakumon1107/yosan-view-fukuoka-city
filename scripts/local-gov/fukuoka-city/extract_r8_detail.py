#!/usr/bin/env python3
"""福岡市 令和8年度一般会計当初予算（段階5: 詳しく・目/節/細節/説明欄の事項）の抽出と検算。

入力 PDF（リポジトリ外 `~/data/fukuoka-city/pdf/`）:
- reiwa8nentousho_setsumeisho1.pdf:
  - p.39-40: 一般会計総括表（歳入・歳出・注の一般財源内訳）
  - p.41-139: 歳入の部（目・節・説明）
  - p.140-495: 歳出の部（見開き PL/PR ペア 178 組: 目・財源内訳・節・細節・説明欄の事業）
- reiwa8nentousho_yosanan.pdf:
  - p.4-5: 一般会計総括表（款の検算用）
  - p.8-15: 第1表 歳入歳出予算（項の検算用）

出力:
- public/data/local-gov/fukuoka-city/2026-initial.json（目単位、granularity 省略='moku'）
- public/data/local-gov/fukuoka-city/index.json
"""
import argparse
import json
import os
import re
import subprocess
import sys
from collections import defaultdict

import pdfplumber

HERE = os.path.dirname(os.path.abspath(__file__))
LOCAL_GOV_DIR = os.path.dirname(HERE)
REPO_ROOT = os.path.dirname(os.path.dirname(LOCAL_GOV_DIR))
if LOCAL_GOV_DIR not in sys.path:
    sys.path.insert(0, LOCAL_GOV_DIR)

from common import general_fund, parse_util  # noqa: E402
from extract_r8_initial import (  # noqa: E402
    parse_setsumeisho_expense,
    parse_setsumeisho_revenue,
    parse_yosanan_summary,
    pdftotext_page,
)

PDF_DIR_DEFAULT = os.path.expanduser("~/data/fukuoka-city/pdf")
AMT_RE = re.compile(r"(?:△\s*[\d,]+|[\d,]+|[－-])")
KAN_HDR_RE = re.compile(r"^(\d+)款\s*(.+)$")
KOU_HDR_RE = re.compile(r"^(\d+)項\s*(.+)$")
NUM_PREFIX_RE = re.compile(r"^(\d+)\.\s*(.*)$")

# 福岡市 令和8年度 特別会計13会計（setsumeisho2.pdf の歳入・歳出ページ範囲と yosanan.pdf のページ範囲）
SPECIAL_ACCOUNTS: list[dict] = [
    {"id": "special:kouki-koureisha-iryo", "name": "後期高齢者医療特別会計", "rev": (8, 10), "exp": (12, 15), "yosanan": (29, 32)},
    {"id": "special:kokumin-kenko-hoken", "name": "国民健康保険事業特別会計", "rev": (18, 21), "exp": (22, 37), "yosanan": (33, 36)},
    {"id": "special:kaigo-hoken", "name": "介護保険事業特別会計", "rev": (40, 44), "exp": (46, 61), "yosanan": (37, 40)},
    {"id": "special:boshi-fushi-kafu-fukushi-shikin", "name": "母子父子寡婦福祉資金貸付事業特別会計", "rev": (64, 65), "exp": (66, 69), "yosanan": (41, 42)},
    {"id": "special:kigyo-seicho-shien", "name": "企業等成長支援事業特別会計", "rev": (72, 72), "exp": (74, 75), "yosanan": (43, 44)},
    {"id": "special:chuo-oroshiuri-shijo", "name": "中央卸売市場特別会計", "rev": (78, 81), "exp": (82, 89), "yosanan": (45, 50)},
    {"id": "special:kowan-seibi", "name": "港湾整備事業特別会計", "rev": (92, 95), "exp": (96, 107), "yosanan": (51, 56)},
    {"id": "special:shiei-tosen", "name": "市営渡船事業特別会計", "rev": (110, 112), "exp": (114, 119), "yosanan": (57, 60)},
    {"id": "special:kashii-kukaku-seiri", "name": "香椎駅周辺土地区画整理事業特別会計", "rev": (122, 122), "exp": (124, 125), "yosanan": (61, 62)},
    {"id": "special:kaizuka-kukaku-seiri", "name": "貝塚駅周辺土地区画整理事業特別会計", "rev": (128, 129), "exp": (130, 133), "yosanan": (63, 66)},
    {"id": "special:zaisanku", "name": "財産区特別会計", "rev": (136, 137), "exp": (138, 139), "yosanan": (67, 68)},
    {"id": "special:byoin-kiko-shisai-kanri", "name": "市立病院機構病院事業債管理特別会計", "rev": (142, 142), "exp": (144, 145), "yosanan": (69, 70)},
    {"id": "special:shisai-kanri", "name": "市債管理特別会計", "rev": (148, 155), "exp": (156, 165), "yosanan": (71, 72)},
]

# 福岡市 令和8年度 公営企業会計6会計（yosanan.pdf の第3条・第4条のページ範囲）
ENTERPRISE_ACCOUNTS: list[dict] = [
    {"id": "enterprise:motorboat", "name": "モーターボート競走事業会計", "pages": (73, 74)},
    {"id": "enterprise:shuraku-haisui", "name": "集落排水事業会計", "pages": (75, 76)},
    {"id": "enterprise:gesuido", "name": "下水道事業会計", "pages": (79, 80)},
    {"id": "enterprise:suido", "name": "水道事業会計", "pages": (83, 84)},
    {"id": "enterprise:kogyoyo-suido", "name": "工業用水道事業会計", "pages": (89, 90)},
    {"id": "enterprise:kosoku-tetsudo", "name": "高速鉄道事業会計", "pages": (91, 92)},
]


def parse_yosanan_enterprise(pdf_path: str, ent: dict) -> tuple[dict, list[dict]]:
    """予算書本体（yosanan.pdf）の第3条・第4条から公営企業会計のアカウント情報と項単位行を抽出し検算する。"""
    p_start, p_end = ent["pages"]
    acc_id = ent["id"]
    acc_name = ent["name"]
    rows: list[dict] = []
    section: str | None = None  # '収益的' | '資本的'
    side: str | None = None     # 'revenue' | 'expense'
    cur_kan: tuple[int, str, int] | None = None
    kan_kou_sums: dict[tuple[str, str, int], tuple[str, int, int]] = {}
    shortfall_printed: int | None = None
    shortfall_page: int | None = None
    art4_buf = ""
    in_art4_header = False

    for p in range(p_start, p_end + 1):
        for raw in pdftotext_page(pdf_path, p).splitlines():
            norm = parse_util.normalize_text(raw)
            compact = re.sub(r"\s+", "", norm)
            if not compact:
                continue
            if compact.startswith("第3条"):
                section = "収益的"
                side = None
                cur_kan = None
                in_art4_header = False
                continue
            if compact.startswith("第4条"):
                section = "資本的"
                side = None
                cur_kan = None
                in_art4_header = True
                art4_buf = compact
                shortfall_page = p
                continue
            if compact.startswith("第5条"):
                break
            if in_art4_header and compact not in ("収入", "支出") and not compact.startswith("第1款"):
                art4_buf += compact
                continue
            if compact == "収入":
                in_art4_header = False
                side = "revenue"
                cur_kan = None
                continue
            if compact == "支出":
                in_art4_header = False
                side = "expense"
                cur_kan = None
                continue
            if section is None or side is None:
                continue
            m_kan = re.match(r"^第(\d+)款(.+?)([\d,]+)千円$", compact)
            if m_kan:
                kno = int(m_kan.group(1))
                kname = m_kan.group(2)
                kamt = parse_util.parse_amount_sen(m_kan.group(3))
                cur_kan = (kno, kname, kamt)
                kan_kou_sums[(section, side, kno)] = (kname, kamt, 0)
                continue
            m_kou = re.match(r"^第(\d+)項(.+?)([\d,]+)千円$", compact)
            if m_kou and cur_kan is not None:
                kono = int(m_kou.group(1))
                koname = m_kou.group(2)
                koamt = parse_util.parse_amount_sen(m_kou.group(3))
                art = 3 if section == "収益的" else 4
                kname, kamt, acc_s = kan_kou_sums[(section, side, cur_kan[0])]
                kan_kou_sums[(section, side, cur_kan[0])] = (kname, kamt, acc_s + koamt)
                rows.append({
                    "id": f"{acc_id}/{side}/{art}-{cur_kan[0]}-{kono}-1",
                    "account": acc_id,
                    "side": side,
                    "enterprise_section": section,
                    "kan": {"no": cur_kan[0], "name": cur_kan[1], "name_src": "text"},
                    "kou": {"no": kono, "name": koname, "name_src": "text"},
                    "moku": {"no": 1, "name": koname, "name_src": "text"},
                    "amount": {"v": koamt, "src": "text"},
                    "pages": [{"source": "r8-yosanan", "page": p}],
                })

    # 款合計 == 項合計 の検算
    for (sec, sd, kno), (kname, want, got) in kan_kou_sums.items():
        if want != got:
            raise ValueError(f"{acc_id} {sec}/{sd} {kno}款 {kname}: 項合計({got:,}) != 款({want:,})")

    # 第4条（資本的収支）の不足額検算
    cap_rev = sum(r["amount"]["v"] for r in rows if r["enterprise_section"] == "資本的" and r["side"] == "revenue")
    cap_exp = sum(r["amount"]["v"] for r in rows if r["enterprise_section"] == "資本的" and r["side"] == "expense")
    gap = cap_exp - cap_rev
    m_sf = re.search(r"(?:不足する額|資本的支出額)([\d,]+)千円は、(.+?)で補てん", art4_buf)
    if m_sf:
        shortfall_printed = parse_util.parse_amount_sen(m_sf.group(1))
        fill_label = m_sf.group(2)
    else:
        fill_label = "損益勘定留保資金等"
    if gap > 0:
        if shortfall_printed != gap:
            raise ValueError(f"{acc_id}: 資本的収支の不足額 印字({shortfall_printed}) != 支出-収入({gap:,})")
        acc_entry: dict = {
            "id": acc_id,
            "kind": "enterprise",
            "name": acc_name,
            "enterprise": {
                "capital_shortfall": {
                    "amount": gap,
                    "items": [{"name": fill_label, "amount": gap}],
                    "source": {"source": "r8-yosanan", "page": shortfall_page or p_start},
                }
            },
        }
    else:
        acc_entry = {"id": acc_id, "kind": "enterprise", "name": acc_name}
    return acc_entry, rows


def parse_yosanan_special_table1(pdf_path: str, p_start: int, p_end: int) -> dict[tuple[str, int, int], tuple[str, str, int]]:
    """特別会計の予算書本体 第1表から {(side, kan_no, kou_no): (kan_name, kou_name, yen)} を抽出。"""
    out: dict[tuple[str, int, int], tuple[str, str, int]] = {}
    side: str | None = None
    cur_kan_no: int | None = None
    cur_kan_name = ""
    for p in range(p_start, p_end + 1):
        lines = pdftotext_page(pdf_path, p).splitlines()
        i = 0
        while i < len(lines):
            raw = lines[i]
            norm = parse_util.normalize_text(raw)
            compact = re.sub(r"\s+", "", norm)
            if compact == "歳入":
                side = "revenue"
                cur_kan_no = None
                i += 1
                continue
            if compact == "歳出":
                side = "expense"
                cur_kan_no = None
                i += 1
                continue
            if compact.startswith("第2表") or compact.startswith("第２表"):
                return out
            if side is not None:
                m_kan = re.match(r"^\s*\((\d+)\)\s*(.+?)\s+([\d,]+)\s*$", norm)
                if m_kan:
                    cur_kan_no = int(m_kan.group(1))
                    cur_kan_name = re.sub(r"\s+", "", m_kan.group(2))
                    i += 1
                    continue
                m_kou = re.match(r"^\s*(\d+)\.\s*(.+?)\s+([\d,]+)\s*$", norm)
                if m_kou and cur_kan_no is not None:
                    kou_no = int(m_kou.group(1))
                    kou_name = re.sub(r"\s+", "", m_kou.group(2))
                    if i > 0:
                        prev_norm = parse_util.normalize_text(lines[i - 1]).strip()
                        if prev_norm and not re.search(r"[\d,]+$", prev_norm) and not prev_norm.startswith(("(", "第", "歳", "款", "千円", "1K-", "4K-", "5K-", "7K-", "8K-", "9K-", "10K-", "20K-", "25K-", "48K-", "49K-", "70K-", "83K-", "84K-")):
                            kou_name = re.sub(r"\s+", "", prev_norm) + kou_name
                    amt = parse_util.parse_amount_sen(m_kou.group(3))
                    out[(side, cur_kan_no, kou_no)] = (cur_kan_name, kou_name, amt)
            i += 1
    return out


def parse_yosanan_table1(pdf_path: str) -> dict[tuple[str, int, int], tuple[str, str, int]]:
    """予算書本体 第1表（歳入 p.8-12・歳出 p.13-15）から {(side, kan_no, kou_no): (kan_name, kou_name, yen)} を抽出。"""
    out: dict[tuple[str, int, int], tuple[str, str, int]] = {}
    for side, p_start, p_end in (("revenue", 8, 12), ("expense", 13, 15)):
        cur_kan_no = None
        cur_kan_name = ""
        for p in range(p_start, p_end + 1):
            lines = pdftotext_page(pdf_path, p).splitlines()
            i = 0
            while i < len(lines):
                raw = lines[i]
                norm = parse_util.normalize_text(raw)
                # 款行: (1) 市税 426,320,009
                m_kan = re.match(r"^\s*\((\d+)\)\s*(.+?)\s+([\d,]+)\s*$", norm)
                if m_kan:
                    cur_kan_no = int(m_kan.group(1))
                    cur_kan_name = re.sub(r"\s+", "", m_kan.group(2))
                    i += 1
                    continue
                # 項行: 1. 市民税 202,835,604（2行折り返しあり: 上の行に前置テキスト）
                m_kou = re.match(r"^\s*(\d+)\.\s*(.+?)\s+([\d,]+)\s*$", norm)
                if m_kou and cur_kan_no is not None:
                    kou_no = int(m_kou.group(1))
                    kou_name = re.sub(r"\s+", "", m_kou.group(2))
                    # 直前の行が番号も金額もない折り返し行なら結合（例: 13款2項 新型コロナウイルス感染症対策）
                    if i > 0:
                        prev_norm = parse_util.normalize_text(lines[i - 1]).strip()
                        if prev_norm and not re.search(r"[\d,]+$", prev_norm) and not prev_norm.startswith(("(", "第", "歳", "款", "千円", "1K-")):
                            kou_name = re.sub(r"\s+", "", prev_norm) + kou_name
                    amt = parse_util.parse_amount_sen(m_kou.group(3))
                    out[(side, cur_kan_no, kou_no)] = (cur_kan_name, kou_name, amt)
                i += 1
    return out


def tsv_words_by_page(pdf_path: str, first: int, last: int) -> dict[int, list[tuple[float, float, float, float, str]]]:
    """pdftotext -tsv を一括実行し、{page_no: [(x0, y0, x1, y1, text), ...]} を返す（超高速）。"""
    res = subprocess.run(
        ["pdftotext", "-enc", "UTF-8", "-tsv", "-f", str(first), "-l", str(last), pdf_path, "-"],
        check=True,
        capture_output=True,
        text=True,
    )
    by_page: dict[int, list[tuple[float, float, float, float, str]]] = defaultdict(list)
    for ln in res.stdout.splitlines()[1:]:
        f = ln.split("\t")
        if len(f) < 12 or f[0] != "5" or not f[11].strip():
            continue
        p = int(f[1])
        x0, y0, w, h = float(f[6]), float(f[7]), float(f[8]), float(f[9])
        by_page[p].append((x0, y0, x0 + w, y0 + h, f[11]))
    return by_page


def group_lines(words: list[tuple[float, float, float, float, str]], y_tol: float = 3.5) -> list[tuple[float, list[tuple[float, float, float, float, str]]]]:
    """単語を y 座標で同じ行にまとめ、行内は x0 昇順で返す。"""
    if not words:
        return []
    sw = sorted(words, key=lambda w: (w[1], w[0]))
    lines: list[tuple[float, list[tuple[float, float, float, float, str]]]] = []
    for w in sw:
        if lines and abs(w[1] - lines[-1][0]) <= y_tol:
            lines[-1][1].append(w)
        else:
            lines.append((w[1], [w]))
    for _, ws in lines:
        ws.sort(key=lambda w: w[0])
    return lines


def join_words(ws: list[tuple[float, float, float, float, str]]) -> str:
    return "".join(w[4] for w in sorted(ws, key=lambda w: w[0]))


def join_multiline_cell(ws: list[tuple[float, float, float, float, str]], num_x_max: float | None = None) -> str:
    """複数行セルの単語を行順（上→下、左→右）で結合する。num_x_max 指定時は左端の番号を先頭に置く。"""
    if not ws:
        return ""
    if num_x_max is not None:
        num_ws = [w for w in ws if w[0] < num_x_max]
        body_ws = [w for w in ws if w[0] >= num_x_max]
        if num_ws and body_ws:
            prefix = "".join(w[4] for _, lws in group_lines(num_ws) for w in lws)
            body = "".join(w[4] for _, lws in group_lines(body_ws) for w in lws)
            return prefix + body
    return "".join(w[4] for _, lws in group_lines(ws) for w in lws)


def get_hlines_by_page(pdf_path: str, first: int, last: int, step: int = 1) -> dict[int, list[float]]:
    """pdfplumber で表の全幅横罫線（height < 2, width > 400）の y 座標をページごとに取得する。"""
    out: dict[int, list[float]] = {}
    with pdfplumber.open(pdf_path) as doc:
        for p in range(first, last + 1, step):
            pg = doc.pages[p - 1]
            ys = sorted(set(round(r["top"], 1) for r in pg.rects if r["height"] < 2.0 and r["width"] > 400))
            out[p] = ys
    return out


def _parse_cell_amount(ws: list[tuple[float, float, float, float, str]]) -> int | None:
    if not ws:
        return None
    ordered = sorted(ws, key=lambda w: (round(w[1] / 5), w[0]))
    txt = parse_util.normalize_text(" ".join(w[4] for w in ordered))
    m = AMT_RE.search(txt)
    if not m:
        return None
    return parse_util.parse_amount_sen(m.group(0))


def parse_revenue_detail(
    pdf_path: str,
    p_start: int = 41,
    p_end: int = 139,
    account_id: str = "general",
    source_id: str = "r8-setsumeisho1",
) -> list[dict]:
    """歳入の部を横罫線ベースで目・節まで抽出する（一般会計・特別会計共通）。"""
    words_map = tsv_words_by_page(pdf_path, p_start, p_end)
    hlines_map = get_hlines_by_page(pdf_path, p_start, p_end)

    rows: list[dict] = []
    cur_kan: tuple[int, str] | None = None
    cur_kou: tuple[int, str] | None = None
    cur_row: dict | None = None
    prev_only_seq: dict[tuple[int, int], int] = defaultdict(int)

    for p in range(p_start, p_end + 1):
        words = [w for w in words_map.get(p, []) if 55 < w[1] < 795]
        hlines = hlines_map.get(p, [])
        if not hlines:
            continue

        # 表の上端より上にある見出し（款・項）を拾う（複数テーブルが1ページにある場合は罫線区間で拾う）
        # まず罫線でページを水平バンドに分割（0..h0, h0..h1, ..., hN..800）
        bounds = [55.0] + hlines + [795.0]
        for bi in range(len(bounds) - 1):
            y0, y1 = bounds[bi], bounds[bi + 1]
            band = [w for w in words if y0 - 1.5 <= w[1] < y1 - 1.5]
            if not band:
                continue

            # 見出し行チェック（款・項・テーブルヘッダ）
            band_lines = group_lines(band)
            is_header_band = False
            for _, lws in band_lines:
                txt = parse_util.normalize_text("".join(w[4] for w in lws))
                if "本年度" in txt and "前年度" in txt:
                    is_header_band = True
                    continue
                if txt in ("区", "区分金額", "節", "説明") or txt.startswith("（２）歳入") or txt.startswith("(2)歳入"):
                    is_header_band = True
                    continue
                if txt.startswith("▲款") and lws[0][0] < 90:
                    cur_kan = None
                    cur_kou = None
                    cur_row = None
                    is_header_band = True
                    continue
                m_kan = KAN_HDR_RE.match(txt)
                if m_kan and lws[0][0] < 90:
                    cur_kan = (int(m_kan.group(1)), m_kan.group(2).strip())
                    cur_row = None
                    is_header_band = True
                    continue
                m_kou = KOU_HDR_RE.match(txt)
                if m_kou and lws[0][0] < 100:
                    cur_kou = (int(m_kou.group(1)), m_kou.group(2).strip())
                    cur_row = None
                    is_header_band = True
                    continue
            if is_header_band:
                continue

            # データバンド: 左列（x < 98）に目番号・目名または「計」があるか
            left_ws = [w for w in band if w[0] < 98 and w[4] != "千円"]
            cur_ws = [w for w in band if 98 <= w[0] < 163 and w[4] != "千円"]
            prev_ws = [w for w in band if 163 <= w[0] < 226 and w[4] != "千円"]
            diff_ws = [w for w in band if 226 <= w[0] < 292 and w[4] != "千円"]
            setsu_ws = [w for w in band if 292 <= w[0] < 426 and w[4] != "千円"]

            left_txt = parse_util.normalize_text(join_multiline_cell(left_ws, num_x_max=40.0))
            if left_txt == "計":
                cur_row = None
                continue

            if cur_kan is None:
                continue
            if left_txt:
                assert cur_kan is not None and cur_kou is not None, f"p.{p}: 款・項が未設定"
                cur_amt = _parse_cell_amount(cur_ws)
                prev_amt = _parse_cell_amount(prev_ws)
                diff_amt = _parse_cell_amount(diff_ws)
                m_num = NUM_PREFIX_RE.match(left_txt)
                if m_num:
                    moku_no = int(m_num.group(1))
                    moku_name = m_num.group(2).strip()
                    row_id = f"{account_id}/revenue/{cur_kan[0]}-{cur_kou[0]}-{moku_no}"
                    cur_row = {
                        "id": row_id,
                        "account": account_id,
                        "side": "revenue",
                        "kan": {"no": cur_kan[0], "name": cur_kan[1], "name_src": "text"},
                        "kou": {"no": cur_kou[0], "name": cur_kou[1], "name_src": "text"},
                        "moku": {"no": moku_no, "name": moku_name, "name_src": "text"},
                        "amount": {"v": cur_amt if cur_amt is not None else 0, "src": "text"},
                        "previous": {"v": prev_amt if prev_amt is not None else 0, "src": "text"},
                        "setsu": [],
                        "pages": [{"source": source_id, "page": p}],
                    }
                else:
                    # 前年度のみの目（番号なし、本年度 －）
                    prev_only_seq[(cur_kan[0], cur_kou[0])] += 1
                    pseq = prev_only_seq[(cur_kan[0], cur_kou[0])]
                    row_id = f"{account_id}/revenue/{cur_kan[0]}-{cur_kou[0]}-p{pseq}"
                    cur_row = {
                        "id": row_id,
                        "account": account_id,
                        "side": "revenue",
                        "kan": {"no": cur_kan[0], "name": cur_kan[1], "name_src": "text"},
                        "kou": {"no": cur_kou[0], "name": cur_kou[1], "name_src": "text"},
                        "moku": {"no": None, "name": left_txt, "name_src": "text"},
                        "previous_only": True,
                        "amount": {"v": 0, "src": "text"},
                        "previous": {"v": prev_amt if prev_amt is not None else 0, "src": "text"},
                        "setsu": [],
                        "pages": [{"source": source_id, "page": p}],
                    }
                # 比較検算
                if diff_amt is not None and (cur_row["amount"]["v"] - cur_row["previous"]["v"]) != diff_amt:
                    raise ValueError(f"p.{p} {row_id}: 本年度 - 前年度 != 比較")
                rows.append(cur_row)
            elif cur_row is not None and p not in [pg["page"] for pg in cur_row["pages"]]:
                cur_row["pages"].append({"source": source_id, "page": p})

            # 節の抽出（歳入の節は 292..426）
            if cur_row is not None and setsu_ws:
                _append_revenue_setsu(cur_row["setsu"], setsu_ws)

    # 歳入の節検算と空節の整理
    for r in rows:
        if r["setsu"]:
            s_sum = sum(s["amount"]["v"] for s in r["setsu"])
            if s_sum != r["amount"]["v"]:
                raise ValueError(f"{r['id']}: 歳入節の合計 {s_sum:,} != 目の額 {r['amount']['v']:,}")
        else:
            del r["setsu"]
    return rows


def _append_revenue_setsu(setsu_list: list[dict], ws: list[tuple[float, float, float, float, str]]) -> None:
    """歳入の節列（x: 292..310 番号、310..368 区分、368..426 金額）を金額行アンカーでパースする。"""
    lines = group_lines(ws)
    amt_indices = [idx for idx, (_, lws) in enumerate(lines) if _parse_cell_amount([w for w in lws if w[0] >= 368]) is not None]
    for ai, idx in enumerate(amt_indices):
        y_cur, lws = lines[idx]
        amt = _parse_cell_amount([w for w in lws if w[0] >= 368])
        # このアンカーに属する行範囲（前後のアンカーとの中点まで）
        y_lo = (lines[amt_indices[ai - 1]][0] + y_cur) / 2 if ai > 0 else -1e9
        y_hi = (y_cur + lines[amt_indices[ai + 1]][0]) / 2 if ai + 1 < len(amt_indices) else 1e9
        num_parts = []
        name_parts = []
        for y_l, lw in lines:
            if y_lo < y_l <= y_hi:
                nw = [w for w in lw if w[0] < 310]
                bw = [w for w in lw if 310 <= w[0] < 368]
                if nw:
                    num_parts.append(parse_util.normalize_text(join_words(nw)))
                if bw:
                    name_parts.append(parse_util.normalize_text(join_words(bw)))
        num_txt = "".join(num_parts).strip()
        name_txt = "".join(name_parts).strip()
        m = NUM_PREFIX_RE.match(num_txt)
        no = int(m.group(1)) if m else None
        setsu_list.append({
            **({"no": no, "no_src": "text"} if no is not None else {}),
            "name": name_txt,
            "name_src": "text",
            "amount": {"v": amt, "src": "text"},
        })


def parse_expense_detail(
    pdf_path: str,
    p_start: int = 140,
    p_end: int = 495,
    account_id: str = "general",
    source_id: str = "r8-setsumeisho1",
    is_special: bool = False,
) -> list[dict]:
    """歳出の部（見開きペア）を目・財源・節・細節・説明欄の事項まで抽出する（一般会計・特別会計共通）。"""
    words_map = tsv_words_by_page(pdf_path, p_start, p_end)
    hlines_map = get_hlines_by_page(pdf_path, p_start, p_end, step=2)
    dx = 34.0 if is_special else 0.0

    rows: list[dict] = []
    cur_kan: tuple[int, str] | None = None
    cur_kou: tuple[int, str] | None = None
    cur_row: dict | None = None
    # 目ごとの右ページ（PR）のバンド単語列を蓄積してから一括パースする（ページまたぎの節・事項を正確に処理するため）
    pr_bands_by_row: dict[str, list[tuple[int, list[tuple[float, float, float, float, str]]]]] = defaultdict(list)
    prev_only_seq: dict[tuple[int, int], int] = defaultdict(int)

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

            # 左ページのヘッダ・款・項見出しチェック
            is_header = False
            for _, lws in group_lines(l_band):
                txt = parse_util.normalize_text("".join(w[4] for w in lws))
                if any(k in txt for k in ("本年度の財源内訳", "特定財源", "国県支出金", "本年度前年度")) or txt in ("千円", "（３）歳出", "(3)歳出"):
                    is_header = True
                    continue
                if txt.startswith("▲款") and lws[0][0] < 90 + dx:
                    cur_kan = None
                    cur_kou = None
                    cur_row = None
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
            if is_header:
                continue

            left_ws = [w for w in l_band if w[0] < 96 + dx and w[4] != "千円"]
            left_txt = parse_util.normalize_text(join_multiline_cell(left_ws, num_x_max=40.0 + dx))
            is_total_row = left_txt == "計"
            if is_total_row:
                # 「計」の行の右ページ（PR）にも直前の目の節・説明が続いているため、PR を蓄積してから cur_row を閉じる
                if cur_row is not None and r_band:
                    body_r = [w for w in r_band if not _is_pr_header_word(w)]
                    if body_r:
                        pr_bands_by_row[cur_row["id"]].append((p_right, body_r))
                cur_row = None
                continue

            if cur_kan is None:
                continue
            if left_txt:
                assert cur_kan is not None and cur_kou is not None, f"p.{p_left}: 款・項が未設定"
                cur_amt = _parse_cell_amount([w for w in l_band if 96 + dx <= w[0] < 163 + dx])
                prev_amt = _parse_cell_amount([w for w in l_band if 163 + dx <= w[0] < 226 + dx])
                diff_amt = _parse_cell_amount([w for w in l_band if 226 + dx <= w[0] < 292 + dx])

                m_num = NUM_PREFIX_RE.match(left_txt)
                if m_num:
                    moku_no = int(m_num.group(1))
                    moku_name = m_num.group(2).strip()
                    row_id = f"{account_id}/expense/{cur_kan[0]}-{cur_kou[0]}-{moku_no}"
                    cv = cur_amt if cur_amt is not None else 0
                    pv = prev_amt if prev_amt is not None else 0
                    if diff_amt is not None and cv - pv != diff_amt:
                        raise ValueError(f"p.{p_left} {row_id}: 本年度({cv}) - 前年度({pv}) != 比較({diff_amt})")
                    cur_row = {
                        "id": row_id,
                        "account": account_id,
                        "side": "expense",
                        "kan": {"no": cur_kan[0], "name": cur_kan[1], "name_src": "text"},
                        "kou": {"no": cur_kou[0], "name": cur_kou[1], "name_src": "text"},
                        "moku": {"no": moku_no, "name": moku_name, "name_src": "text"},
                        "amount": {"v": cv, "src": "text"},
                        "previous": {"v": pv, "src": "text"},
                        "pages": [{"source": source_id, "page": p_left}],
                    }
                    if not is_special:
                        nat_amt = _parse_cell_amount([w for w in l_band if 292 <= w[0] < 364])
                        bond_amt = _parse_cell_amount([w for w in l_band if 364 <= w[0] < 430])
                        other_amt = _parse_cell_amount([w for w in l_band if 430 <= w[0] < 499])
                        gen_amt = _parse_cell_amount([w for w in l_band if 499 <= w[0]])
                        nv = nat_amt if nat_amt is not None else 0
                        bv = bond_amt if bond_amt is not None else 0
                        ov = other_amt if other_amt is not None else 0
                        gv = gen_amt if gen_amt is not None else 0
                        if nv + bv + ov + gv != cv:
                            raise ValueError(f"p.{p_left} {row_id}: 財源合計({nv+bv+ov+gv}) != 本年度({cv})")
                        cur_row["funding"] = {
                            "national": {"v": nv, "src": "text"},
                            "bond": {"v": bv, "src": "text"},
                            "other": {"v": ov, "src": "text"},
                            "general": {"v": gv, "src": "text"},
                        }
                else:
                    prev_only_seq[(cur_kan[0], cur_kou[0])] += 1
                    pseq = prev_only_seq[(cur_kan[0], cur_kou[0])]
                    row_id = f"{account_id}/expense/{cur_kan[0]}-{cur_kou[0]}-p{pseq}"
                    pv = prev_amt if prev_amt is not None else 0
                    cur_row = {
                        "id": row_id,
                        "account": account_id,
                        "side": "expense",
                        "kan": {"no": cur_kan[0], "name": cur_kan[1], "name_src": "text"},
                        "kou": {"no": cur_kou[0], "name": cur_kou[1], "name_src": "text"},
                        "moku": {"no": None, "name": left_txt, "name_src": "text"},
                        "previous_only": True,
                        "amount": {"v": 0, "src": "text"},
                        "previous": {"v": pv, "src": "text"},
                        "pages": [{"source": source_id, "page": p_left}],
                    }
                    if not is_special:
                        cur_row["funding"] = {
                            "national": {"v": 0, "src": "text"},
                            "bond": {"v": 0, "src": "text"},
                            "other": {"v": 0, "src": "text"},
                            "general": {"v": 0, "src": "text"},
                        }
                rows.append(cur_row)

            # 右ページのバンドを現在の目に蓄積
            if cur_row is not None and r_band:
                body_r = [w for w in r_band if not _is_pr_header_word(w)]
                if body_r:
                    pr_bands_by_row[cur_row["id"]].append((p_right, body_r))

    # 各目の右ページ（節・細節・説明欄）をパースして検算
    setsu_ok = 0
    item_ok = 0
    item_mismatches = []
    setsu_mismatches = []
    for r in rows:
        if r.get("previous_only"):
            continue
        bands = pr_bands_by_row.get(r["id"], [])
        if not bands:
            continue
        setsu, s_err = _parse_expense_setsu(bands, r["amount"]["v"], pr_dx=7.0 if is_special else 0.0)
        if s_err:
            setsu_mismatches.append((r["id"], s_err))
        elif setsu:
            r["setsu"] = setsu
            setsu_ok += 1

        items, notes, i_err = _parse_expense_items(bands, r["amount"]["v"], pr_dx=7.0 if is_special else 0.0)
        if notes:
            r["notes"] = notes
        if i_err:
            item_mismatches.append((r["id"], i_err))
        elif items:
            r["items"] = items
            item_ok += 1

    print(f"Expense parsed: rows={len(rows)}, setsu_ok={setsu_ok}, setsu_err={len(setsu_mismatches)}, item_ok={item_ok}, item_err={len(item_mismatches)}")
    if setsu_mismatches:
        raise ValueError("歳出節の検算失敗:\n" + "\n".join(f"  {rid}: {msg}" for rid, msg in setsu_mismatches))
    if item_mismatches:
        raise ValueError("歳出事項の検算失敗:\n" + "\n".join(f"  {rid}: {msg}" for rid, msg in item_mismatches))
    return rows


def _is_pr_header_word(w: tuple[float, float, float, float, str]) -> bool:
    """右ページ（PR）の表ヘッダ語（y < 176 かつ 節/説明/区分/金額/千円）を判定する。"""
    if w[1] >= 176.0:
        return False
    return w[4] in ("節", "説", "明", "区", "分", "金", "額", "千円")


def _parse_expense_setsu(
    bands: list[tuple[int, list[tuple[float, float, float, float, str]]]],
    moku_amount: int,
    pr_dx: float = 0.0,
) -> tuple[list[dict], str | None]:
    """右ページの節と細節を抽出・検算する（pr_dx: 特別会計PRの横ずれ +7pt）。"""
    # 節の行と細節の行を (page_idx, y, ...) 順で集める
    setsu_entries: list[dict] = []
    sub_entries: list[tuple[int, float, int | None, str, int]] = []

    for bi, (_, ws) in enumerate(bands):
        # 節側 (x < 160 + pr_dx)
        s_ws = [w for w in ws if w[0] < 160 + pr_dx]
        s_lines = group_lines(s_ws)
        # 金額のある行の y をアンカーにし、前後の折り返し名を取り込む
        amt_indices = [idx for idx, (_, lws) in enumerate(s_lines) if _parse_cell_amount([w for w in lws if w[0] >= 100 + pr_dx]) is not None]
        for ai, idx in enumerate(amt_indices):
            y_cur, lws = s_lines[idx]
            amt = _parse_cell_amount([w for w in lws if w[0] >= 100 + pr_dx])
            # 名前の行範囲: 前のアンカーと次のアンカーの間で、最も近いアンカーに属する
            prev_idx = amt_indices[ai - 1] if ai > 0 else -1
            next_idx = amt_indices[ai + 1] if ai + 1 < len(amt_indices) else len(s_lines)
            name_parts = []
            num_parts = []
            # 上の折り返し（直前の行が金額なし＆このアンカーに近い場合）
            if idx - 1 > prev_idx:
                py, plws = s_lines[idx - 1]
                if y_cur - py < 16.0:
                    num_parts.append(parse_util.normalize_text(join_words([w for w in plws if w[0] < 43 + pr_dx])))
                    name_parts.append(parse_util.normalize_text(join_words([w for w in plws if 43 + pr_dx <= w[0] < 100 + pr_dx])))
            num_parts.append(parse_util.normalize_text(join_words([w for w in lws if w[0] < 43 + pr_dx])))
            name_parts.append(parse_util.normalize_text(join_words([w for w in lws if 43 + pr_dx <= w[0] < 100 + pr_dx])))
            # 下の折り返し（直後の行が金額なし＆このアンカーに近い場合）
            if idx + 1 < next_idx:
                ny, nlws = s_lines[idx + 1]
                if ny - y_cur < 16.0:
                    num_parts.append(parse_util.normalize_text(join_words([w for w in nlws if w[0] < 43 + pr_dx])))
                    name_parts.append(parse_util.normalize_text(join_words([w for w in nlws if 43 + pr_dx <= w[0] < 100 + pr_dx])))
            num_txt = "".join(num_parts).strip()
            name = "".join(name_parts).strip()
            m = NUM_PREFIX_RE.match(num_txt)
            no = int(m.group(1)) if m else None
            if m and m.group(2):
                name = m.group(2).strip() + name
            elif not m and num_txt:
                name = num_txt + name
            setsu_entries.append({
                "_bi": bi,
                "_y": y_cur,
                "no": no,
                "name": name,
                "name_src": "text",
                **({"no_src": "text"} if no is not None else {}),
                "amount": {"v": amt, "src": "text"},
                "sub": [],
            })

        # 細節側 (160 + pr_dx <= x < 298 + pr_dx)
        sb_ws = [w for w in ws if 160 + pr_dx <= w[0] < 298 + pr_dx]
        sb_lines = group_lines(sb_ws)
        sb_amt_indices = [idx for idx, (_, lws) in enumerate(sb_lines) if _parse_cell_amount([w for w in lws if w[0] >= 235 + pr_dx]) is not None]
        for ai, idx in enumerate(sb_amt_indices):
            y_cur, lws = sb_lines[idx]
            amt = _parse_cell_amount([w for w in lws if w[0] >= 235 + pr_dx])
            prev_idx = sb_amt_indices[ai - 1] if ai > 0 else -1
            next_idx = sb_amt_indices[ai + 1] if ai + 1 < len(sb_amt_indices) else len(sb_lines)
            name_parts = []
            num_parts = []
            if idx - 1 > prev_idx and y_cur - sb_lines[idx - 1][0] < 16.0:
                num_parts.append(parse_util.normalize_text(join_words([w for w in sb_lines[idx - 1][1] if w[0] < 178 + pr_dx])))
                name_parts.append(parse_util.normalize_text(join_words([w for w in sb_lines[idx - 1][1] if 178 + pr_dx <= w[0] < 235 + pr_dx])))
            num_parts.append(parse_util.normalize_text(join_words([w for w in lws if w[0] < 178 + pr_dx])))
            name_parts.append(parse_util.normalize_text(join_words([w for w in lws if 178 + pr_dx <= w[0] < 235 + pr_dx])))
            if idx + 1 < next_idx and sb_lines[idx + 1][0] - y_cur < 16.0:
                num_parts.append(parse_util.normalize_text(join_words([w for w in sb_lines[idx + 1][1] if w[0] < 178 + pr_dx])))
                name_parts.append(parse_util.normalize_text(join_words([w for w in sb_lines[idx + 1][1] if 178 + pr_dx <= w[0] < 235 + pr_dx])))
            num_txt = "".join(num_parts).strip()
            name = "".join(name_parts).strip()
            m = NUM_PREFIX_RE.match(num_txt)
            if m and m.group(2):
                name = m.group(2).strip() + name
            elif not m and num_txt:
                name = num_txt + name
            sub_entries.append((bi, y_cur, int(m.group(1)) if m else None, name, amt))

    if not setsu_entries:
        return [], None

    s_sum = sum(s["amount"]["v"] for s in setsu_entries)
    if s_sum != moku_amount:
        return [], f"節合計 {s_sum:,} != 目 {moku_amount:,}"

    # 細節を対応する節に割り当て（同じバンド内で y が最も近い、または直前〜直後の節区間）
    # 福岡市の表では細節群の中央の y に節が印字されるため、細節の合計が節の金額と一致するよう上から貪欲に割り当てる！
    if sub_entries:
        si = 0
        for s in setsu_entries:
            target = s["amount"]["v"]
            acc = 0
            picked = []
            tmp_i = si
            while tmp_i < len(sub_entries) and acc < target:
                _, _, _, sb_name, sb_amt = sub_entries[tmp_i]
                picked.append({"name": sb_name, "name_src": "text", "amount": {"v": sb_amt, "src": "text"}})
                acc += sb_amt
                tmp_i += 1
            if acc == target and picked:
                s["sub"] = picked
                si = tmp_i

    out = []
    for s in setsu_entries:
        item = {k: v for k, v in s.items() if not k.startswith("_") and (k != "sub" or v)}
        out.append(item)
    return out, None


BUREAU_LINE_RE = re.compile(r"^(.+?所管)(?:\s+([\d,]+)\s*千円)?\s*$")


def _parse_expense_items(
    bands: list[tuple[int, list[tuple[float, float, float, float, str]]]],
    moku_amount: int,
    pr_dx: float = 0.0,
) -> tuple[list[dict], list[str], str | None]:
    """説明欄から所管局（notes）と親事項（1. 2. ... / 複数局の単独事業 / 単一事業）を抽出・検算する。"""
    items: list[dict] = []
    notes: list[str] = []
    in_related_rev = False
    cur_bureau: dict | None = None
    first_unnumbered: str | None = None
    exp_x_min = 300 + pr_dx
    top_x_max = 312 + pr_dx

    def flush_bureau() -> None:
        nonlocal cur_bureau
        if cur_bureau is not None and cur_bureau["amt"] is not None and not cur_bureau["has_numbered"]:
            title = cur_bureau["first_line"] or cur_bureau["name"]
            items.append({"name": title, "name_src": "text", "amount": {"v": cur_bureau["amt"], "src": "text"}})
        cur_bureau = None

    for _, ws in bands:
        exp_ws = [w for w in ws if w[0] >= exp_x_min]
        for _, lws in group_lines(exp_ws):
            x0 = lws[0][0]
            txt = parse_util.normalize_text(" ".join(w[4] for w in lws))
            compact = re.sub(r"\s+", "", txt)
            m_bur = BUREAU_LINE_RE.match(txt) if x0 < top_x_max else None
            if m_bur:
                flush_bureau()
                bname = re.sub(r"\s+", "", m_bur.group(1))
                bamt = parse_util.parse_amount_sen(m_bur.group(2)) if m_bur.group(2) else None
                if bname not in notes:
                    notes.append(bname)
                cur_bureau = {"name": bname, "amt": bamt, "has_numbered": False, "first_line": None}
                in_related_rev = False
                continue
            if compact == "関連歳入":
                in_related_rev = True
                continue
            # 親事項: 左端 x0 < top_x_max で「1. 〇〇 1,234千円」
            if x0 < top_x_max:
                m_top = re.match(r"^(\d+)\.\s*(.+)$", txt)
                if m_top:
                    in_related_rev = False
                    if cur_bureau is not None:
                        cur_bureau["has_numbered"] = True
                    body = m_top.group(2).strip()
                    m_amt = re.search(r"([\d,]+)\s*千円\s*$", body)
                    if m_amt:
                        name = re.sub(r"\s+", "", body[:m_amt.start()])
                        amt = parse_util.parse_amount_sen(m_amt.group(1))
                        items.append({"name": name, "name_src": "text", "amount": {"v": amt, "src": "text"}})
                    else:
                        # 複数行に折り返している可能性（次の行の末尾に金額が出る）
                        name = re.sub(r"\s+", "", body)
                        items.append({"name": name, "name_src": "text", "amount": {"v": None, "src": "text"}})
                    continue
                # 番号なし単独事業のタイトル行（所管局の直後、または特別会計の先頭行、関連歳入の前）
                if not in_related_rev and not re.match(r"^\(\d+\)", compact):
                    if cur_bureau is not None and not cur_bureau["has_numbered"] and cur_bureau["first_line"] is None:
                        cur_bureau["first_line"] = compact
                    elif cur_bureau is None and not items and first_unnumbered is None:
                        first_unnumbered = compact
            # 金額が次行に折り返した親事項の補完
            if not in_related_rev and items and items[-1]["amount"]["v"] is None:
                m_amt = re.search(r"([\d,]+)\s*千円\s*$", txt)
                if m_amt:
                    extra = re.sub(r"\s+", "", txt[:m_amt.start()])
                    items[-1]["name"] += extra
                    items[-1]["amount"]["v"] = parse_util.parse_amount_sen(m_amt.group(1))
                elif x0 < 328 + pr_dx:
                    items[-1]["name"] += compact

    last_bureau = cur_bureau
    flush_bureau()

    # 番号なし単独事業（1局・金額印字なし、または特別会計の単一事業）
    if not items:
        single_title = (last_bureau["first_line"] if last_bureau is not None else None) or first_unnumbered
        if single_title:
            items.append({
                "name": single_title,
                "name_src": "text",
                "amount": {"v": moku_amount, "src": "text"},
                "no_amount_printed": True,
            })
            return items, notes, None

    if not items:
        return [], notes, None

    # 金額が取れなかった事項が1件だけ（1事項で金額記載なし）の場合
    if len(items) == 1 and items[0]["amount"]["v"] is None:
        items[0]["amount"]["v"] = moku_amount
        items[0]["no_amount_printed"] = True
        return items, notes, None

    if any(it["amount"]["v"] is None for it in items):
        return [], notes, f"金額未取得の事項あり: {[it['name'] for it in items if it['amount']['v'] is None]}"

    total = sum(it["amount"]["v"] for it in items)
    if total != moku_amount:
        return [], notes, f"事項合計 {total:,} != 目 {moku_amount:,}"
    return items, notes, None


def _tag_inter_account_transfers(rows: list[dict], accounts: list[dict]) -> int:
    """一般会計・特別会計（14会計）間の繰入金（歳入）と繰出金（歳出）に transfer を付与する。"""
    name_to_id = {a["name"]: a["id"] for a in accounts}
    count = 0
    for r in rows:
        moku_name = r["moku"]["name"]
        if r["side"] == "revenue" and moku_name.endswith("繰入金"):
            src_name = moku_name[: -len("繰入金")]
            src_id = name_to_id.get(src_name)
            if src_id and src_id != r["account"]:
                r["transfer"] = {"from_account": src_id}
                count += 1
        elif r["side"] == "expense" and moku_name.endswith("繰出金"):
            dst_name = moku_name[: -len("繰出金")]
            dst_id = name_to_id.get(dst_name)
            if dst_id and dst_id != r["account"]:
                r["transfer"] = {"to_account": dst_id}
    return count


def export_r8_detail(pdf_dir: str, out_dir: str, dry_run: bool = False) -> None:
    setsumei_pdf = os.path.join(pdf_dir, "reiwa8nentousho_setsumeisho1.pdf")
    setsumei2_pdf = os.path.join(pdf_dir, "reiwa8nentousho_setsumeisho2.pdf")
    yosanan_pdf = os.path.join(pdf_dir, "reiwa8nentousho_yosanan.pdf")

    t1 = parse_yosanan_table1(yosanan_pdf)
    rev_rows = parse_revenue_detail(setsumei_pdf)
    exp_rows = parse_expense_detail(setsumei_pdf)

    # 1. 一般会計 歳入・歳出の項レベル検算（予算書本体 第1表と全項突合せ）
    rev_by_kou: dict[tuple[int, int], int] = defaultdict(int)
    for r in rev_rows:
        rev_by_kou[(r["kan"]["no"], r["kou"]["no"])] += r["amount"]["v"]
    rev_kous = 0
    for (side, k, ko), (kn, kon, want) in t1.items():
        if side != "revenue":
            continue
        rev_kous += 1
        got = rev_by_kou.get((k, ko), -1)
        if got != want:
            raise ValueError(f"歳入項不一致 {k}-{ko} {kn}/{kon}: 説明書={got:,} != 予算書本体={want:,}")

    exp_by_kou: dict[tuple[int, int], int] = defaultdict(int)
    for r in exp_rows:
        exp_by_kou[(r["kan"]["no"], r["kou"]["no"])] += r["amount"]["v"]
    exp_kous = 0
    for (side, k, ko), (kn, kon, want) in t1.items():
        if side != "expense":
            continue
        exp_kous += 1
        got = exp_by_kou.get((k, ko), -1)
        if got != want:
            raise ValueError(f"歳出項不一致 {k}-{ko} {kn}/{kon}: 説明書={got:,} != 予算書本体={want:,}")

    # 2. 一般会計 総括表（p.39-40）との款・合計の突合せ
    rev_kan_rows, prev_only_kan, rev_totals = parse_setsumeisho_revenue(pdftotext_page(setsumei_pdf, 39))
    exp_kan_rows, exp_totals = parse_setsumeisho_expense(pdftotext_page(setsumei_pdf, 40))

    rev_kan_names_in_rows = {r["kan"]["name"] for r in rev_rows}
    extra_prev_only_kan = [k for k in prev_only_kan if k["kan"]["name"] not in rev_kan_names_in_rows]

    rev_cur_sum = sum(r["amount"]["v"] for r in rev_rows)
    rev_prev_sum = sum(r["previous"]["v"] for r in rev_rows) + sum(k["previous"]["v"] for k in extra_prev_only_kan)
    if (rev_cur_sum, rev_prev_sum, rev_cur_sum - rev_prev_sum) != rev_totals:
        raise ValueError(f"歳入明細合計と総括表不一致: {(rev_cur_sum, rev_prev_sum)} != {rev_totals}")

    exp_cur_sum = sum(r["amount"]["v"] for r in exp_rows)
    exp_prev_sum = sum(r["previous"]["v"] for r in exp_rows)
    exp_nat_sum = sum(r["funding"]["national"]["v"] for r in exp_rows)
    exp_bond_sum = sum(r["funding"]["bond"]["v"] for r in exp_rows)
    exp_other_sum = sum(r["funding"]["other"]["v"] for r in exp_rows)
    exp_gen_sum = sum(r["funding"]["general"]["v"] for r in exp_rows)
    if (exp_cur_sum, exp_prev_sum, exp_cur_sum - exp_prev_sum, exp_nat_sum, exp_bond_sum, exp_other_sum, exp_gen_sum) != exp_totals:
        raise ValueError("歳出明細合計（財源含む）と総括表不一致")

    # 3. 一般財源の内訳と歳入→財源の帯を生成・検算（一般会計）
    gen_rows = rev_rows + exp_rows
    gf, fails = general_fund.build_for(HERE, 2026, "initial", gen_rows)
    if fails or gf is None:
        raise ValueError("general_fund 検算失敗:\n" + "\n".join(fails))

    # 4. 特別会計13会計（setsumeisho2.pdf）の抽出と予算書本体 第1表との全項突合せ検算
    accounts: list[dict] = [{"id": "general", "kind": "general", "name": "一般会計"}]
    special_rows: list[dict] = []
    special_kous_total = 0
    special_sum_total = 0
    for sp in SPECIAL_ACCOUNTS:
        accounts.append({"id": sp["id"], "kind": "special", "name": sp["name"]})
        sp_t1 = parse_yosanan_special_table1(yosanan_pdf, sp["yosanan"][0], sp["yosanan"][1])
        sp_rev = parse_revenue_detail(setsumei2_pdf, sp["rev"][0], sp["rev"][1], account_id=sp["id"], source_id="r8-setsumeisho2")
        sp_exp = parse_expense_detail(setsumei2_pdf, sp["exp"][0], sp["exp"][1], account_id=sp["id"], source_id="r8-setsumeisho2", is_special=True)
        sr_sum = sum(r["amount"]["v"] for r in sp_rev)
        se_sum = sum(r["amount"]["v"] for r in sp_exp)
        if sr_sum != se_sum:
            raise ValueError(f"{sp['id']}: 歳入合計({sr_sum:,}) != 歳出合計({se_sum:,})")
        sp_by_kou: dict[tuple[str, int, int], int] = defaultdict(int)
        for r in sp_rev + sp_exp:
            sp_by_kou[(r["side"], r["kan"]["no"], r["kou"]["no"])] += r["amount"]["v"]
        for (side, k, ko), (kn, kon, want) in sp_t1.items():
            got = sp_by_kou.get((side, k, ko), -1)
            if got != want:
                raise ValueError(f"{sp['id']} {side} {k}-{ko} {kn}/{kon}: 説明書={got:,} != 予算書本体={want:,}")
        special_kous_total += len(sp_t1)
        special_sum_total += sr_sum
        special_rows.extend(sp_rev + sp_exp)

    rows = gen_rows + special_rows
    transfer_rev_count = _tag_inter_account_transfers(rows, accounts)

    # 5. 公営企業会計6会計（yosanan.pdf 第3条・第4条）の抽出と検算
    enterprise_rows: list[dict] = []
    ent_rev_sec_exp = 0
    ent_cap_sec_exp = 0
    for ent in ENTERPRISE_ACCOUNTS:
        ent_acc, ent_rs = parse_yosanan_enterprise(yosanan_pdf, ent)
        accounts.append(ent_acc)
        enterprise_rows.extend(ent_rs)
        ent_rev_sec_exp += sum(r["amount"]["v"] for r in ent_rs if r["side"] == "expense" and r["enterprise_section"] == "収益的")
        ent_cap_sec_exp += sum(r["amount"]["v"] for r in ent_rs if r["side"] == "expense" and r["enterprise_section"] == "資本的")

    rows = rows + enterprise_rows

    active_exp = [r for r in exp_rows if not r.get("previous_only")]
    setsu_rows = [r for r in rows if r.get("setsu")]
    item_rows = [r for r in rows if r["side"] == "expense" and r.get("items")]

    budget_file = {
        "schema_version": 1,
        "gov_id": "fukuoka-city",
        "year": 2026,
        "year_label": "令和8年度",
        "basis": "initial",
        "unit_source": "千円",
        "accounts": accounts,
        "rows": rows,
        **({"previous_only_kan": extra_prev_only_kan} if extra_prev_only_kan else {}),
        "general_fund": gf,
        "checks": {
            "rows": len(rows),
            "all_ok": len(rows),
            "rules": {
                "funding": len(exp_rows),
                "comparison": len(gen_rows) + len(special_rows),
                "setsu": len(setsu_rows),
                "items": len(item_rows),
            },
            "external": {
                "説明書_予算書本体_一般会計歳入": f"全{rev_kous}項・{len(rev_rows)}目・合計 {rev_cur_sum:,} 円 一致",
                "説明書_予算書本体_一般会計歳出": f"全{exp_kous}項・{len(exp_rows)}目（うち現行{len(active_exp)}目）・合計 {exp_cur_sum:,} 円 一致",
                "説明書_予算書本体_特別会計": f"全{len(SPECIAL_ACCOUNTS)}会計・{special_kous_total}項・{len(special_rows)}目・合計 {special_sum_total:,} 円 一致",
                "予算書本体_公営企業会計": f"全{len(ENTERPRISE_ACCOUNTS)}会計・{len(enterprise_rows)}項（収益的支出 {ent_rev_sec_exp:,} 円・資本的支出 {ent_cap_sec_exp:,} 円・補填財源すべて一致）",
                "歳出財源内訳_歳入振り分け": "一般会計の国県支出金・地方債・その他・一般財源の4区分すべて差 0 円で一致",
            },
        },
    }

    print(
        f"OK: {len(accounts)} accounts, {len(rows)} rows (general={len(gen_rows)}, special={len(special_rows)}, enterprise={len(enterprise_rows)}), "
        f"setsu={len(setsu_rows)}, items={len(item_rows)}, transfers={transfer_rev_count}, "
        f"gross={rev_cur_sum + special_sum_total:,} yen, ent_exp={ent_rev_sec_exp + ent_cap_sec_exp:,} yen"
    )
    if dry_run:
        return

    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, "2026-initial.json"), "w", encoding="utf-8") as f:
        json.dump(budget_file, f, ensure_ascii=False, indent=2)
        f.write("\n")

    # sources.json と index.json に r8-setsumeisho2 を反映
    sources_path = os.path.join(HERE, "sources.json")
    with open(sources_path, encoding="utf-8") as f:
        sources = json.load(f)
    src2 = {
        "id": "r8-setsumeisho2",
        "title": "令和8年度 一般会計及び特別会計予算案説明書（その二）",
        "url": "https://www.city.fukuoka.lg.jp/zaisei/zaisei/shisei/8Ntoushoyosanan_2.html",
        "sha256": "0db44fbfa595ff7d94dd7aa470263f6239fe94e6018c1e8bbb2fff9097b823ef",
        "retrieved": "2026-12-04",
        "use": ["initial"],
    }
    if not any(s["id"] == "r8-setsumeisho2" for s in sources):
        idx = next((i + 1 for i, s in enumerate(sources) if s["id"] == "r8-setsumeisho1"), len(sources))
        sources.insert(idx, src2)
        with open(sources_path, "w", encoding="utf-8") as f:
            json.dump(sources, f, ensure_ascii=False, indent=2)
            f.write("\n")
    index_path = os.path.join(out_dir, "index.json")
    if os.path.exists(index_path):
        with open(index_path, encoding="utf-8") as f:
            index = json.load(f)
        index["sources"] = sources
        with open(index_path, "w", encoding="utf-8") as f:
            json.dump(index, f, ensure_ascii=False, indent=2)
            f.write("\n")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--pdf-dir", default=PDF_DIR_DEFAULT)
    p.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "public", "data", "local-gov", "fukuoka-city"))
    p.add_argument("--dry-run", action="store_true")
    args = p.parse_args()
    export_r8_detail(args.pdf_dir, args.out_dir, dry_run=args.dry_run)


if __name__ == "__main__":
    main()
