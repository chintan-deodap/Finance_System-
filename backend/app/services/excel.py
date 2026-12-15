"""Reading invoice workbooks: every sheet as raw strings, with header-row detection and header normalisation.

Couriers put metadata preambles above the table (Amazon: 4 rows, Shree Maruti: 37 rows) and totals below it,
so we never trust row 0 to be the header. We scan the first N rows for the one with the most cells that look
like known column names.
"""
from __future__ import annotations

import io
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable

import pandas as pd

_CAMEL_1 = re.compile(r"([a-z0-9])([A-Z])")
_CAMEL_2 = re.compile(r"([A-Z]+)([A-Z][a-z])")
_NON_ALNUM = re.compile(r"[^a-z0-9]+")


def normalise_header(text: Any) -> str:
    """'Billable Weight (kg)' -> 'billable weight kg'; 'AwbNo' -> 'awb no'; 'SGST/UGST' -> 'sgst ugst'."""
    if text is None:
        return ""
    s = str(text).strip()
    if not s or s.lower() == "nan":
        return ""
    s = _CAMEL_2.sub(r"\1 \2", s)
    s = _CAMEL_1.sub(r"\1 \2", s)
    s = _NON_ALNUM.sub(" ", s.lower()).strip()
    return re.sub(r"\s+", " ", s)


def clean_cell(value: Any) -> str | None:
    """Strip Excel text-formula wrappers (="123"), leading apostrophes and whitespace. None for blanks."""
    if value is None:
        return None
    s = str(value).strip()
    if not s or s.lower() in ("nan", "none", "null"):
        return None
    if s.startswith('="') and s.endswith('"'):
        s = s[2:-1]
    elif s.startswith("=") and len(s) > 1 and s[1:].replace(".", "").isdigit():
        s = s[1:]
    s = s.strip("'\" \t")
    if re.fullmatch(r"\d+\.0", s):  # 360003.0 -> 360003 (floats from Excel)
        s = s[:-2]
    return s or None


@dataclass
class RawSheet:
    file_name: str
    sheet_name: str
    frame: pd.DataFrame  # all cells as str/None, header=None, positional columns

    @property
    def n_rows(self) -> int:
        return len(self.frame)

    def preamble_text(self, upto_row: int) -> str:
        """Text above the header row, lower-cased, for keyword detection (e.g. 'SHREE MARUTI', 'Invoice Annexure')."""
        if upto_row <= 0:
            return ""
        cells = self.frame.iloc[:upto_row].to_numpy().ravel()
        return " ".join(str(c) for c in cells if c is not None and str(c) != "nan").lower()

    def preamble_pairs(self, upto_row: int) -> dict[str, str]:
        """'Invoice number:' -> '279451014271' style key/value pairs from the preamble (label cell followed by value cell)."""
        out: dict[str, str] = {}
        for r in range(min(upto_row, len(self.frame))):
            row = [clean_cell(c) for c in self.frame.iloc[r].tolist()]
            for i, c in enumerate(row[:-1]):
                if c and c.endswith(":") and row[i + 1]:
                    out[normalise_header(c)] = row[i + 1]
        return out


@dataclass
class TableSheet:
    """A RawSheet after header detection: a DataFrame with normalised column names."""

    file_name: str
    sheet_name: str
    header_row: int  # 0-based index in the raw frame
    columns: list[str]  # normalised headers (deduplicated)
    original_columns: dict[str, str]  # normalised -> original header text
    frame: pd.DataFrame  # body rows, columns = normalised headers, cells = str|None
    first_body_row: int  # 0-based raw index of first body row (for row_no reporting)
    preamble_text: str = ""
    preamble_pairs: dict[str, str] = field(default_factory=dict)


