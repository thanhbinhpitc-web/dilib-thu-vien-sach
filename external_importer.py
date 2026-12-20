#!/usr/bin/env python3
"""
Trình phân tích & nhập sách tự động từ nguồn ngoài dilib.vn:
- Google Docs (kể cả file bị khóa tải/xuất 403 via DOCS_modelChunk)
- Google Sheets (giữ nguyên siêu liên kết trong ô via .xlsx / htmlview)
- Thư mục Google Drive & file Google Drive lẻ
- Link trực tiếp PDF / EPUB / Audio & trang web chứa bảng link
- Nội dung dán trực tiếp (HTML bảng từ Google Docs/Sheets, danh sách link)
- File tải lên (.html lưu từ Ctrl+S, .docx, .xlsx, .csv, .txt)

100% thư viện chuẩn Python (không cần cài thêm gói ngoài).
"""

from __future__ import annotations

import csv
import hashlib
import html as html_lib
import io
import json
import re
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from html.parser import HTMLParser
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.8",
}

GENERIC_LINK_LABELS = {
    "xem ngay",
    "xem",
    "xem chi tiet",
    "xem sach",
    "xem tai lieu",
    "xem truoc",
    "xem online",
    "xem pdf",
    "tai ve",
    "tai ngay",
    "tai xuong",
    "tai sach",
    "tai pdf",
    "tai file",
    "tai tai lieu",
    "tai",
    "download",
    "download now",
    "download pdf",
    "click here",
    "click",
    "here",
    "link",
    "link tai",
    "link download",
    "link drive",
    "link goc",
    "google drive",
    "drive",
    "pdf",
    "epub",
    "audio",
    "mp3",
    "file",
    "mo",
    "mo link",
    "mo xem",
    "open",
    "view",
    "read",
    "read now",
    "doc ngay",
    "doc sach",
    "doc online",
    "tai day",
    "o day",
    "nhap vao day",
    "bam vao day",
    "an vao day",
    "get link",
}

DIRECT_FILE_EXT_RE = re.compile(
    r"\.(pdf|epub|mp3|m4a|ogg|wav|aac)(?:$|\?|#)", re.IGNORECASE
)
AUDIO_EXT_RE = re.compile(r"\.(mp3|m4a|ogg|wav|aac)(?:$|\?|#)", re.IGNORECASE)
EPUB_EXT_RE = re.compile(r"\.epub(?:$|\?|#)", re.IGNORECASE)
DRIVE_FILE_ID_RE = re.compile(
    r"(?:drive\.google\.com/(?:file/(?:u/\d+/)?d/|open\?[^\"'\s]*id=|uc\?[^\"'\s]*id=)"
    r"|drive\.usercontent\.google\.com/download\?[^\"'\s]*id="
    r"|docs\.google\.com/file/(?:u/\d+/)?d/)"
    r"([A-Za-z0-9_-]{15,})",
    re.IGNORECASE,
)
DRIVE_FOLDER_ID_RE = re.compile(
    r"drive\.google\.com/(?:drive/(?:u/\d+/)?folders/|folderview\?[^\"'\s]*id=)([A-Za-z0-9_-]{10,})",
    re.IGNORECASE,
)
GDOC_ID_RE = re.compile(
    r"docs\.google\.com/document/(?:u/\d+/)?d/(?:e/)?([A-Za-z0-9_-]{15,})",
    re.IGNORECASE,
)
GSHEET_ID_RE = re.compile(
    r"docs\.google\.com/spreadsheets/(?:u/\d+/)?d/(?:e/)?([A-Za-z0-9_-]{15,})",
    re.IGNORECASE,
)
GSLIDE_ID_RE = re.compile(
    r"docs\.google\.com/presentation/(?:u/\d+/)?d/(?:e/)?([A-Za-z0-9_-]{15,})",
    re.IGNORECASE,
)


def _strip_accents(text: str) -> str:
    s = (text or "").replace("đ", "d").replace("Đ", "D")
    return "".join(
        c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn"
    ).lower()


def _clean_whitespace(text: str) -> str:
    return re.sub(r"\s+", " ", html_lib.unescape(text or "")).strip()


def _clean_book_title(raw: str) -> str:
    """Làm sạch tiêu đề sách (bỏ đuôi .pdf/.epub thừa, khoảng trắng dư)."""
    t = _clean_whitespace(raw)
    t = re.sub(r"^[\s•·\-–—*►▸▪]+\s*", "", t)
    t = re.sub(r"\.(pdf|epub|mp3|m4a|docx?|pptx?)$", "", t, flags=re.IGNORECASE).strip()
    t = re.sub(
        r"\s*[-–|]\s*Google\s+(?:Drive|Docs|Sheets|Slides|Tài\s+liệu|Trang\s+tính)\s*$",
        "",
        t,
        flags=re.IGNORECASE,
    ).strip()
    return unicodedata.normalize("NFC", t)


def _is_generic_or_useless_title(text: str) -> bool:
    t = _clean_whitespace(text)
    if not t or len(t) <= 2:
        return True
    if re.match(r"^https?://", t, re.IGNORECASE):
        return True
    if re.match(r"^#?\d+[.)\-:]?$", t):
        return True
    if re.match(r"^\d+(?:[.,]\d+)?\s*(?:kb|mb|gb|trang|pages?)$", t, re.IGNORECASE):
        return True
    norm = re.sub(r"[^a-z0-9\s]", " ", _strip_accents(t))
    norm = re.sub(r"\s+", " ", norm).strip()
    if not norm or norm in GENERIC_LINK_LABELS:
        return True
    if norm.startswith(("xem ngay", "tai ve", "tai ngay", "download", "link tai", "click here")) and len(norm) <= 24:
        return True
    return False


def unwrap_google_redirect(url: str) -> str:
    """Giải mã URL bọc qua https://www.google.com/url?q=... của Google Docs/Sheets."""
    u = html_lib.unescape((url or "").strip())
    if not u:
        return ""
    u = u.replace("\\u003d", "=").replace("\\u0026", "&").replace("\\/", "/")
    try:
        parsed = urllib.parse.urlparse(u)
    except Exception:
        return u
    host = parsed.netloc.lower()
    if host in ("www.google.com", "google.com") and parsed.path == "/url":
        qs = urllib.parse.parse_qs(parsed.query)
        target = (qs.get("q") or qs.get("url") or [""])[0].strip()
        if target.startswith(("http://", "https://")):
            return target
    return u


def extract_drive_file_id(url: str) -> str:
    u = unwrap_google_redirect(url)
    m = DRIVE_FILE_ID_RE.search(u)
    return m.group(1) if m else ""


def extract_drive_folder_id(url: str) -> str:
    u = unwrap_google_redirect(url)
    m = DRIVE_FOLDER_ID_RE.search(u)
    return m.group(1) if m else ""


def detect_external_source_type(url: str) -> str | None:
    """
    Nhận diện loại nguồn ngoài dilib.vn.
    Trả về None nếu là link dilib.vn (để crawler dilib.vn gốc xử lý).
    """
    clean = unwrap_google_redirect(url)
    if not clean.startswith(("http://", "https://")):
        return None
    try:
        host = urllib.parse.urlparse(clean).netloc.lower()
    except Exception:
        return None
    if host == "dilib.vn" or host.endswith(".dilib.vn"):
        return None
    if GDOC_ID_RE.search(clean):
        return "google_doc"
    if GSHEET_ID_RE.search(clean):
        return "google_sheet"
    if DRIVE_FOLDER_ID_RE.search(clean):
        return "google_drive_folder"
    if DRIVE_FILE_ID_RE.search(clean):
        return "google_drive_file"
    if GSLIDE_ID_RE.search(clean):
        return "google_slide"
    if DIRECT_FILE_EXT_RE.search(clean):
        return "direct_file"
    return "generic_web"


