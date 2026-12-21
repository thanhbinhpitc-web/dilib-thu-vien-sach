import fs from "node:fs";
import path from "node:path";
import { CookieJar, safeFetch } from "./net.js";
import { extractDriveId, resolveBookLinks } from "./crawler.js";
import {
  DEFAULT_CATEGORY,
  getBooks,
  normalizeVietnameseTitle,
  resolveSafeCategoryDir,
  resolveSafeFilePath,
  sanitizeFilename,
  saveBooks,
} from "./storage.js";
import type { BookItem } from "./types.js";

const MAX_FILE_BYTES = 200 * 1024 * 1024; // 200 MB safety cap per file

export function hasDownloadableLink(book: BookItem): boolean {
  return Boolean(
    book.drive_url ||
      book.drive_id ||
      book.direct_pdf_url ||
      book.download_url ||
      book.epub_download_url ||
      book.epub_drive_url ||
      book.epub_drive_id ||
      book.audio_url ||
      (Array.isArray(book.audio_urls) && book.audio_urls.length > 0)
  );
}

function isValidPdfHead(buf: Buffer): boolean {
  return buf.length >= 5 && buf.subarray(0, 5).equals(Buffer.from("%PDF-"));
}

function isValidZipHead(buf: Buffer): boolean {
  return buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
}

function isValidAudioHead(buf: Buffer, contentType: string, url: string): boolean {
  if (buf.length >= 4) {
    if (
      buf.subarray(0, 3).equals(Buffer.from("ID3")) ||
      (buf[0] === 0xff && (buf[1] === 0xfb || buf[1] === 0xf3 || buf[1] === 0xf2)) ||
      buf.subarray(0, 4).equals(Buffer.from("OggS")) ||
      buf.subarray(0, 4).equals(Buffer.from("RIFF"))
    ) {
      return true;
    }
    if (buf.length >= 8 && buf.subarray(4, 8).equals(Buffer.from("ftyp"))) {
      return true;
    }
  }
  const ct = contentType.toLowerCase();
  if (ct.startsWith("audio/")) return true;
  if (ct.includes("application/octet-stream") && /\.(mp3|m4a|ogg|wav|aac)(?:$|\?)/i.test(url)) {
    return true;
  }
  return false;
}

function isHtmlPayload(buf: Buffer, contentType: string): boolean {
  const ct = contentType.toLowerCase();
  if (ct.includes("text/html") || ct.includes("application/xhtml")) return true;
  const snippet = buf.subarray(0, 512).toString("utf-8").trim().toLowerCase();
  return snippet.startsWith("<!doctype html") || snippet.startsWith("<html") || snippet.includes("<head>");
}

function extractGdriveConfirmUrl(htmlBody: string, fileId: string): string {
  const actionM = htmlBody.match(/action="([^"]+)"/i);
  if (actionM) {
    const action = actionM[1].replace(/&amp;/g, "&");
    const params = new URLSearchParams();
    for (const m of htmlBody.matchAll(/<input[^>]+name="([^"]+)"[^>]+value="([^"]*)"/gi)) {
      params.set(m[1], m[2]);
    }
    if (Array.from(params.keys()).length > 0) {
      const sep = action.includes("?") ? "&" : "?";
      return `${action}${sep}${params.toString()}`;
    }
  }
  const confirmM = htmlBody.match(/confirm=([0-9A-Za-z_-]+)/);
  if (fileId && confirmM) {
    return `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=${confirmM[1]}`;
  }
  if (fileId) {
    return `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t`;
  }
  return "";
}

function isDriveDownloadDisabledHtml(htmlBody: string): boolean {
  const low = htmlBody.toLowerCase();
  return (
    low.includes("cannot download") ||
    low.includes("cannotexportfile") ||
    low.includes("download quota exceeded") ||
    low.includes("request access") ||
    low.includes("accounts.google.com/servicelogin") ||
    low.includes("you need access")
  );
}

function buildPdfCandidateUrls(book: BookItem): string[] {
  const candidates: string[] = [];
  const driveId = book.drive_id || extractDriveId(book.drive_url || "") || extractDriveId(book.download_url || "");
  if (driveId) {
    candidates.push(`https://drive.usercontent.google.com/download?id=${driveId}&export=download&confirm=t`);
    candidates.push(`https://drive.google.com/uc?export=download&id=${driveId}&confirm=t`);
  }
  if (book.direct_pdf_url) candidates.push(book.direct_pdf_url);
  if (book.download_url) candidates.push(book.download_url);
  if (book.drive_url && !book.drive_url.includes("/view")) candidates.push(book.drive_url);

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const u of candidates) {
    if (u && !seen.has(u)) {
      seen.add(u);
      unique.push(u);
    }
  }
  return unique;
}

