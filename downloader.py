#!/usr/bin/env python3
r"""
Downloader đa luồng tải toàn bộ PDF từ Google Drive / dilib.vn về thư mục Drive (L:\My Drive\...).
Hỗ trợ xác nhận file lớn của Google Drive, kiểm tra magic bytes %PDF và resume an toàn.
"""

from __future__ import annotations

import argparse
import http.cookiejar
import json
import re
import time
import unicodedata
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

from crawler import (
    _extract_epub_and_audio,
    _extract_pdf_from_viewer_html,
    _extract_read_book_url,
    normalize_vietnamese_title,
    sanitize_filename,
)
from excel_export import export_books_xlsx
from pdf_compressor import compress_pdf_safe

DEFAULT_DRIVE_DEST = r"L:\My Drive\4. Kho Sách\Tôn Giáo - Tâm Linh"

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    ),
    "Accept": "*/*",
}


def _extract_drive_id(url: str) -> str:
    if not url:
        return ""
    m = re.search(r"/(?:file/(?:u/\d+/)?d|d)/([A-Za-z0-9_-]{15,})", url)
    if m and ("drive.google.com" in url.lower() or "docs.google.com/file/" in url.lower()):
        return m.group(1)
    m = re.search(r"[?&]id=([A-Za-z0-9_-]{15,})", url)
    return m.group(1) if m else ""


def _strip_accents(text: str) -> str:
    s = (text or "").replace("đ", "d").replace("Đ", "D")
    return "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn").lower()


def _clean_search_title_author(book: dict[str, Any]) -> tuple[str, str]:
    """Chuẩn hóa tên sách và tác giả sạch (bỏ ngoặc đơn, bỏ 'Nhiều Tác Giả' / 'Khuyết Danh') để tìm kiếm chuẩn."""
    raw_title = re.sub(r"\s+", " ", (book.get("title") or book.get("raw_title") or "").strip())
    clean_title = re.sub(r"\s*\([^)]*\)\s*$", "", raw_title).strip() or raw_title
    author = re.sub(r"\s+", " ", (book.get("author") or "").strip())
    author_na = _strip_accents(author)
    if author_na in ("nhieu tac gia", "khuyet danh", "suu tam", "khong ro", "unknown", ""):
        author = ""
    return clean_title, author


def _search_archive_org_urls(book: dict[str, Any], opener: Any) -> tuple[list[str], list[str]]:
    """Tìm file PDF/EPUB công khai trên Internet Archive (archive.org) khớp chính xác tên sách."""
    clean_title, _ = _clean_search_title_author(book)
    if len(clean_title) < 3:
        return [], []

    title_na = _strip_accents(clean_title)
    words = [w for w in re.findall(r"[a-z0-9]+", title_na) if len(w) >= 2]
    if not words:
        return [], []

    q_expr = f'title:("{clean_title}") AND mediatype:texts'
    if title_na != clean_title.lower():
        q_expr = f'title:("{clean_title}" OR "{title_na}") AND mediatype:texts'
    q_expr_loose = f"title:({' '.join(words)}) AND mediatype:texts" if len(words) >= 2 else ""

    pdf_urls: list[str] = []
    epub_urls: list[str] = []
    docs: list[dict[str, Any]] = []
    for expr in [q_expr, q_expr_loose]:
        if not expr:
            continue
        try:
            search_url = (
                "https://archive.org/advancedsearch.php?q="
                + urllib.parse.quote(expr)
                + "&fl[]=identifier,title&rows=8&output=json"
            )
            req = urllib.request.Request(search_url, headers=HEADERS)
            with opener.open(req, timeout=10) as resp:
                data = json.loads(resp.read().decode("utf-8", errors="ignore"))
            docs = data.get("response", {}).get("docs", []) or []
            if docs:
                break
        except Exception:
            continue
    if not docs:
        return [], []

    matched_ids: list[str] = []
    for doc in docs:
        ident = str(doc.get("identifier") or "").strip()
        doc_title_na = _strip_accents(str(doc.get("title") or ""))
        if not ident or not doc_title_na:
            continue
        if all(w in doc_title_na for w in words):
            matched_ids.append(ident)

    for ident in matched_ids[:2]:
        try:
            meta_url = f"https://archive.org/metadata/{urllib.parse.quote(ident)}/files"
            req = urllib.request.Request(meta_url, headers=HEADERS)
            with opener.open(req, timeout=10) as resp:
                files = json.loads(resp.read().decode("utf-8", errors="ignore")).get("result", []) or []
        except Exception:
            continue

        regular_pdfs: list[str] = []
        text_pdfs: list[str] = []
        epubs: list[str] = []
        for f in files:
            name = str(f.get("name") or "")
            low = name.lower()
            if low.endswith(".pdf"):
                dl = f"https://archive.org/download/{urllib.parse.quote(ident)}/{urllib.parse.quote(name)}"
                if low.endswith("_text.pdf"):
                    text_pdfs.append(dl)
                else:
                    regular_pdfs.append(dl)
            elif low.endswith(".epub"):
                dl = f"https://archive.org/download/{urllib.parse.quote(ident)}/{urllib.parse.quote(name)}"
                epubs.append(dl)

        pdf_urls.extend(regular_pdfs or text_pdfs)
        epub_urls.extend(epubs)
        if pdf_urls or epub_urls:
            break

    if pdf_urls and not book.get("download_url"):
        book["download_url"] = pdf_urls[0]
    if epub_urls and not book.get("epub_url"):
        book["epub_url"] = epub_urls[0]
    return pdf_urls, epub_urls


