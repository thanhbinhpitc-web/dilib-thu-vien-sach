import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import express from "express";
import type { Archiver, ArchiverOptions } from "archiver";

const require = createRequire(import.meta.url);
const archiver = require("archiver") as (
  format: "zip" | "tar" | "json",
  options?: ArchiverOptions
) => Archiver;
import {
  DEFAULT_CATEGORY_URL,
  crawlTarget,
  detectSourceType,
  extractDriveId,
  mergeBooksIntoCatalog,
  parseManualContent,
  resolveBookLinks,
} from "./src/crawler.js";
import { downloadBooksBatch, downloadSingleBook, hasDownloadableLink } from "./src/downloader.js";
import {
  DEFAULT_CATEGORY,
  STORAGE_ROOT,
  WEB_DIR,
  computeBookCounts,
  deleteSavedLink,
  extractCategoryFromInput,
  getBooks,
  hasBookAudio,
  hasBookEpub,
  hasBookPdf,
  isIntroNoFile,
  listHostFolders,
  readCrawlCheckpoint,
  readSavedLinks,
  resolveSafeCategoryDir,
  sanitizeFolderName,
  saveBooks,
  suggestFolderNameFromUrl,
  upsertSavedLink,
  writeCrawlCheckpoint,
} from "./src/storage.js";
import type { BookItem, TaskState } from "./src/types.js";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "5mb" }));

// Allow static frontends (e.g., GitHub Pages) to optionally connect to this Node.js host
app.use("/api", (req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  next();
});

const PORT = Number.parseInt(process.env.PORT || "3000", 10) || 3000;
const HOST = "0.0.0.0";

let activeAbortController: AbortController | null = null;

const state: TaskState = {
  running: false,
  phase: "idle",
  message: "Sẵn sàng nhận link Google Docs, Sheets, Drive hoặc dilib.vn.",
  url: "",
  drive_dest: DEFAULT_CATEGORY,
  page: 0,
  max_page: 0,
  crawl_current: 0,
  crawl_total: 0,
  download_current: 0,
  download_total: 0,
  download_done: 0,
  download_error: 0,
  crawl_resume: readCrawlCheckpoint(),
};

function updateState(patch: Partial<TaskState>): void {
  Object.assign(state, patch);
}

