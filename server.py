"""Web server nội bộ phục vụ giao diện tải sách, nhận link, theo dõi tiến trình và mở thư mục lưu."""

from __future__ import annotations

import argparse
import base64
import glob
import json
import os
import re
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
import webbrowser
from concurrent.futures import ThreadPoolExecutor, as_completed
from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from crawler import (
    DEFAULT_CATEGORY_URL,
    DEFAULT_DRIVE_DEST,
    crawl_target,
    merge_external_books,
    normalize_books_titles,
    resolve_book_links,
    save_outputs,
)
from downloader import _extract_drive_id, _has_downloadable_link, download_books, download_single_pdf
from external_importer import (
    detect_external_source_type,
    entries_to_book_records,
    fetch_external_source_title,
    parse_imported_content,
)
from pdf_compressor import compress_directory

PROJECT_DIR = Path(__file__).resolve().parent
WEB_DIR = PROJECT_DIR / "web"
DATA_FILE = PROJECT_DIR / "data" / "books.json"
LINKS_FILE = PROJECT_DIR / "data" / "saved_links.json"
CRAWL_CHECKPOINT_FILE = PROJECT_DIR / "data" / "crawl_checkpoint.json"
LINKS_LOCK = threading.Lock()
DRIVE_ROOT = Path(DEFAULT_DRIVE_DEST).parent


def _read_crawl_checkpoint() -> dict[str, Any] | None:
    if not CRAWL_CHECKPOINT_FILE.exists():
        return None
    try:
        data = json.loads(CRAWL_CHECKPOINT_FILE.read_text(encoding="utf-8"))
        if isinstance(data, dict) and data.get("can_resume") and int(data.get("next_page") or 0) > 0:
            return data
    except Exception:
        pass
    return None


def _write_crawl_checkpoint(data: dict[str, Any] | None) -> dict[str, Any] | None:
    CRAWL_CHECKPOINT_FILE.parent.mkdir(parents=True, exist_ok=True)
    if not data:
        payload: dict[str, Any] = {"can_resume": False}
    else:
        payload = dict(data)
    CRAWL_CHECKPOINT_FILE.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    return payload if payload.get("can_resume") else None

SLUG_TITLE_MAP = {
    "ton-giao-tam-linh": "Tôn Giáo - Tâm Linh",
}

STATE_LOCK = threading.Lock()
STOP_EVENT = threading.Event()
STATE: dict[str, Any] = {
    "running": False,
    "phase": "idle",
    "message": "Sẵn sàng nhận link tải mới.",
    "url": DEFAULT_CATEGORY_URL,
    "drive_dest": DEFAULT_DRIVE_DEST,
    "page": 0,
    "max_page": 0,
    "download_current": 0,
    "download_total": 0,
    "download_done": 0,
    "download_error": 0,
    "crawl_resume": _read_crawl_checkpoint(),
}


_DRIVEFS_CACHE: dict[str, Any] = {"ts": 0.0, "index": None}
_DRIVEFS_CACHE_LOCK = threading.Lock()


def _build_drivefs_index(ttl_seconds: float = 15.0) -> dict[str, Any]:
    """Đọc metadata DriveFS (read-only, có cache ngắn) để ánh xạ file đã đồng bộ sang link Google Drive thực tế."""
    now = time.time()
    with _DRIVEFS_CACHE_LOCK:
        cached = _DRIVEFS_CACHE.get("index")
        if cached is not None and (now - float(_DRIVEFS_CACHE.get("ts") or 0.0)) < ttl_seconds:
            return cached

    by_parent_and_name: dict[tuple[str, str], str] = {}
    by_name: dict[str, str] = {}
    pattern = os.path.expandvars(r"%LOCALAPPDATA%\Google\DriveFS\*\metadata_sqlite_db")
    for db_path in glob.glob(pattern):
        try:
            conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=0.8)
            try:
                rows = conn.execute(
                    """
                    SELECT i.id, i.local_title, p.local_title
                    FROM items i
                    LEFT JOIN stable_parents sp ON i.stable_id = sp.item_stable_id
                    LEFT JOIN items p ON sp.parent_stable_id = p.stable_id
                    WHERE i.trashed = 0 AND i.is_folder = 0 AND i.local_title IS NOT NULL
                    """
                ).fetchall()
                for cloud_id, title, parent_title in rows:
                    if not cloud_id or not title:
                        continue
                    t_key = title.strip().lower()
                    if parent_title:
                        by_parent_and_name[(parent_title.strip().lower(), t_key)] = cloud_id
                    by_name.setdefault(t_key, cloud_id)
            finally:
                conn.close()
        except Exception:
            continue
    result = {"by_parent_and_name": by_parent_and_name, "by_name": by_name}
    with _DRIVEFS_CACHE_LOCK:
        _DRIVEFS_CACHE["ts"] = time.time()
        _DRIVEFS_CACHE["index"] = result
    return result


def _lookup_drivefs_url(index: dict[str, Any], local_path: str) -> str:
    if not index or not local_path:
        return ""
    p = Path(local_path)
    name_key = p.name.strip().lower()
    parent_key = p.parent.name.strip().lower() if p.parent else ""
    cloud_id = index.get("by_parent_and_name", {}).get((parent_key, name_key)) or index.get("by_name", {}).get(name_key)
    return f"https://drive.google.com/file/d/{cloud_id}/view" if cloud_id else ""


def _read_books() -> list[dict[str, Any]]:
    if not DATA_FILE.exists():
        return []
    try:
        books = json.loads(DATA_FILE.read_text(encoding="utf-8"))
        if normalize_books_titles(books):
            save_outputs(books, PROJECT_DIR, STATE.get("drive_dest") or DEFAULT_DRIVE_DEST, export_excel=False)
        return books
    except Exception:
        return []


def _sanitize_folder_name(name: str) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*]+', " ", (name or "").strip())
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .")
    return cleaned


def _suggest_folder_name_from_url(url: str) -> str:
    clean_url = (url or "").strip()
    if clean_url and detect_external_source_type(clean_url) is not None:
        ext_title = fetch_external_source_title(clean_url)
        cleaned_ext = _sanitize_folder_name(ext_title)
        if cleaned_ext:
            return cleaned_ext
    parsed = urllib.parse.urlparse(clean_url)
    parts = [p for p in parsed.path.split("/") if p]
    slug = ""
    if "thu-vien" in parts:
        idx = parts.index("thu-vien")
        if idx + 1 < len(parts):
            slug = parts[idx + 1]
    elif parts:
        slug = parts[-1]
        slug = re.sub(r"-\d+\.html?$", "", slug, flags=re.IGNORECASE)
    slug = slug.strip().lower()
    if slug in SLUG_TITLE_MAP:
        return SLUG_TITLE_MAP[slug]
    if slug and slug not in ("edit", "view", "preview", "pub", "htmlview", "mobilebasic"):
        words = [w for w in re.split(r"[-_]+", slug) if w]
        if words:
            return _sanitize_folder_name(" ".join(w.capitalize() for w in words))
    return "Sách Mới"


def _list_drive_folders() -> list[dict[str, str]]:
    folders: list[dict[str, str]] = []
    seen: set[str] = set()
    if DRIVE_ROOT.exists() and DRIVE_ROOT.is_dir():
        try:
            for item in sorted(DRIVE_ROOT.iterdir(), key=lambda p: p.name.lower()):
                if item.is_dir() and not item.name.startswith("."):
                    p_str = str(item)
                    folders.append({"name": item.name, "path": p_str})
                    seen.add(p_str.lower())
        except Exception:
            pass
    if DEFAULT_DRIVE_DEST.lower() not in seen:
        folders.insert(0, {"name": Path(DEFAULT_DRIVE_DEST).name, "path": DEFAULT_DRIVE_DEST})
    return folders