def _search_web_fallback_urls(book: dict[str, Any], opener: Any) -> list[str]:
    """Tự động rà soát trên Archive.org & Google/Web để tìm file PDF, EPUB hoặc Google Drive cho sách thiếu link."""
    archive_pdfs, _archive_epubs = _search_archive_org_urls(book, opener)
    if archive_pdfs:
        return archive_pdfs

    title, author = _clean_search_title_author(book)
    if not title:
        return []

    queries = [
        f"{title} {author} pdf".strip(),
        f"{title} {author} site:drive.google.com".strip(),
    ]

    found_urls: list[str] = []
    html_pages_to_scan: list[str] = []
    detail_url = (book.get("detail_url") or "").rstrip("/")
    search_blocked = False

    for q in queries:
        search_endpoints = [
            ("ddg", f"https://html.duckduckgo.com/html/?q={urllib.parse.quote(q)}"),
            ("google", f"https://www.google.com/search?q={urllib.parse.quote(q)}&gbv=1"),
        ]
        for engine, search_url in search_endpoints:
            try:
                req = urllib.request.Request(search_url, headers=HEADERS)
                with opener.open(req, timeout=6) as resp:
                    body = resp.read().decode("utf-8", errors="ignore")
                if engine == "ddg":
                    raw_links = [urllib.parse.unquote(m) for m in re.findall(r'uddg=([^&"\']+)', body)]
                else:
                    body_low = body.lower()
                    if any(x in body_low for x in ("enablejs", "unusual traffic", "recaptcha", "/sorry/")):
                        search_blocked = True
                    raw_links = [urllib.parse.unquote(m) for m in re.findall(r'/url\?q=(https?://[^&"\']+)', body)]
                for u in raw_links:
                    if not u.startswith(("http://", "https://")):
                        continue
                    if detail_url and u.rstrip("/") == detail_url:
                        continue
                    low = u.lower()
                    if any(x in low for x in ("google.com/search", "accounts.google.", "support.google.")):
                        continue
                    did = _extract_drive_id(u)
                    if did:
                        if not book.get("drive_url"):
                            book["drive_url"] = f"https://drive.google.com/file/d/{did}/view"
                            book["drive_id"] = did
                        found_urls.append(f"https://drive.usercontent.google.com/download?id={did}&export=download&confirm=t")
                        found_urls.append(f"https://drive.google.com/uc?export=download&id={did}&confirm=t")
                    elif re.search(r"\.pdf($|\?)", low):
                        found_urls.append(u)
                    elif "dilib.vn/" not in low and len(html_pages_to_scan) < 3 and u not in html_pages_to_scan:
                        html_pages_to_scan.append(u)
            except Exception:
                search_blocked = True
                continue
            if found_urls:
                break
        if found_urls:
            break

    # Nếu chưa thấy link .pdf/Drive trực tiếp, quét nhanh tối đa 3 trang kết quả đầu tiên
    if not found_urls and html_pages_to_scan:
        for page_url in html_pages_to_scan:
            try:
                req = urllib.request.Request(page_url, headers=HEADERS)
                with opener.open(req, timeout=8) as resp:
                    ctype = (resp.headers.get("Content-Type") or "").lower()
                    if "pdf" in ctype:
                        found_urls.append(page_url)
                        continue
                    if "html" not in ctype:
                        continue
                    html_text = resp.read(262144).decode("utf-8", errors="ignore")
                for m in re.findall(r'https?://[^\s"\'<>]+\.pdf(?:\?[^\s"\'<>]*)?', html_text, re.I):
                    found_urls.append(m)
                for did in re.findall(r'https://drive\.google\.com/(?:file/d/|open\?id=|uc\?id=)([A-Za-z0-9_-]{15,})', html_text):
                    if not book.get("drive_url"):
                        book["drive_url"] = f"https://drive.google.com/file/d/{did}/view"
                        book["drive_id"] = did
                    found_urls.append(f"https://drive.usercontent.google.com/download?id={did}&export=download&confirm=t")
            except Exception:
                continue

    seen: set[str] = set()
    unique: list[str] = []
    for u in found_urls:
        if u and u not in seen:
            seen.add(u)
            unique.append(u)
    if unique and not book.get("download_url"):
        book["download_url"] = unique[0]
    if not unique and search_blocked:
        book["_web_search_blocked"] = True
    return unique


