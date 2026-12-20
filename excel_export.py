"""Xuất danh sách sách ra file Excel (.xlsx) bằng Python chuẩn (không cần thư viện ngoài)."""

from __future__ import annotations

import argparse
import json
import re
import zipfile
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape

DEFAULT_DRIVE_DEST = r"L:\My Drive\4. Kho Sách\Tôn Giáo - Tâm Linh"
_ILLEGAL_XML_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")


def _clean_xml(value: Any) -> str:
    text = "" if value is None else str(value)
    return _ILLEGAL_XML_RE.sub("", text)


def _col_letter(idx: int) -> str:
    """Chuyển chỉ số cột 1-based sang ký hiệu Excel (1 -> A, 27 -> AA)."""
    letters: list[str] = []
    while idx > 0:
        idx, rem = divmod(idx - 1, 26)
        letters.append(chr(65 + rem))
    return "".join(reversed(letters))


def _resolve_drive_local_path(book: dict[str, Any], drive_dest: str) -> str:
    local_path = book.get("local_path")
    if local_path:
        return str(local_path)
    file_name = book.get("file_name")
    if file_name:
        return str(Path(drive_dest) / str(file_name))
    return drive_dest


def _build_sheet_xml(rows: list[list[str]], col_widths: list[int]) -> str:
    last_col = _col_letter(len(col_widths))
    last_row = max(len(rows), 1)
    parts: list[str] = [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
        "<sheetViews><sheetView workbookViewId=\"0\">"
        '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
        "</sheetView></sheetViews>",
        "<cols>",
    ]
    for i, w in enumerate(col_widths, start=1):
        parts.append(f'<col min="{i}" max="{i}" width="{w}" customWidth="1"/>')
    parts.append("</cols><sheetData>")

    for r_idx, row in enumerate(rows, start=1):
        style_attr = ' s="1"' if r_idx == 1 else ""
        parts.append(f'<row r="{r_idx}">')
        for c_idx, val in enumerate(row, start=1):
            ref = f"{_col_letter(c_idx)}{r_idx}"
            cleaned = _clean_xml(val)
            escaped = escape(cleaned)
            parts.append(
                f'<c r="{ref}" t="inlineStr"{style_attr}><is><t xml:space="preserve">{escaped}</t></is></c>'
            )
        parts.append("</row>")

    parts.append("</sheetData>")
    parts.append(f'<autoFilter ref="A1:{last_col}{last_row}"/>')
    parts.append("</worksheet>")
    return "".join(parts)


_CONTENT_TYPES_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>"""

_RELS_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>"""

_WORKBOOK_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
          xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Danh sach sach" sheetId="1" r:id="rId1"/>
  </sheets>
</workbook>"""

_WORKBOOK_RELS_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>"""

_STYLES_XML = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1F4E78"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>"""


def export_books_xlsx(
    books: list[dict[str, Any]],
    output_path: Path,
    drive_dest: str = DEFAULT_DRIVE_DEST,
) -> Path:
    """Ghi danh sách sách ra file .xlsx với đầy đủ tên sách, link web, link Drive và đường dẫn ổ Drive."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    headers = [
        "STT",
        "Mã sách",
        "Tên sách",
        "Link trang web sách",
        "Link tải từ website",
        "Link tải Google Drive",
        "Đường dẫn lưu ổ Drive",
        "Trạng thái",
    ]
    rows: list[list[str]] = [headers]
    for idx, b in enumerate(books, start=1):
        rows.append(
            [
                str(idx),
                str(b.get("id") or ""),
                str(b.get("raw_title") or b.get("title") or ""),
                str(b.get("detail_url") or ""),
                str(b.get("download_url") or ""),
                str(b.get("drive_url") or ""),
                _resolve_drive_local_path(b, drive_dest),
                str(b.get("status") or ""),
            ]
        )

    col_widths = [8, 12, 42, 48, 42, 52, 60, 14]
    sheet_xml = _build_sheet_xml(rows, col_widths)

    tmp_path = output_path.with_suffix(".xlsx.tmp")
    with zipfile.ZipFile(tmp_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", _CONTENT_TYPES_XML)
        zf.writestr("_rels/.rels", _RELS_XML)
        zf.writestr("xl/workbook.xml", _WORKBOOK_XML)
        zf.writestr("xl/_rels/workbook.xml.rels", _WORKBOOK_RELS_XML)
        zf.writestr("xl/styles.xml", _STYLES_XML)
        zf.writestr("xl/worksheets/sheet1.xml", sheet_xml)
    tmp_path.replace(output_path)
    return output_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Xuất data/books.json ra data/books.xlsx")
    parser.add_argument("--project-dir", default=str(Path(__file__).resolve().parent))
    parser.add_argument("--drive-dest", default=DEFAULT_DRIVE_DEST)
    args = parser.parse_args()

    project_dir = Path(args.project_dir)
    books_file = project_dir / "data" / "books.json"
    if not books_file.exists():
        raise FileNotFoundError(f"Không tìm thấy {books_file}")

    books = json.loads(books_file.read_text(encoding="utf-8"))
    out_path = export_books_xlsx(books, project_dir / "data" / "books.xlsx", args.drive_dest)
    print(f"[DONE] Đã xuất {len(books)} sách ra {out_path}")


if __name__ == "__main__":
    main()