def _browse_windows_folder(initial_dir: str) -> str:
    init = initial_dir if initial_dir and Path(initial_dir).exists() else (str(DRIVE_ROOT) if DRIVE_ROOT.exists() else str(PROJECT_DIR))
    script = (
        "import tkinter as tk, tkinter.filedialog as fd; "
        "r = tk.Tk(); r.withdraw(); r.attributes('-topmost', True); "
        f"p = fd.askdirectory(initialdir={json.dumps(init)}, title='Chọn thư mục lưu sách'); "
        "print(p or '')"
    )
    res = subprocess.run(
        [sys.executable, "-c", script],
        capture_output=True,
        text=True,
        timeout=120,
    )
    return (res.stdout or "").strip()


def _read_saved_links() -> list[dict[str, Any]]:
    with LINKS_LOCK:
        if not LINKS_FILE.exists():
            return []
        try:
            return json.loads(LINKS_FILE.read_text(encoding="utf-8"))
        except Exception:
            return []


def _write_saved_links(links: list[dict[str, Any]]) -> None:
    LINKS_FILE.parent.mkdir(parents=True, exist_ok=True)
    LINKS_FILE.write_text(json.dumps(links, ensure_ascii=False, indent=2), encoding="utf-8")
    (WEB_DIR / "saved_links_data.js").write_text(
        "window.SAVED_LINKS_DATA = " + json.dumps(links, ensure_ascii=False) + ";\n",
        encoding="utf-8",
    )


def _upsert_saved_link(
    url: str,
    drive_dest: str,
    label: str = "",
    max_page: int = 0,
    total_books: int = 0,
    status: str = "saved",
) -> list[dict[str, Any]]:
    clean_url = url.strip()
    if not clean_url:
        return _read_saved_links()
    with LINKS_LOCK:
        if LINKS_FILE.exists():
            try:
                links: list[dict[str, Any]] = json.loads(LINKS_FILE.read_text(encoding="utf-8"))
            except Exception:
                links = []
        else:
            links = []
        now_str = time.strftime("%Y-%m-%d %H:%M:%S")
        existing = next((x for x in links if x.get("url") == clean_url), None)
        if existing:
            existing["drive_dest"] = drive_dest or existing.get("drive_dest", DEFAULT_DRIVE_DEST)
            if label:
                existing["label"] = label
            if max_page:
                existing["max_page"] = max_page
            if total_books:
                existing["total_books"] = total_books
            existing["status"] = status
            existing["updated_at"] = now_str
        else:
            links.insert(
                0,
                {
                    "id": str(int(time.time() * 1000)),
                    "url": clean_url,
                    "label": label or clean_url.rstrip("/").split("/")[-1] or clean_url,
                    "drive_dest": drive_dest or DEFAULT_DRIVE_DEST,
                    "max_page": max_page,
                    "total_books": total_books,
                    "status": status,
                    "updated_at": now_str,
                },
            )
        _write_saved_links(links)
        return links


def _delete_saved_link(link_id: str, url: str = "") -> list[dict[str, Any]]:
    with LINKS_LOCK:
        if LINKS_FILE.exists():
            try:
                links = json.loads(LINKS_FILE.read_text(encoding="utf-8"))
            except Exception:
                links = []
        else:
            links = []
        links = [
            x
            for x in links
            if x.get("id") != link_id and (not url or x.get("url") != url)
        ]
        _write_saved_links(links)
        return links


def _update_state(**kwargs: Any) -> None:
    with STATE_LOCK:
        STATE.update(kwargs)


def _on_download_progress(info: dict[str, Any]) -> None:
    _update_state(
        phase="downloading",
        download_current=info.get("current", 0),
        download_total=info.get("total", 0),
        download_done=info.get("done", 0),
        download_error=info.get("error", 0),
        message=info.get("message", "Đang tải PDF..."),
    )