def _build_candidate_urls(book: dict[str, Any], opener: Any) -> list[str]:
    """Tạo danh sách URL dự phòng cho cả file thường và file bị chặn tải/xem."""
    candidates: list[str] = []
    drive_id = book.get("drive_id") or _extract_drive_id(book.get("drive_url", "")) or _extract_drive_id(book.get("download_url", ""))
    raw_drive_url = book.get("drive_url", "")
    # Ưu tiên link tải trực tiếp Google Drive trước, chỉ dùng /view làm fallback trích ảnh viewer nếu file bị khóa nút tải
    if drive_id:
        candidates.append(f"https://drive.usercontent.google.com/download?id={drive_id}&export=download&confirm=t")
        candidates.append(f"https://drive.google.com/uc?export=download&id={drive_id}&confirm=t")
    if raw_drive_url and ("drive.google.com" not in raw_drive_url or drive_id):
        candidates.append(raw_drive_url)
    if drive_id:
        candidates.append(f"https://drive.google.com/file/d/{drive_id}/view")
    if book.get("direct_pdf_url"):
        candidates.append(book["direct_pdf_url"])
    if book.get("download_url"):
        candidates.append(book["download_url"])

    # Fallback sang trang đọc trực tuyến dilib.vn/readbook/<hex> hoặc /pdf/viewer.php?id=<hex>
    dl_url = book.get("download_url", "")
    m_hex = re.search(r"/(?:download/(?!epub/)|readbook/)([A-Za-z0-9]+)|/pdf/viewer\.php\?id=([A-Za-z0-9]+)", dl_url)
    hex_id = (m_hex.group(1) or m_hex.group(2)) if m_hex else book.get("hex_id", "")

    # Nếu chưa có link tải trực tiếp/hex_id (chỉ áp dụng với trang dilib.vn), vào trang chi tiết để bóc tách
    detail_url = str(book.get("detail_url") or "")
    is_dilib_detail = bool(detail_url) and "dilib.vn" in detail_url.lower() and not book.get("source_type")
    if (
        not hex_id
        and not drive_id
        and not book.get("direct_pdf_url")
        and not book.get("epub_download_url")
        and not book.get("epub_drive_url")
        and not book.get("audio_url")
        and is_dilib_detail
    ):
        try:
            req_d = urllib.request.Request(book["detail_url"], headers=HEADERS)
            with opener.open(req_d, timeout=15) as rd:
                html_d = rd.read().decode("utf-8", errors="ignore")
            _extract_epub_and_audio(html_d, book)

            m_dhex = re.search(r"/(?:readbook/|download/(?!epub/))([A-Za-z0-9]+)|/pdf/viewer\.php\?id=([A-Za-z0-9]+)", html_d, re.I)
            if m_dhex:
                hex_id = m_dhex.group(1) or m_dhex.group(2)
                book["hex_id"] = hex_id
                if not book.get("download_url"):
                    book["download_url"] = f"https://dilib.vn/download/{hex_id}"
                    candidates.append(book["download_url"])
            else:
                pdf_direct = _extract_pdf_from_viewer_html(html_d)
                if pdf_direct:
                    book["direct_pdf_url"] = pdf_direct
                    candidates.append(pdf_direct)
                else:
                    read_url = _extract_read_book_url(html_d)
                    if read_url:
                        m_rhex = re.search(r"/(?:readbook/|download/(?!epub/))([A-Za-z0-9]+)|/pdf/viewer\.php\?id=([A-Za-z0-9]+)", read_url, re.I)
                        if m_rhex:
                            hex_id = m_rhex.group(1) or m_rhex.group(2)
                            book["hex_id"] = hex_id
                            book["download_url"] = f"https://dilib.vn/download/{hex_id}"
                            candidates.append(book["download_url"])
                        else:
                            req_r = urllib.request.Request(read_url, headers=HEADERS)
                            with opener.open(req_r, timeout=15) as rr:
                                html_r = rr.read().decode("utf-8", errors="ignore")
                            _extract_epub_and_audio(html_r, book)
                            pdf_u = _extract_pdf_from_viewer_html(html_r)
                            if pdf_u:
                                book["direct_pdf_url"] = pdf_u
                                book["download_url"] = read_url
                                candidates.append(pdf_u)
                            else:
                                m_ihex = re.search(r"/(?:readbook/|download/(?!epub/))([A-Za-z0-9]+)|/pdf/viewer\.php\?id=([A-Za-z0-9]+)", html_r, re.I)
                                if m_ihex:
                                    hex_id = m_ihex.group(1) or m_ihex.group(2)
                                    book["hex_id"] = hex_id
                                    book["download_url"] = f"https://dilib.vn/download/{hex_id}"
                                    candidates.append(book["download_url"])
        except Exception:
            pass
    if hex_id and not drive_id:
        readbook_url = f"https://dilib.vn/readbook/{hex_id}"
        try:
            req = urllib.request.Request(readbook_url, headers=HEADERS)
            with opener.open(req, timeout=15) as r:
                html_rb = r.read().decode("utf-8", errors="ignore")
            m_uc = re.search(r'https://drive\.usercontent\.google\.com/uc\?id=([A-Za-z0-9_-]+)', html_rb)
            m_view = re.search(r'https://drive\.google\.com/file/d/([A-Za-z0-9_-]+)/view', html_rb)
            found_id = (m_uc.group(1) if m_uc else "") or (m_view.group(1) if m_view else "")
            if found_id:
                book["drive_id"] = found_id
                candidates.append(f"https://drive.usercontent.google.com/download?id={found_id}&export=download&confirm=t")
                candidates.append(f"https://drive.google.com/file/d/{found_id}/view")
        except Exception:
            pass

    if hex_id and not book.get("direct_pdf_url"):
        try:
            req_v = urllib.request.Request(f"https://dilib.vn/pdf/viewer.php?id={hex_id}", headers=HEADERS)
            with opener.open(req_v, timeout=15) as rv:
                html_v = rv.read().decode("utf-8", errors="ignore")
            m_pdf = re.search(r'DEFAULT_URL\s*=\s*["\']([^"\']+\.pdf)["\']', html_v, re.IGNORECASE)
            if m_pdf:
                p = m_pdf.group(1).strip()
                pdf_u = p if p.startswith("http") else f"https://dilib.vn{p}"
                book["direct_pdf_url"] = pdf_u
                candidates.append(pdf_u)
        except Exception:
            pass

    seen: set[str] = set()
    unique: list[str] = []
    for u in candidates:
        if u and u not in seen:
            seen.add(u)
            unique.append(u)
    return unique