function normalizeSearch(str: string): string {
  return (str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

function getBookCategory(book: BookItem): string {
  if (book.category && book.category.trim()) return book.category.trim();
  if (book.drive_dest && book.drive_dest.trim()) {
    return extractCategoryFromInput(book.drive_dest);
  }
  if (book.local_path) {
    const parts = String(book.local_path).split(/[\\/]+/).filter(Boolean);
    if (parts.length >= 2) return parts[parts.length - 2];
  }
  return "Chưa phân loại";
}

function buildCategoriesSummary(books: BookItem[]) {
  const map = new Map<
    string,
    { name: string; total: number; done: number; host_done: number; pending: number; error: number }
  >();
  for (const b of books) {
    const cat = getBookCategory(b);
    let entry = map.get(cat);
    if (!entry) {
      entry = { name: cat, total: 0, done: 0, host_done: 0, pending: 0, error: 0 };
      map.set(cat, entry);
    }
    entry.total += 1;
    if (b.status === "downloaded") entry.done += 1;
    else if (b.status === "error" || b.status === "no_link" || Boolean(b.error)) entry.error += 1;
    else entry.pending += 1;
    if (b.host_path && fs.existsSync(b.host_path)) entry.host_done += 1;
  }
  return Array.from(map.values()).sort(
    (a, b) => b.total - a.total || a.name.localeCompare(b.name, "vi")
  );
}

function filterBooks(
  books: BookItem[],
  params: { category?: string; status?: string; q?: string }
): BookItem[] {
  const cat = (params.category || "all").trim();
  const status = (params.status || "all").trim();
  const qNorm = normalizeSearch(params.q || "").trim();

  return books.filter((b) => {
    if (cat && cat !== "all" && getBookCategory(b) !== cat) return false;

    if (status && status !== "all") {
      const isErr = b.status === "error" || b.status === "no_link" || Boolean(b.error);
      if (status === "downloaded" && b.status !== "downloaded") return false;
      if (status === "host_ready" && !(b.host_path && fs.existsSync(b.host_path))) return false;
      if (status === "pending" && (b.status === "downloaded" || isErr)) return false;
      if (status === "error" && !isErr) return false;
      if (status === "audio" && !hasBookAudio(b)) return false;
      if (status === "audio_pdf" && !(hasBookAudio(b) && hasBookPdf(b))) return false;
      if (status === "epub" && !hasBookEpub(b)) return false;
      if (status === "intro_no_file" && !isIntroNoFile(b)) return false;
      if (status === "google_docs" && b.source_type !== "google_docs" && b.source_type !== "google_sheets" && b.source_type !== "google_drive_folder" && b.source_type !== "google_drive" && b.source_type !== "manual") {
        return false;
      }
    }

    if (qNorm) {
      const hay = normalizeSearch(`${b.title} ${b.author} ${b.raw_title} ${b.id} ${b.file_name} ${b.category || ""}`);
      if (!hay.includes(qNorm)) return false;
    }

    return true;
  });
}

function serializeBookForClient(b: BookItem) {
  const hostReady = Boolean(b.host_path && fs.existsSync(b.host_path));
  return {
    id: b.id,
    title: b.title,
    author: b.author,
    raw_title: b.raw_title,
    page: b.page,
    detail_url: b.detail_url,
    thumb_url: b.thumb_url,
    download_url: b.download_url,
    direct_pdf_url: b.direct_pdf_url || "",
    drive_url: b.drive_url,
    drive_id: b.drive_id,
    file_name: b.file_name,
    status: b.status,
    file_size_mb: b.file_size_mb || 0,
    category: getBookCategory(b),
    error: b.error || "",
    source_type: b.source_type || "dilib",
    source_url: b.source_url || "",
    host_ready: hostReady,
    has_audio: hasBookAudio(b),
    has_epub: hasBookEpub(b),
    has_pdf: hasBookPdf(b),
    formats: b.formats || [],
  };
}

function isConfinedHostFile(filePath: string | undefined): filePath is string {
  if (!filePath) return false;
  const resolved = path.resolve(filePath);
  return resolved.startsWith(STORAGE_ROOT + path.sep) && fs.existsSync(resolved);
}

function encodeContentDispositionFilename(fileName: string): string {
  const asciiFallback = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const utf8Encoded = encodeURIComponent(fileName).replace(/['()*]/g, (c) =>
    `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${utf8Encoded}`;
}

async function runCrawlAndDownloadPipeline(params: {
  url: string;
  driveDest: string;
  startPage: number;
  endPage: number;
  autoDownload: boolean;
  workers: number;
  skipDownloaded: boolean;
}): Promise<void> {
  const controller = new AbortController();
  activeAbortController = controller;
  const sourceType = detectSourceType(params.url);

  try {
    upsertSavedLink({
      url: params.url,
      drive_dest: params.driveDest,
      source_type: sourceType,
      status: "running",
    });

    const crawlRes = await crawlTarget({
      targetUrl: params.url,
      driveDest: params.driveDest,
      startPage: params.startPage,
      endPage: params.endPage,
      workers: params.workers,
      skipDownloaded: params.skipDownloaded,
      signal: controller.signal,
      progressCb: (info) => {
        updateState({
          phase: "crawling",
          page: info.page,
          max_page: info.max_page,
          message: info.message,
        });
        if (sourceType === "dilib" && info.page > 0 && info.max_page > 0 && info.page < info.max_page) {
          const nextPage = info.page + 1;
          if (params.endPage <= 0 || nextPage <= params.endPage) {
            const cp = writeCrawlCheckpoint({
              can_resume: true,
              url: params.url,
              drive_dest: params.driveDest,
              last_page: info.page,
              next_page: nextPage,
              max_page: info.max_page,
              end_page: params.endPage,
              auto_download: params.autoDownload,
              skip_downloaded: params.skipDownloaded,
              workers: params.workers,
            });
            updateState({ crawl_resume: cp });
          }
        }
      },
    });

    if (crawlRes.stopped || controller.signal.aborted) {
      const canRes =
        sourceType === "dilib" &&
        crawlRes.resume_page > 0 &&
        crawlRes.resume_page <= crawlRes.max_page &&
        (params.endPage <= 0 || crawlRes.resume_page <= params.endPage);
      const cp = canRes
        ? writeCrawlCheckpoint({
            can_resume: true,
            url: params.url,
            drive_dest: crawlRes.category_name,
            last_page: crawlRes.last_page,
            next_page: crawlRes.resume_page,
            max_page: crawlRes.max_page,
            end_page: params.endPage,
            auto_download: params.autoDownload,
            skip_downloaded: params.skipDownloaded,
            workers: params.workers,
          })
        : writeCrawlCheckpoint(null);

      upsertSavedLink({
        url: params.url,
        drive_dest: crawlRes.category_name,
        label: crawlRes.category_name,
        source_type: sourceType,
        max_page: crawlRes.max_page,
        total_books: crawlRes.added_or_updated,
        status: "stopped",
      });

      updateState({
        running: false,
        phase: "stopped",
        crawl_resume: cp,
        message: `Đã dừng quét (${crawlRes.added_or_updated} mục đã lưu).`,
      });
      return;
    }

    writeCrawlCheckpoint(null);
    updateState({ crawl_resume: null, drive_dest: crawlRes.category_name });

    if (params.autoDownload && crawlRes.touched_ids.length > 0) {
      updateState({
        phase: "downloading",
        message: `Đã tách ${crawlRes.added_or_updated} tài liệu từ "${crawlRes.category_name}" • Đang tải file về host...`,
        download_current: 0,
        download_total: crawlRes.touched_ids.length,
        download_done: 0,
        download_error: 0,
      });

      const dlRes = await downloadBooksBatch({
        driveDest: crawlRes.category_name,
        workers: params.workers,
        targetIds: new Set(crawlRes.touched_ids),
        pendingOnly: false,
        signal: controller.signal,
        progressCb: (info) => {
          updateState({
            phase: "downloading",
            download_current: info.current,
            download_total: info.total,
            download_done: info.done,
            download_error: info.error,
            message: info.message,
          });
        },
      });

      if (dlRes.stopped || controller.signal.aborted) {
        upsertSavedLink({
          url: params.url,
          drive_dest: crawlRes.category_name,
          label: crawlRes.category_name,
          source_type: sourceType,
          max_page: crawlRes.max_page,
          total_books: crawlRes.added_or_updated,
          status: "stopped",
        });
        updateState({
          running: false,
          phase: "stopped",
          message: `Đã tạm dừng! Tải xong ${dlRes.done} file • Còn lại ${dlRes.remaining} file.`,
        });
        return;
      }

      upsertSavedLink({
        url: params.url,
        drive_dest: crawlRes.category_name,
        label: crawlRes.category_name,
        source_type: sourceType,
        max_page: crawlRes.max_page,
        total_books: crawlRes.added_or_updated,
        status: "done",
      });

      updateState({
        running: false,
        phase: "done",
        download_current: dlRes.total,
        download_total: dlRes.total,
        download_done: dlRes.done,
        download_error: dlRes.error,
        message: `Hoàn tất "${crawlRes.category_name}"! Tìm thấy ${crawlRes.added_or_updated} tài liệu • Tải về host: ${dlRes.done} thành công, ${dlRes.error} lỗi.`,
      });
    } else {
      upsertSavedLink({
        url: params.url,
        drive_dest: crawlRes.category_name,
        label: crawlRes.category_name,
        source_type: sourceType,
        max_page: crawlRes.max_page,
        total_books: crawlRes.added_or_updated,
        status: "crawled",
      });
      updateState({
        running: false,
        phase: "done",
        message: `Đã quét xong "${crawlRes.category_name}" • Tìm thấy ${crawlRes.added_or_updated} tài liệu.`,
      });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    upsertSavedLink({
      url: params.url,
      drive_dest: params.driveDest,
      source_type: sourceType,
      status: "error",
    });
    updateState({
      running: false,
      phase: "error",
      message: `Lỗi xử lý: ${msg}`,
    });
  } finally {
    if (activeAbortController === controller) {
      activeAbortController = null;
    }
  }
}

async function runDownloadOnly(params: {
  driveDest: string;
  workers: number;
  pendingOnly: boolean;
  targetIds: Set<string> | null;
}): Promise<void> {
  const controller = new AbortController();
  activeAbortController = controller;
  try {
    const dlRes = await downloadBooksBatch({
      driveDest: params.driveDest,
      workers: params.workers,
      targetIds: params.targetIds,
      pendingOnly: params.pendingOnly,
      signal: controller.signal,
      progressCb: (info) => {
        updateState({
          phase: "downloading",
          download_current: info.current,
          download_total: info.total,
          download_done: info.done,
          download_error: info.error,
          message: info.message,
        });
      },
    });
    if (dlRes.stopped || controller.signal.aborted) {
      updateState({
        running: false,
        phase: "stopped",
        message: `Đã tạm dừng! Tải xong ${dlRes.done} file • Còn lại ${dlRes.remaining} file.`,
      });
      return;
    }
    updateState({
      running: false,
      phase: "done",
      download_current: dlRes.total,
      download_total: dlRes.total,
      download_done: dlRes.done,
      download_error: dlRes.error,
      message: `Hoàn tất tải về host! Xử lý ${dlRes.total} file • Thành công: ${dlRes.done} • Lỗi: ${dlRes.error}.`,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    updateState({ running: false, phase: "error", message: `Lỗi khi tải file: ${msg}` });
  } finally {
    if (activeAbortController === controller) {
      activeAbortController = null;
    }
  }
}

// ============================================================
// API Routes
// ============================================================

app.get("/api/status", (_req, res) => {
  const books = getBooks();
  const counts = computeBookCounts(books);
  res.setHeader("Cache-Control", "no-store");
  res.json({
    ...state,
    ...counts,
  });
});

app.get("/api/categories", (_req, res) => {
  const books = getBooks();
  res.setHeader("Cache-Control", "no-store");
  res.json({
    ok: true,
    total_books: books.length,
    categories: buildCategoriesSummary(books),
  });
});

app.get("/api/books", (req, res) => {
  const books = getBooks();
  const category = String(req.query.category || "all");
  const status = String(req.query.status || "all");
  const q = String(req.query.q || "");
  const page = Math.max(1, Number.parseInt(String(req.query.page || "1"), 10) || 1);
  const pageSize = Math.max(1, Math.min(200, Number.parseInt(String(req.query.pageSize || "24"), 10) || 24));

  const categoryScoped = filterBooks(books, { category, status: "all", q: "" });
  const counts = computeBookCounts(categoryScoped);
  const filtered = filterBooks(categoryScoped, { category: "all", status, q });

  // Show newest non-dilib (Google Docs/Drive/Manual) items first when viewing all
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;
  const items = filtered.slice(start, start + pageSize).map(serializeBookForClient);

  res.setHeader("Cache-Control", "no-store");
  res.json({
    ok: true,
    items,
    total,
    page: safePage,
    pageSize,
    totalPages,
    counts,
  });
});

app.get("/api/books/batch-list", (req, res) => {
  const books = getBooks();
  const category = String(req.query.category || "all");
  const status = String(req.query.status || "all");
  const q = String(req.query.q || "");
  const onlyHostReady = String(req.query.only_host_ready || "") === "1";

  const matched = filterBooks(books, { category, status, q }).filter((b) => {
    if (onlyHostReady) {
      return isConfinedHostFile(b.host_path);
    }
    return hasDownloadableLink(b) || isConfinedHostFile(b.host_path);
  });

  res.setHeader("Cache-Control", "no-store");
  res.json({
    ok: true,
    total: matched.length,
    items: matched.map((b) => ({
      id: b.id,
      title: b.title || b.raw_title,
      file_name: b.file_name || `${b.id}.pdf`,
      category: getBookCategory(b),
      host_ready: isConfinedHostFile(b.host_path),
    })),
  });
});

app.get("/api/links", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(readSavedLinks());
});

app.get("/api/folders", (_req, res) => {
  const books = getBooks();
  res.setHeader("Cache-Control", "no-store");
  res.json({
    ok: true,
    root: "storage",
    folders: listHostFolders(books),
  });
});

app.get("/api/errors", (req, res) => {
  const books = getBooks();
  const category = String(req.query.category || "all");
  const errBooks = books
    .filter((b) => {
      const isErr = b.status === "error" || b.status === "no_link" || Boolean(b.error);
      if (!isErr) return false;
      if (category && category !== "all" && getBookCategory(b) !== category) return false;
      return true;
    })
    .slice(0, 500)
    .map(serializeBookForClient);
  res.setHeader("Cache-Control", "no-store");
  res.json({ ok: true, total: errBooks.length, items: errBooks });
});

app.post("/api/start", (req, res) => {
  const body = req.body || {};
  const url = String(body.url || "").trim();
  const driveDest = String(body.drive_dest || DEFAULT_CATEGORY).trim();
  const startPage = Math.max(1, Number.parseInt(String(body.start_page || "1"), 10) || 1);
  const endPage = Math.max(0, Number.parseInt(String(body.end_page || "0"), 10) || 0);
  const autoDownload = body.auto_download !== false;
  const workers = Math.max(1, Math.min(12, Number.parseInt(String(body.workers || "6"), 10) || 6));
  const skipDownloaded = body.skip_downloaded !== false;

  if (!/^https?:\/\//i.test(url)) {
    res.status(400).json({ ok: false, error: "Vui lòng nhập đường link hợp lệ (bắt đầu bằng http:// hoặc https://)." });
    return;
  }

  let safeCategory: string;
  try {
    const resolved = resolveSafeCategoryDir(driveDest);
    fs.mkdirSync(resolved.dirPath, { recursive: true });
    safeCategory = resolved.category;
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : "Thư mục lưu không hợp lệ." });
    return;
  }

  if (state.running) {
    res.status(409).json({ ok: false, error: "Đang có tác vụ chạy, vui lòng đợi hoặc bấm Dừng." });
    return;
  }

  updateState({
    running: true,
    phase: "crawling",
    message: "Đang khởi tạo phân tích link...",
    url,
    drive_dest: safeCategory,
    page: 0,
    max_page: 0,
    download_current: 0,
    download_total: 0,
    download_done: 0,
    download_error: 0,
  });

  void runCrawlAndDownloadPipeline({
    url,
    driveDest: safeCategory,
    startPage,
    endPage,
    autoDownload,
    workers,
    skipDownloaded,
  });

  res.json({ ok: true, source_type: detectSourceType(url), message: "Đã bắt đầu phân tích và xử lý link." });
});

app.post("/api/import-manual", (req, res) => {
  const body = req.body || {};
  const content = String(body.content || "").trim();
  const rawCategory = String(body.category || body.drive_dest || "01 Nội Khoa").trim();
  const label = String(body.label || rawCategory || "Nhập từ Google Docs / Bảng").trim();
  const autoDownload = body.auto_download !== false;
  const workers = Math.max(1, Math.min(12, Number.parseInt(String(body.workers || "6"), 10) || 6));

  if (!content) {
    res.status(400).json({ ok: false, error: "Vui lòng dán bảng, danh sách link Google Drive hoặc HTML cần tách." });
    return;
  }

  let safeCategory: string;
  try {
    const resolved = resolveSafeCategoryDir(rawCategory);
    fs.mkdirSync(resolved.dirPath, { recursive: true });
    safeCategory = resolved.category;
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : "Tên danh mục không hợp lệ." });
    return;
  }

  const parsed = parseManualContent(content, safeCategory, label);
  if (parsed.length === 0) {
    res.status(400).json({
      ok: false,
      error: "Không tìm thấy link tải (Google Drive, PDF, EPUB...) trong nội dung vừa dán.",
    });
    return;
  }

  const { touchedIds, addedOrUpdated } = mergeBooksIntoCatalog(parsed, safeCategory);

  if (autoDownload && !state.running) {
    updateState({
      running: true,
      phase: "downloading",
      drive_dest: safeCategory,
      download_current: 0,
      download_total: touchedIds.length,
      download_done: 0,
      download_error: 0,
      message: `Đã tách ${addedOrUpdated} file vào "${safeCategory}" • Đang tải về host...`,
    });
    void runDownloadOnly({
      driveDest: safeCategory,
      workers,
      pendingOnly: false,
      targetIds: new Set(touchedIds),
    });
  } else {
    updateState({
      drive_dest: safeCategory,
      message: `Đã nhập thành công ${addedOrUpdated} tài liệu vào danh mục "${safeCategory}".`,
    });
  }

  res.json({
    ok: true,
    category: safeCategory,
    count: addedOrUpdated,
    downloading: autoDownload && !state.running ? false : autoDownload,
    message: `Đã tách thành công ${addedOrUpdated} tài liệu vào danh mục "${safeCategory}".`,
  });
});

app.post("/api/links", (req, res) => {
  const body = req.body || {};
  const url = String(body.url || "").trim();
  if (!/^https?:\/\//i.test(url)) {
    res.status(400).json({ ok: false, error: "Link không hợp lệ." });
    return;
  }
  const driveDest = extractCategoryFromInput(String(body.drive_dest || DEFAULT_CATEGORY));
  const label = String(body.label || "").trim();
  const links = upsertSavedLink({
    url,
    drive_dest: driveDest,
    label,
    source_type: detectSourceType(url),
  });
  res.json({ ok: true, links });
});

app.post("/api/links/delete", (req, res) => {
  const body = req.body || {};
  const links = deleteSavedLink(String(body.id || ""), String(body.url || ""));
  res.json({ ok: true, links });
});

app.post("/api/folders/create", (req, res) => {
  const body = req.body || {};
  const rawName = sanitizeFolderName(String(body.name || ""));
  const rawUrl = String(body.url || "").trim();
  const folderName = rawName || suggestFolderNameFromUrl(rawUrl);

  try {
    const { category, dirPath } = resolveSafeCategoryDir(folderName);
    fs.mkdirSync(dirPath, { recursive: true });
    res.json({
      ok: true,
      name: category,
      path: category,
      folders: listHostFolders(getBooks()),
    });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : "Không thể tạo thư mục." });
  }
});