def _is_downloadable_book_link(url: str, parent_doc_id: str = "") -> bool:
    """Kiểm tra 1 URL tìm thấy trong tài liệu/bảng có phải link sách/file tải được hay không."""
    u = unwrap_google_redirect(url)
    if not u.startswith(("http://", "https://")):
        return False
    low = u.lower()
    if any(
        skip in low
        for skip in (
            "accounts.google.",
            "support.google.",
            "policies.google.",
            "workspace.google.",
            "fonts.googleapis.",
            "googleusercontent.com/docs",
            "lh3.googleusercontent.com",
            "lh4.googleusercontent.com",
            "lh5.googleusercontent.com",
            "lh6.googleusercontent.com",
            "lh7-us.googleusercontent.com",
            "lh7-rt.googleusercontent.com",
            "facebook.com/",
            "youtube.com/",
            "youtu.be/",
            "tiktok.com/",
            "zalo.me/",
            "t.me/",
            "mailto:",
        )
    ):
        return False
    if extract_drive_file_id(u):
        return True
    if extract_drive_folder_id(u):
        return True
    if DIRECT_FILE_EXT_RE.search(u):
        return True
    m_doc = GDOC_ID_RE.search(u)
    if m_doc and m_doc.group(1) != parent_doc_id:
        return True
    if GSLIDE_ID_RE.search(u):
        return True
    if any(
        h in low
        for h in (
            "dropbox.com/s/",
            "dropbox.com/scl/fi/",
            "mediafire.com/file/",
            "onedrive.live.com/",
            "1drv.ms/",
            "archive.org/download/",
        )
    ):
        return True
    return False


def _normalize_downloadable_url(url: str) -> str:
    u = unwrap_google_redirect(url)
    if "dropbox.com/" in u.lower():
        if "dl=0" in u:
            u = u.replace("dl=0", "dl=1")
        elif "dl=1" not in u:
            sep = "&" if "?" in u else "?"
            u = f"{u}{sep}dl=1"
    return u


def _http_fetch(url: str, timeout: int = 18, max_bytes: int = 20 * 1024 * 1024) -> tuple[bytes, str, str]:
    """Tải nội dung HTTP(S), trả về (body_bytes, final_url, content_type)."""
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        final_url = resp.geturl() or url
        ctype = (resp.headers.get("Content-Type") or "").lower()
        chunks: list[bytes] = []
        total = 0
        while True:
            chunk = resp.read(262144)
            if not chunk:
                break
            chunks.append(chunk)
            total += len(chunk)
            if total >= max_bytes:
                break
        return b"".join(chunks), final_url, ctype


def _is_google_login_page(final_url: str, html_text: str) -> bool:
    low_url = (final_url or "").lower()
    if "accounts.google.com" in low_url or "servicelogin" in low_url:
        return True
    head = (html_text or "")[:6000].lower()
    if "<title>sign in" in head or "<title>đăng nhập" in head:
        if "accounts.google.com" in head or "google" in head:
            return True
    return False


def _extract_html_title(html_text: str) -> str:
    if not html_text:
        return ""
    og_m = re.search(
        r'<meta[^>]+property=["\']og:title["\'][^>]+content=["\']([^"\']+)["\']',
        html_text,
        re.IGNORECASE,
    )
    if not og_m:
        og_m = re.search(
            r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+property=["\']og:title["\']',
            html_text,
            re.IGNORECASE,
        )
    if og_m:
        t = _clean_book_title(og_m.group(1))
        if t:
            return t
    title_m = re.search(r"<title[^>]*>(.*?)</title>", html_text, re.S | re.IGNORECASE)
    if title_m:
        t = _clean_book_title(re.sub(r"<[^>]+>", "", title_m.group(1)))
        if t and t.lower() not in ("google docs", "google sheets", "google drive", "error", "lỗi"):
            return t
    return ""


def _pick_best_title_from_cells(cell_texts: list[str], link_anchor: str = "") -> str:
    """Chọn tiêu đề sách chuẩn nhất từ các ô trong cùng 1 hàng bảng (ưu tiên ô tên sách dài, bỏ STT và chữ 'Xem ngay')."""
    candidates: list[str] = []
    for raw in cell_texts:
        txt = _clean_whitespace(raw)
        if not txt or _is_generic_or_useless_title(txt):
            continue
        candidates.append(txt)
    if candidates:
        best = candidates[0]
        for c in candidates[1:]:
            if len(best) < 12 and len(c) > len(best):
                best = c
        return _clean_book_title(best)
    if link_anchor and not _is_generic_or_useless_title(link_anchor):
        return _clean_book_title(link_anchor)
    return ""


class _TableAndLinkHTMLParser(HTMLParser):
    """Phân tích bảng (<tr>/<td>) và các khối văn bản có liên kết từ HTML Google Docs/Sheets/Web."""

    def __init__(self, base_url: str = "") -> None:
        super().__init__(convert_charrefs=True)
        self.base_url = base_url
        self.title_text = ""
        self._in_title = False
        self._in_script_or_style = False

        self._in_tr = False
        self._in_cell = False
        self._cur_row_cells: list[str] = []
        self._cur_row_links: list[tuple[str, str]] = []
        self._cur_row_imgs: list[str] = []
        self._cur_cell_parts: list[str] = []
        self.table_rows: list[dict[str, Any]] = []

        self._cur_href: str | None = None
        self._cur_a_parts: list[str] = []

        self._block_parts: list[str] = []
        self._block_links: list[tuple[str, str]] = []
        self.loose_blocks: list[dict[str, Any]] = []

    def _abs_url(self, raw: str) -> str:
        u = unwrap_google_redirect(raw)
        if not u or u.startswith(("#", "javascript:", "mailto:", "tel:")):
            return ""
        if u.startswith("//"):
            return f"https:{u}"
        if u.startswith(("http://", "https://")):
            return u
        if self.base_url:
            return urllib.parse.urljoin(self.base_url, u)
        return u

    def _flush_loose_block(self) -> None:
        if self._block_links:
            text = _clean_whitespace(" ".join(self._block_parts))
            self.loose_blocks.append({"text": text, "links": list(self._block_links)})
        self._block_parts = []
        self._block_links = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}
        if t in ("script", "style", "noscript"):
            self._in_script_or_style = True
            return
        if t == "title":
            self._in_title = True
            return
        if self._in_script_or_style:
            return

        if t == "tr":
            self._flush_loose_block()
            self._in_tr = True
            self._cur_row_cells = []
            self._cur_row_links = []
            self._cur_row_imgs = []
        elif t in ("td", "th") and self._in_tr:
            self._in_cell = True
            self._cur_cell_parts = []
        elif t == "a":
            href = self._abs_url(attr_map.get("href", ""))
            if href:
                self._cur_href = href
                self._cur_a_parts = []
        elif t == "img":
            src = (attr_map.get("src") or attr_map.get("data-src") or "").strip()
            if src and (src.startswith("http://") or src.startswith("https://")):
                if self._in_tr:
                    self._cur_row_imgs.append(src)
        elif t in ("br", "p", "div", "li", "h1", "h2", "h3", "h4", "h5", "h6"):
            if self._in_cell:
                self._cur_cell_parts.append(" ")
            elif not self._in_tr and t in ("p", "div", "li", "h1", "h2", "h3", "h4", "h5", "h6"):
                self._flush_loose_block()

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in ("script", "style", "noscript"):
            self._in_script_or_style = False
            return
        if t == "title":
            self._in_title = False
            return
        if self._in_script_or_style:
            return

        if t == "a" and self._cur_href is not None:
            anchor_txt = _clean_whitespace("".join(self._cur_a_parts))
            pair = (self._cur_href, anchor_txt)
            if self._in_tr:
                self._cur_row_links.append(pair)
            else:
                self._block_links.append(pair)
            self._cur_href = None
            self._cur_a_parts = []
        elif t in ("td", "th") and self._in_cell:
            self._cur_row_cells.append(_clean_whitespace("".join(self._cur_cell_parts)))
            self._cur_cell_parts = []
            self._in_cell = False
        elif t == "tr" and self._in_tr:
            if self._cur_row_links:
                self.table_rows.append(
                    {
                        "cells": list(self._cur_row_cells),
                        "links": list(self._cur_row_links),
                        "imgs": list(self._cur_row_imgs),
                    }
                )
            self._in_tr = False
        elif not self._in_tr and t in ("p", "div", "li", "h1", "h2", "h3", "h4", "h5", "h6"):
            self._flush_loose_block()

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self.title_text += data
            return
        if self._in_script_or_style:
            return
        if self._cur_href is not None:
            self._cur_a_parts.append(data)
        if self._in_cell:
            self._cur_cell_parts.append(data)
        elif not self._in_tr:
            self._block_parts.append(data)

    def close(self) -> None:
        super().close()
        self._flush_loose_block()