def _download_from_viewer_images(html_body: str, opener: Any, tmp_path: Path) -> bool:
    """Fallback khi Google Drive khoá nút Download (chỉ cho xem): tải các trang ảnh viewer và ghép thành PDF."""
    raw_urls = re.findall(r'https://drive\.google\.com/drive-viewer/[A-Za-z0-9_=-]+', html_body)
    seen: set[str] = set()
    img_urls: list[str] = []
    for u in raw_urls:
        clean_u = u.replace("\\u003d", "=").split('"')[0]
        if clean_u not in seen:
            seen.add(clean_u)
            img_urls.append(clean_u)
    if not img_urls:
        return False

    try:
        import io
        from PIL import Image
    except ImportError:
        return False

    pages: list[Any] = []
    for u in img_urls[:300]:
        try:
            req = urllib.request.Request(u, headers=HEADERS)
            with opener.open(req, timeout=25) as r:
                data = r.read()
            im = Image.open(io.BytesIO(data))
            if im.mode != "RGB":
                im = im.convert("RGB")
            pages.append(im)
        except Exception:
            continue

    if not pages:
        return False
    first, rest = pages[0], pages[1:]
    first.save(str(tmp_path), "PDF", resolution=150.0, save_all=True, append_images=rest)
    for im in pages:
        im.close()
    return tmp_path.exists() and tmp_path.stat().st_size > 1024


def _normalize_base_filename(book: dict[str, Any]) -> str:
    """Chuẩn hóa tên file gốc (không đuôi) theo tiếng Việt chuẩn (NFC), viết hoa La Mã và an toàn cho Windows."""
    raw_name = str(book.get("file_name") or "").strip()
    for ext in (".pdf", ".epub", ".mp3", ".m4a", ".ogg", ".wav"):
        if raw_name.lower().endswith(ext):
            raw_name = raw_name[: -len(ext)]
            break
    if not raw_name:
        raw_name = str(book.get("raw_title") or book.get("title") or f"Sách {book.get('id', '')}")
    return sanitize_filename(normalize_vietnamese_title(raw_name))


def _normalize_pdf_filename(book: dict[str, Any]) -> str:
    """Chuẩn hóa tên file PDF theo tiếng Việt chuẩn (NFC), viết hoa La Mã và an toàn cho Windows."""
    return f"{_normalize_base_filename(book)}.pdf"


def _is_valid_epub(path: Path) -> bool:
    try:
        if not path.exists() or not path.is_file() or path.stat().st_size <= 512:
            return False
        with path.open("rb") as f:
            return f.read(4) == b"PK\x03\x04"
    except OSError:
        return False


def _is_audio_header(head: bytes, content_type: str = "", url: str = "") -> bool:
    if head.startswith((b"ID3", b"\xff\xfb", b"\xff\xf3", b"\xff\xf2", b"OggS", b"RIFF")):
        return True
    if len(head) >= 8 and head[4:8] == b"ftyp":
        return True
    ct = content_type.lower()
    if ct.startswith("audio/"):
        return True
    if "application/octet-stream" in ct and any(ext in url.lower() for ext in (".mp3", ".m4a", ".ogg", ".wav", ".aac")):
        return True
    return False


def _is_valid_audio(path: Path) -> bool:
    try:
        if not path.exists() or not path.is_file() or path.stat().st_size <= 4096:
            return False
        with path.open("rb") as f:
            return _is_audio_header(f.read(16), url=path.name)
    except OSError:
        return False


def _build_epub_candidates(book: dict[str, Any]) -> list[str]:
    candidates: list[str] = []
    epub_drive_id = book.get("epub_drive_id") or _extract_drive_id(book.get("epub_drive_url", ""))
    raw_epub_drive = book.get("epub_drive_url", "")
    if raw_epub_drive and ("drive.google.com" not in raw_epub_drive or epub_drive_id):
        candidates.append(raw_epub_drive)
    if epub_drive_id:
        candidates.append(f"https://drive.usercontent.google.com/download?id={epub_drive_id}&export=download&confirm=t")
        candidates.append(f"https://drive.google.com/uc?export=download&id={epub_drive_id}&confirm=t")
    if book.get("epub_download_url"):
        candidates.append(book["epub_download_url"])
    seen: set[str] = set()
    return [u for u in candidates if u and not (u in seen or seen.add(u))]