// Compatibility routes so stale cached browsers never receive 404 / "internal server error"
app.post("/api/folders/browse", (req, res) => {
  const body = req.body || {};
  const current = extractCategoryFromInput(String(body.initial_dir || body.drive_dest || DEFAULT_CATEGORY));
  res.json({
    ok: true,
    mode: "browser_picker",
    path: current,
    name: current,
    message: "Ứng dụng chạy trực tiếp trên host — hãy bấm nút Chọn Thư Mục (Máy Tính / Drive) trên trình duyệt (mở tab riêng nếu đang trong khung xem trước).",
    folders: listHostFolders(getBooks()),
  });
});

app.post("/api/open-folder", (req, res) => {
  const body = req.body || {};
  const category = extractCategoryFromInput(String(body.drive_dest || body.category || DEFAULT_CATEGORY));
  res.json({
    ok: true,
    mode: "host",
    path: category,
    message: "Tài liệu lưu trên host có thể tải trực tiếp vào thư mục máy tính / Drive hoặc tải file ZIP ngay trên trình duyệt.",
  });
});

app.post("/api/saved-drive-link", (_req, res) => {
  res.json({ ok: true, drive_url: "" });
});

app.post("/api/resume-crawl", (req, res) => {
  const body = req.body || {};
  const cp = readCrawlCheckpoint();
  const url = String(body.url || cp?.url || state.url || "").trim();
  const driveDest = extractCategoryFromInput(String(body.drive_dest || cp?.drive_dest || state.drive_dest || DEFAULT_CATEGORY));
  const startPage = Math.max(1, Number.parseInt(String(cp?.next_page || body.start_page || "0"), 10) || 0);
  const endPage = Number.parseInt(String(body.end_page ?? cp?.end_page ?? 0), 10) || 0;
  const autoDownload = body.auto_download ?? cp?.auto_download ?? true;
  const skipDownloaded = body.skip_downloaded ?? cp?.skip_downloaded ?? true;
  const workers = Math.max(1, Math.min(12, Number.parseInt(String(body.workers || cp?.workers || "6"), 10) || 6));

  if (!url || startPage <= 0) {
    res.status(400).json({ ok: false, error: "Chưa có phiên quét tạm dừng trước đó để tiếp tục." });
    return;
  }
  if (state.running) {
    res.status(409).json({ ok: false, error: "Đang có tác vụ chạy, vui lòng đợi hoặc bấm Dừng." });
    return;
  }

  updateState({
    running: true,
    phase: "crawling",
    url,
    drive_dest: driveDest,
    page: startPage,
    max_page: cp?.max_page || state.max_page || 0,
    message: `Đang tiếp tục quét từ trang ${startPage}...`,
  });

  void runCrawlAndDownloadPipeline({
    url,
    driveDest,
    startPage,
    endPage,
    autoDownload: Boolean(autoDownload),
    workers,
    skipDownloaded: Boolean(skipDownloaded),
  });

  res.json({ ok: true, message: `Đang tiếp tục quét từ trang ${startPage}.` });
});

