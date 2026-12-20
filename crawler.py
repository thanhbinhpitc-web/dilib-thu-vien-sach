#!/usr/bin/env python3
"""
Crawler & Link Resolver cho chuyên mục dilib.vn -> Google Drive & Website tĩnh.
Hỗ trợ checkpoint/resume và xuất danh sách cho AutoTransfer.
"""

from __future__ import annotations

import argparse
import html as html_lib
import json
import re
import time
import unicodedata
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

from excel_export import export_books_xlsx

BASE_URL = "https://dilib.vn"
DEFAULT_CATEGORY_URL = "https://dilib.vn/thu-vien/ton-giao-tam-linh/"
DEFAULT_DRIVE_DEST = r"L:\My Drive\4. Kho Sách\Tôn Giáo - Tâm Linh"

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.8",
}


class NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


NO_REDIRECT_OPENER = urllib.request.build_opener(NoRedirectHandler)


def fetch_html(url: str, retries: int = 2, timeout: int = 12) -> str:
    """Tải HTML từ URL với retry backoff nhanh."""
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read().decode("utf-8", errors="ignore")
        except Exception:
            if attempt == retries - 1:
                raise
            time.sleep(0.5 * (attempt + 1))
    return ""


def _normalize_abs_url(raw_url: str) -> str:
    """Chuẩn hóa URL tương đối trên dilib.vn thành URL tuyệt đối."""
    u = html_lib.unescape((raw_url or "").strip())
    if not u or u.startswith(("#", "javascript:", "mailto:", "tel:")):
        return ""
    if u.startswith("//"):
        return f"https:{u}"
    if u.startswith("http://") or u.startswith("https://"):
        return u
    return f"{BASE_URL}{u if u.startswith('/') else '/' + u}"


def _extract_pdf_from_viewer_html(viewer_html: str) -> str:
    """Trích xuất link PDF từ HTML của trang đọc/xem sách (viewer.php / reader / iframe)."""
    if not viewer_html:
        return ""
    patterns = (
        r'DEFAULT_URL\s*=\s*["\']([^"\']+\.pdf(?:\?[^"\']*)?)["\']',
        r'(?:pdfUrl|fileUrl|docUrl|bookUrl|file)\s*[:=]\s*["\']([^"\']+\.pdf(?:\?[^"\']*)?)["\']',
        r'window\.location(?:\.href)?\s*=\s*["\']([^"\']+\.pdf(?:\?[^"\']*)?)["\']',
        r'<(?:iframe|embed)[^>]+src=["\']([^"\']+\.pdf(?:\?[^"\']*)?)["\']',
        r'<object[^>]+data=["\']([^"\']+\.pdf(?:\?[^"\']*)?)["\']',
        r'(/img/pdf/[^\s"\'<>]+\.pdf(?:\?[^\s"\'<>]*)?)',
        r'(https?://[^\s"\'<>]+\.pdf(?:\?[^\s"\'<>]*)?)',
    )
    for pat in patterns:
        m = re.search(pat, viewer_html, re.IGNORECASE)
        if m:
            abs_u = _normalize_abs_url(m.group(1))
            if abs_u:
                return abs_u
    return ""


def extract_viewer_pdf_url(hex_id: str) -> str:
    """Lấy link PDF trực tiếp từ trang đọc dilib.vn/pdf/viewer.php?id=<hex_id>."""
    if not hex_id:
        return ""
    try:
        viewer_html = fetch_html(f"{BASE_URL}/pdf/viewer.php?id={hex_id}", retries=2, timeout=10)
        return _extract_pdf_from_viewer_html(viewer_html)
    except Exception:
        pass
    return ""


def _extract_read_book_url(detail_html: str) -> str:
    """Tìm URL của nút 'Đọc Sách' / 'Xem' / iframe viewer trên trang chi tiết."""
    if not detail_html:
        return ""
    label_re = r"(?:Đọc\s*(?:Sách|Online|Ngay|Thử)|Xem\s*(?:Sách|Online|Ngay|PDF|Tài\s*Liệu|Chi\s*Tiết|Trước)?|Mở\s*Xem|View(?:\s*PDF|\s*Book)?|Read(?:\s*Online|\s*Book)?)"
    patterns = (
        rf'<a[^>]+href=["\']([^"\']+)["\'][^>]*>(?:(?!</a).)*\b{label_re}\b',
        rf'<a[^>]+(?:title|aria-label)=["\'][^"\']*\b{label_re}\b[^"\']*["\'][^>]*href=["\']([^"\']+)["\']',
        rf'<a[^>]+href=["\']([^"\']+)["\'][^>]*(?:title|aria-label)=["\'][^"\']*\b{label_re}\b[^"\']*["\']',
        rf'<(?:a|button)[^>]+(?:data-url|data-href|data-src|data-link)=["\']([^"\']+)["\'][^>]*>(?:(?!</(?:a|button)>).)*\b{label_re}\b',
        rf'<(?:a|button)[^>]+onclick=["\'][^"\']*(?:window\.open|location\.href\s*=|openUrl)\(\s*["\']([^"\']+)["\'][^"\']*["\'][^>]*>(?:(?!</(?:a|button)>).)*\b{label_re}\b',
        rf'<button[^>]+onclick=["\'][^"\']*location\.href\s*=\s*["\']([^"\']+)["\'][^"\']*["\'][^>]*>(?:(?!</button>).)*\b{label_re}\b',
        r'<(?:iframe|embed)[^>]+src=["\']([^"\']*(?:/pdf/viewer\.php\?id=|/readbook/|/img/pdf/|\.pdf)[^"\']*)["\']',
    )
    for pat in patterns:
        m = re.search(pat, detail_html, re.IGNORECASE | re.S)
        if m:
            abs_u = _normalize_abs_url(m.group(1))
            if abs_u:
                return abs_u
    return ""