def _download_binary_from_candidates(
    candidates: list[str],
    tmp_path: Path,
    target_path: Path,
    opener: Any,
    kind: str = "pdf",
    default_drive_id: str = "",
    allow_viewer_fallback: bool = False,
    epub_fallback_path: Path | None = None,
) -> tuple[str, str]:
    """Tải 1 định dạng ('pdf', 'epub', 'audio') từ danh sách URL dự phòng. Trả về ('ok'|'epub_redirect'|'error', error_msg)."""
    last_error = f"Không tải được {kind.upper()} từ các nguồn"
    min_size = 4096 if kind == "audio" else (512 if kind == "epub" else 1024)

    for url in candidates:
        try:
            req_headers = dict(HEADERS)
            if kind == "audio":
                req_headers["Referer"] = "https://dilib.vn/"
            req = urllib.request.Request(url, headers=req_headers)
            with opener.open(req, timeout=90 if kind == "audio" else 60) as resp:
                content_type = resp.headers.get("Content-Type", "").lower()
                content_disp = resp.headers.get("Content-Disposition", "").lower()
                first_chunk = resp.read(8192)

                is_epub_payload = first_chunk.startswith(b"PK\x03\x04") and (
                    kind == "epub"
                    or ".epub" in content_disp
                    or "application/epub" in content_type
                    or "/epub/" in url.lower()
                )

                if kind == "pdf" and first_chunk.startswith(b"%PDF"):
                    write_stream(tmp_path, first_chunk, resp)
                elif is_epub_payload:
                    dest_tmp = tmp_path if kind == "epub" else tmp_path.with_suffix(".epub.part")
                    write_stream(dest_tmp, first_chunk, resp)
                    if kind == "pdf" and epub_fallback_path is not None and dest_tmp.exists() and dest_tmp.stat().st_size > 512:
                        if epub_fallback_path.exists():
                            epub_fallback_path.unlink()
                        dest_tmp.rename(epub_fallback_path)
                        return "epub_redirect", ""
                elif kind == "audio" and _is_audio_header(first_chunk, content_type, url):
                    write_stream(tmp_path, first_chunk, resp)
                elif "text/html" in content_type or b"<html" in first_chunk.lower():
                    html_body = first_chunk.decode("utf-8", errors="ignore") + resp.read().decode("utf-8", errors="ignore")
                    drive_id = default_drive_id or _extract_drive_id(url)
                    confirm_url = extract_gdrive_confirm_url(html_body, drive_id)
                    downloaded_ok = False
                    if confirm_url:
                        req2 = urllib.request.Request(confirm_url, headers=req_headers)
                        with opener.open(req2, timeout=120) as resp2:
                            ct2 = resp2.headers.get("Content-Type", "").lower()
                            cd2 = resp2.headers.get("Content-Disposition", "").lower()
                            head2 = resp2.read(8192)
                            if kind == "pdf" and head2.startswith(b"%PDF"):
                                write_stream(tmp_path, head2, resp2)
                                downloaded_ok = True
                            elif head2.startswith(b"PK\x03\x04") and (kind == "epub" or ".epub" in cd2 or "application/epub" in ct2):
                                dest_tmp = tmp_path if kind == "epub" else tmp_path.with_suffix(".epub.part")
                                write_stream(dest_tmp, head2, resp2)
                                if kind == "pdf" and epub_fallback_path is not None:
                                    if epub_fallback_path.exists():
                                        epub_fallback_path.unlink()
                                    dest_tmp.rename(epub_fallback_path)
                                    return "epub_redirect", ""
                                downloaded_ok = True
                            elif kind == "audio" and _is_audio_header(head2, ct2, confirm_url):
                                write_stream(tmp_path, head2, resp2)
                                downloaded_ok = True
                    if not downloaded_ok and kind == "pdf" and allow_viewer_fallback:
                        downloaded_ok = _download_from_viewer_images(html_body, opener, tmp_path)
                    if not downloaded_ok:
                        last_error = "Nguồn trả về HTML hoặc bị chặn tải"
                        continue
                else:
                    last_error = f"Định dạng không hợp lệ ({content_type})"
                    continue

            if tmp_path.exists() and tmp_path.stat().st_size > min_size:
                if target_path.exists():
                    target_path.unlink()
                tmp_path.rename(target_path)
                return "ok", ""
        except Exception as exc:
            last_error = str(exc)
            if tmp_path.exists():
                tmp_path.unlink(missing_ok=True)
            continue

    return "error", last_error