def extract_entries_from_html(
    html_text: str,
    source_url: str = "",
    parent_doc_id: str = "",
) -> tuple[str, list[dict[str, Any]]]:
    """Bóc tách danh sách sách (title, url, thumb_url) từ HTML bảng hoặc danh sách."""
    parser = _TableAndLinkHTMLParser(base_url=source_url)
    try:
        parser.feed(html_text or "")
        parser.close()
    except Exception:
        pass

    doc_title = _extract_html_title(html_text) or _clean_book_title(parser.title_text)
    entries: list[dict[str, Any]] = []
    seen_keys: set[str] = set()

    def _add_entry(url: str, title: str, thumb_url: str = "") -> None:
        norm_url = _normalize_downloadable_url(url)
        if not _is_downloadable_book_link(norm_url, parent_doc_id=parent_doc_id):
            return
        did = extract_drive_file_id(norm_url)
        fid = extract_drive_folder_id(norm_url)
        dedup_key = f"file:{did}" if did else (f"folder:{fid}" if fid else norm_url.lower())
        if dedup_key in seen_keys:
            return
        seen_keys.add(dedup_key)
        entries.append(
            {
                "url": norm_url,
                "title": _clean_book_title(title),
                "thumb_url": thumb_url or (f"https://drive.google.com/thumbnail?id={did}&sz=w400" if did else ""),
                "drive_id": did,
                "folder_id": fid,
            }
        )

    for row in parser.table_rows:
        cells = row["cells"]
        imgs = row["imgs"]
        thumb = imgs[0] if imgs else ""
        valid_links = [
            (u, txt)
            for (u, txt) in row["links"]
            if _is_downloadable_book_link(u, parent_doc_id=parent_doc_id)
        ]
        if not valid_links:
            continue
        for idx, (u, anchor_txt) in enumerate(valid_links):
            if len(valid_links) > 1 and anchor_txt and not _is_generic_or_useless_title(anchor_txt):
                title = _clean_book_title(anchor_txt)
            else:
                title = _pick_best_title_from_cells(cells, anchor_txt)
                if len(valid_links) > 1 and title:
                    title = f"{title} ({idx + 1})"
            _add_entry(u, title, thumb)

    for blk in parser.loose_blocks:
        blk_text = blk["text"]
        for u, anchor_txt in blk["links"]:
            if not _is_downloadable_book_link(u, parent_doc_id=parent_doc_id):
                continue
            if anchor_txt and not _is_generic_or_useless_title(anchor_txt):
                title = anchor_txt
            else:
                candidate_txt = blk_text
                if anchor_txt:
                    candidate_txt = re.sub(re.escape(anchor_txt), "", candidate_txt, flags=re.IGNORECASE).strip()
                candidate_txt = re.sub(r"^\d+\s*[.):\-]\s*", "", candidate_txt).strip(" -:|–—")
                title = "" if _is_generic_or_useless_title(candidate_txt) else candidate_txt
            _add_entry(u, title)

    return doc_title, entries


def _iter_chunk_mutations(mutations: Any):
    """Duyệt phẳng mọi mutation trong DOCS_modelChunk (kể cả lồng trong ty='mlti')."""
    if not isinstance(mutations, list):
        return
    for item in mutations:
        if not isinstance(item, dict):
            continue
        if item.get("ty") == "mlti" and isinstance(item.get("mts"), list):
            yield from _iter_chunk_mutations(item["mts"])
        else:
            yield item


def _extract_url_from_style_map(sm: Any) -> str:
    if not isinstance(sm, dict):
        return ""
    for key in ("lnks_link", "link"):
        val = sm.get(key)
        if isinstance(val, dict):
            for ukey in ("ulnk_url", "url", "href"):
                u = val.get(ukey)
                if isinstance(u, str) and u.strip():
                    return u.strip()
        elif isinstance(val, str) and val.startswith(("http://", "https://")):
            return val.strip()
    for ukey in ("ulnk_url", "url"):
        u = sm.get(ukey)
        if isinstance(u, str) and u.strip():
            return u.strip()
    return ""