def _run_pipeline(
    url: str,
    drive_dest: str,
    start_page: int,
    end_page: int,
    auto_download: bool,
    download_all: bool,
    auto_compress: bool = True,
    compress_min_mb: float = 3.0,
    workers: int = 6,
    skip_downloaded: bool = True,
) -> None:
    try:
        _upsert_saved_link(url=url, drive_dest=drive_dest, status="running")

        def on_crawl(info: dict[str, Any]) -> None:
            cur_page = int(info.get("page", 0) or 0)
            m_page = int(info.get("max_page", 0) or 0)
            _update_state(
                phase="crawling",
                page=cur_page,
                max_page=m_page,
                message=info.get("message", "Đang quét danh sách..."),
            )
            if cur_page > 0 and m_page > 0:
                next_p = cur_page + 1 if cur_page < m_page else 0
                if next_p > 0 and (end_page <= 0 or next_p <= end_page):
                    cp = _write_crawl_checkpoint(
                        {
                            "can_resume": True,
                            "url": url,
                            "drive_dest": drive_dest,
                            "last_page": cur_page,
                            "next_page": next_p,
                            "max_page": m_page,
                            "end_page": end_page,
                            "auto_download": auto_download,
                            "auto_compress": auto_compress,
                            "skip_downloaded": skip_downloaded,
                            "workers": workers,
                        }
                    )
                    _update_state(crawl_resume=cp)

        crawl_res = crawl_target(
            target_url=url,
            project_dir=PROJECT_DIR,
            drive_dest=drive_dest,
            start_page=start_page,
            end_page=end_page,
            workers=max(4, min(25, workers)),
            progress_cb=on_crawl,
            stop_event=STOP_EVENT,
            skip_downloaded=skip_downloaded,
        )

        if crawl_res.get("stopped") or STOP_EVENT.is_set():
            m_page = int(crawl_res.get("max_page", 1) or 1)
            last_p = int(crawl_res.get("last_page", 0) or STATE.get("page", 0) or 0)
            next_p = int(crawl_res.get("resume_page") or (last_p + 1 if last_p > 0 else start_page) or 1)
            can_res = next_p > 0 and next_p <= m_page and (end_page <= 0 or next_p <= end_page)
            cp = (
                _write_crawl_checkpoint(
                    {
                        "can_resume": True,
                        "url": url,
                        "drive_dest": drive_dest,
                        "last_page": last_p,
                        "next_page": next_p,
                        "max_page": m_page,
                        "end_page": end_page,
                        "auto_download": auto_download,
                        "auto_compress": auto_compress,
                        "skip_downloaded": skip_downloaded,
                        "workers": workers,
                    }
                )
                if can_res
                else _write_crawl_checkpoint(None)
            )
            _upsert_saved_link(
                url=url,
                drive_dest=drive_dest,
                max_page=m_page,
                total_books=crawl_res.get("total_books", 0),
                status="stopped",
            )
            resume_hint = (
                f" Bấm 'Tiếp tục quét' để quét tiếp từ trang {next_p}/{m_page}."
                if cp
                else " Bấm 'Tiếp tục tải' để tải các file còn lại."
            )
            _update_state(
                running=False,
                phase="stopped",
                crawl_resume=cp,
                message=(
                    f"Đã dừng quét ở trang {last_p}/{m_page} ({crawl_res.get('total_books', 0)} sách đã lưu)."
                    + resume_hint
                ),
            )
            return

        _write_crawl_checkpoint(None)
        _update_state(crawl_resume=None)

        if auto_download:
            _update_state(
                phase="downloading",
                message="Đang tải nhanh PDF về Drive & tự động nén giữ chất lượng...",
                download_current=0,
                download_total=0,
                download_done=0,
                download_error=0,
            )

            touched = set(crawl_res.get("touched_ids", []))
            extra_linked = _get_auto_downloadable_ids(_read_books())
            target_ids = None if download_all else (touched | extra_linked)
            dl_res = download_books(
                project_dir=PROJECT_DIR,
                dest_dir=Path(drive_dest),
                workers=max(1, min(25, workers)),
                target_ids=target_ids,
                progress_cb=_on_download_progress,
                auto_compress=auto_compress,
                compress_min_mb=compress_min_mb,
                stop_event=STOP_EVENT,
            )
            if dl_res.get("stopped") or STOP_EVENT.is_set():
                _upsert_saved_link(
                    url=url,
                    drive_dest=drive_dest,
                    max_page=crawl_res.get("max_page", 1),
                    total_books=crawl_res.get("total_books", 0),
                    status="stopped",
                )
                _update_state(
                    running=False,
                    phase="stopped",
                    download_current=dl_res.get("done", 0) + dl_res.get("error", 0),
                    download_total=dl_res.get("total", 0),
                    download_done=dl_res.get("done", 0),
                    download_error=dl_res.get("error", 0),
                    message=(
                        f"Đã tạm dừng! Đã tải {dl_res.get('done', 0)} file • "
                        f"Còn lại {dl_res.get('remaining', 0)} file. Bấm 'Tiếp tục tải' để tải hoàn tất."
                    ),
                )
                return
            _upsert_saved_link(
                url=url,
                drive_dest=drive_dest,
                label=str(crawl_res.get("source_title") or ""),
                max_page=crawl_res.get("max_page", 1),
                total_books=crawl_res.get("total_books", 0),
                status="done",
            )
            skipped_cnt = crawl_res.get("skipped_downloaded", 0)
            skip_txt = f" • Bỏ qua đã tải: {skipped_cnt}" if skipped_cnt else ""
            extracted_cnt = crawl_res.get("extracted_count")
            source_summary = (
                f"Đã trích xuất {extracted_cnt} tài liệu"
                if extracted_cnt is not None
                else f"nhận diện {crawl_res.get('max_page', 1)} trang"
            )
            _update_state(
                running=False,
                phase="done",
                download_current=dl_res.get("total", 0),
                download_total=dl_res.get("total", 0),
                download_done=dl_res.get("done", 0),
                download_error=dl_res.get("error", 0),
                message=(
                    f"Hoàn tất! Tổng {crawl_res.get('total_books', 0)} sách "
                    f"({source_summary}{skip_txt}) • "
                    f"Tải mới: {dl_res.get('done', 0)} thành công, {dl_res.get('error', 0)} lỗi."
                ),
            )
        else:
            _upsert_saved_link(
                url=url,
                drive_dest=drive_dest,
                label=str(crawl_res.get("source_title") or ""),
                max_page=crawl_res.get("max_page", 1),
                total_books=crawl_res.get("total_books", 0),
                status="crawled",
            )
            skipped_cnt = crawl_res.get("skipped_downloaded", 0)
            skip_txt = f" • Bỏ qua đã tải: {skipped_cnt}" if skipped_cnt else ""
            extracted_cnt = crawl_res.get("extracted_count")
            if extracted_cnt is not None:
                msg_done = f"Đã trích xuất xong {extracted_cnt} tài liệu • Tổng kho: {crawl_res.get('total_books', 0)} sách{skip_txt}."
            else:
                msg_done = f"Đã quét xong {crawl_res.get('max_page', 1)} trang • Tổng {crawl_res.get('total_books', 0)} sách{skip_txt}."
            _update_state(
                running=False,
                phase="done",
                message=msg_done,
            )
    except Exception as exc:
        _upsert_saved_link(url=url, drive_dest=drive_dest, status="error")
        _update_state(running=False, phase="error", message=f"Lỗi xử lý: {exc}")


def _get_auto_downloadable_ids(books: list[dict[str, Any]]) -> set[str]:
    """Trả về tập ID các sách chưa tải xong nhưng đã có link tải hoặc link Google Drive."""
    ids: set[str] = set()
    for b in books:
        bid = str(b.get("id") or "").strip()
        if not bid:
            continue
        local_ok = bool(b.get("local_path")) and Path(b["local_path"]).exists()
        if b.get("status") == "downloaded" and local_ok:
            continue
        if not _has_downloadable_link(b):
            continue
        err_msg = str(b.get("error") or "")
        if b.get("status") == "error" and "Định dạng không hợp lệ" in err_msg:
            continue
        ids.add(bid)
    return ids


def _auto_download_existing_linked_books() -> None:
    """Tự động tải ngầm các sách đã có link tải/Google Drive nhưng chưa tải xong khi mở web."""
    try:
        books = _read_books()
        target_ids = _get_auto_downloadable_ids(books)
        if not target_ids:
            return
        with STATE_LOCK:
            if STATE["running"]:
                return
            STOP_EVENT.clear()
            drive_dest = str(STATE.get("drive_dest") or DEFAULT_DRIVE_DEST).strip()
            STATE.update(
                {
                    "running": True,
                    "phase": "downloading",
                    "drive_dest": drive_dest,
                    "download_current": 0,
                    "download_total": len(target_ids),
                    "download_done": 0,
                    "download_error": 0,
                    "message": f"Tự động phát hiện {len(target_ids)} sách đã có link tải/Drive — đang tự động tải về...",
                }
            )
        _run_download_only_task(
            drive_dest=drive_dest,
            auto_compress=True,
            compress_min_mb=3.0,
            workers=25,
            pending_only=True,
            target_ids=target_ids,
        )
    except Exception as exc:
        print(f"[AUTO-DL] Lỗi tự động tải sách có link: {exc}")


def _reset_stale_book_links(book: dict[str, Any]) -> None:
    """Xóa các trường link cũ bị lỗi/cũ để resolve_book_links quét lại từ đầu (giữ nguyên link nguồn ngoài dilib.vn)."""
    detail_url = str(book.get("detail_url") or "")
    is_external = bool(book.get("source_type")) or (bool(detail_url) and "dilib.vn" not in detail_url.lower())
    if is_external:
        book.pop("error", None)
        book["status"] = "pending"
        return
    for key in (
        "hex_id",
        "download_url",
        "drive_url",
        "drive_id",
        "direct_pdf_url",
        "epub_hex_id",
        "epub_download_url",
        "epub_drive_url",
        "epub_drive_id",
        "audio_url",
        "audio_urls",
        "error",
    ):
        book.pop(key, None)
    book["status"] = "pending"