def download_single_pdf(
    book: dict[str, Any],
    dest_dir: Path,
    auto_compress: bool = True,
    compress_min_mb: float = 3.0,
) -> tuple[str, str]:
    """Tải đầy đủ PDF, EPUB và Audio (nếu có) về dest_dir (chuẩn hóa tên tiếng Việt NFC, có fallback & tự động nén PDF)."""
    old_name = str(book.get("file_name") or "").strip()
    base_name = _normalize_base_filename(book)
    clean_name = f"{base_name}.pdf"
    book["file_name"] = clean_name
    target_pdf = dest_dir / clean_name
    target_epub = dest_dir / f"{base_name}.epub"

    if old_name and old_name != clean_name:
        old_path = dest_dir / old_name
        if old_path.exists() and not target_pdf.exists() and _is_valid_pdf(old_path):
            try:
                old_path.rename(target_pdf)
            except OSError:
                pass

    cj = http.cookiejar.CookieJar()
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))

    pdf_existed = _is_valid_pdf(target_pdf)
    epub_existed = _is_valid_epub(target_epub)

    # Nếu chưa có bất kỳ nguồn nào, _build_candidate_urls sẽ kiểm tra detail_url để lấy PDF / EPUB / Audio
    pdf_candidates = [] if pdf_existed else _build_candidate_urls(book, opener)
    epub_candidates = [] if epub_existed else _build_epub_candidates(book)
    audio_urls: list[str] = list(book.get("audio_urls") or ([book["audio_url"]] if book.get("audio_url") else []))

    if not pdf_existed and not pdf_candidates and not epub_candidates and not epub_existed and not audio_urls:
        pdf_candidates = _search_web_fallback_urls(book, opener)
        if not epub_candidates:
            epub_candidates = _build_epub_candidates(book)

    if not pdf_existed and not pdf_candidates and not epub_existed and not epub_candidates and not audio_urls:
        search_blocked = bool(book.pop("_web_search_blocked", False))
        book["status"] = "no_link"
        book["error"] = (
            "Không có link trên trang; Google/DDG chặn tìm tự động (bấm '🔎 Tìm Google' rồi '📥 Dán link tải')"
            if search_blocked
            else "Không tìm thấy link tải trên trang & Google/Web"
        )
        if not book.get("drive_dest"):
            book["drive_dest"] = str(dest_dir)
        if not book.get("category"):
            book["category"] = dest_dir.name
        return book["id"], "no_link"

    downloaded_any = False
    last_error = "Không tải được file từ các nguồn"

    # 1. Tải PDF (nếu có nguồn PDF và chưa có trên đĩa)
    pdf_ok = pdf_existed
    if not pdf_existed and pdf_candidates:
        tmp_pdf = dest_dir / f".tmp_{book['id']}.pdf"
        res_pdf, err_pdf = _download_binary_from_candidates(
            pdf_candidates,
            tmp_pdf,
            target_pdf,
            opener,
            kind="pdf",
            default_drive_id=book.get("drive_id", ""),
            allow_viewer_fallback=True,
            epub_fallback_path=target_epub,
        )
        if res_pdf == "ok":
            pdf_ok = True
            downloaded_any = True
        elif res_pdf == "epub_redirect":
            epub_existed = True
            downloaded_any = True
        else:
            last_error = err_pdf

    if pdf_ok and auto_compress and not book.get("compressed"):
        comp_res = compress_pdf_safe(target_pdf, min_size_mb=compress_min_mb)
        if comp_res["compressed"]:
            book["compressed"] = True
            book["saved_pct"] = comp_res["saved_pct"]

    # 2. Tải EPUB (nếu có nguồn EPUB và chưa có trên đĩa)
    epub_ok = epub_existed or _is_valid_epub(target_epub)
    if not epub_ok and epub_candidates:
        tmp_epub = dest_dir / f".tmp_{book['id']}.epub"
        res_epub, err_epub = _download_binary_from_candidates(
            epub_candidates,
            tmp_epub,
            target_epub,
            opener,
            kind="epub",
            default_drive_id=book.get("epub_drive_id", ""),
        )
        if res_epub == "ok":
            epub_ok = True
            downloaded_any = True
        elif not pdf_ok:
            last_error = err_epub

    # 3. Tải Audio / Sách nói (nếu có)
    audio_paths_ok: list[Path] = []
    for idx, a_url in enumerate(audio_urls, start=1):
        ext_m = re.search(r"\.(mp3|m4a|ogg|wav|aac)(?:$|\?)", a_url, re.I)
        a_ext = ext_m.group(1).lower() if ext_m else "mp3"
        suffix = f" - Phần {idx:02d}" if len(audio_urls) > 1 else ""
        target_audio = dest_dir / f"{base_name}{suffix}.{a_ext}"
        if _is_valid_audio(target_audio):
            audio_paths_ok.append(target_audio)
            continue
        tmp_audio = dest_dir / f".tmp_{book['id']}_{idx}.{a_ext}"
        res_aud, err_aud = _download_binary_from_candidates(
            [a_url],
            tmp_audio,
            target_audio,
            opener,
            kind="audio",
        )
        if res_aud == "ok":
            audio_paths_ok.append(target_audio)
            downloaded_any = True
        elif not pdf_ok and not epub_ok:
            last_error = err_aud

    if pdf_ok or epub_ok or audio_paths_ok:
        formats: list[str] = []
        total_bytes = 0
        if pdf_ok:
            formats.append("PDF")
            total_bytes += target_pdf.stat().st_size
            book["local_path"] = str(target_pdf)
        if epub_ok:
            formats.append("EPUB")
            total_bytes += target_epub.stat().st_size
            book["epub_path"] = str(target_epub)
            if not pdf_ok:
                book["local_path"] = str(target_epub)
                book["file_name"] = target_epub.name
        if audio_paths_ok:
            formats.append("AUDIO")
            total_bytes += sum(p.stat().st_size for p in audio_paths_ok)
            book["audio_paths"] = [str(p) for p in audio_paths_ok]
            book["audio_path"] = str(audio_paths_ok[0])
            if not pdf_ok and not epub_ok:
                book["local_path"] = str(audio_paths_ok[0])
                book["file_name"] = audio_paths_ok[0].name

        book["formats"] = formats
        book["status"] = "downloaded"
        book["drive_dest"] = str(dest_dir)
        book["category"] = dest_dir.name
        book["file_size_mb"] = round(total_bytes / 1048576.0, 2)
        book.pop("error", None)
        return book["id"], ("downloaded" if downloaded_any else "skipped")

    book["status"] = "error"
    book["error"] = last_error
    if not book.get("drive_dest"):
        book["drive_dest"] = str(dest_dir)
    if not book.get("category"):
        book["category"] = dest_dir.name
    return book["id"], "error"


