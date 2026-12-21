"""自治体データ抽出で共通に使う金額・表記の小さな補助関数。"""
import re

_FW_TO_HW = str.maketrans("０１２３４５６７８９，．－△▲（）　", "0123456789,.-△▲() ")
_DASHES = {"-", "－", "―", "—", "‐", ""}


def normalize_text(s: str) -> str:
    """全角数字・記号を半角にそろえ、前後の空白を除く。"""
    return s.translate(_FW_TO_HW).strip()


def parse_amount_sen(token: str) -> int:
    """千円単位の金額文字列（例: '426,320,009', '△ 336,000', '－'）を円の整数に変換する。"""
    s = normalize_text(token).replace(" ", "").replace(",", "")
    if s in _DASHES:
        return 0
    neg = False
    if s.startswith(("△", "▲", "-")):
        neg = True
        s = s[1:]
    if not re.fullmatch(r"\d+", s):
        raise ValueError(f"千円金額として解釈できない: {token!r}")
    v = int(s) * 1000
    return -v if neg else v