app.post("/api/download-pending", (req, res) => {
  const body = req.body || {};
  const driveDest = extractCategoryFromInput(String(body.drive_dest || state.drive_dest || DEFAULT_CATEGORY));
  const workers = Math.max(1, Math.min(12, Number.parseInt(String(body.workers || "6"), 10) || 6));
  const pendingOnly = body.pending_only !== false;
  const categoryFilter = String(body.category || "").trim();

  if (state.running) {
    res.status(409).json({ ok: false, error: "Đang có tác vụ chạy, vui lòng đợi hoặc bấm Dừng." });
    return;
  }

  let targetIds: Set<string> | null = null;
  if (Array.isArray(body.book_ids) && body.book_ids.length > 0) {
    targetIds = new Set(body.book_ids.map((x: unknown) => String(x)));
  } else if (categoryFilter && categoryFilter !== "all") {
    const books = getBooks();
    targetIds = new Set(
      books
        .filter((b) => getBookCategory(b) === categoryFilter && !(b.host_path && fs.existsSync(b.host_path)))
        .map((b) => String(b.id))
    );
  }

  updateState({
    running: true,
    phase: "downloading",
    drive_dest: driveDest,
    download_current: 0,
    download_total: targetIds ? targetIds.size : 0,
    download_done: 0,
    download_error: 0,
    message: "Đang tải các file chờ về kho lưu trữ trên host...",
  });

  void runDownloadOnly({ driveDest, workers, pendingOnly, targetIds });
  res.json({ ok: true, message: "Đã bắt đầu tải các file đang chờ về host." });
});