function detectExtensionFromResponse(
  firstChunk: Buffer,
  contentType: string,
  contentDisp: string,
  fallbackExt: string
): string {
  if (isValidPdfHead(firstChunk)) return ".pdf";
  const dispMatch = contentDisp.match(/filename\*?=(?:UTF-8''|")?([^";\r\n"]+)/i);
  if (dispMatch) {
    const extM = dispMatch[1].match(/\.(pdf|epub|docx?|xlsx?|pptx?|zip|rar|mp3|m4a|ogg|wav)/i);
    if (extM) return extM[0].toLowerCase();
  }
  const ct = contentType.toLowerCase();
  if (ct.includes("application/pdf")) return ".pdf";
  if (ct.includes("application/epub")) return ".epub";
  if (ct.includes("wordprocessingml")) return ".docx";
  if (ct.includes("spreadsheetml")) return ".xlsx";
  if (ct.includes("presentationml")) return ".pptx";
  if (ct.includes("audio/mpeg")) return ".mp3";
  if (ct.includes("audio/mp4")) return ".m4a";
  if (isValidZipHead(firstChunk) && fallbackExt === ".epub") return ".epub";
  return fallbackExt;
}

async function readFirstChunk(
  response: Response
): Promise<{ head: Buffer; reader: ReadableStreamDefaultReader<Uint8Array> | null }> {
  if (!response.body) return { head: Buffer.alloc(0), reader: null };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < 8192) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  return { head: Buffer.concat(chunks), reader };
}

async function writeReaderToFile(
  head: Buffer,
  reader: ReadableStreamDefaultReader<Uint8Array> | null,
  tmpPath: string,
  signal?: AbortSignal
): Promise<number> {
  const ws = fs.createWriteStream(tmpPath);
  let written = 0;
  try {
    if (head.byteLength > 0) {
      await new Promise<void>((resolve, reject) => {
        ws.write(head, (err) => (err ? reject(err) : resolve()));
      });
      written += head.byteLength;
    }
    if (reader) {
      while (true) {
        if (signal?.aborted) {
          await reader.cancel().catch(() => {});
          throw new Error("Tác vụ đã bị dừng.");
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          written += value.byteLength;
          if (written > MAX_FILE_BYTES) {
            await reader.cancel().catch(() => {});
            throw new Error("File vượt quá giới hạn 200 MB trên host.");
          }
          await new Promise<void>((resolve, reject) => {
            ws.write(Buffer.from(value), (err) => (err ? reject(err) : resolve()));
          });
        }
      }
    }
    await new Promise<void>((resolve, reject) => {
      ws.end(() => resolve());
      ws.on("error", reject);
    });
    return written;
  } catch (err) {
    ws.destroy();
    fs.rmSync(tmpPath, { force: true });
    throw err;
  }
}

async function drainReaderAsText(
  head: Buffer,
  reader: ReadableStreamDefaultReader<Uint8Array> | null,
  maxBytes = 512 * 1024
): Promise<string> {
  const chunks: Uint8Array[] = [head];
  let total = head.byteLength;
  if (reader) {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks).toString("utf-8");
}

function isValidFileOnDisk(filePath: string): boolean {
  try {
    if (!fs.existsSync(filePath)) return false;
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size <= 512) return false;
    const fd = fs.openSync(filePath, "r");
    const buf = Buffer.alloc(16);
    fs.readSync(fd, buf, 0, 16, 0);
    fs.closeSync(fd);
    return !isHtmlPayload(buf, "");
  } catch {
    return false;
  }
}