def extract_entries_from_gdocs_chunks(
    html_text: str,
    source_url: str = "",
    parent_doc_id: str = "",
) -> tuple[str, list[dict[str, Any]]]:
    """
    Bóc tách tên sách & link Google Drive trực tiếp từ `DOCS_modelChunk` trong trang Google Docs.
    Hoạt động ngay cả khi chủ sở hữu khóa tải/xuất/copy (lỗi 403 cannotExportFile)!
    """
    doc_title = _extract_html_title(html_text)
    if not html_text:
        return doc_title, []

    decoder = json.JSONDecoder()
    all_mutations: list[dict[str, Any]] = []

    for m in re.finditer(r"DOCS_modelChunk\s*=\s*", html_text):
        pos = m.end()
        while pos < len(html_text) and html_text[pos] in " \t\r\n":
            pos += 1
        if pos >= len(html_text) or html_text[pos] != "[":
            continue
        try:
            arr, _ = decoder.raw_decode(html_text, pos)
            if isinstance(arr, list):
                all_mutations.extend(_iter_chunk_mutations(arr))
        except Exception:
            continue

    buf = ""
    raw_links: list[tuple[int, int, str]] = []

    for mut in all_mutations:
        ty = mut.get("ty")
        if ty == "is" and isinstance(mut.get("s"), str):
            s = mut["s"]
            ibi = mut.get("ibi")
            if isinstance(ibi, int) and ibi >= 1:
                idx = ibi - 1
                if idx >= len(buf):
                    buf += s
                else:
                    buf = buf[:idx] + s + buf[idx:]
            else:
                buf += s
        elif ty == "ds":
            si = mut.get("si")
            ei = mut.get("ei")
            if isinstance(si, int) and isinstance(ei, int) and si >= 1 and ei >= si:
                s0 = max(0, si - 1)
                e0 = min(len(buf), ei)
                buf = buf[:s0] + buf[e0:]
        elif ty in ("as", "ae"):
            u = _extract_url_from_style_map(mut.get("sm"))
            if u:
                si = int(mut.get("si") or 1)
                ei = int(mut.get("ei") or si)
                raw_links.append((si, ei, u))

    entries: list[dict[str, Any]] = []
    seen_keys: set[str] = set()

    def _add_entry(url: str, title: str) -> None:
        norm_url = _normalize_downloadable_url(url)
        if not _is_downloadable_book_link(norm_url, parent_doc_id=parent_doc_id):
            return
        did = extract_drive_file_id(norm_url)
        fid = extract_drive_folder_id(norm_url)
        dedup_key = f"file:{did}" if did else (f"folder:{fid}" if fid else norm_url.lower())
        if dedup_key in seen_keys:
            return
        seen_keys.add(dedup_key)
        entries.append(
            {
                "url": norm_url,
                "title": _clean_book_title(title),
                "thumb_url": f"https://drive.google.com/thumbnail?id={did}&sz=w400" if did else "",
                "drive_id": did,
                "folder_id": fid,
            }
        )

    def _clean_ctrl(s: str) -> str:
        return _clean_whitespace(re.sub(r"[\x00-\x1f\u200b-\u200d\ufeff]+", " ", s))

    for si, ei, url in raw_links:
        if not _is_downloadable_book_link(url, parent_doc_id=parent_doc_id):
            continue
        title = ""
        if buf:
            s0 = max(0, min(len(buf), si - 1))
            e0 = max(s0, min(len(buf), ei))
            anchor = _clean_ctrl(buf[s0:e0])

            row_start = buf.rfind("\x12", 0, s0)
            table_end_before = buf.rfind("\x11", 0, s0)
            if row_start != -1 and row_start > table_end_before:
                next_row = buf.find("\x12", e0)
                next_tbl_end = buf.find("\x11", e0)
                ends = [p for p in (next_row, next_tbl_end) if p != -1]
                row_end = min(ends) if ends else min(len(buf), e0 + 400)
                row_slice = buf[row_start + 1 : row_end]
                cells = [_clean_ctrl(c) for c in row_slice.split("\x1c")]
                title = _pick_best_title_from_cells(cells, anchor)
            else:
                if anchor and not _is_generic_or_useless_title(anchor):
                    title = anchor
                else:
                    line_start = buf.rfind("\n", 0, s0) + 1
                    line_end = buf.find("\n", e0)
                    if line_end == -1:
                        line_end = min(len(buf), e0 + 200)
                    line_txt = _clean_ctrl(buf[line_start:line_end])
                    if anchor:
                        line_txt = re.sub(re.escape(anchor), "", line_txt, flags=re.IGNORECASE).strip()
                    line_txt = re.sub(r"^\d+\s*[.):\-]\s*", "", line_txt).strip(" -:|–—")
                    if not _is_generic_or_useless_title(line_txt):
                        title = line_txt
        _add_entry(url, title)

    for m in re.finditer(r'"ulnk_url"\s*:\s*"([^"]+)"', html_text):
        _add_entry(m.group(1), "")

    for m in re.finditer(
        r'https?://drive\.google\.com/(?:file/(?:u/\d+/)?d/|open\?(?:\\u0026|&amp;|&)?id=|uc\?[^"\'\s\\]*id=)([A-Za-z0-9_-]{15,})',
        html_text,
    ):
        did = m.group(1)
        _add_entry(f"https://drive.google.com/file/d/{did}/view", "")

    return doc_title, entries


def _parse_xlsx_bytes(xlsx_bytes: bytes) -> tuple[str, list[dict[str, Any]]]:
    """Đọc file .xlsx (từ Google Sheets export hoặc upload), giữ nguyên cả ô chữ và hyperlink."""
    entries: list[dict[str, Any]] = []
    seen_keys: set[str] = set()
    doc_title = ""

    ns_main = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    ns_rel = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"

    with zipfile.ZipFile(io.BytesIO(xlsx_bytes), "r") as zf:
        names = set(zf.namelist())

        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in names:
            root_ss = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in root_ss.findall(f"{ns_main}si"):
                parts = [t.text or "" for t in si.iter(f"{ns_main}t")]
                shared_strings.append("".join(parts))

        if "docProps/core.xml" in names:
            try:
                core_root = ET.fromstring(zf.read("docProps/core.xml"))
                for elem in core_root.iter():
                    if elem.tag.endswith("}title") and elem.text:
                        doc_title = _clean_book_title(elem.text)
                        break
            except Exception:
                pass

        sheet_files = sorted(
            n for n in names if re.match(r"^xl/worksheets/sheet\d+\.xml$", n)
        )

        for sheet_path in sheet_files:
            sheet_name = Path(sheet_path).name
            rels_path = f"xl/worksheets/_rels/{sheet_name}.rels"
            rid_to_url: dict[str, str] = {}
            if rels_path in names:
                try:
                    rels_root = ET.fromstring(zf.read(rels_path))
                    for rel in rels_root:
                        rid = rel.attrib.get("Id", "")
                        target = rel.attrib.get("Target", "")
                        if rid and target:
                            rid_to_url[rid] = target
                except Exception:
                    pass

            sheet_root = ET.fromstring(zf.read(sheet_path))

            cell_hyperlinks: dict[str, str] = {}
            for hl in sheet_root.iter(f"{ns_main}hyperlink"):
                ref = hl.attrib.get("ref", "")
                rid = hl.attrib.get(f"{ns_rel}id", "")
                if ref and rid and rid in rid_to_url:
                    cell_hyperlinks[ref.upper()] = rid_to_url[rid]

            for row_el in sheet_root.iter(f"{ns_main}row"):
                row_texts: list[str] = []
                row_links: list[tuple[str, str]] = []
                for c_el in row_el.findall(f"{ns_main}c"):
                    ref = (c_el.attrib.get("r") or "").upper()
                    c_type = c_el.attrib.get("t", "")
                    val = ""
                    if c_type == "s":
                        v_el = c_el.find(f"{ns_main}v")
                        if v_el is not None and v_el.text and v_el.text.isdigit():
                            idx = int(v_el.text)
                            if 0 <= idx < len(shared_strings):
                                val = shared_strings[idx]
                    elif c_type == "inlineStr":
                        val = "".join(t.text or "" for t in c_el.iter(f"{ns_main}t"))
                    else:
                        v_el = c_el.find(f"{ns_main}v")
                        if v_el is not None and v_el.text:
                            val = v_el.text

                    val_clean = _clean_whitespace(val)
                    if val_clean:
                        row_texts.append(val_clean)

                    if ref in cell_hyperlinks:
                        row_links.append((cell_hyperlinks[ref], val_clean))

                    f_el = c_el.find(f"{ns_main}f")
                    if f_el is not None and f_el.text and "HYPERLINK" in f_el.text.upper():
                        hm = re.search(r'HYPERLINK\s*\(\s*"([^"]+)"', f_el.text, re.IGNORECASE)
                        if hm:
                            row_links.append((hm.group(1), val_clean))

                    if val_clean:
                        for um in re.findall(r"https?://[^\s\"'<>]+", val_clean):
                            row_links.append((um, ""))

                for u, anchor in row_links:
                    norm_u = _normalize_downloadable_url(u)
                    if not _is_downloadable_book_link(norm_u):
                        continue
                    did = extract_drive_file_id(norm_u)
                    fid = extract_drive_folder_id(norm_u)
                    key = f"file:{did}" if did else (f"folder:{fid}" if fid else norm_u.lower())
                    if key in seen_keys:
                        continue
                    seen_keys.add(key)
                    title = _pick_best_title_from_cells(row_texts, anchor)
                    entries.append(
                        {
                            "url": norm_u,
                            "title": title,
                            "thumb_url": f"https://drive.google.com/thumbnail?id={did}&sz=w400" if did else "",
                            "drive_id": did,
                            "folder_id": fid,
                        }
                    )

    return doc_title, entries