def _run_rescan_and_download_errors_task(
    target_ids: set[str],
    drive_dest: str,
    auto_compress: bool = True,
    compress_min_mb: float = 3.0,
    workers: int = 25,
) -> None:
    """Quét lại trang chi tiết của danh sách sách lỗi rồi mới tải lại."""
    try:
        books = _read_books()
        targets = [b for b in books if str(b.get("id") or "") in target_ids]
        total = len(targets)
        if not total:
            _update_state(running=False, phase="done", message="Không có sách nào để quét và tải lại.")
            return

        for b in targets:
            _reset_stale_book_links(b)

        scan_workers = max(1, min(16, workers, total))
        scanned = 0
        _update_state(
            running=True,
            phase="crawling",
            drive_dest=drive_dest,
            crawl_current=0,
            crawl_total=total,
            download_current=0,
            download_total=total,
            download_done=0,
            download_error=0,
            message=f"Đang quét lại link chi tiết cho {total} sách lỗi...",
        )

        with ThreadPoolExecutor(max_workers=scan_workers) as pool:
            futures = {}
            for b in targets:
                if STOP_EVENT.is_set():
                    break
                futures[pool.submit(resolve_book_links, b)] = b
            for fut in as_completed(futures):
                if STOP_EVENT.is_set():
                    break
                try:
                    fut.result()
                except Exception as exc:
                    futures[fut]["error"] = f"Lỗi quét lại link: {exc}"
                scanned += 1
                _update_state(
                    crawl_current=scanned,
                    crawl_total=total,
                    message=f"Đang quét lại link lỗi {scanned}/{total}...",
                )

        if STOP_EVENT.is_set():
            save_outputs(books, PROJECT_DIR, drive_dest, export_excel=False)
            _update_state(
                running=False,
                phase="stopped",
                message=f"Đã tạm dừng khi đang quét lại link ({scanned}/{total}).",
            )
            return

        save_outputs(books, PROJECT_DIR, drive_dest, export_excel=False)
        _update_state(
            phase="downloading",
            crawl_current=total,
            crawl_total=total,
            download_current=0,
            download_total=total,
            message=f"Quét lại xong {total} link! Đang bắt đầu tải lại...",
        )
        _run_download_only_task(
            drive_dest=drive_dest,
            auto_compress=auto_compress,
            compress_min_mb=compress_min_mb,
            workers=workers,
            pending_only=False,
            target_ids=target_ids,
        )
    except Exception as exc:
        _update_state(running=False, phase="error", message=f"Lỗi khi quét & tải lại link lỗi: {exc}")


def _run_download_only_task(
    drive_dest: str,
    auto_compress: bool = True,
    compress_min_mb: float = 3.0,
    workers: int = 25,
    pending_only: bool = True,
    target_ids: set[str] | None = None,
) -> None:
    try:
        dl_res = download_books(
            project_dir=PROJECT_DIR,
            dest_dir=Path(drive_dest),
            workers=max(1, min(25, workers)),
            target_ids=target_ids,
            progress_cb=_on_download_progress,
            auto_compress=auto_compress,
            compress_min_mb=compress_min_mb,
            stop_event=STOP_EVENT,
            pending_only=pending_only,
        )
        if dl_res.get("stopped") or STOP_EVENT.is_set():
            _update_state(
                running=False,
                phase="stopped",
                download_current=dl_res.get("done", 0) + dl_res.get("error", 0),
                download_total=dl_res.get("total", 0),
                download_done=dl_res.get("done", 0),
                download_error=dl_res.get("error", 0),
                message=(
                    f"Đã tạm dừng! Đã tải {dl_res.get('done', 0)} file • "
                    f"Còn lại {dl_res.get('remaining', 0)} file. Bấm 'Tiếp tục tải' để hoàn tất."
                ),
            )
            return
        _update_state(
            running=False,
            phase="done",
            download_current=dl_res.get("total", 0),
            download_total=dl_res.get("total", 0),
            download_done=dl_res.get("done", 0),
            download_error=dl_res.get("error", 0),
            message=(
                f"Tải tự động hoàn tất! Xử lý {dl_res.get('total', 0)} sách • "
                f"Thành công/Bỏ qua: {dl_res.get('done', 0)} • Lỗi: {dl_res.get('error', 0)}."
            ),
        )
    except Exception as exc:
        _update_state(running=False, phase="error", message=f"Lỗi khi tải sách đã quét: {exc}")


def _run_compress_task(drive_dest: str, min_size_mb: float) -> None:
    try:
        stats = compress_directory(Path(drive_dest), min_size_mb=min_size_mb, workers=2)
        _update_state(
            running=False,
            phase="done",
            message=(
                f"Nén an toàn hoàn tất: {stats['compressed']}/{stats['total']} file giảm dung lượng "
                f"(tiết kiệm {stats['saved_mb']} MB, giữ nguyên chất lượng đọc)."
            ),
        )
    except Exception as exc:
        _update_state(running=False, phase="error", message=f"Lỗi khi nén PDF: {exc}")


def _count_book_audio_files(b: dict[str, Any]) -> int:
    paths = b.get("audio_paths")
    if isinstance(paths, list) and paths:
        return len(paths)
    if b.get("audio_path"):
        return 1
    lp = str(b.get("local_path") or "").lower()
    if lp.endswith((".mp3", ".m4a", ".ogg", ".wav", ".aac")):
        return 1
    return 0


def _has_book_audio(b: dict[str, Any]) -> bool:
    return bool(
        _count_book_audio_files(b) > 0
        or b.get("audio_url")
        or (isinstance(b.get("audio_urls"), list) and len(b["audio_urls"]) > 0)
    )


def _has_book_pdf(b: dict[str, Any]) -> bool:
    lp = str(b.get("local_path") or "").lower()
    return bool(
        lp.endswith(".pdf")
        or b.get("direct_pdf_url")
        or b.get("drive_id")
        or b.get("drive_url")
        or b.get("hex_id")
        or b.get("file_size_bytes")
    )


def _has_book_epub(b: dict[str, Any]) -> bool:
    ep = str(b.get("epub_path") or "").lower()
    return bool(
        ep.endswith(".epub")
        or b.get("epub_download_url")
        or b.get("epub_drive_url")
        or b.get("epub_drive_id")
        or b.get("epub_hex_id")
    )


def _is_intro_no_file(b: dict[str, Any]) -> bool:
    st = b.get("status")
    is_err = st in ("error", "no_link") or bool(b.get("error"))
    return bool(is_err and not _has_book_pdf(b) and not _has_book_audio(b) and not _has_book_epub(b))


def _compute_book_counts(books: list[dict[str, Any]]) -> dict[str, int]:
    done = 0
    err = 0
    pending = 0
    audio_files = 0
    audio_books = 0
    audio_pdf_books = 0
    epub_books = 0
    epub_downloaded = 0
    intro_no_file_books = 0
    for b in books:
        st = b.get("status")
        if st == "downloaded":
            done += 1
        elif st in ("error", "no_link") or bool(b.get("error")):
            err += 1
        else:
            pending += 1
        af = _count_book_audio_files(b)
        audio_files += af
        has_aud = _has_book_audio(b)
        if has_aud:
            audio_books += 1
            if _has_book_pdf(b):
                audio_pdf_books += 1
        if _has_book_epub(b):
            epub_books += 1
        if b.get("epub_path"):
            epub_downloaded += 1
        if _is_intro_no_file(b):
            intro_no_file_books += 1
    return {
        "total_books": len(books),
        "downloaded_books": done,
        "pending_books": pending,
        "error_books": err,
        "audio_files": audio_files,
        "audio_books": audio_books,
        "audio_pdf_books": audio_pdf_books,
        "epub_books": epub_books,
        "epub_downloaded": epub_downloaded,
        "intro_no_file_books": intro_no_file_books,
    }


