#!/usr/bin/env python3
"""福岡市 財政の指標（総務省「地方公共団体の主要財政指標一覧」政令指定都市 Excel: H28〜R7）の抽出と検算。

入力:
- ~/data/fukuoka-city/soumu/manifest.json および各年度の政令指定都市 xlsx（H28〜R7 の10年度分）

出力:
- public/data/local-gov/fukuoka-city/fiscal-indicators.json（LocalFiscalFile）
- public/data/local-gov/fukuoka-city/index.json の fiscal・sources を更新
"""
import argparse
import json
import os
import re
import xml.etree.ElementTree as ET
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
LOCAL_GOV_DIR = os.path.dirname(HERE)
REPO_ROOT = os.path.dirname(os.path.dirname(LOCAL_GOV_DIR))

SOUMU_DIR_DEFAULT = os.path.expanduser("~/data/fukuoka-city/soumu")
TARGET_CITY = "福岡市"
PEER_COUNT = 20

# 政令指定都市の将来負担比率の早期健全化基準は 350%（都道府県は 400%）
INDICATORS = [
    {"key": "fiscal_capacity", "label": "財政力指数", "unit": "", "good": "high", "threshold": None},
    {"key": "current_balance", "label": "経常収支比率", "unit": "%", "good": "low", "threshold": None},
    {"key": "debt_service", "label": "実質公債費比率", "unit": "%", "good": "low", "threshold": 25.0},
    {"key": "future_burden", "label": "将来負担比率", "unit": "%", "good": "low", "threshold": 350.0},
]
INDICATORS_BY_LABEL = {x["label"]: x["key"] for x in INDICATORS}
DASH = "dash"


def _col_index(cell_ref: str) -> int:
    m = re.match(r"([A-Z]+)", cell_ref or "")
    if not m:
        return 0
    idx = 0
    for ch in m.group(1):
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return idx - 1


def read_first_sheet(path: str) -> list[list]:
    """標準ライブラリのみで xlsx の最初のシートを読む（rPh ふりがなを除外）。"""
    ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    with zipfile.ZipFile(path) as z:
        sst: list[str] = []
        if "xl/sharedStrings.xml" in z.namelist():
            root = ET.fromstring(z.read("xl/sharedStrings.xml"))
            for si in root.findall("m:si", ns):
                parts = []
                for elem in si:
                    tag = elem.tag.split("}")[-1]
                    if tag == "t":
                        parts.append(elem.text or "")
                    elif tag == "r":
                        t = elem.find("m:t", ns)
                        if t is not None and t.text:
                            parts.append(t.text)
                sst.append("".join(parts))
        sh = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
        rows: list[list] = []
        for r in sh.findall(".//m:sheetData/m:row", ns):
            row: list = []
            for c in r.findall("m:c", ns):
                ci = _col_index(c.get("r", ""))
                while len(row) <= ci:
                    row.append(None)
                t = c.get("t")
                v = c.find("m:v", ns)
                if v is None:
                    row[ci] = None
                elif t == "s":
                    row[ci] = sst[int(v.text)]
                else:
                    try:
                        row[ci] = float(v.text)
                    except (TypeError, ValueError):
                        row[ci] = v.text
            rows.append(row)
        return rows


def _cell(v):
    if isinstance(v, (int, float)):
        return float(v)
    if isinstance(v, str):
        s = v.strip()
        if re.fullmatch(r"[-－‐ー―−—–]", s):
            return DASH
        try:
            return float(s)
        except ValueError:
            return None
    return None


def parse_seirei_shihyo(path: str) -> dict[str, dict[str, float | str | None]]:
    """政令指定都市の主要財政指標シート: 市名 → {指標key: float | DASH | None}"""
    rows = read_first_sheet(path)
    hdr_i = None
    for i, r in enumerate(rows[:15]):
        if any(isinstance(x, str) and "財政力指数" in x for x in r):
            hdr_i = i
            break
    if hdr_i is None:
        raise ValueError(f"{path}: 見出し行が見つからない")
    hdr = rows[hdr_i]
    name_j = None
    cols: dict[str, int] = {}
    for j, cell in enumerate(hdr):
        if not isinstance(cell, str):
            continue
        s = re.sub(r"\s+", "", cell)
        if any(k in s for k in ("団体名", "市名", "指定都市", "政令指定都市")):
            name_j = j
        for label, key in INDICATORS_BY_LABEL.items():
            if label in s and key not in cols:
                cols[key] = j
    if name_j is None or len(cols) != len(INDICATORS):
        raise ValueError(f"{path}: 見出しの列がそろわない name_j={name_j} cols={cols} hdr={hdr}")

    out: dict[str, dict[str, float | str | None]] = {}
    for r in rows[hdr_i + 1:]:
        name = r[name_j] if name_j < len(r) else None
        if not isinstance(name, str):
            continue
        city = re.sub(r"\s+", "", name)
        if not city.endswith("市"):
            continue
        out[city] = {k: _cell(r[j] if j < len(r) else None) for k, j in cols.items()}
    return out