def _parse_docx_bytes(docx_bytes: bytes) -> tuple[str, list[dict[str, Any]]]:
    """Đọc file .docx (Word tải từ Google Docs), giữ nguyên cấu trúc bảng và hyperlink."""
    entries: list[dict[str, Any]] = []
    seen_keys: set[str] = set()
    doc_title = ""

    ns_w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    ns_r = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"

    with zipfile.ZipFile(io.BytesIO(docx_bytes), "r") as zf:
        names = set(zf.namelist())
        if "word/document.xml" not in names:
            return "", []

        rid_to_url: dict[str, str] = {}
        if "word/_rels/document.xml.rels" in names:
            rels_root = ET.fromstring(zf.read("word/_rels/document.xml.rels"))
            for rel in rels_root:
                rid = rel.attrib.get("Id", "")
                target = rel.attrib.get("Target", "")
                if rid and target:
                    rid_to_url[rid] = target

        if "docProps/core.xml" in names:
            try:
                core_root = ET.fromstring(zf.read("docProps/core.xml"))
                for elem in core_root.iter():
                    if elem.tag.endswith("}title") and elem.text:
                        doc_title = _clean_book_title(elem.text)
                        break
            except Exception:
                pass

        doc_root = ET.fromstring(zf.read("word/document.xml"))

        def _extract_links_from_elem(el: ET.Element) -> list[tuple[str, str]]:
            links: list[tuple[str, str]] = []
            for hl in el.iter(f"{ns_w}hyperlink"):
                rid = hl.attrib.get(f"{ns_r}id", "")
                if rid and rid in rid_to_url:
                    anchor = _clean_whitespace("".join(t.text or "" for t in hl.iter(f"{ns_w}t")))
                    links.append((rid_to_url[rid], anchor))
            instr_text = " ".join(i.text or "" for i in el.iter(f"{ns_w}instrText"))
            for hm in re.findall(r'HYPERLINK\s+"([^"]+)"', instr_text, re.IGNORECASE):
                links.append((hm, ""))
            plain = " ".join(t.text or "" for t in el.iter(f"{ns_w}t"))
            for um in re.findall(r"https?://[^\s\"'<>]+", plain):
                links.append((um, ""))
            return links

        def _add(url: str, title: str) -> None:
            norm_u = _normalize_downloadable_url(url)
            if not _is_downloadable_book_link(norm_u):
                return
            did = extract_drive_file_id(norm_u)
            fid = extract_drive_folder_id(norm_u)
            key = f"file:{did}" if did else (f"folder:{fid}" if fid else norm_u.lower())
            if key in seen_keys:
                return
            seen_keys.add(key)
            entries.append(
                {
                    "url": norm_u,
                    "title": _clean_book_title(title),
                    "thumb_url": f"https://drive.google.com/thumbnail?id={did}&sz=w400" if did else "",
                    "drive_id": did,
                    "folder_id": fid,
                }
            )

        for tr in doc_root.iter(f"{ns_w}tr"):
            cells: list[str] = []
            row_links: list[tuple[str, str]] = []
            for tc in tr.findall(f"{ns_w}tc"):
                cell_txt = _clean_whitespace("".join(t.text or "" for t in tc.iter(f"{ns_w}t")))
                cells.append(cell_txt)
                row_links.extend(_extract_links_from_elem(tc))
            for u, anchor in row_links:
                title = _pick_best_title_from_cells(cells, anchor)
                _add(u, title)

        for p in doc_root.iter(f"{ns_w}p"):
            p_links = _extract_links_from_elem(p)
            if not p_links:
                continue
            p_text = _clean_whitespace("".join(t.text or "" for t in p.iter(f"{ns_w}t")))
            for u, anchor in p_links:
                if anchor and not _is_generic_or_useless_title(anchor):
                    title = anchor
                else:
                    cleaned = re.sub(r"https?://\S+", "", p_text)
                    if anchor:
                        cleaned = re.sub(re.escape(anchor), "", cleaned, flags=re.IGNORECASE)
                    cleaned = re.sub(r"^\d+\s*[.):\-]\s*", "", cleaned).strip(" -:|–—")
                    title = "" if _is_generic_or_useless_title(cleaned) else cleaned
                _add(u, title)

    return doc_title, entries


def extract_entries_from_text(text: str) -> list[dict[str, Any]]:
    """
    Phân tích danh sách link từ văn bản thuần / CSV / Markdown:
    - `Tên sách | https://drive.google.com/...`
    - `Tên sách\thttps://drive.google.com/...`
    - `[Tên sách](https://drive.google.com/...)`
    - Hoặc 1 link trần trên mỗi dòng.
    """
    entries: list[dict[str, Any]] = []
    seen_keys: set[str] = set()

    def _add(url: str, title: str) -> None:
        norm_u = _normalize_downloadable_url(url.rstrip(".,;)>]\"'"))
        if not _is_downloadable_book_link(norm_u):
            return
        did = extract_drive_file_id(norm_u)
        fid = extract_drive_folder_id(norm_u)
        key = f"file:{did}" if did else (f"folder:{fid}" if fid else norm_u.lower())
        if key in seen_keys:
            return
        seen_keys.add(key)
        entries.append(
            {
                "url": norm_u,
                "title": _clean_book_title(title),
                "thumb_url": f"https://drive.google.com/thumbnail?id={did}&sz=w400" if did else "",
                "drive_id": did,
                "folder_id": fid,
            }
        )

    for raw_line in (text or "").splitlines():
        line = raw_line.strip()
        if not line:
            continue

        md_matches = list(re.finditer(r"\[([^\]]+)\]\((https?://[^\s)]+)\)", line))
        if md_matches:
            for m in md_matches:
                t = "" if _is_generic_or_useless_title(m.group(1)) else m.group(1)
                _add(m.group(2), t)
            continue

        urls = re.findall(r"https?://[^\s\"'<>|,\t]+", line)
        if not urls:
            continue

        if "\t" in line or "|" in line:
            parts = [p.strip().strip('"') for p in re.split(r"[\t|]+", line) if p.strip()]
            title = _pick_best_title_from_cells(parts)
            for u in urls:
                _add(u, title)
            continue

        if "," in line and not line.startswith("http"):
            try:
                cols = next(csv.reader([line]))
                title = _pick_best_title_from_cells(cols)
                for u in urls:
                    _add(u, title)
                continue
            except Exception:
                pass

        for u in urls:
            left = line.split(u, 1)[0].strip(" -:|–—\t")
            left = re.sub(r"^\d+\s*[.):\-]\s*", "", left).strip(" -:|–—")
            title = "" if _is_generic_or_useless_title(left) else left
            _add(u, title)

    return entries