app.post("/api/rescan-download-errors", (req, res) => {
  const body = req.body || {};
  const driveDest = extractCategoryFromInput(String(body.drive_dest || state.drive_dest || DEFAULT_CATEGORY));
  const workers = Math.max(1, Math.min(12, Number.parseInt(String(body.workers || "6"), 10) || 6));
  const categoryFilter = String(body.category || "").trim();
  const books = getBooks();

  let targetIds: Set<string>;
  if (Array.isArray(body.book_ids) && body.book_ids.length > 0) {
    const wanted = new Set(body.book_ids.map((x: unknown) => String(x)));
    targetIds = new Set(books.filter((b) => wanted.has(String(b.id))).map((b) => String(b.id)));
  } else {
    targetIds = new Set(
      books
        .filter((b) => {
          const isErr = b.status === "error" || b.status === "no_link" || Boolean(b.error);
          if (!isErr) return false;
          if (categoryFilter && categoryFilter !== "all" && getBookCategory(b) !== categoryFilter) {
            return false;
          }
          return true;
        })
        .map((b) => String(b.id))
    );
  }

  if (targetIds.size === 0) {
    res.status(400).json({ ok: false, error: "Không có sách lỗi nào được chọn để tải lại." });
    return;
  }
  if (state.running) {
    res.status(409).json({ ok: false, error: "Đang có tác vụ chạy, vui lòng đợi hoặc bấm Dừng." });
    return;
  }

  updateState({
    running: true,
    phase: "downloading",
    drive_dest: driveDest,
    download_current: 0,
    download_total: targetIds.size,
    download_done: 0,
    download_error: 0,
    message: `Đang quét lại và tải ${targetIds.size} mục lỗi...`,
  });

  void (async () => {
    const targets = books.filter((b) => targetIds.has(String(b.id)));
    for (const b of targets) {
      if (!b.source_type || b.source_type === "dilib") {
        try {
          await resolveBookLinks(b);
        } catch {
          // ignore
        }
      }
    }
    await runDownloadOnly({ driveDest, workers, pendingOnly: false, targetIds });
  })();

  res.json({ ok: true, count: targetIds.size, message: `Đang thử tải lại ${targetIds.size} mục lỗi.` });
});