def detect_max_page(html_text: str) -> int:
    """Nhận diện đầy đủ tổng số trang từ HTML phân trang (ví dụ 'Trang 1/614')."""
    plain = re.sub(r"<[^>]+>", " ", html_text)
    plain = html_lib.unescape(re.sub(r"\s+", " ", plain))
    detected: list[int] = []
    for m in re.finditer(r"Trang\s+\d+\s*/\s*(\d+)", plain, re.IGNORECASE):
        detected.append(int(m.group(1)))
    for p in re.findall(r"/page/(\d+)", html_text):
        detected.append(int(p))
    return max(detected) if detected else 1


ROMAN_TOKEN_RE = re.compile(r"(?<![A-Za-zÀ-ỹ])([ivxlcdm]+)(?![A-Za-zÀ-ỹ])", re.IGNORECASE)
ROMAN_VALID_RE = re.compile(r"^m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$", re.IGNORECASE)
AMBIGUOUS_SHORT_ROMAN = {"di", "mi", "ci", "li", "xi", "vi"}
ROMAN_PREFIX_RE = re.compile(r"(?:^|[\s(\[-])(?:phần|chương|tập|quyển|phẩm|mục)\s+$", re.IGNORECASE)


def normalize_vietnamese_title(text: str) -> str:
    """Chuẩn hóa dấu tiếng Việt chuẩn (NFC), khoảng trắng và viết hoa số La Mã."""
    cleaned = unicodedata.normalize("NFC", html_lib.unescape(text or ""))
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if not cleaned:
        return ""
    if cleaned == cleaned.lower():
        cleaned = " ".join(w[0].upper() + w[1:] if w else w for w in cleaned.split(" "))

    def _repl(match: re.Match[str]) -> str:
        token = match.group(1)
        if not ROMAN_VALID_RE.match(token):
            return token
        start, end = match.span(1)
        before = cleaned[:start]
        after = cleaned[end:]
        has_punct_after = bool(re.match(r"^\s*[.:)\]-]", after))
        has_roman_prefix = bool(ROMAN_PREFIX_RE.search(before))
        low = token.lower()
        if len(token) == 1:
            if low in {"i", "v", "x"} and (has_punct_after or has_roman_prefix):
                return token.upper()
            return token
        if low in AMBIGUOUS_SHORT_ROMAN and not (has_punct_after or has_roman_prefix):
            return token
        return token.upper()

    return unicodedata.normalize("NFC", ROMAN_TOKEN_RE.sub(_repl, cleaned))


def normalize_books_titles(books: list[dict[str, Any]]) -> bool:
    """Chuẩn hóa lại tiêu đề & tên file của danh sách sách đã lưu; trả về True nếu có thay đổi."""
    changed = False
    for b in books:
        raw = normalize_vietnamese_title(b.get("raw_title") or b.get("title") or "")
        if raw and raw != b.get("raw_title"):
            b["raw_title"] = raw
            changed = True
        title, author = split_title_author(raw) if raw else (normalize_vietnamese_title(b.get("title", "")), b.get("author", ""))
        if title and title != b.get("title"):
            b["title"] = title
            changed = True
        if author != b.get("author", ""):
            b["author"] = author
            changed = True
    if changed:
        assign_unique_filenames(books)
    return changed


def split_title_author(raw_title: str) -> tuple[str, str]:
    """Tách tên sách và tác giả nếu tiêu đề có dạng 'Tên sách (Tác giả)'."""
    raw_title = normalize_vietnamese_title(raw_title)
    auth_m = re.match(r"^(.*?)\s*\(([^()]+)\)\s*$", raw_title)
    if auth_m:
        return normalize_vietnamese_title(auth_m.group(1)), auth_m.group(2).strip()
    return raw_title.strip(), ""


