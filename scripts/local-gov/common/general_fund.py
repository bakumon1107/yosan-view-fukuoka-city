"""一般財源の中身（一般会計の見方で「一般財源」の箱を押したときの表）と、歳入の款 → 財源 の帯を作る共通処理。

設計:
- docs/local-gov/tasks/20261114_1320_一般財源の中身の設計.md
- docs/local-gov/tasks/20261221_1130_段階1_当初予算かんたんの汎用化設計.md 6章

組み替えの表: funding/r<令和の年>-<基準>.json（形式は表の「説明」）。表がなければ作らない（None）。

中身の行（金額は円）:
- 款そのもの（basis revenue_kan）: 歳入の款の合計。データが変われば自動で追う
- 組み替え（basis matched / summed）:
  - refs 指定（目・節単位）: 表の refs の額の合計が表の「額」と一致（部分: true なら 額 ≦ 合計）
  - kan 指定（款単位・総括表の注など）: 表の「額」≦ その歳入の款の合計
- 差し引き（basis residual）: 一般財源の合計 − 上の計。表に「差し引き」がない場合は rest == 0 を要求し、residual 行を作らない
合計 = 一般会計の歳出の財源内訳の一般財源の合計（validate.ts でも確かめる）
"""
import json
import os


def table_path(here: str, year: int, basis: str) -> str:
    return os.path.join(here, "funding", f"r{year - 2018}-{basis}.json")


def build(rows: list[dict], table: dict) -> tuple[dict | None, list[str]]:
    """返り値: (general_fund, 失敗の一覧)。失敗があれば general_fund は None"""
    fails: list[str] = []
    general = [r for r in rows if r["account"] == "general"]

    def known(v, where):
        """読めない値（None）を 0 円にせず失敗にする（足りない額の内訳を作らない）"""
        if v is None:
            fails.append(f"{where}: 額が読めない")
            return 0
        return v

    total = sum(known(((r.get("funding") or {}).get("general") or {}).get("v"), f"一般財源の合計 {r['id']}")
                for r in general if r["side"] == "expense")
    revenue = {r["id"]: r for r in general if r["side"] == "revenue"}
    revenue_by_kan: dict[int, int] = {}
    for r in revenue.values():
        k = r["kan"]["no"]
        revenue_by_kan[k] = revenue_by_kan.get(k, 0) + (r["amount"]["v"] or 0)

    out = []
    for kan in table["款そのもの"]:
        rs = [r for r in revenue.values() if r["kan"]["no"] == kan]
        if not rs:
            fails.append(f"款そのもの {kan}款: 歳入の行がない")
            continue
        out.append({"label": rs[0]["kan"]["name"], "amount": sum(known(r["amount"]["v"], f"{kan}款 {r['id']}") for r in rs),
                    "basis": "revenue_kan", "kan": kan})
    for g in table.get("組み替え", []):
        want = g["額"] * 1000
        if "kan" in g and not g.get("refs"):
            k = int(g["kan"])
            if k not in revenue_by_kan:
                fails.append(f"{g['label']}: 歳入の {k}款がない")
                continue
            if want < 0 or want > revenue_by_kan[k]:
                fails.append(f"{g['label']}: 表の額 {want:,} 円が歳入の {k}款の額 {revenue_by_kan[k]:,} 円を超える・負")
            out.append({"label": g["label"], "amount": want, "basis": g["basis"], "kan": k})
            continue
        got = 0
        for ref in g["refs"]:
            r = revenue.get(ref["id"])
            if r is None:
                fails.append(f"{g['label']}: 歳入の目 {ref['id']} がない")
                continue
            if "setsu" in ref:
                ss = [s for s in r.get("setsu", []) if s.get("no") == ref["setsu"]]
                if len(ss) != 1:
                    fails.append(f"{g['label']}: {ref['id']} の {ref['setsu']}節が {len(ss)} 件")
                    continue
                got += known(ss[0]["amount"]["v"], f"{g['label']}: {ref['id']} の {ref['setsu']}節")
            else:
                got += known(r["amount"]["v"], f"{g['label']}: {ref['id']}")
        if g.get("部分"):
            if want > got:
                fails.append(f"{g['label']}: 表の額 {want:,} 円が歳入の目の合計 {got:,} 円より大きい")
        elif got != want:
            fails.append(f"{g['label']}: 歳入の目・節の合計 {got:,} 円 ≠ 表の額 {want:,} 円（データが変わったら調べ直す）")
        out.append({"label": g["label"], "amount": want, "basis": g["basis"], "refs": [ref["id"] for ref in g["refs"]]})
    rest = total - sum(x["amount"] for x in out)
    d = table.get("差し引き")
    if d is None:
        if rest != 0:
            fails.append(f"差し引きなし指定だが、一般財源の合計 {total:,} 円と内訳の合計 {total - rest:,} 円に差 {rest:,} 円がある")
    else:
        if rest < 0 or abs(rest - d["概算"] * 1000) > d["許す差"] * 1000:
            fails.append(f"差し引き {rest:,} 円が概算 {d['概算'] * 1000:,} 円から許す差（{d['許す差'] * 1000:,} 円）を超えて違う・負")
        if rest > 0 or d["概算"] > 0:
            out.append({"label": d["label"], "amount": rest, "basis": "residual"})
    flows = None
    if "歳入の款と財源" in table:
        flows = build_flows(general, out, table, fails)
    if fails:
        return None, fails
    gf = {"rows": out, "total": total, "notes": table["注"], "checked_on": table["確認日"]}
    if flows is not None:
        gf["flows"] = flows
    return gf, []