app.post("/api/retry-book", async (req, res) => {
  const body = req.body || {};
  const bookId = String(body.id || "").trim();
  const customUrl = String(body.custom_url || "").trim();
  const driveDest = extractCategoryFromInput(String(body.drive_dest || state.drive_dest || DEFAULT_CATEGORY));

  if (!bookId) {
    res.status(400).json({ ok: false, error: "Thiếu ID tài liệu." });
    return;
  }

  const books = getBooks();
  const target = books.find((b) => String(b.id) === bookId);
  if (!target) {
    res.status(404).json({ ok: false, error: "Không tìm thấy tài liệu trong dữ liệu." });
    return;
  }

  if (customUrl) {
    if (!/^https?:\/\//i.test(customUrl)) {
      res.status(400).json({ ok: false, error: "Link tải phải bắt đầu bằng http:// hoặc https://." });
      return;
    }
    const did = extractDriveId(customUrl);
    if (did) {
      target.drive_id = did;
      target.drive_url = `https://drive.google.com/file/d/${did}/view`;
      target.download_url = `https://drive.usercontent.google.com/download?id=${did}&export=download&confirm=t`;
    } else {
      target.download_url = customUrl;
      if (/\.pdf(?:$|\?)/i.test(customUrl)) target.direct_pdf_url = customUrl;
    }
    delete target.error;
    target.status = "pending";
  } else if (!hasDownloadableLink(target) && (!target.source_type || target.source_type === "dilib")) {
    await resolveBookLinks(target);
  }

  const dl = await downloadSingleBook(target, target.category || driveDest);
  saveBooks(books, target.category || driveDest);

  res.json({
    ok: dl.result === "downloaded" || dl.result === "skipped",
    result: dl.result,
    book: serializeBookForClient(target),
    error: target.error || "",
  });
});