def read_sheets(source: str | Path | bytes, file_name: str | None = None) -> list[RawSheet]:
    """Load every non-empty sheet of an .xlsx/.xls/.csv as strings (no header inference, no numeric coercion)."""
    name = file_name or (Path(source).name if not isinstance(source, bytes) else "upload")
    ext = Path(name).suffix.lower()
    buf: Any = io.BytesIO(source) if isinstance(source, bytes) else str(source)
    sheets: list[RawSheet] = []
    if ext in (".csv", ".txt"):
        df = _read_csv(buf)
        sheets.append(RawSheet(name, "csv", df))
    else:
        engine = "xlrd" if ext == ".xls" else None
        book = pd.read_excel(buf, sheet_name=None, header=None, dtype=str, engine=engine)
        for sheet_name, df in book.items():
            df = df.dropna(how="all").dropna(axis=1, how="all")
            if df.empty:
                continue
            df = df.reset_index(drop=True)
            df.columns = range(df.shape[1])
            sheets.append(RawSheet(name, str(sheet_name), df.astype(object).where(df.notna(), None)))
    return sheets


def _read_csv(buf: Any) -> pd.DataFrame:
    last_err: Exception | None = None
    for enc in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            if isinstance(buf, io.BytesIO):
                buf.seek(0)
            df = pd.read_csv(buf, header=None, dtype=str, encoding=enc, low_memory=False, skip_blank_lines=True, on_bad_lines="skip")
            df = df.dropna(how="all").reset_index(drop=True)
            df.columns = range(df.shape[1])
            return df.astype(object).where(df.notna(), None)
        except UnicodeDecodeError as e:  # pragma: no cover
            last_err = e
    raise last_err or ValueError("could not decode CSV")


def find_header_row(frame: pd.DataFrame, vocabulary: Iterable[str], max_scan: int = 80, min_hits: int = 3) -> int | None:
    """Row index with the most cells matching the vocabulary of known (normalised) header names.

    Ties go to the earlier row. Returns None if no row has at least `min_hits` matches."""
    vocab = {v for v in (normalise_header(x) for x in vocabulary) if v}
    best_row, best_hits = None, 0
    for r in range(min(max_scan, len(frame))):
        cells = [normalise_header(c) for c in frame.iloc[r].tolist()]
        non_empty = [c for c in cells if c]
        if len(non_empty) < min_hits:
            continue
        hits = sum(1 for c in non_empty if c in vocab or any(_tolerant_match(c, v) for v in vocab))
        if hits > best_hits:
            best_row, best_hits = r, hits
    return best_row if best_hits >= min_hits else None


def _tolerant_match(header: str, synonym: str) -> bool:
    """Exact, or containment when the shorter side is at least 4 chars ('charged weight' ~ 'charged weight kg')."""
    if header == synonym:
        return True
    short, long_ = (header, synonym) if len(header) <= len(synonym) else (synonym, header)
    return len(short) >= 4 and short in long_.split() or (len(short) >= 6 and short in long_)


def to_table(raw: RawSheet, header_row: int) -> TableSheet:
    hdr = [normalise_header(c) for c in raw.frame.iloc[header_row].tolist()]
    originals = [clean_cell(c) or "" for c in raw.frame.iloc[header_row].tolist()]
    seen: dict[str, int] = {}
    cols: list[str] = []
    for i, h in enumerate(hdr):
        h = h or f"col {i}"
        if h in seen:
            seen[h] += 1
            h = f"{h} {seen[h]}"
        else:
            seen[h] = 1
        cols.append(h)
    body = raw.frame.iloc[header_row + 1 :].copy()
    body.columns = cols
    body = body.dropna(how="all").reset_index(drop=False).rename(columns={"index": "__raw_row__"})
    return TableSheet(
        file_name=raw.file_name,
        sheet_name=raw.sheet_name,
        header_row=header_row,
        columns=cols,
        original_columns={c: o for c, o in zip(cols, originals)},
        frame=body,
        first_body_row=header_row + 1,
        preamble_text=raw.preamble_text(header_row),
        preamble_pairs=raw.preamble_pairs(header_row),
    )