def extract_entries_from_drive_folder(folder_id: str, source_url: str = "") -> tuple[str, list[dict[str, Any]]]:
    """Lấy toàn bộ danh sách file trong 1 thư mục Google Drive công khai."""
    embed_url = f"https://drive.google.com/embeddedfolderview?id={folder_id}#list"
    entries: list[dict[str, Any]] = []
    seen: set[str] = set()
    folder_title = ""

    try:
        body, final_url, _ = _http_fetch(embed_url, timeout=18)
        html_text = body.decode("utf-8", errors="ignore")
        if _is_google_login_page(final_url, html_text):
            raise PermissionError(
                "Thư mục Google Drive đang ở chế độ riêng tư (yêu cầu đăng nhập). "
                "Hãy bật chia sẻ 'Bất kỳ ai có đường liên kết' hoặc dùng khung Nhập nội dung / file HTML bên dưới."
            )
        folder_title = _extract_html_title(html_text)

        blocks = re.split(r'<div[^>]+class=["\']flip-entry["\']', html_text)[1:]
        for blk in blocks:
            href_m = re.search(r'href=["\'](https://drive\.google\.com/[^"\']+)["\']', blk, re.IGNORECASE)
            title_m = re.search(
                r'<div[^>]+class=["\']flip-entry-title["\'][^>]*>(.*?)</div>',
                blk,
                re.S | re.IGNORECASE,
            )
            if not href_m:
                continue
            href = html_lib.unescape(href_m.group(1))
            did = extract_drive_file_id(href)
            if not did or did in seen:
                continue
            seen.add(did)
            raw_name = re.sub(r"<[^>]+>", "", title_m.group(1)) if title_m else ""
            entries.append(
                {
                    "url": f"https://drive.google.com/file/d/{did}/view",
                    "title": _clean_book_title(raw_name),
                    "thumb_url": f"https://drive.google.com/thumbnail?id={did}&sz=w400",
                    "drive_id": did,
                    "folder_id": "",
                }
            )
    except PermissionError:
        raise
    except Exception:
        pass

    if not folder_title:
        try:
            body2, _, _ = _http_fetch(
                f"https://drive.google.com/drive/folders/{folder_id}",
                timeout=12,
                max_bytes=200000,
            )
            folder_title = _extract_html_title(body2.decode("utf-8", errors="ignore"))
        except Exception:
            pass

    return folder_title, entries


def _fetch_drive_file_title(drive_id: str) -> str:
    """Lấy tên file thực tế từ trang xem Google Drive (chỉ đọc phần đầu HTML để cực nhanh)."""
    if not drive_id:
        return ""
    try:
        body, _, _ = _http_fetch(
            f"https://drive.google.com/file/d/{drive_id}/view",
            timeout=10,
            max_bytes=96 * 1024,
        )
        return _extract_html_title(body.decode("utf-8", errors="ignore"))
    except Exception:
        return ""


def _resolve_missing_titles(entries: list[dict[str, Any]], workers: int = 8) -> None:
    """Bổ sung tên sách cho các mục Google Drive chưa có tiêu đề (hoặc tên chỉ là 'Xem ngay')."""
    need_title = [
        e for e in entries if (not e.get("title") or _is_generic_or_useless_title(e["title"])) and e.get("drive_id")
    ]
    if not need_title:
        return

    with ThreadPoolExecutor(max_workers=max(1, min(workers, len(need_title), 12))) as pool:
        fut_map = {pool.submit(_fetch_drive_file_title, e["drive_id"]): e for e in need_title}
        for fut in as_completed(fut_map):
            entry = fut_map[fut]
            try:
                resolved = fut.result()
                if resolved and not _is_generic_or_useless_title(resolved):
                    entry["title"] = resolved
            except Exception:
                pass


def _expand_embedded_drive_folders(entries: list[dict[str, Any]], max_folders: int = 15) -> list[dict[str, Any]]:
    """Nếu trong bảng Google Docs/Sheets có link trỏ tới Thư mục Google Drive, tự động mở rộng lấy các file bên trong."""
    out: list[dict[str, Any]] = []
    seen_ids: set[str] = {e["drive_id"] for e in entries if e.get("drive_id")}
    expanded_count = 0

    for entry in entries:
        fid = entry.get("folder_id") or ""
        if fid and not entry.get("drive_id") and expanded_count < max_folders:
            expanded_count += 1
            try:
                _, folder_items = extract_entries_from_drive_folder(fid, entry["url"])
                if folder_items:
                    for item in folder_items:
                        did = item.get("drive_id", "")
                        if did and did not in seen_ids:
                            seen_ids.add(did)
                            out.append(item)
                    continue
            except Exception:
                pass
        out.append(entry)
    return out


def fetch_external_source_title(url: str) -> str:
    """Lấy tiêu đề ngắn gọn của Google Docs / Sheets / Drive Folder để gợi ý tên thư mục lưu."""
    src_type = detect_external_source_type(url)
    if not src_type:
        return ""
    try:
        clean = unwrap_google_redirect(url)
        if src_type == "google_doc":
            m = GDOC_ID_RE.search(clean)
            target = f"https://docs.google.com/document/d/{m.group(1)}/edit" if m and "/d/e/" not in clean else clean
        elif src_type == "google_sheet":
            m = GSHEET_ID_RE.search(clean)
            target = f"https://docs.google.com/spreadsheets/d/{m.group(1)}/edit" if m and "/d/e/" not in clean else clean
        elif src_type == "google_drive_folder":
            fid = extract_drive_folder_id(clean)
            target = f"https://drive.google.com/drive/folders/{fid}" if fid else clean
        elif src_type == "google_drive_file":
            did = extract_drive_file_id(clean)
            return _fetch_drive_file_title(did)
        else:
            target = clean
        body, final_url, _ = _http_fetch(target, timeout=8, max_bytes=120 * 1024)
        html_text = body.decode("utf-8", errors="ignore")
        if _is_google_login_page(final_url, html_text):
            return ""
        return _extract_html_title(html_text)
    except Exception:
        return ""