app.post("/api/stop", (_req, res) => {
  if (!state.running) {
    res.status(400).json({ ok: false, error: "Hiện không có tác vụ nào đang chạy." });
    return;
  }
  activeAbortController?.abort();
  updateState({ message: "Đang dừng tác vụ và lưu tiến trình..." });
  res.json({ ok: true, message: "Đã gửi lệnh dừng." });
});

// Direct file download to user's browser (downloads to host on-the-fly if not yet cached)
app.get("/api/files/download/:id", async (req, res) => {
  const bookId = String(req.params.id || "").trim();
  const books = getBooks();
  const book = books.find((b) => String(b.id) === bookId);
  if (!book) {
    res.status(404).json({ ok: false, error: "Không tìm thấy tài liệu." });
    return;
  }

  if (!isConfinedHostFile(book.host_path)) {
    const dl = await downloadSingleBook(book, getBookCategory(book));
    saveBooks(books, getBookCategory(book));
    if (dl.result !== "downloaded" && dl.result !== "skipped") {
      res.status(422).json({
        ok: false,
        error: book.error || "Không thể tải file này trực tiếp về host. Hãy mở link Drive gốc để xem.",
        drive_url: book.drive_url || book.detail_url || "",
      });
      return;
    }
  }

  if (!isConfinedHostFile(book.host_path)) {
    res.status(404).json({ ok: false, error: "File không tồn tại trong kho lưu trữ host." });
    return;
  }

  const fileName = book.file_name || path.basename(book.host_path);
  res.setHeader("Content-Disposition", encodeContentDispositionFilename(fileName));
  res.setHeader("Cache-Control", "no-store");
  res.sendFile(path.resolve(book.host_path));
});