def median(xs: list[float]) -> float:
    s = sorted(xs)
    n = len(s)
    return s[n // 2] if n % 2 else (s[n // 2 - 1] + s[n // 2]) / 2


def era_full_label(fy: int) -> str:
    if fy >= 2019:
        return "令和元年度" if fy == 2019 else f"令和{fy - 2018}年度"
    return f"平成{fy - 1988}年度"


def export_fiscal(soumu_dir: str, out_dir: str) -> None:
    with open(os.path.join(soumu_dir, "manifest.json"), encoding="utf-8") as f:
        manifest = json.load(f)

    by_year: dict[int, tuple[dict, str]] = {}
    new_sources: list[dict] = []
    for entry in sorted(manifest, key=lambda x: x["year"]):
        fy = entry["year"]
        label = entry["label"]
        src_id = f"{label.lower()}-shihyo-seirei"
        table = parse_seirei_shihyo(os.path.join(soumu_dir, entry["file"]))
        if len(table) != PEER_COUNT:
            raise ValueError(f"{label}: 政令指定都市が {len(table)} 市（{PEER_COUNT} 市のはず）: {sorted(table)}")
        if TARGET_CITY not in table:
            raise ValueError(f"{label}: {TARGET_CITY} が見つからない")
        by_year[fy] = (table, src_id)
        new_sources.append({
            "id": src_id,
            "title": f"総務省 {era_full_label(fy)}地方公共団体の主要財政指標一覧（政令指定都市の主要財政指標）",
            "url": entry["url"],
            "sha256": entry["sha256"],
            "retrieved": "2026-12-21",
            "use": ["indicator"],
        })

    series = []
    for ind in INDICATORS:
        values = []
        for fy in sorted(by_year):
            table, src_id = by_year[fy]
            v = table[TARGET_CITY][ind["key"]]
            if not isinstance(v, float):
                raise ValueError(f"{fy} {ind['label']}: {TARGET_CITY} の値が数値でない: {v!r}")
            cells = [t[ind["key"]] for t in table.values()]
            nums = [x for x in cells if isinstance(x, float)]
            dashes = sum(1 for x in cells if x == DASH)
            unknown = sum(1 for x in cells if x is None)
            if unknown:
                raise ValueError(f"{fy} {ind['label']}: 値の読めない団体が {unknown} 件")
            if dashes and ind["key"] != "future_burden":
                raise ValueError(f"{fy} {ind['label']}: 「－」の団体が {dashes} 件")
            if ind["key"] == "future_burden":
                nums_for_median = nums + [0.0] * dashes
                better_dash = dashes
            else:
                nums_for_median, better_dash = nums, 0
            better = sum(1 for x in nums if (x > v if ind["good"] == "high" else x < v)) + better_dash
            values.append({
                "year": fy,
                "value": v,
                "median": round(median(nums_for_median), 4),
                "rank": better + 1,
                "of": len(nums) + better_dash,
                "source": src_id,
            })
        series.append({
            "key": ind["key"],
            "label": ind["label"],
            "unit": ind["unit"],
            "good": ind["good"],
            "threshold": ind["threshold"],
            "values": values,
        })

    fiscal_file = {
        "schema_version": 1,
        "gov_id": "fukuoka-city",
        "peer_group": {"label": "20政令市", "count": PEER_COUNT},
        "indicators": series,
    }

    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, "fiscal-indicators.json"), "w", encoding="utf-8") as f:
        json.dump(fiscal_file, f, ensure_ascii=False, indent=2)
        f.write("\n")

    # sources.json と index.json を更新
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
    index["fiscal"] = "fiscal-indicators.json"
    index["sources"] = sources
    with open(index_path, "w", encoding="utf-8") as f:
        json.dump(index, f, ensure_ascii=False, indent=2)
        f.write("\n")

    latest = {s["label"]: (s["values"][-1]["value"], s["values"][-1]["rank"]) for s in series}
    print(f"OK: {len(by_year)} years ({min(by_year)}..{max(by_year)}), latest={latest}")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--soumu-dir", default=SOUMU_DIR_DEFAULT)
    p.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "public", "data", "local-gov", "fukuoka-city"))
    args = p.parse_args()
    export_fiscal(args.soumu_dir, args.out_dir)


if __name__ == "__main__":
    main()
