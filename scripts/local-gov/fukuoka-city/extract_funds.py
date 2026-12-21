#!/usr/bin/env python3
"""福岡市 基金の現況（令和7年度決算: R8kikinkouhyou_R7kessan.pdf）の抽出と検算。

入力 PDF（リポジトリ外 `~/data/fukuoka-city/pdf/R8kikinkouhyou_R7kessan.pdf`）:
- p.1: 基金の概況（R5〜R7 年度末残高、百万円単位）
- p.3〜40: 基金概況調書 1〜36（6-1/6-2, 7-1/7-2 を含め全 38 調書。R5〜R7 の推移、千円単位、出納整理後）

出力:
- public/data/local-gov/fukuoka-city/funds.json（LocalFundsFile）
- public/data/local-gov/fukuoka-city/index.json の funds・sources を更新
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
PDF_NAME = "R8kikinkouhyou_R7kessan.pdf"
SOURCE_ID = "r7-kikin-genkyo"

AMT_RE = re.compile(r"(?:△\s*[\d,]+|[\d,]+|[－-])")
FIELD_LABELS = [
    "名称", "所管課", "根拠法令等", "設置目的", "設置年月日", "設置期間",
    "種別", "当初積立額", "当初積立財源", "設置後積立財源", "積立目標額",
    "予算計上会計", "処分方針", "増減見込",
]


def pdftotext_page(pdf_path: str, page: int) -> str:
    res = subprocess.run(
        ["pdftotext", "-enc", "UTF-8", "-layout", "-f", str(page), "-l", str(page), pdf_path, "-"],
        check=True,
        capture_output=True,
        text=True,
    )
    return res.stdout


def parse_overview(text: str) -> dict[str, tuple[int, int, int]]:
    """p.1「２．基金の概況」（単位：百万円）の R5・R6・R7 残高を円単位で返す。"""
    out: dict[str, tuple[int, int, int]] = {}
    for raw in text.splitlines():
        norm = parse_util.normalize_text(raw)
        compact = re.sub(r"\s+", "", norm)
        for key in ("財政調整基金", "市債管理基金", "その他", "合計"):
            if compact.startswith(key):
                amts = AMT_RE.findall(norm)
                if len(amts) >= 3:
                    # 百万円単位 → 円（× 1,000,000）
                    vals = tuple(int(a.replace(",", "")) * 1_000_000 for a in amts[:3])
                    out[key] = vals
    if set(out.keys()) != {"財政調整基金", "市債管理基金", "その他", "合計"}:
        raise ValueError(f"p.1 基金の概況の行がそろわない: {out}")
    return out


def extract_fields(lines: list[str]) -> dict[str, str]:
    """調書の上半分（＜基金残高等の推移＞まで）から、ラベルごとのテキストを抽出する。
    名称・所管課・設置目的がラベル行の上下に折り返す場合も、確定ラベルの区間で拾うことで1行目欠けを防ぐ。"""
    top: list[str] = []
    for ln in lines:
        if "＜基金残高等の推移＞" in ln:
            break
        if ln.strip().startswith("＜基金概況調書"):
            continue
        top.append(ln)

    # 左端（インデント 0..2）にラベルがある行の位置を記録
    label_pos: dict[str, int] = {}
    for idx, ln in enumerate(top):
        stripped = ln.lstrip()
        if not stripped or (len(ln) - len(stripped)) > 2:
            continue
        for lbl in FIELD_LABELS:
            if stripped.startswith(lbl) and lbl not in label_pos:
                label_pos[lbl] = idx
                break

    def strip_label(ln: str, lbl: str) -> str:
        stripped = ln.lstrip()
        if (len(ln) - len(stripped)) <= 2 and stripped.startswith(lbl):
            return stripped[len(lbl):].strip()
        return ln.strip()

    def slice_between(start_idx: int, end_idx: int, own_lbl: str) -> str:
        parts = []
        for j in range(start_idx, end_idx):
            s = strip_label(top[j], own_lbl)
            if s:
                parts.append(s)
        return "".join(parts).strip()

    # 根拠法令等・設置年月日・種別は常に1行（またはラベル行に値がある）
    def single_line(lbl: str) -> str:
        idx = label_pos.get(lbl)
        return strip_label(top[idx], lbl) if idx is not None else ""

    # 名称: 先頭〜所管課の前（ただし所管課が上折り返しの場合は、名称ラベル行の次まで）
    # 所管課: 名称ラベルの直後（上折り返し含む）〜根拠法令等の前
    # 設置目的: 根拠法令等の直後〜設置年月日の前
    out: dict[str, str] = {lbl: single_line(lbl) for lbl in FIELD_LABELS}

    name_i = label_pos.get("名称")
    owner_i = label_pos.get("所管課")
    law_i = label_pos.get("根拠法令等")
    est_i = label_pos.get("設置年月日")

    if name_i is not None and owner_i is not None and law_i is not None:
        # 名称と所管課の境界: 名称行の右が空なら name_i + 1 が名称の2行目、そうでなければ name_i までが名称
        name_right = strip_label(top[name_i], "名称")
        name_end = min((name_i + 2) if not name_right else (name_i + 1), owner_i)
        # 根拠法令等が2行折り返し（右が空: 22番・23番）のときは、law_i - 1 が1行目・law_i + 1 が2行目
        law_right = strip_label(top[law_i], "根拠法令等")
        law_start = (law_i - 1) if not law_right and law_i - 1 > owner_i else law_i
        law_end = (law_i + 2) if not law_right else (law_i + 1)
        out["名称"] = slice_between(0, name_end, "名称")
        out["所管課"] = slice_between(name_end, law_start, "所管課")
        if est_i is not None:
            out["設置目的"] = slice_between(law_end, est_i, "設置目的")

    return out


def normalize_fund_name(raw_name: str) -> str:
    """表示名から先頭の「福岡市」を整理する（「福岡市営住宅基金」→「市営住宅基金」、「福岡市立中央児童会館基金」→「中央児童会館基金」）。"""
    s = raw_name.strip()
    s = s.replace("(一般会計)", "（一般会計）")
    s = s.replace("（貝塚駅周辺土地区画整理事業特別会計分）", "（特別会計）")
    s = s.replace("（港湾整備事業特別会計）", "（特別会計）")
    if s.startswith("福岡市立"):
        return s[len("福岡市立"):]
    if s.startswith("福岡市営"):
        return s[len("福岡"):]
    if s.startswith("福岡市") and s not in ("福岡市スポーツ振興基金", "福岡市職員退職手当基金"):
        return s[len("福岡市"):]
    return s


def parse_sheet(text: str, page: int, seq: int) -> dict:
    lines = text.splitlines()
    fields = extract_fields(lines)
    raw_name = fields["名称"]
    if not raw_name:
        raise ValueError(f"p.{page}: 名称が取れない")
    name = normalize_fund_name(raw_name)
    owner = re.sub(r"\s*[（(]電話[:：][^）)]*[）)]\s*$", "", fields["所管課"]).strip()
    purpose = fields["設置目的"].strip()
    kind_str = fields["種別"].strip()
    kind = "operating" if kind_str == "定額運用基金" else "stock"

    # ＜基金残高等の推移＞の表をパース（見出し行の列位置を使って空欄列＝設置前を 0 として正確に割り振る）
    in_tbl = False
    col_ends: list[int] | None = None
    tbl: dict[str, tuple[int, int, int, int]] = {}
    for raw in lines:
        if "＜基金残高等の推移＞" in raw:
            in_tbl = True
            continue
        if "＜取崩額の使途" in raw:
            break
        if not in_tbl:
            continue
        norm = parse_util.normalize_text(raw)
        if "令和5年度" in norm and "令和6年度" in norm and "令和7年度" in norm:
            c1 = norm.index("令和5年度") + len("令和5年度")
            c2 = norm.index("令和6年度") + len("令和6年度")
            c3 = norm.index("令和7年度") + len("令和7年度")
            col_ends = [c1, c2, c3, len(norm) + 40]
            continue
        for row_key in ("前年度末残高", "新規・追加積立", "運用利子", "積立額", "取崩額", "当年度末残高"):
            if norm.lstrip().startswith(row_key):
                start_pos = norm.index(row_key) + len(row_key)
                matches = list(AMT_RE.finditer(norm, start_pos))
                if len(matches) == 4:
                    tbl[row_key] = tuple(parse_util.parse_amount_sen(m.group(0)) for m in matches)
                elif col_ends and 1 <= len(matches) < 4:
                    vals = [0, 0, 0, 0]
                    # 各トークンの終了位置に最も近い列（R5/R6/R7/増減）へ割り当て
                    centers = [col_ends[0], col_ends[1], col_ends[2], col_ends[2] + (col_ends[2] - col_ends[1])]
                    for m in matches:
                        pos = m.end()
                        best = min(range(4), key=lambda idx: abs(centers[idx] - pos))
                        vals[best] = parse_util.parse_amount_sen(m.group(0))
                    tbl[row_key] = tuple(vals)
                break

    for req in ("前年度末残高", "積立額", "新規・追加積立", "運用利子", "取崩額", "当年度末残高"):
        if req not in tbl:
            raise ValueError(f"p.{page} {name}: 表の行 '{req}' が見つからない")

    # 検算: 各年度（R5=0, R6=1, R7=2）で 前年度末 + 積立 - 取崩 ≈ 当年度末（千円丸め差 ±1,000円以内）
    for yi, yr_label in enumerate(("R5", "R6", "R7")):
        start_v = tbl["前年度末残高"][yi]
        dep_v = tbl["積立額"][yi]
        new_v = tbl["新規・追加積立"][yi]
        int_v = tbl["運用利子"][yi]
        wd_v = tbl["取崩額"][yi]
        end_v = tbl["当年度末残高"][yi]
        if abs((new_v + int_v) - dep_v) > 1000:
            raise ValueError(f"p.{page} {name} {yr_label}: 新規({new_v}) + 利子({int_v}) != 積立({dep_v})")
        if abs((start_v + dep_v - wd_v) - end_v) > 1000:
            raise ValueError(f"p.{page} {name} {yr_label}: 前年度末({start_v}) + 積立({dep_v}) - 取崩({wd_v}) != 当年度末({end_v})")
        if yi > 0 and start_v != tbl["当年度末残高"][yi - 1]:
            raise ValueError(f"p.{page} {name} {yr_label}: 前年度末({start_v}) != 前年の当年度末({tbl['当年度末残高'][yi - 1]})")

    r4_end = tbl["前年度末残高"][0]
    r5_end = tbl["当年度末残高"][0]
    r6_end = tbl["当年度末残高"][1]
    r7_end = tbl["当年度末残高"][2]
    r7_start = tbl["前年度末残高"][2]

    return {
        "name": name,
        "kind": kind,
        "category": kind_str,
        "no": seq,
        "holdings": [
            {
                "kind": "出納整理後",
                "start": r7_start,
                "change": r7_end - r7_start,
                "end": r7_end,
                "closing_change": 0,
                "after_closing": r7_end,
            }
        ],
        "end": r7_end,
        "after_closing": r7_end,
        "history": [
            {"year": 2022, "end": r4_end, "src": "text"},
            {"year": 2023, "end": r5_end, "src": "text"},
            {"year": 2024, "end": r6_end, "src": "text"},
            {"year": 2025, "end": r7_end, "src": "text"},
        ],
        "purpose": purpose,
        "owner": owner,
    }


def export_funds(pdf_dir: str, out_dir: str) -> None:
    pdf_path = os.path.join(pdf_dir, PDF_NAME)
    overview = parse_overview(pdftotext_page(pdf_path, 1))

    items_raw = [parse_sheet(pdftotext_page(pdf_path, p), p, idx + 1) for idx, p in enumerate(range(3, 41))]

    # 検算: R7（廃止基金なし）は全38調書の合計と p.1 概況（百万円単位）が四捨五入の範囲で完全一致すること
    def sum_cat(year: int, cat: str) -> int:
        total = 0
        for it in items_raw:
            h = next(x["end"] for x in it["history"] if x["year"] == year)
            if cat == "all":
                total += h
            elif cat == "fiscal_adjustment" and it["category"] == "財政調整基金":
                total += h
            elif cat == "debt_reduction" and it["category"] == "減債基金":
                total += h
            elif cat == "other" and it["category"] not in ("財政調整基金", "減債基金"):
                total += h
        return total

    # R7（2025年度）の概況との突合せ（百万円四捨五入なので差は最大 1,000,000円程度、その他は複数基金合算のため ±2,000,000円以内）
    for key, cat in (("財政調整基金", "fiscal_adjustment"), ("市債管理基金", "debt_reduction"), ("その他", "other"), ("合計", "all")):
        got = sum_cat(2025, cat)
        want = overview[key][2]
        if abs(got - want) > 2_000_000:
            raise ValueError(f"R7 概況と調書合計の不一致 ({key}): 調書合計={got:,} vs 概況={want:,}")

    # totals: R4〜R7 の4年度。R5・R6 は廃止基金を含めた概況の額（ただし現存合計より小さくならないよう確認）
    totals = []
    for yi, yr in enumerate((2022, 2023, 2024, 2025)):
        fa = sum_cat(yr, "fiscal_adjustment")
        dr = sum_cat(yr, "debt_reduction")
        ot = sum_cat(yr, "other")
        if yr in (2023, 2024):
            # R5・R6 は廃止した基金の残高が p.1 概況の「その他」に含まれるため、概況（百万円）と現存合計の大きい方を採る
            ov_other = overview["その他"][yr - 2023]
            if ov_other > ot:
                ot = ov_other
        totals.append({
            "year": yr,
            "fiscal_adjustment": fa,
            "debt_reduction": dr,
            "other": ot,
            "src": "text",
        })

    # category は出力から外す
    items = [{k: v for k, v in it.items() if k != "category"} for it in items_raw]

    funds_file = {
        "schema_version": 1,
        "gov_id": "fukuoka-city",
        "funds": {
            "as_of": {"year": 2025, "label": "令和7年度末"},
            "items": items,
            "totals": totals,
            "statements": [
                {"year": 2025, "label": "令和7年度決算", "source": SOURCE_ID, "src": "text"}
            ],
            "notes": [
                "出典の「基金の現況（令和7年度決算）」の金額は千円単位（出納整理後）で、円に直しています。千円単位の端数処理により、前年度末＋積立−取崩と当年度末に最大1千円の差が出る基金があります。",
                "令和5・6年度の「その他の基金」の合計には、その後に廃止された基金（医療・介護従事者等応援基金、ユニバーシアード福岡大会記念スポーツ振興基金）の残高（概況表・百万円単位）を含みます。",
            ],
            "checks": {"signs_fixed": 0, "names_fixed": 0},
        },
    }

    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, "funds.json"), "w", encoding="utf-8") as f:
        json.dump(funds_file, f, ensure_ascii=False, indent=2)
        f.write("\n")

    # sources.json と index.json を更新
    sources_path = os.path.join(HERE, "sources.json")
    with open(sources_path, encoding="utf-8") as f:
        sources = json.load(f)
    fund_source = {
        "id": SOURCE_ID,
        "title": "基金の現況（令和7年度決算）",
        "url": "https://www.city.fukuoka.lg.jp/zaisei/somushikin/shisei/kikin_kouhyou.html",
        "sha256": "7e4d1ddf7d41168139fe98d458b06c8e6bc672089a13af0ea7cb19badf044044",
        "retrieved": "2026-12-04",
        "use": ["fund"],
    }
    sources = [s for s in sources if s["id"] != SOURCE_ID] + [fund_source]
    with open(sources_path, "w", encoding="utf-8") as f:
        json.dump(sources, f, ensure_ascii=False, indent=2)
        f.write("\n")

    index_path = os.path.join(out_dir, "index.json")
    with open(index_path, encoding="utf-8") as f:
        index = json.load(f)
    index["funds"] = "funds.json"
    index["sources"] = sources
    with open(index_path, "w", encoding="utf-8") as f:
        json.dump(index, f, ensure_ascii=False, indent=2)
        f.write("\n")

    r7_total = totals[-1]["fiscal_adjustment"] + totals[-1]["debt_reduction"] + totals[-1]["other"]
    print(f"OK: {len(items)} funds extracted, R7 total={r7_total:,} yen (overview={overview['合計'][2]:,} yen)")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--pdf-dir", default=PDF_DIR_DEFAULT)
    p.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "public", "data", "local-gov", "fukuoka-city"))
    args = p.parse_args()
    export_funds(args.pdf_dir, args.out_dir)


if __name__ == "__main__":
    main()
