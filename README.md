# Thư Viện PDF Tôn Giáo & Tâm Linh (dilib.vn -> Google Drive)

Hệ thống tổng hợp, tìm kiếm, quản lý link tải sách (PDF / EPUB / Audio) từ `dilib.vn` và đồng bộ tự động về Google Drive.

## 1. Chạy trực tuyến trên GitHub Pages (Chế độ Web Tĩnh)

Sau khi đẩy mã nguồn lên nhánh `main` của GitHub:
1. Vào **Settings -> Pages** của repository trên GitHub.
2. Ở mục **Build and deployment -> Source**, chọn **GitHub Actions**.
3. Workflow `.github/workflows/pages.yml` sẽ tự động deploy thư mục `web/` lên đường dẫn `https://<username>.github.io/<repo-name>/`.

**Các tính năng chạy trực tiếp trên GitHub Pages:**
- Xem toàn bộ danh mục sách đã quét (`web/books_data.js`), lọc theo trạng thái (Đã tải, Chờ tải, Lỗi, Audio, EPUB, Chỉ giới thiệu).
- Tìm kiếm nhanh không dấu theo tên sách, tác giả, mã ID.
- Mở trực tiếp **Xem link Drive gốc**, **Xem link Drive nơi đã lưu**, **Trang Chi Tiết**, **Tìm Google**.
- Xuất danh sách ra file **CSV** và **Excel (.xls)**.
- Lưu tạm link vào trình duyệt (`localStorage`).

## 2. Chạy đầy đủ Backend trên máy Windows (Quét & Tải về ổ `L:\My Drive\...`)

GitHub Pages chỉ phục vụ web tĩnh, không thể ghi file trực tiếp vào ổ đĩa `L:\` trên máy cá nhân. Để quét danh mục mới, tải PDF/EPUB/Audio, nén PDF và đồng bộ ổ Drive:

```bat
start_web.bat
```
Hoặc chạy trực tiếp bằng Python 3:
```powershell
python server.py --port 8765
```
Sau khi quét/tải xong trên máy, chỉ cần `git add . && git commit -m "Update books" && git push` để cập nhật dữ liệu mới nhất lên GitHub Pages.