def extract_from_external_url(url: str, progress_cb: Any = None) -> tuple[str, str, list[dict[str, Any]]]:
    """
    Phân tích URL ngoài dilib.vn và trả về (source_type, doc_title, entries).
    Mỗi entry có: url, title, thumb_url, drive_id, folder_id.
    """
    clean_url = unwrap_google_redirect(url)
    src_type = detect_external_source_type(clean_url) or "generic_web"

    if src_type == "google_doc":
        m_doc = GDOC_ID_RE.search(clean_url)
        doc_id = m_doc.group(1) if m_doc else ""
        is_pub = "/document/d/e/" in clean_url.lower()
        doc_title = ""
        entries: list[dict[str, Any]] = []
        login_required = False
        export_blocked = False

        if is_pub:
            if progress_cb:
                progress_cb({"phase": "crawling", "page": 1, "max_page": 1, "message": "Đang đọc trang Google Docs đã xuất bản..."})
            body, final_url, _ = _http_fetch(clean_url, timeout=20)
            html_text = body.decode("utf-8", errors="ignore")
            if _is_google_login_page(final_url, html_text):
                login_required = True
            else:
                doc_title, entries = extract_entries_from_html(html_text, clean_url, parent_doc_id=doc_id)
        elif doc_id:
            if progress_cb:
                progress_cb({"phase": "crawling", "page": 1, "max_page": 1, "message": "Đang phân tích bảng link từ Google Docs..."})
            try:
                body, final_url, ctype = _http_fetch(
                    f"https://docs.google.com/document/d/{doc_id}/export?format=html",
                    timeout=20,
                )
                html_text = body.decode("utf-8", errors="ignore")
                if _is_google_login_page(final_url, html_text):
                    login_required = True
                elif "html" in ctype or "<table" in html_text.lower() or "<a " in html_text.lower():
                    doc_title, entries = extract_entries_from_html(html_text, clean_url, parent_doc_id=doc_id)
            except urllib.error.HTTPError as exc:
                if exc.code in (401, 403):
                    export_blocked = True
            except Exception:
                pass

            if not entries:
                try:
                    if progress_cb:
                        progress_cb({"phase": "crawling", "page": 1, "max_page": 1, "message": "Google Docs khóa xuất file — đang đọc bản mobilebasic..."})
                    body, final_url, _ = _http_fetch(
                        f"https://docs.google.com/document/d/{doc_id}/mobilebasic",
                        timeout=20,
                    )
                    html_text = body.decode("utf-8", errors="ignore")
                    if _is_google_login_page(final_url, html_text):
                        login_required = True
                    else:
                        t2, e2 = extract_entries_from_html(html_text, clean_url, parent_doc_id=doc_id)
                        doc_title = doc_title or t2
                        entries = e2
                except Exception:
                    pass

            if not entries:
                for suffix in ("edit", "preview"):
                    try:
                        if progress_cb:
                            progress_cb(
                                {
                                    "phase": "crawling",
                                    "page": 1,
                                    "max_page": 1,
                                    "message": f"Đang bóc tách dữ liệu bảng từ trang Google Docs ({suffix})...",
                                }
                            )
                        body, final_url, _ = _http_fetch(
                            f"https://docs.google.com/document/d/{doc_id}/{suffix}",
                            timeout=22,
                        )
                        html_text = body.decode("utf-8", errors="ignore")
                        if _is_google_login_page(final_url, html_text):
                            login_required = True
                            continue
                        t3, e3 = extract_entries_from_gdocs_chunks(html_text, clean_url, parent_doc_id=doc_id)
                        if not e3:
                            t3_h, e3_h = extract_entries_from_html(html_text, clean_url, parent_doc_id=doc_id)
                            t3 = t3 or t3_h
                            e3 = e3_h
                        doc_title = doc_title or t3
                        if e3:
                            entries = e3
                            break
                    except Exception:
                        continue

        if not entries and login_required:
            raise PermissionError(
                "Google Docs này đang ở chế độ riêng tư (yêu cầu đăng nhập Google). "
                "Hãy mở file trên trình duyệt, bấm Ctrl+S lưu trang web (HTML) hoặc Ctrl+A/Ctrl+C rồi dán vào khung 'Nhập từ Bảng Google Docs / File' ngay bên dưới!"
            )
        if not entries and export_blocked:
            raise PermissionError(
                "Google Docs này bị chủ sở hữu khóa tải/xuất (403). "
                "Hãy mở file trên trình duyệt, bấm Ctrl+S lưu trang HTML và chọn ở khung 'Nhập từ Bảng Google Docs / File' bên dưới để bóc tách toàn bộ link!"
            )
        return src_type, doc_title, entries

    if src_type == "google_sheet":
        m_sh = GSHEET_ID_RE.search(clean_url)
        sheet_id = m_sh.group(1) if m_sh else ""
        is_pub = "/spreadsheets/d/e/" in clean_url.lower()
        doc_title = ""
        entries = []
        login_required = False

        if progress_cb:
            progress_cb({"phase": "crawling", "page": 1, "max_page": 1, "message": "Đang phân tích bảng link từ Google Sheets..."})

        if is_pub:
            body, final_url, _ = _http_fetch(clean_url, timeout=20)
            html_text = body.decode("utf-8", errors="ignore")
            if _is_google_login_page(final_url, html_text):
                login_required = True
            else:
                doc_title, entries = extract_entries_from_html(html_text, clean_url)
        elif sheet_id:
            try:
                body, final_url, _ = _http_fetch(
                    f"https://docs.google.com/spreadsheets/d/{sheet_id}/export?format=xlsx",
                    timeout=22,
                )
                if body[:4] == b"PK\x03\x04":
                    doc_title, entries = _parse_xlsx_bytes(body)
                elif _is_google_login_page(final_url, body[:4000].decode("utf-8", errors="ignore")):
                    login_required = True
            except Exception:
                pass

            if not entries:
                for suffix in ("htmlview", "gviz/tq?tqx=out:html"):
                    try:
                        body, final_url, _ = _http_fetch(
                            f"https://docs.google.com/spreadsheets/d/{sheet_id}/{suffix}",
                            timeout=20,
                        )
                        html_text = body.decode("utf-8", errors="ignore")
                        if _is_google_login_page(final_url, html_text):
                            login_required = True
                            continue
                        t2, e2 = extract_entries_from_html(html_text, clean_url)
                        doc_title = doc_title or t2
                        if e2:
                            entries = e2
                            break
                    except Exception:
                        continue

            if not doc_title:
                doc_title = fetch_external_source_title(clean_url)

        if not entries and login_required:
            raise PermissionError(
                "Google Sheets này yêu cầu đăng nhập Google. "
                "Hãy mở bảng trên trình duyệt, copy bảng (Ctrl+A, Ctrl+C) rồi dán vào khung 'Nhập từ Bảng Google Docs / File' bên dưới!"
            )
        return src_type, doc_title, entries

    if src_type == "google_drive_folder":
        folder_id = extract_drive_folder_id(clean_url)
        if progress_cb:
            progress_cb({"phase": "crawling", "page": 1, "max_page": 1, "message": "Đang quét danh sách file trong thư mục Google Drive..."})
        doc_title, entries = extract_entries_from_drive_folder(folder_id, clean_url)
        return src_type, doc_title, entries

    if src_type == "google_drive_file":
        did = extract_drive_file_id(clean_url)
        title = _fetch_drive_file_title(did)
        entry = {
            "url": f"https://drive.google.com/file/d/{did}/view",
            "title": title or f"Google Drive {did[:8]}",
            "thumb_url": f"https://drive.google.com/thumbnail?id={did}&sz=w400",
            "drive_id": did,
            "folder_id": "",
        }
        return src_type, title, [entry]

    if src_type == "google_slide":
        m_sl = GSLIDE_ID_RE.search(clean_url)
        sid = m_sl.group(1) if m_sl else ""
        title = fetch_external_source_title(clean_url) or f"Google Slides {sid[:8]}"
        export_pdf = f"https://docs.google.com/presentation/d/{sid}/export/pdf" if sid else clean_url
        return src_type, title, [{"url": export_pdf, "title": title, "thumb_url": "", "drive_id": "", "folder_id": ""}]

    if src_type == "direct_file":
        fname = urllib.parse.unquote(Path(urllib.parse.urlparse(clean_url).path).name)
        title = _clean_book_title(fname) or "Tai lieu"
        return src_type, title, [{"url": clean_url, "title": title, "thumb_url": "", "drive_id": "", "folder_id": ""}]

    if progress_cb:
        progress_cb({"phase": "crawling", "page": 1, "max_page": 1, "message": "Đang quét các link PDF / Google Drive trên trang web..."})
    body, final_url, ctype = _http_fetch(clean_url, timeout=20)
    if "pdf" in ctype:
        fname = urllib.parse.unquote(Path(urllib.parse.urlparse(final_url).path).name)
        title = _clean_book_title(fname) or "Tai lieu"
        return "direct_file", title, [{"url": final_url, "title": title, "thumb_url": "", "drive_id": "", "folder_id": ""}]
    html_text = body.decode("utf-8", errors="ignore")
    doc_title, entries = extract_entries_from_html(html_text, final_url)
    return src_type, doc_title, entries