def extract_gdrive_confirm_url(html_body: str, file_id: str) -> str:
    """Trích xuất URL xác nhận tải từ trang cảnh báo virus của Google Drive."""
    action_m = re.search(r'action=["\']([^"\']+)["\']', html_body, re.IGNORECASE)
    if action_m:
        action = action_m.group(1).replace("&amp;", "&")
        inputs: dict[str, str] = {}
        for tag in re.findall(r"<input\b[^>]*>", html_body, re.IGNORECASE):
            nm = re.search(r'name=["\']([^"\']+)["\']', tag, re.IGNORECASE)
            vm = re.search(r'value=["\']([^"\']*)["\']', tag, re.IGNORECASE)
            if nm and vm:
                inputs[nm.group(1)] = vm.group(1)
        if inputs:
            qs = urllib.parse.urlencode(inputs)
            sep = "&" if "?" in action else "?"
            return f"{action}{sep}{qs}"
    if file_id:
        return f"https://drive.usercontent.google.com/download?id={file_id}&export=download&confirm=t"
    return ""


def write_stream(tmp_path: Path, first_chunk: bytes, resp: Any) -> None:
    with tmp_path.open("wb") as f:
        f.write(first_chunk)
        while True:
            chunk = resp.read(262144)
            if not chunk:
                break
            f.write(chunk)


def _atomic_write_text(path: Path, text: str) -> None:
    tmp_path = path.with_name(f"{path.name}.tmp")
    tmp_path.write_text(text, encoding="utf-8")
    tmp_path.replace(path)


def _is_valid_pdf(path: Path) -> bool:
    try:
        if not path.exists() or not path.is_file() or path.stat().st_size <= 1024:
            return False
        with path.open("rb") as f:
            return f.read(5) == b"%PDF-"
    except OSError:
        return False


def _sync_outputs(books: list[dict[str, Any]], project_dir: Path, dest_dir: Path, export_excel: bool = True) -> None:
    data_dir = project_dir / "data"
    web_dir = project_dir / "web"
    data_dir.mkdir(parents=True, exist_ok=True)
    web_dir.mkdir(parents=True, exist_ok=True)
    _atomic_write_text(data_dir / "books.json", json.dumps(books, ensure_ascii=False, indent=2))
    _atomic_write_text(web_dir / "books_data.js", "window.BOOKS_DATA = " + json.dumps(books, ensure_ascii=False) + ";\n")
    if export_excel:
        export_books_xlsx(books, data_dir / "books.xlsx", str(dest_dir))


def _has_downloadable_link(book: dict[str, Any]) -> bool:
    """Kiểm tra sách đã có ít nhất 1 link tải hoặc link Google Drive hợp lệ."""
    return bool(
        book.get("drive_url")
        or book.get("drive_id")
        or book.get("direct_pdf_url")
        or book.get("download_url")
        or book.get("epub_download_url")
        or book.get("epub_drive_url")
        or book.get("epub_drive_id")
        or book.get("audio_url")
        or (isinstance(book.get("audio_urls"), list) and len(book["audio_urls"]) > 0)
    )


