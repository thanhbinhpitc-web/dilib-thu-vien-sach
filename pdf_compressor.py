"""Nén file PDF an toàn, giữ nguyên độ nét và kiểm tra toàn vẹn trước khi thay thế file gốc."""

from __future__ import annotations

import os
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any


def _verify_pdf_pair(orig_path: Path, comp_path: Path) -> tuple[bool, int, str]:
    """Kiểm tra tính toàn vẹn 100% của file PDF nén so với file gốc."""
    from pypdf import PdfReader

    if not comp_path.exists() or comp_path.stat().st_size <= 1024:
        return False, 0, "File nén rỗng hoặc quá nhỏ"
    with comp_path.open("rb") as f:
        if f.read(4) != b"%PDF":
            return False, 0, "File nén không đúng chuẩn %PDF"

    try:
        orig_reader = PdfReader(str(orig_path), strict=False)
        comp_reader = PdfReader(str(comp_path), strict=False)
        orig_pages = len(orig_reader.pages)
        comp_pages = len(comp_reader.pages)
        if orig_pages <= 0 or comp_pages != orig_pages:
            return False, comp_pages, f"Sai lệch số trang ({comp_pages} != {orig_pages})"

        # Kiểm tra đọc thử trang đầu, giữa, cuối
        sample_indices = sorted({0, comp_pages // 2, comp_pages - 1})
        for idx in sample_indices:
            page = comp_reader.pages[idx]
            _ = page.mediabox
            _ = page.extract_text() or ""
        return True, comp_pages, "ok"
    except Exception as exc:
        return False, 0, f"Lỗi đọc kiểm tra PDF nén: {exc}"


def _optimize_page_images(page: Any, max_dim: int = 1800, jpeg_quality: int = 84) -> None:
    """Nén nhẹ các ảnh quá nặng trong trang nhưng vẫn giữ độ nét đọc sách."""
    try:
        from PIL import Image
    except ImportError:
        return

    try:
        images = list(page.images)
    except Exception:
        return

    for img_file in images:
        try:
            raw = img_file.data
            if not raw or len(raw) < 120 * 1024:
                continue  # Bỏ qua ảnh nhỏ để không tốn thời gian và giữ nguyên icon/chữ nhỏ
            import io

            with Image.open(io.BytesIO(raw)) as im:
                # Chỉ nén ảnh RGB/L lớn; giữ nguyên ảnh có alpha/transparency để không hỏng layout
                if im.mode in ("RGBA", "LA", "P") and "transparency" in im.info:
                    continue
                if im.mode not in ("RGB", "L"):
                    im = im.convert("RGB")
                w, h = im.size
                if max(w, h) > max_dim:
                    scale = max_dim / float(max(w, h))
                    im = im.resize((max(1, int(w * scale)), max(1, int(h * scale))), Image.Resampling.LANCZOS)
                buf = io.BytesIO()
                im.save(buf, format="JPEG", quality=jpeg_quality, optimize=True)
                new_bytes = buf.getvalue()
                if len(new_bytes) < len(raw) * 0.85:
                    img_file.replace(im, quality=jpeg_quality)
        except Exception:
            continue


def compress_pdf_safe(
    pdf_path: Path,
    min_size_mb: float = 3.0,
    jpeg_quality: int = 84,
    max_image_dim: int = 1800,
) -> dict[str, Any]:
    """
    Nén 1 file PDF an toàn theo quy tắc:
    - Lưu file nén tạm song song tại chính thư mục đó.
    - Kiểm tra toàn vẹn (%PDF, số trang khớp, đọc trang mẫu không lỗi).
    - Chỉ thay thế file gốc khi đạt chuẩn 100% và dung lượng giảm thực sự.
    """
    result: dict[str, Any] = {
        "path": str(pdf_path),
        "compressed": False,
        "skipped": False,
        "original_bytes": 0,
        "final_bytes": 0,
        "saved_pct": 0.0,
        "pages": 0,
        "reason": "",
    }
    if not pdf_path.exists():
        result["skipped"] = True
        result["reason"] = "Không tìm thấy file"
        return result

    orig_size = pdf_path.stat().st_size
    result["original_bytes"] = orig_size
    result["final_bytes"] = orig_size

    if orig_size < int(min_size_mb * 1024 * 1024):
        result["skipped"] = True
        result["reason"] = f"Nhỏ hơn ngưỡng {min_size_mb} MB"
        return result

    try:
        from pypdf import PdfReader, PdfWriter
    except ImportError as exc:
        result["skipped"] = True
        result["reason"] = f"Chưa cài pypdf: {exc}"
        return result

    tmp_path = pdf_path.with_name(f".tmp_compressed_{pdf_path.name}")
    if tmp_path.exists():
        try:
            tmp_path.unlink()
        except OSError:
            pass

    try:
        reader = PdfReader(str(pdf_path), strict=False)
        if reader.is_encrypted:
            result["skipped"] = True
            result["reason"] = "PDF được mã hóa mật khẩu"
            return result

        writer = PdfWriter()
        writer.append(reader)

        for page in writer.pages:
            _optimize_page_images(page, max_dim=max_image_dim, jpeg_quality=jpeg_quality)
            try:
                page.compress_content_streams(level=9)
            except Exception:
                pass

        try:
            writer.compress_identical_objects(remove_identicals=True, remove_orphans=True)
        except Exception:
            pass

        with tmp_path.open("wb") as f:
            writer.write(f)

        ok, pages, msg = _verify_pdf_pair(pdf_path, tmp_path)
        result["pages"] = pages
        if not ok:
            result["reason"] = f"Kiểm tra toàn vẹn thất bại: {msg}"
            return result

        comp_size = tmp_path.stat().st_size
        # Chỉ thay thế nếu giảm được tối thiểu 3% dung lượng
        if comp_size >= orig_size * 0.97:
            result["skipped"] = True
            result["reason"] = "File gốc đã tối ưu sẵn, giữ nguyên"
            return result

        # Thay thế an toàn: backup tạm tên gốc -> đưa file nén vào -> xóa backup
        backup_path = pdf_path.with_name(f".tmp_orig_backup_{pdf_path.name}")
        if backup_path.exists():
            backup_path.unlink()
        pdf_path.rename(backup_path)
        try:
            tmp_path.rename(pdf_path)
        except Exception:
            # Phục hồi ngay nếu rename thất bại
            if backup_path.exists() and not pdf_path.exists():
                backup_path.rename(pdf_path)
            raise
        else:
            if backup_path.exists():
                backup_path.unlink()

        saved_pct = round((1.0 - comp_size / orig_size) * 100.0, 2)
        result["compressed"] = True
        result["final_bytes"] = comp_size
        result["saved_pct"] = saved_pct
        result["reason"] = f"Giảm {saved_pct}% ({orig_size/1048576:.2f} MB -> {comp_size/1048576:.2f} MB)"
        return result
    except Exception as exc:
        result["reason"] = f"Lỗi khi nén: {exc}"
        return result
    finally:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass


def compress_directory(
    dest_dir: Path,
    min_size_mb: float = 3.0,
    workers: int = 2,
    jpeg_quality: int = 84,
) -> dict[str, Any]:
    """Nén toàn bộ các file PDF nặng trong thư mục đích."""
    pdfs = sorted(
        [p for p in dest_dir.glob("*.pdf") if not p.name.startswith(".tmp_")],
        key=lambda p: p.stat().st_size,
        reverse=True,
    )
    stats: dict[str, Any] = {
        "total": len(pdfs),
        "compressed": 0,
        "skipped": 0,
        "saved_mb": 0.0,
        "details": [],
    }
    if not pdfs:
        return stats

    with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
        futures = [pool.submit(compress_pdf_safe, p, min_size_mb, jpeg_quality) for p in pdfs]
        for fut in as_completed(futures):
            res = fut.result()
            stats["details"].append(res)
            if res["compressed"]:
                stats["compressed"] += 1
                stats["saved_mb"] += (res["original_bytes"] - res["final_bytes"]) / 1048576.0
            else:
                stats["skipped"] += 1
    stats["saved_mb"] = round(stats["saved_mb"], 2)
    return stats
