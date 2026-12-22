#!/usr/bin/env python3
"""福岡市 事務事業分析（mirai-gikai /jimu-jigyo/r7）の一覧ページから
個別事業リンク用の軽量 JSON（evaluation-projects.json）を生成する。

出力:
- public/data/local-gov/fukuoka-city/evaluation-projects.json
- public/data/local-gov/fukuoka-city/index.json の external_links.evaluation.projects_file を更新
"""
import argparse
import html as html_mod
import json
import os
import re
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
LOCAL_GOV_DIR = os.path.dirname(HERE)
REPO_ROOT = os.path.dirname(os.path.dirname(LOCAL_GOV_DIR))

BASE_ORIGIN = "https://mirai-gikai-fukuoka-city-web-6wib.vercel.app"
LIST_PATH = "/jimu-jigyo/r7"

DIR_MAP = {"↑": "up", "→": "flat", "↓": "down", "─": "none", "-": "none"}


def _strip_tags(s: str) -> str:
    s = re.sub(r"<!--.*?-->", "", s, flags=re.S)
    s = re.sub(r"<[^>]+>", " ", s)
    return re.sub(r"\s+", " ", html_mod.unescape(s)).strip()


def _parse_metric(card_html: str, label: str) -> dict | None:
    # <span ...>KPI</span><span ...>→</span><span ...>-1.1%</span>
    m = re.search(
        rf">{re.escape(label)}</span>\s*<span[^>]*>([^<]+)</span>(?:\s*<span[^>]*>([^<]*)</span>)?",
        card_html,
    )
    if not m:
        return None
    arrow = m.group(1).strip()
    d = DIR_MAP.get(arrow)
    if not d:
        return None
    out = {"dir": d}
    extra = (m.group(2) or "").strip()
    if extra and re.match(r"^[+-]?\d+(?:\.\d+)?%$", extra):
        out["label"] = extra
    return out


def fetch_projects(url: str) -> list[dict]:
    raw = urllib.request.urlopen(url, timeout=20).read().decode("utf-8", "ignore")
    anchors = re.findall(r'<a[^>]*href="(/jimu-jigyo/r7/[^"]+)"[^>]*>(.*?)</a>', raw, flags=re.S)
    seen: set[str] = set()
    projects: list[dict] = []
    for href, body in anchors:
        if href in seen:
            continue
        seen.add(href)
        m_bur = re.search(r"<span[^>]*>([^<]+)</span>", body)
        m_name = re.search(r"<h3[^>]*>(.*?)</h3>", body, flags=re.S)
        m_meta = re.search(r"<p[^>]*>(.*?)</p>", body, flags=re.S)
        if not m_bur or not m_name:
            continue
        bureau = _strip_tags(m_bur.group(1))
        name = _strip_tags(m_name.group(1))
        meta = _strip_tags(m_meta.group(1)) if m_meta else ""
        dept = meta.split("·")[0].strip() if "·" in meta else meta.strip()

        # URL のパス部分を安全にエンコード
        slug = href.split("/jimu-jigyo/r7/", 1)[1]
        full_url = f"{BASE_ORIGIN}/jimu-jigyo/r7/{urllib.parse.quote(urllib.parse.unquote(slug), safe='')}"

        item: dict = {
            "name": name,
            "bureau": bureau,
            "url": full_url,
        }
        if dept:
            item["dept"] = dept
        kpi = _parse_metric(body, "KPI")
        if kpi:
            item["kpi"] = kpi
        eff = _parse_metric(body, "効率")
        if eff:
            item["eff"] = eff
        projects.append(item)
    return projects


def export_evaluation_projects(out_dir: str) -> None:
    url = BASE_ORIGIN + LIST_PATH
    projects = fetch_projects(url)
    if len(projects) < 100:
        raise ValueError(f"取得できた事業数が少なすぎます: {len(projects)}")

    payload = {
        "schema_version": 1,
        "gov_id": "fukuoka-city",
        "year": 2025,
        "year_label": "令和7年度",
        "source_url": url,
        "projects": projects,
    }
    out_path = os.path.join(out_dir, "evaluation-projects.json")
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")

    index_path = os.path.join(out_dir, "index.json")
    with open(index_path, encoding="utf-8") as f:
        index = json.load(f)
    ev = index.setdefault("external_links", {}).setdefault("evaluation", {})
    ev["projects_file"] = "evaluation-projects.json"
    with open(index_path, "w", encoding="utf-8") as f:
        json.dump(index, f, ensure_ascii=False, indent=2)
        f.write("\n")

    bureaus = len({p["bureau"] for p in projects})
    size_kb = os.path.getsize(out_path) / 1024
    print(f"OK: evaluation-projects.json ({len(projects)} projects, {bureaus} bureaus, {size_kb:.1f} KB)")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--out-dir", default=os.path.join(REPO_ROOT, "public", "data", "local-gov", "fukuoka-city"))
    args = p.parse_args()
    export_evaluation_projects(args.out_dir)


if __name__ == "__main__":
    main()