FUNDING_KEYS = ("national", "bond", "other", "general")


def build_flows(general: list[dict], gf_rows: list[dict], table: dict, fails: list[str]) -> list[dict]:
    """歳入の款 → 財源 の帯（かんたんの図の3列）。
    一般財源へは一般財源の中身の行を元の款へ戻す（款そのもの・組み替えの kan / refs の款・差し引きは款ごとの概算で分ける）。
    残りは表の「歳入の款と財源」の財源へ（書いていない款は other）。
    確かめること（合わなければ fails）: 財源ごとの合計 = 歳出の財源内訳の合計、款ごとの合計 = 歳入の款の額、帯が負でない"""
    revenue = [r for r in general if r["side"] == "revenue"]
    kan_name = {r["kan"]["no"]: r["kan"]["name"] for r in revenue}
    kan_total: dict[int, int] = {}
    for r in revenue:
        kan_total[r["kan"]["no"]] = kan_total.get(r["kan"]["no"], 0) + (r["amount"]["v"] or 0)
    row_kan = {r["id"]: r["kan"]["no"] for r in revenue}
    to_general: dict[int, int] = {}
    estimated: set[int] = set()
    for g in gf_rows:
        if g["basis"] == "revenue_kan":
            to_general[g["kan"]] = to_general.get(g["kan"], 0) + g["amount"]
        elif g["basis"] in ("matched", "summed"):
            if "kan" in g and not g.get("refs"):
                k = g["kan"]
                to_general[k] = to_general.get(k, 0) + g["amount"]
                continue
            kans = {row_kan.get(ref) for ref in g.get("refs", [])}
            if len(kans) != 1 or None in kans:
                fails.append(f"歳入の款 → 財源: {g['label']} の元の目が1つの款にまとまらない（{sorted(map(str, kans))}）")
                continue
            k = kans.pop()
            to_general[k] = to_general.get(k, 0) + g["amount"]
            g["kan"] = k
        else:  # residual: 款ごとの概算（千円）で分ける。実額との差（読み取りの誤差）は一番大きい款で吸収する
            est = {int(k): v * 1000 for k, v in table.get("差し引きの款ごとの概算", {}).items() if k != "説明"}
            if not est:
                fails.append("歳入の款 → 財源: 差し引きの款ごとの概算がない")
                continue
            split = dict(est)
            big = max(split, key=lambda k: split[k])
            split[big] += g["amount"] - sum(est.values())
            neg = [k for k, v in split.items() if v < 0]
            if neg:
                fails.append(f"歳入の款 → 財源: 差し引きの款ごとの分が負になる（{neg}款。概算が負か、差し引き {g['amount']:,} 円が"
                             f"概算の合計 {sum(est.values()):,} 円より小さすぎる。概算を見直す）")
                continue
            # 0 円の分は帯にならない（概算の帯の款とそろえるため split にも書かない）
            split = {k: v for k, v in split.items() if v > 0}
            g["split"] = [{"kan": k, "amount": v} for k, v in sorted(split.items())]
            for k, v in split.items():
                to_general[k] = to_general.get(k, 0) + v
                estimated.add(k)
    mapping = {k: v for k, v in table["歳入の款と財源"].items() if k != "説明"}
    for name, f in mapping.items():
        if f not in ("national", "bond", "other"):
            fails.append(f"歳入の款 → 財源: {name} の財源が不正（{f}）")
        if name not in kan_name.values():
            fails.append(f"歳入の款 → 財源: 款「{name}」が歳入にない（表が古い）")
    flows = []
    for k in sorted(kan_total):
        gen = to_general.get(k, 0)
        rest = kan_total[k] - gen
        if gen < 0 or rest < 0:
            fails.append(f"歳入の款 → 財源: {k}款 {kan_name[k]} の帯が負（一般財源 {gen:,}・残り {rest:,}）")
            continue
        if gen:
            flows.append({"kan": k, "kan_name": kan_name[k], "funding": "general", "amount": gen,
                          **({"estimated": True} if k in estimated else {})})
        if rest:
            flows.append({"kan": k, "kan_name": kan_name[k], "funding": mapping.get(kan_name[k], "other"), "amount": rest})
    want = {f: 0 for f in FUNDING_KEYS}
    for r in general:
        if r["side"] == "expense":
            for f in FUNDING_KEYS:
                want[f] += ((r.get("funding") or {}).get(f) or {}).get("v") or 0
    got = {f: sum(x["amount"] for x in flows if x["funding"] == f) for f in FUNDING_KEYS}
    for f in FUNDING_KEYS:
        if got[f] != want[f]:
            fails.append(f"歳入の款 → 財源: {f} の合計 {got[f]:,} 円 ≠ 歳出の財源内訳の合計 {want[f]:,} 円（振り分けの定義を見直す）")
    return flows