class AppHandler(SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        return

    def end_headers(self) -> None:
        path_only = self.path.split("?", 1)[0].lower()
        if path_only == "/" or path_only.endswith((".html", ".js", ".css")):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _send_json(self, payload: Any, status: int = HTTPStatus.OK) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def do_GET(self) -> None:
        path_only = self.path.split("?", 1)[0]
        if path_only == "/api/status":
            books = _read_books()
            with STATE_LOCK:
                snapshot = dict(STATE)
                if not snapshot.get("crawl_resume"):
                    snapshot["crawl_resume"] = _read_crawl_checkpoint()
            snapshot.update(_compute_book_counts(books))
            self._send_json(snapshot)
            return

        if path_only == "/api/books":
            books = _read_books()
            drive_index = _build_drivefs_index()
            if drive_index:
                dest_default = STATE.get("drive_dest") or DEFAULT_DRIVE_DEST
                for b in books:
                    if not b.get("saved_drive_url"):
                        lp = b.get("local_path") or (
                            str(Path(dest_default) / b["file_name"]) if b.get("file_name") else ""
                        )
                        if lp:
                            resolved = _lookup_drivefs_url(drive_index, lp)
                            if resolved:
                                b["saved_drive_url"] = resolved
            self._send_json(books)
            return

        if path_only == "/api/links":
            self._send_json(_read_saved_links())
            return

        if path_only == "/api/folders":
            self._send_json({"ok": True, "root": str(DRIVE_ROOT), "folders": _list_drive_folders()})
            return

        if path_only == "/api/errors":
            books = _read_books()
            errs = [
                {
                    "id": b.get("id", ""),
                    "title": b.get("raw_title") or b.get("title") or "",
                    "detail_url": b.get("detail_url", ""),
                    "download_url": b.get("download_url", ""),
                    "drive_url": b.get("drive_url", ""),
                    "category": b.get("category", ""),
                    "drive_dest": b.get("drive_dest", ""),
                    "status": b.get("status", ""),
                    "error": b.get("error") or ("Không tìm thấy link tải trên trang" if b.get("status") == "no_link" else ""),
                }
                for b in books
                if b.get("status") in ("error", "no_link") or b.get("error")
            ]
            self._send_json({"ok": True, "total": len(errs), "items": errs})
            return

        super().do_GET()

    def do_POST(self) -> None:
        path_only = self.path.split("?", 1)[0]
        if path_only == "/api/start":
            try:
                body = self._read_json_body()
            except Exception:
                self._send_json({"ok": False, "error": "Dữ liệu JSON không hợp lệ"}, HTTPStatus.BAD_REQUEST)
                return

            url = str(body.get("url") or "").strip()
            drive_dest = str(body.get("drive_dest") or DEFAULT_DRIVE_DEST).strip()
            start_page = max(1, int(body.get("start_page") or 1))
            end_page = max(0, int(body.get("end_page") or 0))
            auto_download = bool(body.get("auto_download", True))
            download_all = bool(body.get("download_all", False))
            auto_compress = bool(body.get("auto_compress", True))
            compress_min_mb = max(0.5, float(body.get("compress_min_mb") or 3.0))
            workers = max(1, min(25, int(body.get("workers") or 25)))
            skip_downloaded = bool(body.get("skip_downloaded", True))

            if not url.startswith(("http://", "https://")):
                self._send_json({"ok": False, "error": "Vui lòng nhập link hợp lệ (bắt đầu bằng http:// hoặc https://)."}, HTTPStatus.BAD_REQUEST)
                return

            try:
                Path(drive_dest).mkdir(parents=True, exist_ok=True)
            except Exception as exc:
                self._send_json({"ok": False, "error": f"Không thể tạo thư mục lưu '{drive_dest}': {exc}"}, HTTPStatus.BAD_REQUEST)
                return

            with STATE_LOCK:
                if STATE["running"]:
                    self._send_json({"ok": False, "error": "Đang có tác vụ chạy, vui lòng đợi hoặc bấm Dừng tải."}, HTTPStatus.CONFLICT)
                    return
                STOP_EVENT.clear()
                STATE.update(
                    {
                        "running": True,
                        "phase": "crawling",
                        "message": "Đang khởi tạo quét link...",
                        "url": url,
                        "drive_dest": drive_dest,
                        "page": 0,
                        "max_page": 0,
                        "download_current": 0,
                        "download_total": 0,
                        "download_done": 0,
                        "download_error": 0,
                    }
                )

            t = threading.Thread(
                target=_run_pipeline,
                args=(url, drive_dest, start_page, end_page, auto_download, download_all, auto_compress, compress_min_mb, workers, skip_downloaded),
                daemon=True,
            )
            t.start()
            self._send_json({"ok": True, "message": "Đã bắt đầu xử lý."})
            return

        if path_only == "/api/import-content":
            try:
                body = self._read_json_body()
            except Exception:
                self._send_json({"ok": False, "error": "Dữ liệu JSON không hợp lệ"}, HTTPStatus.BAD_REQUEST)
                return

            mode = str(body.get("mode") or "auto").strip().lower()
            content = str(body.get("content") or "")
            file_name = str(body.get("file_name") or "").strip()
            file_b64 = str(body.get("file_b64") or "").strip()
            source_url = str(body.get("source_url") or "").strip()
            source_name = str(body.get("source_name") or "").strip()
            drive_dest = str(body.get("drive_dest") or STATE.get("drive_dest") or DEFAULT_DRIVE_DEST).strip()
            auto_download = bool(body.get("auto_download", True))
            auto_compress = bool(body.get("auto_compress", True))
            skip_downloaded = bool(body.get("skip_downloaded", True))
            workers = max(1, min(25, int(body.get("workers") or 25)))

            file_bytes: bytes | None = None
            if file_b64:
                try:
                    if "," in file_b64 and file_b64.startswith("data:"):
                        file_b64 = file_b64.split(",", 1)[1]
                    file_bytes = base64.b64decode(file_b64)
                except Exception as exc:
                    self._send_json({"ok": False, "error": f"File tải lên không hợp lệ: {exc}"}, HTTPStatus.BAD_REQUEST)
                    return

            if not content.strip() and not file_bytes:
                self._send_json(
                    {"ok": False, "error": "Vui lòng dán bảng/link hoặc chọn file (.html, .docx, .xlsx, .txt) để nhập."},
                    HTTPStatus.BAD_REQUEST,
                )
                return

            try:
                Path(drive_dest).mkdir(parents=True, exist_ok=True)
            except Exception as exc:
                self._send_json({"ok": False, "error": f"Không thể tạo thư mục lưu '{drive_dest}': {exc}"}, HTTPStatus.BAD_REQUEST)
                return

            try:
                parsed_title, entries = parse_imported_content(
                    mode=mode,
                    content=content,
                    file_name=file_name,
                    file_bytes=file_bytes,
                    source_url=source_url,
                )
            except Exception as exc:
                self._send_json({"ok": False, "error": f"Lỗi phân tích nội dung: {exc}"}, HTTPStatus.BAD_REQUEST)
                return

            if not entries:
                self._send_json(
                    {
                        "ok": False,
                        "error": (
                            "Không tìm thấy link Google Drive / PDF / EPUB nào trong nội dung đã nhập. "
                            "Lưu ý: nếu copy từ Google Docs bị khóa copy, hãy mở file trên trình duyệt và bấm Ctrl+S lưu file .html rồi tải lên."
                        ),
                    },
                    HTTPStatus.BAD_REQUEST,
                )
                return

            final_title = source_name or parsed_title or (Path(file_name).stem if file_name else "Bảng tài liệu")
            ext_books = entries_to_book_records(
                entries=entries,
                source_url=source_url,
                source_type="imported_table",
                drive_dest=drive_dest,
                resolve_titles=True,
                workers=min(12, workers),
            )
            merge_res = merge_external_books(
                ext_books=ext_books,
                project_dir=PROJECT_DIR,
                drive_dest=drive_dest,
                skip_downloaded=skip_downloaded,
                source_type="imported_table",
                source_title=final_title,
            )

            if source_url.startswith(("http://", "https://")):
                _upsert_saved_link(
                    url=source_url,
                    drive_dest=drive_dest,
                    label=final_title,
                    max_page=1,
                    total_books=merge_res.get("extracted_count", 0),
                    status="running" if auto_download else "crawled",
                )

            touched_ids = set(merge_res.get("touched_ids", []))
            started_download = False
            if auto_download and touched_ids:
                with STATE_LOCK:
                    if not STATE["running"]:
                        STOP_EVENT.clear()
                        STATE.update(
                            {
                                "running": True,
                                "phase": "downloading",
                                "drive_dest": drive_dest,
                                "download_current": 0,
                                "download_total": len(touched_ids),
                                "download_done": 0,
                                "download_error": 0,
                                "message": f"Đã nhận diện {len(ext_books)} tài liệu từ '{final_title}' — đang tải {len(touched_ids)} file về Drive...",
                            }
                        )
                        started_download = True
                if started_download:
                    threading.Thread(
                        target=_run_download_only_task,
                        args=(drive_dest, auto_compress, 3.0, workers, False, touched_ids),
                        daemon=True,
                    ).start()

            skip_cnt = merge_res.get("skipped_downloaded", 0)
            msg = (
                f"Đã nhập {len(ext_books)} tài liệu từ '{final_title}'"
                + (f" (bỏ qua {skip_cnt} đã tải)" if skip_cnt else "")
                + (f" — đang tải {len(touched_ids)} file..." if started_download else ".")
            )
            self._send_json(
                {
                    "ok": True,
                    "source_title": final_title,
                    "extracted": len(ext_books),
                    "queued": len(touched_ids),
                    "skipped_downloaded": skip_cnt,
                    "downloading": started_download,
                    "message": msg,
                }
            )
            return

        if path_only == "/api/links":
            try:
                body = self._read_json_body()
            except Exception:
                self._send_json({"ok": False, "error": "Dữ liệu JSON không hợp lệ"}, HTTPStatus.BAD_REQUEST)
                return
            url = str(body.get("url") or "").strip()
            if not url.startswith(("http://", "https://")):
                self._send_json({"ok": False, "error": "Link không hợp lệ"}, HTTPStatus.BAD_REQUEST)
                return
            drive_dest = str(body.get("drive_dest") or DEFAULT_DRIVE_DEST).strip()
            label = str(body.get("label") or "").strip()
            links = _upsert_saved_link(url=url, drive_dest=drive_dest, label=label)
            self._send_json({"ok": True, "links": links})
            return

        if path_only == "/api/links/delete":
            try:
                body = self._read_json_body()
            except Exception:
                self._send_json({"ok": False, "error": "Dữ liệu JSON không hợp lệ"}, HTTPStatus.BAD_REQUEST)
                return
            links = _delete_saved_link(str(body.get("id") or ""), str(body.get("url") or ""))
            self._send_json({"ok": True, "links": links})
            return

        if path_only == "/api/resume-crawl":
            try:
                body = self._read_json_body()
            except Exception:
                body = {}
            cp = _read_crawl_checkpoint()
            if cp and cp.get("can_resume"):
                url = str(body.get("url") or cp.get("url") or "").strip()
                drive_dest = str(body.get("drive_dest") or cp.get("drive_dest") or DEFAULT_DRIVE_DEST).strip()
                start_page = max(1, int(cp.get("next_page") or 1))
                end_page = int(body.get("end_page") if body.get("end_page") is not None else (cp.get("end_page") or 0))
                max_page_hint = int(cp.get("max_page") or 0)
                auto_download = bool(body.get("auto_download", cp.get("auto_download", True)))
                auto_compress = bool(body.get("auto_compress", cp.get("auto_compress", True)))
                skip_downloaded = bool(body.get("skip_downloaded", cp.get("skip_downloaded", True)))
                workers = max(1, min(25, int(body.get("workers") or cp.get("workers") or 25)))
            else:
                url = str(body.get("url") or STATE.get("url") or "").strip()
                drive_dest = str(body.get("drive_dest") or STATE.get("drive_dest") or DEFAULT_DRIVE_DEST).strip()
                max_crawled_page = 0
                try:
                    if DATA_FILE.exists():
                        raw_books = json.loads(DATA_FILE.read_text(encoding="utf-8"))
                        if isinstance(raw_books, list):
                            max_crawled_page = max((int(b.get("page") or 0) for b in raw_books if isinstance(b, dict)), default=0)
                except Exception:
                    max_crawled_page = 0
                req_start = int(body.get("start_page") or 0)
                start_page = (max_crawled_page + 1) if max_crawled_page > 0 else req_start
                if not url or start_page <= 0:
                    self._send_json({"ok": False, "error": "Chưa có phiên quét tạm dừng hoặc trang đã quét trước đó để tiếp tục."}, HTTPStatus.BAD_REQUEST)
                    return
                end_page = int(body.get("end_page") or 0)
                max_page_hint = int(STATE.get("max_page") or 0)
                auto_download = bool(body.get("auto_download", True))
                auto_compress = bool(body.get("auto_compress", True))
                skip_downloaded = bool(body.get("skip_downloaded", True))
                workers = max(1, min(25, int(body.get("workers") or 25)))
            compress_min_mb = max(0.5, float(body.get("compress_min_mb") or 3.0))

            try:
                Path(drive_dest).mkdir(parents=True, exist_ok=True)
            except Exception as exc:
                self._send_json({"ok": False, "error": f"Không thể tạo thư mục lưu '{drive_dest}': {exc}"}, HTTPStatus.BAD_REQUEST)
                return

            with STATE_LOCK:
                if STATE["running"]:
                    self._send_json({"ok": False, "error": "Đang có tác vụ chạy, vui lòng đợi hoặc bấm Dừng."}, HTTPStatus.CONFLICT)
                    return
                STOP_EVENT.clear()
                STATE.update(
                    {
                        "running": True,
                        "phase": "crawling",
                        "message": f"Đang tiếp tục quét từ trang {start_page}/{max_page_hint or '?'}...",
                        "url": url,
                        "drive_dest": drive_dest,
                        "page": start_page,
                        "max_page": max_page_hint,
                        "download_current": 0,
                        "download_total": 0,
                        "download_done": 0,
                        "download_error": 0,
                    }
                )

            t = threading.Thread(
                target=_run_pipeline,
                args=(url, drive_dest, start_page, end_page, auto_download, False, auto_compress, compress_min_mb, workers, skip_downloaded),
                daemon=True,
            )
            t.start()
            self._send_json({"ok": True, "message": f"Đang tiếp tục quét từ trang {start_page}."})
            return

        if path_only == "/api/download-pending":
            try:
                body = self._read_json_body()
            except Exception:
                body = {}
            drive_dest = str(body.get("drive_dest") or STATE.get("drive_dest") or DEFAULT_DRIVE_DEST).strip()
            auto_compress = bool(body.get("auto_compress", True))
            compress_min_mb = max(0.5, float(body.get("compress_min_mb") or 3.0))
            workers = max(1, min(25, int(body.get("workers") or 25)))
            skip_downloaded = bool(body.get("skip_downloaded", True))
            pending_only = bool(body.get("pending_only", True))
            with STATE_LOCK:
                if STATE["running"]:
                    self._send_json({"ok": False, "error": "Đang có tác vụ chạy, vui lòng đợi hoặc bấm Dừng tải."}, HTTPStatus.CONFLICT)
                    return
                STOP_EVENT.clear()
                STATE.update(
                    {
                        "running": True,
                        "phase": "downloading",
                        "drive_dest": drive_dest,
                        "download_current": 0,
                        "download_total": 0,
                        "download_done": 0,
                        "download_error": 0,
                        "message": "Đang tiếp tục tải các file sách đang chờ đợi về Drive (tự bỏ qua file đã tải xong)...",
                    }
                )
            threading.Thread(
                target=_run_download_only_task,
                args=(drive_dest, auto_compress, compress_min_mb, workers, pending_only),
                daemon=True,
            ).start()
            self._send_json({"ok": True, "message": "Đã bắt đầu tiếp tục tải các file sách đang chờ."})
            return

        if path_only == "/api/rescan-download-errors":
            try:
                body = self._read_json_body()
            except Exception:
                body = {}
            drive_dest = str(body.get("drive_dest") or STATE.get("drive_dest") or DEFAULT_DRIVE_DEST).strip()
            auto_compress = bool(body.get("auto_compress", True))
            compress_min_mb = max(0.5, float(body.get("compress_min_mb") or 3.0))
            workers = max(1, min(25, int(body.get("workers") or 25)))
            raw_ids = body.get("book_ids")
            category_filter = str(body.get("category") or "").strip()

            books = _read_books()
            if isinstance(raw_ids, list) and len(raw_ids) > 0:
                wanted = {str(x).strip() for x in raw_ids if str(x).strip()}
                target_ids = {str(b.get("id") or "") for b in books if str(b.get("id") or "") in wanted}
            else:
                target_ids = set()
                for b in books:
                    bid = str(b.get("id") or "")
                    if not bid:
                        continue
                    is_err = b.get("status") in ("error", "no_link") or bool(b.get("error"))
                    if not is_err:
                        continue
                    if category_filter and category_filter != "all":
                        b_cat = str(b.get("category") or "").strip() or "Chưa phân loại"
                        if b_cat != category_filter:
                            continue
                    target_ids.add(bid)

            if not target_ids:
                self._send_json({"ok": False, "error": "Không có link lỗi nào được chọn để quét & tải lại."}, HTTPStatus.BAD_REQUEST)
                return
            with STATE_LOCK:
                if STATE["running"]:
                    self._send_json({"ok": False, "error": "Đang có tác vụ chạy, vui lòng đợi hoặc bấm Dừng tải."}, HTTPStatus.CONFLICT)
                    return
                STOP_EVENT.clear()
                STATE.update(
                    {
                        "running": True,
                        "phase": "crawling",
                        "drive_dest": drive_dest,
                        "crawl_current": 0,
                        "crawl_total": len(target_ids),
                        "download_current": 0,
                        "download_total": len(target_ids),
                        "download_done": 0,
                        "download_error": 0,
                        "message": f"Đang chuẩn bị quét lại {len(target_ids)} link lỗi rồi tải lại...",
                    }
                )
            threading.Thread(
                target=_run_rescan_and_download_errors_task,
                args=(target_ids, drive_dest, auto_compress, compress_min_mb, workers),
                daemon=True,
            ).start()
            self._send_json(
                {
                    "ok": True,
                    "count": len(target_ids),
                    "message": f"Đang quét lại {len(target_ids)} link lỗi rồi tự động tải lại.",
                }
            )
            return

        if path_only == "/api/retry-errors":
            try:
                body = self._read_json_body()
            except Exception:
                body = {}
            drive_dest = str(body.get("drive_dest") or STATE.get("drive_dest") or DEFAULT_DRIVE_DEST).strip()
            auto_compress = bool(body.get("auto_compress", True))
            compress_min_mb = max(0.5, float(body.get("compress_min_mb") or 3.0))
            workers = max(1, min(25, int(body.get("workers") or 25)))
            skip_downloaded = bool(body.get("skip_downloaded", True))
            books = _read_books()
            target_ids = {
                str(b.get("id") or "")
                for b in books
                if str(b.get("id") or "") and (b.get("status") in ("error", "no_link") or b.get("error"))
            }
            if not target_ids:
                self._send_json({"ok": False, "error": "Không có sách lỗi hoặc thiếu link nào để tìm."}, HTTPStatus.BAD_REQUEST)
                return
            with STATE_LOCK:
                if STATE["running"]:
                    self._send_json({"ok": False, "error": "Đang có tác vụ chạy, vui lòng đợi hoặc bấm Dừng tải."}, HTTPStatus.CONFLICT)
                    return
                STOP_EVENT.clear()
                STATE.update(
                    {
                        "running": True,
                        "phase": "downloading",
                        "drive_dest": drive_dest,
                        "download_current": 0,
                        "download_total": len(target_ids),
                        "download_done": 0,
                        "download_error": 0,
                        "message": f"Đang tự tìm link trên Google/Web & tải {len(target_ids)} sách lỗi...",
                    }
                )
            threading.Thread(
                target=_run_download_only_task,
                args=(drive_dest, auto_compress, compress_min_mb, workers, False, target_ids),
                daemon=True,
            ).start()
            self._send_json({"ok": True, "count": len(target_ids), "message": f"Đang tự tìm và tải {len(target_ids)} sách lỗi."})
            return

        if path_only == "/api/retry-book":
            try:
                body = self._read_json_body()
            except Exception:
                self._send_json({"ok": False, "error": "Dữ liệu JSON không hợp lệ"}, HTTPStatus.BAD_REQUEST)
                return
            book_id = str(body.get("id") or "").strip()
            custom_url = str(body.get("custom_url") or "").strip()
            drive_dest = str(body.get("drive_dest") or STATE.get("drive_dest") or DEFAULT_DRIVE_DEST).strip()
            auto_compress = bool(body.get("auto_compress", True))
            if not book_id:
                self._send_json({"ok": False, "error": "Thiếu ID sách."}, HTTPStatus.BAD_REQUEST)
                return
            books = _read_books()
            target_book = next((b for b in books if str(b.get("id") or "") == book_id), None)
            if not target_book:
                self._send_json({"ok": False, "error": "Không tìm thấy sách trong dữ liệu."}, HTTPStatus.NOT_FOUND)
                return
            if custom_url:
                if not custom_url.startswith(("http://", "https://")):
                    self._send_json({"ok": False, "error": "Link tải không hợp lệ (cần http:// hoặc https://)."}, HTTPStatus.BAD_REQUEST)
                    return
                did = _extract_drive_id(custom_url)
                if did:
                    target_book["drive_id"] = did
                    target_book["drive_url"] = custom_url
                else:
                    target_book["download_url"] = custom_url
                target_book["error"] = ""
                target_book["status"] = "pending"
            else:
                _reset_stale_book_links(target_book)
                try:
                    resolve_book_links(target_book)
                except Exception as exc:
                    target_book["error"] = f"Lỗi quét lại link: {exc}"
            dest_path = Path(drive_dest)
            dest_path.mkdir(parents=True, exist_ok=True)
            target_book["drive_dest"] = drive_dest
            _, dl_status = download_single_pdf(
                target_book,
                dest_dir=dest_path,
                auto_compress=auto_compress,
                compress_min_mb=3.0,
            )
            save_outputs(books, PROJECT_DIR, drive_dest, export_excel=True)
            enriched = dict(target_book)
            if enriched.get("status") == "downloaded" and enriched.get("local_path"):
                enriched["saved_drive_url"] = _lookup_drivefs_url(_build_drivefs_index(ttl_seconds=0.0), enriched["local_path"])
            self._send_json(
                {
                    "ok": target_book.get("status") == "downloaded",
                    "result": dl_status,
                    "book": enriched,
                    "error": target_book.get("error", ""),
                }
            )
            return

        if path_only == "/api/stop":
            with STATE_LOCK:
                if not STATE["running"]:
                    self._send_json({"ok": False, "error": "Hiện không có tác vụ nào đang chạy."}, HTTPStatus.BAD_REQUEST)
                    return
                STOP_EVENT.set()
                if STATE.get("phase") == "crawling":
                    STATE["message"] = "Đang dừng quét và lưu danh sách sách đã quét..."
                else:
                    STATE["message"] = "Đang tạm dừng và lưu tiến trình các file đã tải..."
            self._send_json({"ok": True, "message": "Đã gửi lệnh tạm dừng."})
            return

        if path_only == "/api/compress":
            try:
                body = self._read_json_body()
            except Exception:
                body = {}
            drive_dest = str(body.get("drive_dest") or STATE.get("drive_dest") or DEFAULT_DRIVE_DEST).strip()
            min_size_mb = max(0.5, float(body.get("min_size_mb") or 3.0))
            with STATE_LOCK:
                if STATE["running"]:
                    self._send_json({"ok": False, "error": "Đang có tác vụ chạy, vui lòng đợi hoặc bấm Dừng tải."}, HTTPStatus.CONFLICT)
                    return
                STOP_EVENT.clear()
                STATE.update({"running": True, "phase": "compressing", "message": f"Đang nén tối ưu các PDF > {min_size_mb} MB..."})
            threading.Thread(target=_run_compress_task, args=(drive_dest, min_size_mb), daemon=True).start()
            self._send_json({"ok": True, "message": "Đã bắt đầu nén PDF an toàn."})
            return

        if path_only == "/api/saved-drive-link":
            try:
                body = self._read_json_body()
            except Exception:
                self._send_json({"ok": False, "error": "Dữ liệu JSON không hợp lệ"}, HTTPStatus.BAD_REQUEST)
                return

            raw_path = str(body.get("path") or "").strip()
            drive_url = _lookup_drivefs_url(_build_drivefs_index(ttl_seconds=0.0), raw_path) if raw_path else ""
            if drive_url:
                self._send_json({"ok": True, "drive_url": drive_url})
                return

            target = Path(raw_path) if raw_path else Path(STATE.get("drive_dest") or DEFAULT_DRIVE_DEST)
            try:
                if target.is_file():
                    subprocess.Popen(["explorer", "/select,", str(target)])
                else:
                    if not target.exists():
                        target.mkdir(parents=True, exist_ok=True)
                    subprocess.Popen(["explorer", str(target)])
                self._send_json({"ok": True, "opened": str(target), "drive_url": ""})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, HTTPStatus.INTERNAL_SERVER_ERROR)
            return

        if path_only == "/api/open-folder":
            try:
                body = self._read_json_body()
            except Exception:
                self._send_json({"ok": False, "error": "Dữ liệu JSON không hợp lệ"}, HTTPStatus.BAD_REQUEST)
                return

            raw_path = str(body.get("path") or STATE.get("drive_dest") or DEFAULT_DRIVE_DEST).strip()
            target = Path(raw_path)
            try:
                if target.is_file():
                    subprocess.Popen(["explorer", "/select,", str(target)])
                else:
                    if not target.exists():
                        target.mkdir(parents=True, exist_ok=True)
                    subprocess.Popen(["explorer", str(target)])
                self._send_json({"ok": True, "opened": str(target)})
            except Exception as exc:
                self._send_json({"ok": False, "error": str(exc)}, HTTPStatus.INTERNAL_SERVER_ERROR)
            return

        if path_only == "/api/folders/create":
            try:
                body = self._read_json_body()
            except Exception:
                self._send_json({"ok": False, "error": "Dữ liệu JSON không hợp lệ"}, HTTPStatus.BAD_REQUEST)
                return

            raw_path = str(body.get("path") or "").strip()
            raw_name = _sanitize_folder_name(str(body.get("name") or ""))
            raw_url = str(body.get("url") or "").strip()

            if raw_path:
                target = Path(raw_path)
            else:
                folder_name = raw_name or _suggest_folder_name_from_url(raw_url)
                target = DRIVE_ROOT / folder_name

            try:
                target.mkdir(parents=True, exist_ok=True)
                self._send_json(
                    {
                        "ok": True,
                        "path": str(target),
                        "name": target.name,
                        "folders": _list_drive_folders(),
                    }
                )
            except Exception as exc:
                self._send_json({"ok": False, "error": f"Không thể tạo thư mục: {exc}"}, HTTPStatus.INTERNAL_SERVER_ERROR)
            return

        if path_only == "/api/folders/browse":
            try:
                body = self._read_json_body()
            except Exception:
                body = {}
            initial_dir = str(body.get("initial_dir") or STATE.get("drive_dest") or DEFAULT_DRIVE_DEST).strip()
            try:
                selected = _browse_windows_folder(initial_dir)
                if not selected:
                    self._send_json({"ok": False, "cancelled": True})
                    return
                selected_path = str(Path(selected))
                self._send_json({"ok": True, "path": selected_path, "folders": _list_drive_folders()})
            except Exception as exc:
                self._send_json({"ok": False, "error": f"Không mở được hộp thoại chọn thư mục: {exc}"}, HTTPStatus.INTERNAL_SERVER_ERROR)
            return

        self._send_json({"ok": False, "error": "Endpoint không tồn tại"}, HTTPStatus.NOT_FOUND)


class ReusableThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True


def _open_browser(url: str) -> None:
    try:
        if os.name == "nt":
            os.startfile(url)
            return
    except Exception:
        pass
    try:
        webbrowser.open(url, new=2)
    except Exception:
        pass


def main() -> None:
    parser = argparse.ArgumentParser(description="Chạy Web App quản lý & tải PDF về Drive")
    parser.add_argument("--host", default="127.0.0.1", help="Host lắng nghe")
    parser.add_argument("--port", type=int, default=8765, help="Cổng web")
    parser.add_argument("--no-browser", action="store_true", help="Không tự mở trình duyệt")
    args = parser.parse_args()

    url = f"http://{args.host}:{args.port}/"
    handler = partial(AppHandler, directory=str(WEB_DIR))
    try:
        server = ReusableThreadingHTTPServer((args.host, args.port), handler)
    except OSError as exc:
        try:
            with urllib.request.urlopen(f"{url}api/status", timeout=2) as resp:
                if resp.status == 200:
                    print(f"[SERVER] Web app đã chạy sẵn tại {url}")
                    if not args.no_browser:
                        print(f"[SERVER] Đang mở trình duyệt: {url}")
                        _open_browser(url)
                    return
        except Exception:
            pass
        print(f"[SERVER] Không thể mở cổng {args.port}: {exc}")
        raise

    print(f"[SERVER] Đang chạy tại {url}")
    print(f"[SERVER] Nếu trình duyệt chưa tự mở, hãy copy và mở: {url}")
    print("[SERVER] Giữ cửa sổ này mở khi đang dùng web (nhấn Ctrl+C để dừng).")
    if not args.no_browser:
        threading.Timer(0.5, lambda: _open_browser(url)).start()
    threading.Timer(1.5, _auto_download_existing_linked_books).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[SERVER] Đã dừng.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