def parse_imported_content(
    mode: str = "auto",
    content: str = "",
    file_name: str = "",
    file_bytes: bytes | None = None,
    source_url: str = "",
) -> tuple[str, list[dict[str, Any]]]:
    """
    Phân tích dữ liệu người dùng dán trực tiếp (HTML bảng Google Docs/Sheets hoặc text link)
    hoặc file tải lên (.html, .docx, .xlsx, .csv, .txt).
    """
    ext = Path(file_name).suffix.lower() if file_name else ""
    base_title = _clean_book_title(Path(file_name).stem) if file_name else ""

    if file_bytes is not None:
        if ext == ".xlsx":
            t, items = _parse_xlsx_bytes(file_bytes)
            return t or base_title, items
        if ext == ".docx":
            t, items = _parse_docx_bytes(file_bytes)
            return t or base_title, items
        decoded = file_bytes.decode("utf-8", errors="ignore")
        if ext in (".html", ".htm") or "<html" in decoded[:2000].lower() or "DOCS_modelChunk" in decoded:
            t_chunk, items_chunk = extract_entries_from_gdocs_chunks(decoded, source_url)
            t_html, items_html = extract_entries_from_html(decoded, source_url)
            items = _merge_entry_lists(items_html, items_chunk)
            if not items:
                items = extract_entries_from_text(decoded)
            return t_html or t_chunk or base_title, items
        return base_title, extract_entries_from_text(decoded)

    raw = (content or "").strip()
    if not raw:
        return base_title, []

    looks_like_html = mode == "html" or (
        mode == "auto"
        and ("<a " in raw.lower() or "<table" in raw.lower() or "<tr" in raw.lower() or "DOCS_modelChunk" in raw)
    )
    if looks_like_html:
        t_chunk, items_chunk = extract_entries_from_gdocs_chunks(raw, source_url)
        t_html, items_html = extract_entries_from_html(raw, source_url)
        items = _merge_entry_lists(items_html, items_chunk)
        if not items:
            items = extract_entries_from_text(raw)
        return t_html or t_chunk or base_title, items

    return base_title, extract_entries_from_text(raw)


def _merge_entry_lists(primary: list[dict[str, Any]], secondary: list[dict[str, Any]]) -> list[dict[str, Any]]:
    merged: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in [*primary, *secondary]:
        key = item.get("drive_id") or item.get("folder_id") or (item.get("url") or "").lower()
        if not key or key in seen:
            continue
        seen.add(key)
        merged.append(item)
    return merged


def entries_to_book_records(
    entries: list[dict[str, Any]],
    source_url: str,
    source_type: str,
    drive_dest: str,
    resolve_titles: bool = True,
    workers: int = 8,
) -> list[dict[str, Any]]:
    """Chuyển danh sách entry bóc tách được sang cấu trúc book chuẩn của data/books.json."""
    from crawler import normalize_vietnamese_title, sanitize_filename, split_title_author

    expanded = _expand_embedded_drive_folders(entries)
    if resolve_titles:
        _resolve_missing_titles(expanded, workers=workers)

    dest_parts = [p for p in re.split(r"[\\/]+", str(drive_dest or "").strip()) if p]
    cat_name = dest_parts[-1] if dest_parts else str(drive_dest)
    books: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    for idx, entry in enumerate(expanded, start=1):
        url = entry.get("url", "").strip()
        if not url:
            continue
        did = entry.get("drive_id") or extract_drive_file_id(url)
        if did:
            book_id = f"gd_{did[:16]}"
        else:
            digest = hashlib.md5(url.encode("utf-8")).hexdigest()[:12]
            book_id = f"ext_{digest}"

        if book_id in seen_ids:
            continue
        seen_ids.add(book_id)

        raw_title = _clean_book_title(entry.get("title") or "")
        if not raw_title or _is_generic_or_useless_title(raw_title):
            if did:
                raw_title = f"Tài liệu Drive {did[:8]}"
            else:
                fname = urllib.parse.unquote(Path(urllib.parse.urlparse(url).path).name)
                raw_title = _clean_book_title(fname) or f"Tài liệu {idx}"

        raw_title = normalize_vietnamese_title(raw_title)
        title, author = split_title_author(raw_title)
        safe_base = sanitize_filename(raw_title)

        direct_pdf_url = ""
        epub_download_url = ""
        audio_url = ""
        drive_url = ""
        download_url = url
        file_ext = ".pdf"

        if did:
            drive_url = f"https://drive.google.com/file/d/{did}/view"
            download_url = drive_url
        else:
            m_gdoc = GDOC_ID_RE.search(url)
            m_gslide = GSLIDE_ID_RE.search(url)
            if m_gdoc and "/d/e/" not in url.lower():
                direct_pdf_url = f"https://docs.google.com/document/d/{m_gdoc.group(1)}/export?format=pdf"
                download_url = direct_pdf_url
            elif m_gslide and "/d/e/" not in url.lower():
                direct_pdf_url = f"https://docs.google.com/presentation/d/{m_gslide.group(1)}/export/pdf"
                download_url = direct_pdf_url
            elif EPUB_EXT_RE.search(url):
                epub_download_url = url
                file_ext = ".epub"
            elif AUDIO_EXT_RE.search(url):
                audio_url = url
                m_ext = AUDIO_EXT_RE.search(url)
                file_ext = f".{m_ext.group(1).lower()}" if m_ext else ".mp3"
            elif DIRECT_FILE_EXT_RE.search(url):
                direct_pdf_url = url

        book: dict[str, Any] = {
            "id": book_id,
            "title": title,
            "author": author,
            "raw_title": raw_title,
            "page": 1,
            "detail_url": source_url or drive_url or url,
            "thumb_url": entry.get("thumb_url") or (f"https://drive.google.com/thumbnail?id={did}&sz=w400" if did else ""),
            "hex_id": "",
            "download_url": download_url,
            "drive_url": drive_url,
            "drive_id": did,
            "direct_pdf_url": direct_pdf_url,
            "file_name": f"{safe_base}{file_ext}",
            "status": "pending",
            "source_type": source_type,
            "drive_dest": str(drive_dest),
            "category": cat_name,
        }
        if epub_download_url:
            book["epub_download_url"] = epub_download_url
        if audio_url:
            book["audio_url"] = audio_url
            book["audio_urls"] = [audio_url]
        books.append(book)

    return books