def sanitize_filename(name: str) -> str:
    """Chuẩn hóa tên file an toàn cho Windows, giữ dấu tiếng Việt chuẩn NFC."""
    cleaned = unicodedata.normalize("NFC", name or "")
    cleaned = re.sub(r'[\\/:*?"<>|]+', " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip().rstrip(".")
    return cleaned[:160] or "Tai_lieu"


def assign_unique_filenames(books: list[dict[str, Any]]) -> None:
    """Đặt tên file theo đúng tên web đã nhận diện; chỉ thêm (ID) nếu trùng tên."""
    used: dict[str, str] = {}
    for b in books:
        base = sanitize_filename(b.get("raw_title") or b.get("title") or f"Sách {b['id']}")
        candidate = f"{base}.pdf"
        key = candidate.lower()
        owner = used.get(key)
        if owner is not None and owner != b["id"]:
            candidate = f"{base} ({b['id']}).pdf"
            key = candidate.lower()
        used[key] = b["id"]
        b["file_name"] = candidate


def is_detail_url(url: str) -> bool:
    """Kiểm tra URL có phải trang chi tiết 1 cuốn sách hoặc trang viewer.php hay không."""
    clean = url.strip()
    return bool(
        re.search(r"-\d+\.html(?:[?#].*)?$", clean, re.IGNORECASE)
        or re.search(r"/pdf/viewer\.php\?id=[A-Za-z0-9]+", clean, re.IGNORECASE)
    )


def parse_listing_page(html_text: str, page_num: int) -> list[dict[str, Any]]:
    """Trích xuất danh sách sách (tên, tác giả, URL, ảnh bìa) từ 1 trang danh mục."""
    main_match = re.search(r"<main\b.*?</main>", html_text, re.S)
    scope = main_match.group(0) if main_match else html_text

    # Tách theo từng khối sản phẩm
    blocks = re.split(r'<div class="block_product_thumbnail">', scope)[1:]
    items: list[dict[str, Any]] = []
    seen_urls: set[str] = set()

    for block in blocks:
        href_m = re.search(r'href="(/[^"]+-(\d+)\.html)"', block)
        if not href_m:
            continue
        rel_url, book_id = href_m.group(1), href_m.group(2)
        detail_url = f"{BASE_URL}{rel_url}"
        if detail_url in seen_urls:
            continue
        seen_urls.add(detail_url)

        img_m = re.search(r'<img[^>]+src="([^"]+)"', block)
        thumb_url = ""
        if img_m:
            src = img_m.group(1)
            thumb_url = src if src.startswith("http") else f"{BASE_URL}{src}"

        title_m = re.search(r"<h3>\s*<a[^>]*>(.*?)</a>\s*</h3>", block, re.S)
        raw_title = html_lib.unescape(re.sub(r"<[^>]+>", "", title_m.group(1))).strip() if title_m else f"Sách {book_id}"
        raw_title = normalize_vietnamese_title(raw_title)

        title, author = split_title_author(raw_title)

        items.append(
            {
                "id": book_id,
                "title": title,
                "author": author,
                "raw_title": raw_title,
                "page": page_num,
                "detail_url": detail_url,
                "thumb_url": thumb_url,
                "hex_id": "",
                "download_url": "",
                "drive_url": "",
                "drive_id": "",
                "file_name": f"{sanitize_filename(raw_title)}.pdf",
                "status": "pending",
            }
        )
    return items


def parse_single_book_page(detail_url: str) -> dict[str, Any]:
    """Nhận diện thông tin & link tải trực tiếp từ URL 1 cuốn sách lẻ hoặc viewer.php trên dilib.vn."""
    viewer_m = re.search(r"/pdf/viewer\.php\?id=([A-Za-z0-9]+)", detail_url.strip(), re.IGNORECASE)
    if viewer_m:
        hex_id = viewer_m.group(1)
        clean_url = f"{BASE_URL}/pdf/viewer.php?id={hex_id}"
        viewer_html = fetch_html(clean_url, retries=2, timeout=15)
        title_m = re.search(r"<title>(.*?)</title>", viewer_html, re.S | re.IGNORECASE)
        raw_title = html_lib.unescape(re.sub(r"<[^>]+>", "", title_m.group(1))).strip() if title_m else f"Sách {hex_id}"
        raw_title = re.sub(r"^Đọc sách\s+", "", raw_title, flags=re.IGNORECASE)
        raw_title = re.sub(r"\s+online,\s*Thư Viện Số.*$", "", raw_title, flags=re.IGNORECASE).strip()
        raw_title = normalize_vietnamese_title(raw_title)
        title, author = split_title_author(raw_title)

        pdf_m = re.search(r'DEFAULT_URL\s*=\s*["\']([^"\']+\.pdf)["\']', viewer_html, re.IGNORECASE)
        direct_pdf_url = ""
        book_id = hex_id
        if pdf_m:
            pdf_path = pdf_m.group(1).strip()
            direct_pdf_url = pdf_path if pdf_path.startswith("http") else f"{BASE_URL}{pdf_path}"
            id_from_pdf = re.search(r"/(\d+)-", pdf_path)
            if id_from_pdf:
                book_id = id_from_pdf.group(1)

        book: dict[str, Any] = {
            "id": book_id,
            "title": title,
            "author": author,
            "raw_title": raw_title,
            "page": 0,
            "detail_url": clean_url,
            "thumb_url": "",
            "hex_id": hex_id,
            "download_url": f"{BASE_URL}/download/{hex_id}",
            "direct_pdf_url": direct_pdf_url,
            "drive_url": "",
            "drive_id": "",
            "file_name": f"{sanitize_filename(raw_title)}.pdf",
            "status": "pending",
        }
        return resolve_book_links(book)

    clean_url = detail_url.split("#")[0].split("?")[0].strip()
    id_m = re.search(r"-(\d+)\.html$", clean_url, re.IGNORECASE)
    book_id = id_m.group(1) if id_m else str(abs(hash(clean_url)) % 10**8)

    detail_html = fetch_html(clean_url, retries=3, timeout=20)

    h1_m = re.search(r"<h1[^>]*>(.*?)</h1>", detail_html, re.S | re.IGNORECASE)
    if h1_m:
        raw_title = html_lib.unescape(re.sub(r"<[^>]+>", "", h1_m.group(1))).strip()
    else:
        title_m = re.search(r"<title>(.*?)</title>", detail_html, re.S | re.IGNORECASE)
        raw_title = html_lib.unescape(re.sub(r"<[^>]+>", "", title_m.group(1))).strip() if title_m else f"Sách {book_id}"
        raw_title = re.sub(r"\s*[-|]\s*dilib\.vn.*$", "", raw_title, flags=re.IGNORECASE).strip()

    raw_title = normalize_vietnamese_title(raw_title)
    title, author = split_title_author(raw_title)

    thumb_url = ""
    og_m = re.search(r'<meta[^>]+property=["\']og:image["\'][^>]+content=["\']([^"\']+)["\']', detail_html, re.IGNORECASE)
    if og_m:
        src = og_m.group(1).strip()
        thumb_url = src if src.startswith("http") else f"{BASE_URL}{src}"

    book: dict[str, Any] = {
        "id": book_id,
        "title": title,
        "author": author,
        "raw_title": raw_title,
        "page": 0,
        "detail_url": clean_url,
        "thumb_url": thumb_url,
        "hex_id": "",
        "download_url": "",
        "drive_url": "",
        "drive_id": "",
        "file_name": f"{sanitize_filename(raw_title)}.pdf",
        "status": "pending",
    }
    return resolve_book_links(book)


def _resolve_redirect_location(url: str) -> str:
    """Lấy Location redirect (ưu tiên HEAD, fallback GET nếu server chặn HEAD)."""
    location = ""
    for method in ("HEAD", "GET"):
        req = urllib.request.Request(url, headers=HEADERS, method=method)
        try:
            resp = NO_REDIRECT_OPENER.open(req, timeout=10)
            location = resp.headers.get("Location", "") or resp.geturl()
            resp.close()
            if location and location != url:
                break
        except urllib.error.HTTPError as e:
            location = e.headers.get("Location", "")
            if location:
                break
            if method == "HEAD" and e.code in (403, 405, 501):
                continue
            if e.code >= 400:
                break
    return location


def _extract_epub_and_audio(detail_html: str, book: dict[str, Any]) -> None:
    """Bóc tách link tải EPUB (/download/epub/<hex>) và link Audio (<audio>/.mp3) trên trang chi tiết."""
    if not detail_html:
        return

    # 1. EPUB: /download/epub/<hex_id>
    epub_m = re.search(r'/download/epub/([A-Za-z0-9]+)', detail_html, re.IGNORECASE)
    if epub_m:
        epub_hex = epub_m.group(1)
        epub_dl = f"{BASE_URL}/download/epub/{epub_hex}"
        book["epub_hex_id"] = epub_hex
        book["epub_download_url"] = epub_dl
        if not book.get("epub_drive_url"):
            loc = _resolve_redirect_location(epub_dl)
            if loc and loc != epub_dl:
                book["epub_drive_url"] = loc
                id_m = re.search(r"(?:[?&]id=|/d/)([a-zA-Z0-9_-]{10,})", loc)
                if id_m:
                    book["epub_drive_id"] = id_m.group(1)

    # 2. Audio (Sách nói): <audio src="...">, <source src="...">, hoặc link .mp3/.m4a trực tiếp
    audio_raw: list[str] = []
    audio_raw.extend(re.findall(r'<audio[^>]+src=["\']([^"\']+)["\']', detail_html, re.IGNORECASE))
    audio_raw.extend(re.findall(r'<source[^>]+src=["\']([^"\']+\.(?:mp3|m4a|ogg|wav|aac)(?:\?[^"\']*)?)["\']', detail_html, re.IGNORECASE))
    audio_raw.extend(re.findall(r'(/img/audio/[^\s"\'<>]+\.(?:mp3|m4a|ogg|wav|aac))', detail_html, re.IGNORECASE))

    seen_a: set[str] = set()
    audio_urls: list[str] = []
    for raw in audio_raw:
        u = raw.strip()
        if not u or u.startswith(("#", "javascript:")):
            continue
        abs_u = u if u.startswith("http") else f"{BASE_URL}{u if u.startswith('/') else '/' + u}"
        if abs_u not in seen_a:
            seen_a.add(abs_u)
            audio_urls.append(abs_u)
    if audio_urls:
        book["audio_urls"] = audio_urls
        book["audio_url"] = audio_urls[0]


def resolve_book_links(book: dict[str, Any]) -> dict[str, Any]:
    """Truy cập trang chi tiết để lấy hex_id, link viewer.php/PDF, EPUB, Audio và giải mã link Google Drive."""
    if (book.get("drive_url") or book.get("direct_pdf_url")) and book.get("download_url"):
        return book
    detail_url = str(book.get("detail_url") or "")
    if book.get("source_type") or (detail_url and "dilib.vn" not in detail_url.lower()):
        if book.get("drive_url") or book.get("drive_id") or book.get("direct_pdf_url") or book.get("download_url"):
            book["status"] = "pending"
            book.pop("error", None)
        return book

    try:
        hex_id = book.get("hex_id", "")
        detail_html = ""
        if not hex_id:
            detail_html = fetch_html(book["detail_url"], retries=2, timeout=12)
            _extract_epub_and_audio(detail_html, book)
            hex_m = re.search(
                r'/(?:readbook/|download/(?!epub/))([A-Za-z0-9]+)|/pdf/viewer\.php\?id=([A-Za-z0-9]+)',
                detail_html,
                re.IGNORECASE,
            )
            if hex_m:
                hex_id = hex_m.group(1) or hex_m.group(2)

        if not hex_id:
            direct_m = re.search(r'(https?://[^\s"\'<>]+\.pdf|/img/pdf/[^\s"\'<>]+\.pdf)', detail_html, re.IGNORECASE)
            if direct_m:
                p = direct_m.group(1).strip()
                direct_pdf = p if p.startswith("http") else f"{BASE_URL}{p}"
                book["direct_pdf_url"] = direct_pdf
                book["download_url"] = direct_pdf
                book["status"] = "pending"
                book.pop("error", None)
                return book

            # Fallback: vào nút "Đọc Sách" / "Xem" để lấy link PDF, viewer, Drive hoặc Audio/EPUB
            read_url = _extract_read_book_url(detail_html)
            if read_url:
                r_hex_m = re.search(
                    r'/(?:readbook/|download/(?!epub/))([A-Za-z0-9]+)|/pdf/viewer\.php\?id=([A-Za-z0-9]+)',
                    read_url,
                    re.IGNORECASE,
                )
                if r_hex_m:
                    hex_id = r_hex_m.group(1) or r_hex_m.group(2)
                else:
                    reader_html = fetch_html(read_url, retries=2, timeout=12)
                    _extract_epub_and_audio(reader_html, book)
                    pdf_from_reader = _extract_pdf_from_viewer_html(reader_html)
                    if pdf_from_reader:
                        book["direct_pdf_url"] = pdf_from_reader
                        book["download_url"] = read_url
                        book["status"] = "pending"
                        book.pop("error", None)
                        return book
                    r_inner_hex = re.search(
                        r'/(?:readbook/|download/(?!epub/))([A-Za-z0-9]+)|/pdf/viewer\.php\?id=([A-Za-z0-9]+)',
                        reader_html,
                        re.IGNORECASE,
                    )
                    if r_inner_hex:
                        hex_id = r_inner_hex.group(1) or r_inner_hex.group(2)
                    else:
                        drive_m = re.search(r'https://drive\.(?:usercontent\.)?google\.com/[^\s"\'<>]+', reader_html, re.IGNORECASE)
                        if drive_m:
                            d_url = drive_m.group(0)
                            id_m = re.search(r"(?:[?&]id=|/d/)([a-zA-Z0-9_-]{10,})", d_url)
                            if id_m:
                                book["drive_url"] = d_url
                                book["drive_id"] = id_m.group(1)
                                book["download_url"] = read_url
                                book["status"] = "pending"
                                book.pop("error", None)
                                return book

        if not hex_id and (book.get("epub_download_url") or book.get("epub_drive_url") or book.get("audio_url")):
            if not book.get("download_url"):
                book["download_url"] = book.get("epub_download_url") or book.get("audio_url", "")
            book["status"] = "pending"
            book.pop("error", None)
            return book

        if not hex_id:
            book["status"] = "no_link"
            book["error"] = "Không tìm thấy link tải (/readbook/, /download/, EPUB, Audio hoặc nút Xem/Đọc Sách) trên trang chi tiết"
            return book

        download_url = f"{BASE_URL}/download/{hex_id}"
        book["hex_id"] = hex_id
        book["download_url"] = download_url

        if detail_html and not book.get("direct_pdf_url"):
            if re.search(r'/pdf/viewer\.php\?id=' + re.escape(hex_id), detail_html, re.IGNORECASE):
                book["direct_pdf_url"] = extract_viewer_pdf_url(hex_id)

        location = _resolve_redirect_location(download_url)

        if location and location != download_url:
            id_m = re.search(r"(?:[?&]id=|/d/)([a-zA-Z0-9_-]{10,})", location)
            is_drive_host = "drive.google.com" in location or "drive.usercontent.google.com" in location
            if id_m:
                book["drive_url"] = location
                book["drive_id"] = id_m.group(1)
                if book.get("status") in ("error", "no_link"):
                    book["status"] = "pending"
                    book.pop("error", None)
                return book
            if not is_drive_host:
                book["drive_url"] = location
                if book.get("status") in ("error", "no_link"):
                    book["status"] = "pending"
                    book.pop("error", None)
                return book

        if not book.get("direct_pdf_url"):
            book["direct_pdf_url"] = extract_viewer_pdf_url(hex_id)
        if book.get("direct_pdf_url") or book.get("epub_download_url") or book.get("audio_url"):
            book["status"] = "pending"
            book.pop("error", None)
            return book

        book["status"] = "no_link"
        book["error"] = "Không lấy được link Drive/PDF từ trang tải"
    except Exception as exc:
        book["status"] = "error"
        book["error"] = str(exc)
    return book


def save_outputs(
    books: list[dict[str, Any]],
    project_dir: Path,
    drive_dest: str,
    export_excel: bool = True,
) -> None:
    """Lưu data/books.json, data/books.xlsx, web/books_data.js và data/links_autotransfer.txt."""
    data_dir = project_dir / "data"
    web_dir = project_dir / "web"
    data_dir.mkdir(parents=True, exist_ok=True)
    web_dir.mkdir(parents=True, exist_ok=True)

    json_path = data_dir / "books.json"
    tmp_json = data_dir / "books.json.tmp"
    tmp_json.write_text(json.dumps(books, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp_json.replace(json_path)

    js_path = web_dir / "books_data.js"
    tmp_js = web_dir / "books_data.js.tmp"
    tmp_js.write_text(
        "window.BOOKS_DATA = " + json.dumps(books, ensure_ascii=False) + ";\n",
        encoding="utf-8",
    )
    tmp_js.replace(js_path)

    lines = []
    for b in books:
        url = b.get("drive_url") or b.get("download_url")
        if url:
            lines.append(f"{url} | DEST={drive_dest} | TITLE={b['raw_title']}")
    (data_dir / "links_autotransfer.txt").write_text("\n".join(lines), encoding="utf-8")

    if export_excel:
        export_books_xlsx(books, data_dir / "books.xlsx", drive_dest)


def _scan_existing_pdfs(dest_dir: Path) -> tuple[set[str], set[str], dict[str, str]]:
    """Quét nhanh các file PDF hợp lệ có sẵn trong thư mục đích để bỏ qua khi quét."""
    valid_names: set[str] = set()
    valid_ids: set[str] = set()
    id_to_path: dict[str, str] = {}
    if not dest_dir.exists():
        return valid_names, valid_ids, id_to_path
    try:
        for p in dest_dir.iterdir():
            if not p.is_file() or p.suffix.lower() != ".pdf":
                continue
            try:
                if p.stat().st_size <= 1024:
                    continue
                with p.open("rb") as fh:
                    if not fh.read(5).startswith(b"%PDF"):
                        continue
            except OSError:
                continue
            valid_names.add(p.name.lower())
            m = re.search(r"\[(\d+)\]\.pdf$", p.name, re.I)
            if m:
                bid = m.group(1)
                valid_ids.add(bid)
                id_to_path[bid] = str(p)
    except OSError:
        pass
    return valid_names, valid_ids, id_to_path


def crawl_target(
    target_url: str,
    project_dir: Path,
    drive_dest: str = DEFAULT_DRIVE_DEST,
    start_page: int = 1,
    end_page: int = 0,
    workers: int = 8,
    progress_cb: Any = None,
    stop_event: Any = None,
    skip_downloaded: bool = True,
) -> dict[str, Any]:
    """Quét link chuyên mục (nhận diện đầy đủ số trang, quét song song siêu tốc) hoặc link 1 sách lẻ."""
    data_file = project_dir / "data" / "books.json"
    existing: dict[str, dict[str, Any]] = {}
    if data_file.exists():
        loaded = json.loads(data_file.read_text(encoding="utf-8"))
        normalize_books_titles(loaded)
        for item in loaded:
            existing[item["id"]] = item

    cat_name = Path(drive_dest).name or str(drive_dest)

    def _merge(item: dict[str, Any]) -> None:
        old = existing.get(item["id"])
        if old:
            if old.get("status") == "downloaded" and old.get("local_path"):
                item["status"] = old["status"]
                item["local_path"] = old["local_path"]
                lp_parent = Path(old["local_path"]).parent
                item["drive_dest"] = old.get("drive_dest") or str(lp_parent)
                item["category"] = old.get("category") or lp_parent.name
            if not item.get("drive_url") and old.get("drive_url"):
                item["drive_url"] = old["drive_url"]
                item["download_url"] = old.get("download_url", "")
                item["drive_id"] = old.get("drive_id", "")
                item["hex_id"] = old.get("hex_id", "")
        if not item.get("drive_dest"):
            item["drive_dest"] = str(drive_dest)
        if not item.get("category"):
            item["category"] = cat_name
        existing[item["id"]] = item

    touched_ids: list[str] = []
    skipped_downloaded = 0
    valid_pdf_names: set[str] = set()
    valid_pdf_ids: set[str] = set()
    disk_id_to_path: dict[str, str] = {}
    if skip_downloaded:
        valid_pdf_names, valid_pdf_ids, disk_id_to_path = _scan_existing_pdfs(Path(drive_dest))

    def _is_already_downloaded(item: dict[str, Any]) -> bool:
        bid = str(item.get("id") or "")
        old = existing.get(bid)
        if old and old.get("status") == "downloaded":
            lp = old.get("local_path") or ""
            if lp and Path(lp).exists():
                return True
            fn = (old.get("file_name") or "").lower()
            if fn and fn in valid_pdf_names:
                return True
            if bid in valid_pdf_ids:
                return True
            if lp:
                return True
        if bid and bid in valid_pdf_ids:
            if old:
                old["status"] = "downloaded"
                old["local_path"] = disk_id_to_path.get(bid, old.get("local_path", ""))
            else:
                item["status"] = "downloaded"
                item["local_path"] = disk_id_to_path.get(bid, "")
                existing[bid] = item
            return True
        return False

    if is_detail_url(target_url) and "dilib.vn" in target_url.lower():
        m_id = re.search(r"-(\d+)\.html", target_url)
        if skip_downloaded and m_id and _is_already_downloaded({"id": m_id.group(1)}):
            skipped_downloaded = 1
            if progress_cb:
                progress_cb({"phase": "crawling", "page": 1, "max_page": 1, "message": f"Bỏ qua sách đã tải (#{m_id.group(1)})."})
            return {"mode": "single", "max_page": 1, "total_books": len(existing), "touched_ids": [], "skipped_downloaded": 1, "stopped": False}
        if progress_cb:
            progress_cb({"phase": "crawling", "page": 1, "max_page": 1, "message": f"Đang nhận diện sách lẻ: {target_url}"})
        book = parse_single_book_page(target_url)
        _merge(book)
        touched_ids.append(book["id"])
        ordered = sorted(existing.values(), key=lambda x: (x.get("page", 0), int(x["id"]) if x["id"].isdigit() else 0))
        assign_unique_filenames(ordered)
        save_outputs(ordered, project_dir, drive_dest, export_excel=True)
        return {"mode": "single", "max_page": 1, "total_books": len(ordered), "touched_ids": touched_ids, "skipped_downloaded": 0, "stopped": False}

    # Hỗ trợ link ngoài dilib.vn: Google Docs, Google Sheets, Thư mục / File Google Drive, PDF trực tiếp & trang web bảng link
    from external_importer import (
        detect_external_source_type,
        entries_to_book_records,
        extract_from_external_url,
    )

    if detect_external_source_type(target_url) is not None:
        src_type, doc_title, entries = extract_from_external_url(target_url, progress_cb=progress_cb)
        if not entries:
            raise ValueError(
                "Không tìm thấy link PDF / Google Drive nào trong liên kết này. "
                "Nếu file ở chế độ riêng tư hoặc khóa xuất, hãy dùng khung 'Nhập từ Bảng Google Docs / File' bên dưới."
            )
        if progress_cb:
            progress_cb(
                {
                    "phase": "crawling",
                    "page": 1,
                    "max_page": 1,
                    "message": f"Tìm thấy {len(entries)} link tài liệu — đang chuẩn hóa tiêu đề & danh sách...",
                }
            )
        ext_books = entries_to_book_records(
            entries=entries,
            source_url=target_url,
            source_type=src_type,
            drive_dest=drive_dest,
            resolve_titles=True,
            workers=max(4, min(12, workers)),
        )
        return merge_external_books(
            ext_books=ext_books,
            project_dir=project_dir,
            drive_dest=drive_dest,
            skip_downloaded=skip_downloaded,
            source_type=src_type,
            source_title=doc_title,
        )

    first_html = fetch_html(target_url)
    max_page = end_page if end_page > 0 else detect_max_page(first_html)
    base_cat = re.sub(r"/page/\d+/?$", "", target_url.rstrip("/"))

    if progress_cb:
        progress_cb({"phase": "crawling", "page": 0, "max_page": max_page, "message": f"Nhận diện tổng {max_page} trang • Bật chế độ rà soát song song nhanh..."})
    print(f"[INFO] Phát hiện tổng số trang: {max_page}. Bắt đầu quét song song từ trang {start_page} đến {max_page}...")

    workers = max(1, min(25, workers))
    page_list = list(range(start_page, max_page + 1))
    batch_size = max(8, min(25, workers * 2))
    resolve_workers = max(8, min(32, workers * 2))
    stopped = False
    last_completed_page = start_page - 1
    resume_page = start_page

    def _fetch_one_page(p: int) -> tuple[int, list[dict[str, Any]]]:
        if p == 1 and start_page == 1:
            html_text = first_html
        else:
            page_url = f"{base_cat}/" if p == 1 else f"{base_cat}/page/{p}"
            html_text = fetch_html(page_url, retries=3, timeout=15)
        return p, parse_listing_page(html_text, p)

    for b_idx in range(0, len(page_list), batch_size):
        if stop_event and stop_event.is_set():
            stopped = True
            resume_page = last_completed_page + 1 if last_completed_page >= start_page else start_page
            break

        batch_pages = page_list[b_idx : b_idx + batch_size]
        batch_results: list[tuple[int, list[dict[str, Any]]]] = []
        with ThreadPoolExecutor(max_workers=min(len(batch_pages), workers, 25)) as page_pool:
            futs = [page_pool.submit(_fetch_one_page, p) for p in batch_pages]
            for fut in as_completed(futs):
                if stop_event and stop_event.is_set():
                    stopped = True
                    break
                try:
                    batch_results.append(fut.result())
                except Exception as exc:
                    print(f"[WARN] Lỗi đọc trang: {exc}")

        batch_results.sort(key=lambda x: x[0])
        to_resolve: list[dict[str, Any]] = []
        for _, page_items in batch_results:
            for item in page_items:
                if skip_downloaded and _is_already_downloaded(item):
                    skipped_downloaded += 1
                    continue
                touched_ids.append(item["id"])
                old = existing.get(item["id"])
                if old and (old.get("drive_url") or old.get("direct_pdf_url")):
                    _merge(item)
                    continue
                _merge(item)
                to_resolve.append(item)

        if to_resolve and not stopped and not (stop_event and stop_event.is_set()):
            with ThreadPoolExecutor(max_workers=resolve_workers) as pool:
                futures = [pool.submit(resolve_book_links, b) for b in to_resolve]
                for fut in as_completed(futures):
                    if stop_event and stop_event.is_set():
                        stopped = True
                        break
                    try:
                        res = fut.result()
                        _merge(res)
                    except Exception:
                        pass

        last_page_in_batch = batch_pages[-1]
        is_final_batch = (b_idx + batch_size >= len(page_list)) or stopped
        ordered = sorted(existing.values(), key=lambda x: (x.get("page", 0), int(x["id"]) if x["id"].isdigit() else 0))
        if is_final_batch or (b_idx // batch_size) % 3 == 2:
            assign_unique_filenames(ordered)
            save_outputs(ordered, project_dir, drive_dest, export_excel=is_final_batch)

        if stopped:
            resume_page = batch_pages[0]
        else:
            last_completed_page = last_page_in_batch
            resume_page = last_page_in_batch + 1 if last_page_in_batch < max_page else 0

        skip_note = f" • Bỏ qua đã tải: {skipped_downloaded}" if skip_downloaded and skipped_downloaded else ""
        msg = f"Quét nhanh trang {batch_pages[0]}–{last_page_in_batch}/{max_page} • Tích lũy: {len(ordered)} sách{skip_note} (giải mã mới: {len(to_resolve)})"
        print(f"[BATCH {batch_pages[0]}-{last_page_in_batch}/{max_page}] Tổng tích lũy: {len(ordered)} sách{skip_note} (mới giải mã: {len(to_resolve)})")
        if progress_cb:
            progress_cb({"phase": "crawling", "page": last_page_in_batch, "max_page": max_page, "total_books": len(ordered), "message": msg})

        if stopped:
            break

    return {
        "mode": "category",
        "max_page": max_page,
        "last_page": max(0, last_completed_page),
        "resume_page": resume_page if stopped else 0,
        "total_books": len(existing),
        "touched_ids": touched_ids,
        "skipped_downloaded": skipped_downloaded,
        "stopped": stopped,
    }


def merge_external_books(
    ext_books: list[dict[str, Any]],
    project_dir: Path,
    drive_dest: str = DEFAULT_DRIVE_DEST,
    skip_downloaded: bool = True,
    source_type: str = "external",
    source_title: str = "",
) -> dict[str, Any]:
    """Hợp nhất danh sách sách nhập từ nguồn ngoài (Google Docs/Sheets/Drive/File) vào data/books.json."""
    data_file = project_dir / "data" / "books.json"
    existing: dict[str, dict[str, Any]] = {}
    if data_file.exists():
        loaded = json.loads(data_file.read_text(encoding="utf-8"))
        normalize_books_titles(loaded)
        for item in loaded:
            existing[str(item["id"])] = item

    dest_parts = [p for p in re.split(r"[\\/]+", str(drive_dest or "").strip()) if p]
    cat_name = dest_parts[-1] if dest_parts else str(drive_dest)
    valid_pdf_names, valid_pdf_ids, _ = _scan_existing_pdfs(Path(drive_dest)) if skip_downloaded else (set(), set(), {})

    touched_ids: list[str] = []
    skipped_downloaded = 0

    for item in ext_books:
        bid = str(item.get("id") or "")
        if not bid:
            continue
        old = existing.get(bid)
        if skip_downloaded and old and old.get("status") == "downloaded":
            lp = old.get("local_path") or ""
            fn = (old.get("file_name") or "").lower()
            if (lp and Path(lp).exists()) or (fn and fn in valid_pdf_names) or (bid in valid_pdf_ids):
                skipped_downloaded += 1
                continue

        if old:
            if old.get("status") == "downloaded" and old.get("local_path") and Path(old["local_path"]).exists():
                item["status"] = old["status"]
                item["local_path"] = old["local_path"]
            if not item.get("thumb_url") and old.get("thumb_url"):
                item["thumb_url"] = old["thumb_url"]

        item["drive_dest"] = str(drive_dest)
        item["category"] = cat_name
        existing[bid] = item
        touched_ids.append(bid)

    ordered = sorted(
        existing.values(),
        key=lambda x: (x.get("page", 0), int(x["id"]) if str(x.get("id", "")).isdigit() else 0, str(x.get("id", ""))),
    )
    assign_unique_filenames(ordered)
    save_outputs(ordered, project_dir, drive_dest, export_excel=True)
    return {
        "mode": source_type,
        "source_title": source_title,
        "max_page": 1,
        "total_books": len(ordered),
        "extracted_count": len(ext_books),
        "touched_ids": touched_ids,
        "skipped_downloaded": skipped_downloaded,
        "stopped": False,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Quét danh sách PDF dilib.vn & giải mã link Drive")
    parser.add_argument("--category-url", "--url", dest="category_url", default=DEFAULT_CATEGORY_URL, help="URL chuyên mục hoặc sách lẻ")
    parser.add_argument("--start-page", type=int, default=1, help="Trang bắt đầu")
    parser.add_argument("--end-page", type=int, default=0, help="Trang kết thúc (0 = tự nhận diện)")
    parser.add_argument("--workers", type=int, default=8, help="Số luồng giải mã link chi tiết")
    parser.add_argument("--drive-dest", default=DEFAULT_DRIVE_DEST, help="Thư mục Drive đích")
    args = parser.parse_args()

    project_dir = Path(__file__).resolve().parent
    crawl_target(
        target_url=args.category_url,
        project_dir=project_dir,
        drive_dest=args.drive_dest,
        start_page=args.start_page,
        end_page=args.end_page,
        workers=args.workers,
    )


if __name__ == "__main__":
    main()