def build_supplementary_flows(
    rows: list[dict],
    table: dict,
    general_overrides: dict[int, int] | None = None,
) -> tuple[list[dict] | None, list[str]]:
    """補正の回の「歳入の款 → 財源」の帯（額は増減で符号あり。設計: docs/local-gov/tasks/20261204_1614_かんたんの図を補正後に広げる設計.md 2章）。
    general_overrides: 補正説明書の注に明記された「款番号 → 一般財源額（円）」の明示指定（残りは mapping または other）。"""
    general = [r for r in rows if r["account"] == "general"]
    problems: list[str] = []
    kan_name: dict[int, str] = {}
    kan_total: dict[int, int] = {}
    want = {f: 0 for f in FUNDING_KEYS}
    for r in general:
        v = r["amount"]["v"]
        if r["side"] == "revenue":
            if v is None:
                problems.append(f"{r['id']}: 歳入の補正額が読めない")
                continue
            k = r["kan"]["no"]
            kan_name[k] = r["kan"]["name"]
            kan_total[k] = kan_total.get(k, 0) + v
        elif r["side"] == "expense":
            fu = r.get("funding")
            if not fu:
                problems.append(f"{r['id']}: 歳出の財源内訳がない")
                continue
            for f in FUNDING_KEYS:
                fv = (fu.get(f) or {}).get("v")
                if fv is None:
                    problems.append(f"{r['id']}: 財源内訳の {f} が読めない")
                    continue
                want[f] += fv
    mapping = {k: v for k, v in table.get("歳入の款と財源", {}).items() if k != "説明"}
    general_kans = set(table.get("款そのもの") or [])
    if not general_kans:
        problems.append("表に「款そのもの」がない")
    problems += [f"表の「歳入の款と財源」の {name} の財源が不正（{f}）" for name, f in mapping.items() if f not in FUNDING_KEYS]
    if problems:
        return None, problems
    left = dict(want)
    flows = []
    overrides = general_overrides or {}
    for k in sorted(kan_total):
        name, v = kan_name[k], kan_total[k]
        if k in overrides:
            gen_v = overrides[k]
            rest_f = mapping.get(name, "other")
            parts = [("general", gen_v), (rest_f, v - gen_v)]
        elif name in mapping:
            f = mapping[name]
            part = (1 if v > 0 else -1) * min(abs(v), abs(left[f])) if v * left[f] > 0 else 0
            left[f] -= part
            parts = [(f, part), ("general", v - part)]
        elif k in general_kans:
            parts = [("general", v)]
        else:
            parts = [("other", v)]
        flows += [{"kan": k, "kan_name": name, "funding": f, "amount": a} for f, a in parts if a]
    got = {f: sum(x["amount"] for x in flows if x["funding"] == f) for f in FUNDING_KEYS}
    bad = [f"{f} の帯の合計 {got[f]:,} 円 ≠ 歳出の財源内訳の増減 {want[f]:,} 円" for f in FUNDING_KEYS if got[f] != want[f]]
    if bad:
        return None, bad
    return flows, []


def build_for(here: str, year: int, basis: str, rows: list[dict]) -> tuple[dict | None, list[str]]:
    """組み替えの表があれば作る。なければ (None, [])"""
    p = table_path(here, year, basis)
    if not os.path.exists(p):
        return None, []
    with open(p, encoding="utf-8") as f:
        return build(rows, json.load(f))