// Bundle downloaded files in a category as a ZIP download
app.get("/api/files/zip", (req, res) => {
  const category = String(req.query.category || "all").trim();
  const books = getBooks();
  const readyBooks = books.filter((b) => {
    if (!isConfinedHostFile(b.host_path)) return false;
    if (category && category !== "all" && getBookCategory(b) !== category) return false;
    return true;
  });

  if (readyBooks.length === 0) {
    res.status(404).json({
      ok: false,
      error: "Chưa có file nào được tải sẵn trên host trong danh mục này. Hãy bấm 'Tải về host' trước khi nén ZIP.",
    });
    return;
  }

  const zipName = `${sanitizeFolderName(category === "all" ? "Thu_Vien_PDF" : category)}.zip`;
  res.setHeader("Content-Type", "application/zip");
  res.setHeader("Content-Disposition", encodeContentDispositionFilename(zipName));

  const archive = archiver("zip", { zlib: { level: 5 } });
  archive.on("error", () => {
    if (!res.headersSent) res.status(500).end();
  });
  archive.pipe(res);

  const usedNames = new Set<string>();
  for (const b of readyBooks) {
    if (!isConfinedHostFile(b.host_path)) continue;
    let entryName = b.file_name || path.basename(b.host_path);
    if (category === "all") {
      entryName = `${sanitizeFolderName(getBookCategory(b))}/${entryName}`;
    }
    if (usedNames.has(entryName.toLowerCase())) {
      entryName = `${b.id}_${entryName}`;
    }
    usedNames.add(entryName.toLowerCase());
    archive.file(path.resolve(b.host_path), { name: entryName });
  }

  void archive.finalize();
});

// Export CSV from host
app.get("/api/export/csv", (req, res) => {
  const books = filterBooks(getBooks(), {
    category: String(req.query.category || "all"),
    status: String(req.query.status || "all"),
    q: String(req.query.q || ""),
  });

  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = [
    ["STT", "ID", "Tên tài liệu", "Tác giả", "Danh mục", "Nguồn", "Link Google Drive", "Link Tải", "Tên file", "Trạng thái", "Lỗi"]
      .map(esc)
      .join(","),
  ];

  books.forEach((b, idx) => {
    rows.push(
      [
        idx + 1,
        b.id,
        b.raw_title || b.title,
        b.author || "",
        getBookCategory(b),
        b.source_type || "dilib",
        b.drive_url || "",
        b.download_url || b.direct_pdf_url || "",
        b.file_name || "",
        b.status || "",
        b.error || "",
      ]
        .map(esc)
        .join(",")
    );
  });

  const csvBody = "\uFEFF" + rows.join("\r\n");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", encodeContentDispositionFilename("thu-vien-pdf-links.csv"));
  res.send(csvBody);
});

// Export Excel (.xls HTML table) from host
app.get("/api/export/excel", (req, res) => {
  const books = filterBooks(getBooks(), {
    category: String(req.query.category || "all"),
    status: String(req.query.status || "all"),
    q: String(req.query.q || ""),
  });

  const escHtml = (v: unknown) =>
    String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const rowsHtml = books
    .map(
      (b, idx) =>
        `<tr><td>${idx + 1}</td><td>${escHtml(b.id)}</td><td>${escHtml(b.raw_title || b.title)}</td><td>${escHtml(getBookCategory(b))}</td><td>${escHtml(b.source_type || "dilib")}</td><td>${escHtml(b.drive_url || "")}</td><td>${escHtml(b.download_url || b.direct_pdf_url || "")}</td><td>${escHtml(b.file_name || "")}</td><td>${escHtml(b.status || "")}</td></tr>`
    )
    .join("");

  const html = `<!DOCTYPE html><html lang="vi"><head><meta charset="UTF-8"></head><body><table border="1"><thead><tr><th>STT</th><th>ID</th><th>Tên tài liệu</th><th>Danh mục</th><th>Nguồn</th><th>Link Drive</th><th>Link Tải</th><th>Tên file</th><th>Trạng thái</th></tr></thead><tbody>${rowsHtml}</tbody></table></body></html>`;

  res.setHeader("Content-Type", "application/vnd.ms-excel; charset=utf-8");
  res.setHeader("Content-Disposition", encodeContentDispositionFilename("thu-vien-pdf-links.xls"));
  res.send("\uFEFF" + html);
});

// Static web UI (runs directly on host — no start_web.bat required)
app.use(
  express.static(WEB_DIR, {
    etag: false,
    lastModified: false,
    setHeaders: (res, filePath) => {
      if (/\.(html|js|css)$/i.test(filePath)) {
        res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
        res.setHeader("Pragma", "no-cache");
        res.setHeader("Expires", "0");
      }
    },
  })
);

app.get("/", (_req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  res.sendFile(path.join(WEB_DIR, "index.html"));
});

app.listen(PORT, HOST, () => {
  console.log(`[HOST SERVER] Running directly at http://${HOST}:${PORT}`);
  console.log(`[HOST SERVER] Loaded ${getBooks().length} books from catalog.`);
});