def download_books(
    project_dir: Path,
    dest_dir: Path,
    workers: int = 6,
    limit: int = 0,
    target_ids: set[str] | None = None,
    progress_cb: Any = None,
    auto_compress: bool = True,
    compress_min_mb: float = 3.0,
    stop_event: Any = None,
    pending_only: bool = False,
) -> dict[str, Any]:
    """Tải các file PDF từ data/books.json về dest_dir và đồng bộ dữ liệu (hỗ trợ dừng đột ngột & tiếp tục)."""
    data_file = project_dir / "data" / "books.json"
    if not data_file.exists():
        raise FileNotFoundError("Chưa có data/books.json. Hãy chạy crawler.py trước.")

    dest_dir.mkdir(parents=True, exist_ok=True)
    books: list[dict[str, Any]] = json.loads(data_file.read_text(encoding="utf-8"))

    # Dọn file .part dở dang từ lần tắt đột ngột trước (nếu có) và đối chiếu file PDF đã tải xong trên ổ đĩa
    for part_file in dest_dir.glob("*.part"):
        try:
            part_file.unlink()
        except OSError:
            pass

    reconciled = False
    for b in books:
        fname = b.get("file_name")
        if fname:
            candidate = dest_dir / fname
            if _is_valid_pdf(candidate) or _is_valid_epub(candidate) or _is_valid_audio(candidate):
                if b.get("status") != "downloaded" or b.get("local_path") != str(candidate):
                    b["status"] = "downloaded"
                    b["local_path"] = str(candidate)
                    b.pop("error", None)
                    reconciled = True
                continue
        if b.get("status") != "downloaded" and _has_downloadable_link(b):
            err_msg = str(b.get("error") or "")
            if b.get("status") == "no_link" or "Không tìm thấy link" in err_msg or "Không lấy được link" in err_msg:
                b["status"] = "pending"
                b.pop("error", None)
                reconciled = True

    if reconciled:
        _sync_outputs(books, project_dir, dest_dir, export_excel=False)

    targets = []
    for b in books:
        if target_ids is not None and b["id"] not in target_ids:
            continue
        st = b.get("status", "pending")
        local_ok = bool(b.get("local_path")) and Path(b["local_path"]).exists()
        if st == "downloaded" and local_ok:
            continue
        if pending_only and st in ("error", "no_link"):
            err_msg = str(b.get("error") or "")
            # Nếu sách đã tìm được link tải hoặc link Google Drive (và không phải file hỏng định dạng trên Drive), vẫn tự động đưa vào hàng đợi tải
            if not _has_downloadable_link(b) or "Định dạng không hợp lệ" in err_msg:
                continue
        targets.append(b)

    # Ưu tiên tải sách đang chờ ('pending') trước rồi mới tới sách lỗi cũ
    targets.sort(key=lambda item: 0 if item.get("status", "pending") in ("pending", "") else 1)

    if limit > 0:
        targets = targets[:limit]

    print(f"[INFO] Sẵn sàng tải {len(targets)} file PDF về: {dest_dir}")
    done_count = 0
    err_count = 0
    stopped = False

    if not targets:
        _sync_outputs(books, project_dir, dest_dir, export_excel=True)
        return {"total": 0, "done": 0, "error": 0, "remaining": 0, "stopped": False}

    if progress_cb:
        progress_cb(
            {
                "phase": "downloading",
                "current": 0,
                "total": len(targets),
                "done": 0,
                "error": 0,
                "message": f"Đang tải 0/{len(targets)} • Thành công: 0 • Lỗi: 0",
            }
        )

    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {
            pool.submit(download_single_pdf, b, dest_dir, auto_compress, compress_min_mb): b
            for b in targets
        }
        completed_count = 0
        for fut in as_completed(futures):
            if stop_event and stop_event.is_set():
                stopped = True
                for pending_fut in futures:
                    if not pending_fut.done():
                        pending_fut.cancel()
                break
            completed_count += 1
            try:
                bid, st = fut.result()
                if st in ("downloaded", "skipped"):
                    done_count += 1
                else:
                    err_count += 1
            except Exception:
                err_count += 1

            # Lưu JSON atomic sau mỗi file tải xong để nếu dừng đột ngột vẫn không mất tiến độ
            _sync_outputs(
                books,
                project_dir,
                dest_dir,
                export_excel=(completed_count % 10 == 0 or completed_count == len(targets)),
            )
            msg = f"Đang tải {completed_count}/{len(targets)} • Thành công: {done_count} • Lỗi: {err_count}"
            if completed_count % 5 == 0 or completed_count == len(targets) or completed_count == 1:
                print(f"[PROGRESS] {completed_count}/{len(targets)} | Thành công: {done_count} | Lỗi: {err_count}")
            if progress_cb:
                progress_cb({"phase": "downloading", "current": completed_count, "total": len(targets), "done": done_count, "error": err_count, "message": msg})
            time.sleep(0.02)

    _sync_outputs(books, project_dir, dest_dir, export_excel=True)
    remaining = sum(
        1
        for b in books
        if (
            b.get("status") != "downloaded"
            and b.get("status") not in ("error", "no_link")
            and not b.get("error")
        )
        or (
            b.get("status") == "downloaded"
            and (not b.get("local_path") or not Path(b["local_path"]).exists())
        )
    )
    print(f"[{'STOPPED' if stopped else 'DONE'}] Thành công: {done_count}, Lỗi: {err_count}, Còn lại: {remaining}")
    return {"total": len(targets), "done": done_count, "error": err_count, "remaining": remaining, "stopped": stopped}


def main() -> None:
    parser = argparse.ArgumentParser(description="Tải toàn bộ PDF từ books.json về thư mục Drive")
    parser.add_argument("--dest", default=DEFAULT_DRIVE_DEST, help="Thư mục Drive đích")
    parser.add_argument("--workers", type=int, default=4, help="Số luồng tải song song")
    parser.add_argument("--limit", type=int, default=0, help="Giới hạn số file tải (0 = tải tất cả)")
    args = parser.parse_args()

    project_dir = Path(__file__).resolve().parent
    try:
        download_books(
            project_dir=project_dir,
            dest_dir=Path(args.dest),
            workers=args.workers,
            limit=args.limit,
        )
    except FileNotFoundError as exc:
        raise SystemExit(str(exc))


if __name__ == "__main__":
    main()