export async function downloadSingleBook(
  book: BookItem,
  destFolderInput: string,
  signal?: AbortSignal
): Promise<{ id: string; result: "downloaded" | "skipped" | "no_link" | "error" }> {
  const { category, dirPath } = resolveSafeCategoryDir(
    book.category || destFolderInput || book.drive_dest || DEFAULT_CATEGORY
  );
  fs.mkdirSync(dirPath, { recursive: true });

  const existingExt =
    (book.file_name || "").match(/\.(pdf|epub|docx?|xlsx?|pptx?|zip|rar|mp3|m4a|ogg|wav)$/i)?.[0]?.toLowerCase() ||
    ".pdf";
  const baseName = sanitizeFilename(
    normalizeVietnameseTitle(
      (book.raw_title || book.title || `Sách ${book.id}`).replace(
        /\.(pdf|epub|docx?|xlsx?|pptx?|zip|rar|mp3|m4a|ogg|wav)$/i,
        ""
      )
    )
  );
  const initialFileName = `${baseName}${existingExt}`;
  const initialTarget = resolveSafeFilePath(dirPath, initialFileName);

  // If already downloaded on host disk
  if (isValidFileOnDisk(initialTarget)) {
    book.host_path = initialTarget;
    book.file_name = path.basename(initialTarget);
    book.status = "downloaded";
    book.category = category;
    book.drive_dest = category;
    book.file_size_mb = Number((fs.statSync(initialTarget).size / 1048576).toFixed(2));
    delete book.error;
    return { id: book.id, result: "skipped" };
  }

  // If no link yet on dilib item, try resolving detail page once
  if (!hasDownloadableLink(book) && (!book.source_type || book.source_type === "dilib") && book.detail_url) {
    await resolveBookLinks(book);
  }

  const candidates = buildPdfCandidateUrls(book);
  if (candidates.length === 0 && !book.epub_download_url && !book.audio_url) {
    book.status = "no_link";
    book.error = book.error || "Không tìm thấy link tải cho tài liệu này.";
    book.category = category;
    book.drive_dest = category;
    return { id: book.id, result: "no_link" };
  }

  const cookieJar = new CookieJar();
  let lastError = "Không thể tải file từ các nguồn.";
  const driveId = book.drive_id || extractDriveId(book.drive_url || "") || extractDriveId(book.download_url || "");

  for (const candidateUrl of candidates) {
    if (signal?.aborted) {
      throw new Error("Tác vụ đã bị dừng.");
    }
    const tmpPath = resolveSafeFilePath(dirPath, `.tmp_${book.id}_${Date.now()}.part`);
    try {
      const { response } = await safeFetch(candidateUrl, {
        cookieJar,
        timeoutMs: 60000,
        signal,
      });

      if (response.status === 403) {
        await response.body?.cancel().catch(() => {});
        lastError = driveId
          ? "Google Drive chặn tải trực tiếp (403 - File chỉ cho xem hoặc quá giới hạn tải). Hãy bấm 'Mở Drive' để xem."
          : "Nguồn chặn tải trực tiếp (HTTP 403).";
        continue;
      }
      if (response.status >= 400) {
        await response.body?.cancel().catch(() => {});
        lastError = `Nguồn trả về lỗi HTTP ${response.status}`;
        continue;
      }

      const contentType = response.headers.get("content-type") || "";
      const contentDisp = response.headers.get("content-disposition") || "";
      const { head, reader } = await readFirstChunk(response);

      if (isHtmlPayload(head, contentType)) {
        const htmlBody = await drainReaderAsText(head, reader);
        if (isDriveDownloadDisabledHtml(htmlBody)) {
          lastError =
            "File Google Drive bị chủ sở hữu khóa tải hoặc yêu cầu quyền truy cập — hãy bấm 'Mở Drive' để xem online.";
          continue;
        }
        const confirmUrl = extractGdriveConfirmUrl(htmlBody, driveId);
        if (!confirmUrl || confirmUrl === candidateUrl) {
          lastError = "Nguồn trả về trang HTML thay vì file tài liệu.";
          continue;
        }

        const { response: resp2 } = await safeFetch(confirmUrl, {
          cookieJar,
          timeoutMs: 90000,
          signal,
        });
        const ct2 = resp2.headers.get("content-type") || "";
        const cd2 = resp2.headers.get("content-disposition") || "";
        const { head: head2, reader: reader2 } = await readFirstChunk(resp2);
        if (resp2.status >= 400 || isHtmlPayload(head2, ct2)) {
          const errHtml = await drainReaderAsText(head2, reader2);
          lastError = isDriveDownloadDisabledHtml(errHtml)
            ? "File Google Drive bị khóa tải trực tiếp hoặc vượt giới hạn lượt tải — bấm 'Mở Drive' để xem."
            : "Google Drive không trả về file nhị phân sau bước xác nhận.";
          continue;
        }

        const finalExt = detectExtensionFromResponse(head2, ct2, cd2, existingExt);
        const targetPath = resolveSafeFilePath(dirPath, `${baseName}${finalExt}`);
        const bytes = await writeReaderToFile(head2, reader2, tmpPath, signal);
        if (bytes > 512) {
          fs.renameSync(tmpPath, targetPath);
          book.host_path = targetPath;
          book.local_path = targetPath;
          book.file_name = path.basename(targetPath);
          book.status = "downloaded";
          book.category = category;
          book.drive_dest = category;
          book.file_size_mb = Number((bytes / 1048576).toFixed(2));
          book.formats = [finalExt.replace(".", "").toUpperCase()];
          delete book.error;
          return { id: book.id, result: "downloaded" };
        }
        fs.rmSync(tmpPath, { force: true });
        continue;
      }

      // Direct binary payload (PDF, EPUB, DOCX, ZIP, Audio...)
      const looksBinary =
        isValidPdfHead(head) ||
        isValidZipHead(head) ||
        isValidAudioHead(head, contentType, candidateUrl) ||
        contentType.toLowerCase().includes("application/") ||
        contentType.toLowerCase().includes("audio/");

      if (!looksBinary) {
        await reader?.cancel().catch(() => {});
        lastError = `Định dạng không hợp lệ (${contentType || "unknown"})`;
        continue;
      }

      const finalExt = detectExtensionFromResponse(head, contentType, contentDisp, existingExt);
      const targetPath = resolveSafeFilePath(dirPath, `${baseName}${finalExt}`);
      const bytes = await writeReaderToFile(head, reader, tmpPath, signal);
      if (bytes > 512) {
        fs.renameSync(tmpPath, targetPath);
        book.host_path = targetPath;
        book.local_path = targetPath;
        book.file_name = path.basename(targetPath);
        book.status = "downloaded";
        book.category = category;
        book.drive_dest = category;
        book.file_size_mb = Number((bytes / 1048576).toFixed(2));
        book.formats = [finalExt.replace(".", "").toUpperCase()];
        delete book.error;
        return { id: book.id, result: "downloaded" };
      }
      fs.rmSync(tmpPath, { force: true });
    } catch (err) {
      fs.rmSync(tmpPath, { force: true });
      if (signal?.aborted) throw err;
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  book.status = "error";
  book.error = lastError;
  book.category = category;
  book.drive_dest = category;
  return { id: book.id, result: "error" };
}

export async function downloadBooksBatch(options: {
  driveDest: string;
  workers?: number;
  targetIds?: Set<string> | null;
  pendingOnly?: boolean;
  signal?: AbortSignal;
  progressCb?: (info: {
    phase: "downloading";
    current: number;
    total: number;
    done: number;
    error: number;
    message: string;
  }) => void;
}): Promise<{
  total: number;
  done: number;
  error: number;
  remaining: number;
  stopped: boolean;
}> {
  const books = getBooks();
  const { category } = resolveSafeCategoryDir(options.driveDest || DEFAULT_CATEGORY);
  const workers = Math.max(1, Math.min(12, options.workers || 6));

  const targets: BookItem[] = [];
  for (const b of books) {
    if (options.targetIds && !options.targetIds.has(String(b.id))) continue;
    const hostOk = Boolean(b.host_path) && fs.existsSync(b.host_path as string);
    if (b.status === "downloaded" && hostOk) continue;
    // Skip legacy Windows-downloaded items unless explicitly targeted by IDs
    if (!options.targetIds && b.status === "downloaded") continue;
    if (options.pendingOnly && (b.status === "error" || b.status === "no_link")) {
      if (!hasDownloadableLink(b)) continue;
    }
    targets.push(b);
  }

  targets.sort((a, b) => (a.status === "pending" || !a.status ? 0 : 1) - (b.status === "pending" || !b.status ? 0 : 1));

  if (targets.length === 0) {
    return { total: 0, done: 0, error: 0, remaining: 0, stopped: false };
  }

  let completed = 0;
  let doneCount = 0;
  let errorCount = 0;
  let stopped = false;

  options.progressCb?.({
    phase: "downloading",
    current: 0,
    total: targets.length,
    done: 0,
    error: 0,
    message: `Đang tải 0/${targets.length} file về host...`,
  });

  let cursor = 0;
  const runWorker = async () => {
    while (cursor < targets.length) {
      if (options.signal?.aborted) {
        stopped = true;
        break;
      }
      const idx = cursor;
      cursor += 1;
      const book = targets[idx];
      try {
        const res = await downloadSingleBook(book, book.category || category, options.signal);
        if (res.result === "downloaded" || res.result === "skipped") doneCount += 1;
        else errorCount += 1;
      } catch {
        if (options.signal?.aborted) {
          stopped = true;
          break;
        }
        errorCount += 1;
      }
      completed += 1;
      if (completed % 3 === 0 || completed === targets.length) {
        saveBooks(books, category);
      }
      options.progressCb?.({
        phase: "downloading",
        current: completed,
        total: targets.length,
        done: doneCount,
        error: errorCount,
        message: `Đang tải ${completed}/${targets.length} • Thành công: ${doneCount} • Lỗi: ${errorCount}`,
      });
    }
  };

  await Promise.all(Array.from({ length: Math.min(workers, targets.length) }, runWorker));
  saveBooks(books, category);

  const remaining = Math.max(0, targets.length - completed);
  return {
    total: targets.length,
    done: doneCount,
    error: errorCount,
    remaining,
    stopped,
  };
}
