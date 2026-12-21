import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as cheerio from "cheerio";
import { fetchText, resolveRedirectLocation } from "./net.js";
import {
  DEFAULT_CATEGORY,
  assignUniqueFilenames,
  decodeHtmlEntities,
  getBooks,
  normalizeVietnameseTitle,
  resolveSafeCategoryDir,
  sanitizeFilename,
  sanitizeFolderName,
  saveBooks,
  splitTitleAuthor,
} from "./storage.js";
import type { BookItem, CrawlResult, SourceType } from "./types.js";

export const DILIB_BASE_URL = "https://dilib.vn";
export const DEFAULT_CATEGORY_URL = "https://dilib.vn/thu-vien/ton-giao-tam-linh/";

const LINK_LABEL_IGNORE_RE =
  /^(xem\s*ngay|xem|tải\s*(?:về|ngay|xuống)?|download|link|mở|open|view|chi\s*tiết|đọc\s*ngay|qr|qr\s*code|link\s*tải)$/i;

const HEADER_CELL_RE =
  /^(stt|tt|số\s*tt|no\.?|#|tên\s*(?:file|sách|tài\s*liệu)|tiêu\s*đề|ảnh\s*trang\s*đầu|ảnh\s*bìa|xem\s*ngay|link|tải\s*về|qr|ghi\s*chú)$/i;

export function extractDriveId(url: string): string {
  if (!url) return "";
  const m1 = url.match(/\/file\/d\/([A-Za-z0-9_-]{15,})/);
  if (m1) return m1[1];
  const m2 = url.match(/[?&]id=([A-Za-z0-9_-]{15,})/);
  if (m2) return m2[1];
  const m3 = url.match(/\/d\/([A-Za-z0-9_-]{15,})/);
  if (m3 && url.includes("drive.google.com")) return m3[1];
  return "";
}

export function extractGoogleDocId(url: string): { id: string; isPublished: boolean } | null {
  const pubM = url.match(/docs\.google\.com\/document\/d\/e\/([A-Za-z0-9_-]{15,})/i);
  if (pubM) return { id: pubM[1], isPublished: true };
  const m = url.match(/docs\.google\.com\/document\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{15,})/i);
  if (m) return { id: m[1], isPublished: false };
  return null;
}

export function extractGoogleSheetId(url: string): { id: string; isPublished: boolean } | null {
  const pubM = url.match(/docs\.google\.com\/spreadsheets\/d\/e\/([A-Za-z0-9_-]{15,})/i);
  if (pubM) return { id: pubM[1], isPublished: true };
  const m = url.match(/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{15,})/i);
  if (m) return { id: m[1], isPublished: false };
  return null;
}

export function extractDriveFolderId(url: string): string {
  const m1 = url.match(/drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?folders|folderview\?id=)\/?([A-Za-z0-9_-]{15,})/i);
  if (m1) return m1[1];
  const m2 = url.match(/drive\.google\.com\/embeddedfolderview\?[^#]*id=([A-Za-z0-9_-]{15,})/i);
  if (m2) return m2[1];
  return "";
}

export function unwrapGoogleRedirect(rawUrl: string): string {
  const trimmed = decodeHtmlEntities((rawUrl || "").trim());
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (
      (parsed.hostname === "www.google.com" || parsed.hostname === "google.com") &&
      parsed.pathname === "/url"
    ) {
      const q = parsed.searchParams.get("q") || parsed.searchParams.get("url");
      if (q && /^https?:\/\//i.test(q)) {
        return q.trim();
      }
    }
  } catch {
    // ignore
  }
  return trimmed;
}

export function detectSourceType(url: string): SourceType {
  const clean = (url || "").trim();
  if (extractGoogleDocId(clean)) return "google_docs";
  if (extractGoogleSheetId(clean)) return "google_sheets";
  if (extractDriveFolderId(clean)) return "google_drive_folder";
  if (extractDriveId(clean) && /drive\.(?:usercontent\.)?google\.com/i.test(clean)) return "google_drive";
  if (/dilib\.vn/i.test(clean)) return "dilib";
  return "direct";
}

function makeShortHash(value: string): string {
  return crypto.createHash("sha1").update(value).digest("hex").slice(0, 12);
}

function buildBookFromFileEntry(params: {
  rawName: string;
  linkUrl: string;
  thumbUrl?: string;
  sourceType: SourceType;
  sourceUrl: string;
  category: string;
  page?: number;
}): BookItem {
  const cleanLink = unwrapGoogleRedirect(params.linkUrl);
  const driveId = extractDriveId(cleanLink);
  const id = driveId ? `gd_${driveId.slice(0, 16)}` : `ext_${makeShortHash(cleanLink + "|" + params.rawName)}`;

  const extMatch = params.rawName.match(/\.(pdf|epub|docx?|xlsx?|pptx?|zip|rar|mp3|m4a|ogg|wav)$/i);
  const urlExtMatch = cleanLink.match(/\.(pdf|epub|docx?|xlsx?|pptx?|zip|rar|mp3|m4a|ogg|wav)(?:$|\?|#)/i);
  const ext = (extMatch?.[0] || urlExtMatch?.[0] || ".pdf").toLowerCase();

  const nameNoExt = params.rawName
    .replace(/\.(pdf|epub|docx?|xlsx?|pptx?|zip|rar|mp3|m4a|ogg|wav)$/i, "")
    .trim();
  const displayRaw = normalizeVietnameseTitle(nameNoExt || (driveId ? `Tài liệu Drive ${driveId.slice(0, 8)}` : "Tài liệu"));
  const { title, author } = splitTitleAuthor(displayRaw);
  const fileName = `${sanitizeFilename(displayRaw)}${ext}`;

  const driveViewUrl = driveId ? `https://drive.google.com/file/d/${driveId}/view` : "";
  const thumbUrl =
    params.thumbUrl && /^https?:\/\//i.test(params.thumbUrl)
      ? params.thumbUrl
      : driveId
        ? `https://drive.google.com/thumbnail?id=${driveId}&sz=w320`
        : "";

  const isEpub = ext === ".epub";
  const isAudio = /\.(mp3|m4a|ogg|wav)$/i.test(ext);

  const book: BookItem = {
    id,
    title,
    author,
    raw_title: displayRaw,
    page: params.page ?? 1,
    detail_url: driveViewUrl || cleanLink,
    thumb_url: thumbUrl,
    hex_id: "",
    download_url: driveId
      ? `https://drive.usercontent.google.com/download?id=${driveId}&export=download&confirm=t`
      : cleanLink,
    direct_pdf_url: !driveId && ext === ".pdf" ? cleanLink : "",
    drive_url: driveViewUrl || (driveId ? cleanLink : ""),
    drive_id: driveId,
    file_name: fileName,
    status: "pending",
    drive_dest: params.category,
    category: params.category,
    source_type: params.sourceType,
    source_url: params.sourceUrl,
  };

  if (isEpub) {
    book.epub_download_url = book.download_url;
    if (driveId) {
      book.epub_drive_id = driveId;
      book.epub_drive_url = driveViewUrl;
    }
  }
  if (isAudio) {
    book.audio_url = cleanLink;
    book.audio_urls = [cleanLink];
  }

  return book;
}

function isUsefulDocumentLink(url: string): boolean {
  const clean = unwrapGoogleRedirect(url);
  if (!/^https?:\/\//i.test(clean)) return false;
  if (extractDriveId(clean)) return true;
  if (/\.(pdf|epub|docx?|xlsx?|pptx?|zip|rar|mp3|m4a|ogg|wav)(?:$|\?|#)/i.test(clean)) return true;
  if (/docs\.google\.com\/(document|spreadsheets|presentation)\/d\//i.test(clean)) return true;
  if (/mediafire\.com|mega\.nz|fshare\.vn|dropbox\.com|onedrive\.live\.com|archive\.org\/download/i.test(clean)) {
    return true;
  }
  return false;
}

function extractTitleFromHtml(html: string): string {
  const $ = cheerio.load(html);
  const h1 = $("h1, .title, p.title").first().text().trim();
  const bodyFirstHeading = $("body p, body h1, body h2, body h3")
    .toArray()
    .map((el) => $(el).text().trim())
    .find((txt) => txt.length >= 2 && txt.length <= 120 && !/^danh sách file trong/i.test(txt));
  const listTitleMatch = html.match(/Danh\s+sách\s+file\s+trong\s*:\s*([^<\n\r]{2,100})/i);
  if (listTitleMatch) {
    return sanitizeFolderName(decodeHtmlEntities(listTitleMatch[1]).trim());
  }
  const pageTitle = $("title")
    .first()
    .text()
    .replace(/\s*[-–|]\s*Google\s+(Docs|Tài liệu|Sheets|Trang tính|Drive).*$/i, "")
    .trim();
  return sanitizeFolderName(h1 || pageTitle || bodyFirstHeading || "");
}

function parseTableHtmlToBooks(
  html: string,
  sourceType: SourceType,
  sourceUrl: string,
  category: string
): BookItem[] {
  const $ = cheerio.load(html);
  const books: BookItem[] = [];
  const seenKeys = new Set<string>();

  // 1. Parse all table rows (handles Google Docs/Sheets tables like: STT | Tên file | Ảnh trang đầu | Xem ngay | QR)
  $("table tr").each((rowIdx, tr) => {
    const cells = $(tr).find("td, th").toArray();
    if (cells.length === 0) return;

    const linksInRow: { url: string; text: string }[] = [];
    $(tr)
      .find("a[href]")
      .each((_, a) => {
        const href = unwrapGoogleRedirect($(a).attr("href") || "");
        if (!isUsefulDocumentLink(href)) return;
        linksInRow.push({ url: href, text: $(a).text().trim() });
      });

    // Also inspect raw cell text for bare Drive/PDF URLs
    const rowText = $(tr).text();
    const bareUrls = rowText.match(/https?:\/\/[^\s"'<>]+/gi) || [];
    for (const rawU of bareUrls) {
      const cleanU = unwrapGoogleRedirect(rawU.replace(/[),.;]+$/, ""));
      if (isUsefulDocumentLink(cleanU) && !linksInRow.some((x) => x.url === cleanU)) {
        linksInRow.push({ url: cleanU, text: "" });
      }
    }

    if (linksInRow.length === 0) return;

    // Pick best title cell (skip STT numbers, header labels, and "Xem ngay")
    const cellTexts = cells.map((c) => $(c).text().replace(/\s+/g, " ").trim());
    let chosenTitle = "";
    for (const txt of cellTexts) {
      if (!txt) continue;
      if (/^\d{1,5}[.)]?$/.test(txt)) continue;
      if (HEADER_CELL_RE.test(txt)) continue;
      if (LINK_LABEL_IGNORE_RE.test(txt)) continue;
      if (/^https?:\/\//i.test(txt)) continue;
      if (/\.(pdf|epub|docx?|xlsx?|pptx?|zip|mp3|m4a)$/i.test(txt)) {
        chosenTitle = txt;
        break;
      }
      if (txt.length > chosenTitle.length) {
        chosenTitle = txt;
      }
    }

    if (!chosenTitle) {
      const linkText = linksInRow.find((l) => l.text && !LINK_LABEL_IGNORE_RE.test(l.text))?.text;
      chosenTitle = linkText || `Tài liệu #${rowIdx + 1}`;
    }

    // Pick cover thumbnail (first image in the row that doesn't look like a QR code cell)
    let thumbUrl = "";
    const imgs = $(tr).find("img[src]").toArray();
    for (let i = 0; i < imgs.length; i += 1) {
      const src = $(imgs[i]).attr("src") || "";
      const alt = ($(imgs[i]).attr("alt") || "").toLowerCase();
      if (!src || src.startsWith("data:image/gif")) continue;
      if (alt.includes("qr")) continue;
      // If there are 2 images (cover + QR), the first one is the cover image
      if (/^https?:\/\//i.test(src)) {
        thumbUrl = src;
        break;
      }
    }

    for (const link of linksInRow) {
      const driveId = extractDriveId(link.url);
      const dedupeKey = driveId || link.url;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);

      books.push(
        buildBookFromFileEntry({
          rawName: chosenTitle,
          linkUrl: link.url,
          thumbUrl,
          sourceType,
          sourceUrl,
          category,
          page: 1,
        })
      );
    }
  });

  // 2. Fallback: standalone links outside tables (e.g. bullet lists in Google Docs)
  if (books.length === 0) {
    $("a[href]").each((idx, a) => {
      const href = unwrapGoogleRedirect($(a).attr("href") || "");
      if (!isUsefulDocumentLink(href)) return;
      const driveId = extractDriveId(href);
      const dedupeKey = driveId || href;
      if (seenKeys.has(dedupeKey)) return;
      seenKeys.add(dedupeKey);

      let label = $(a).text().replace(/\s+/g, " ").trim();
      if (!label || LINK_LABEL_IGNORE_RE.test(label) || /^https?:\/\//i.test(label)) {
        const parentText = $(a).parent().text().replace(/\s+/g, " ").trim();
        const cleanedParent = parentText
          .replace(href, "")
          .replace(/\b(xem\s*ngay|tải\s*về|download|link)\b/gi, "")
          .replace(/^\d+[.):\-\s]+/, "")
          .trim();
        if (cleanedParent && cleanedParent.length <= 200) {
          label = cleanedParent;
        } else {
          label = `Tài liệu #${idx + 1}`;
        }
      }

      books.push(
        buildBookFromFileEntry({
          rawName: label,
          linkUrl: href,
          sourceType,
          sourceUrl,
          category,
          page: 1,
        })
      );
    });
  }

  return books;
}

/**
 * Fallback parser for view-only/export-disabled Google Docs where /export returns 403.
 * Extracts text segments and Drive/PDF links embedded in DOCS_modelChunk JS payloads.
 */
function parseGoogleDocsModelChunks(
  rawHtml: string,
  sourceUrl: string,
  category: string
): BookItem[] {
  const unescaped = rawHtml
    .replace(/\\u003d/gi, "=")
    .replace(/\\u0026/gi, "&")
    .replace(/\\u002f/gi, "/")
    .replace(/\\\//g, "/");

  // Collect all Drive file URLs / direct file URLs in appearance order
  const urlMatches = unescaped.match(
    /https:\/\/(?:drive\.google\.com\/(?:file\/d\/[A-Za-z0-9_-]{15,}[^\s"'\\<>]*|open\?id=[A-Za-z0-9_-]{15,}[^\s"'\\<>]*|uc\?[^\s"'\\<>]*id=[A-Za-z0-9_-]{15,}[^\s"'\\<>]*)|[^\s"'\\<>]+\.(?:pdf|epub|docx?|xlsx?|pptx?))/gi
  );
  if (!urlMatches || urlMatches.length === 0) return [];

  const uniqueUrls: string[] = [];
  const seenIds = new Set<string>();
  for (const raw of urlMatches) {
    const clean = unwrapGoogleRedirect(raw.replace(/[\\"'<>),.;]+$/, ""));
    const did = extractDriveId(clean);
    const key = did || clean;
    if (seenIds.has(key)) continue;
    // Ignore the document's own preview/icon assets
    if (/\/drive-viewer\/|\/thumbnail|googleusercontent\.com/i.test(clean)) continue;
    seenIds.add(key);
    uniqueUrls.push(clean);
  }

  if (uniqueUrls.length === 0) return [];

  // Extract DOCS_modelChunk text stream ("s":"...")
  const textRuns: string[] = [];
  const sRe = /"s"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
  let m: RegExpExecArray | null;
  while ((m = sRe.exec(rawHtml)) !== null) {
    try {
      const decoded = JSON.parse(`"${m[1]}"`) as string;
      if (decoded) textRuns.push(decoded);
    } catch {
      // ignore malformed escape
    }
  }

  const fullText = textRuns.join("");
  const lines = fullText
    .split(/[\r\n\u000b\u000c\u0010-\u001f]+/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => {
      if (!line || line.length < 3) return false;
      if (/^\d{1,5}[.)]?$/.test(line)) return false;
      if (HEADER_CELL_RE.test(line)) return false;
      if (LINK_LABEL_IGNORE_RE.test(line)) return false;
      if (/^danh sách file trong/i.test(line)) return false;
      return true;
    });

  // Prefer lines ending with file extensions (.pdf, .epub, .docx) or long book titles
  const pdfLines = lines.filter((l) => /\.(pdf|epub|docx?|xlsx?|pptx?|zip)$/i.test(l));
  const candidateTitles = pdfLines.length >= uniqueUrls.length * 0.5 ? pdfLines : lines;

  return uniqueUrls.map((linkUrl, idx) => {
    const title = candidateTitles[idx] || `Tài liệu #${idx + 1}`;
    return buildBookFromFileEntry({
      rawName: title,
      linkUrl,
      sourceType: "google_docs",
      sourceUrl,
      category,
      page: 1,
    });
  });
}

async function crawlGoogleDoc(
  url: string,
  requestedCategory: string,
  progressCb?: (msg: string) => void
): Promise<{ books: BookItem[]; category: string; docTitle: string }> {
  const parsed = extractGoogleDocId(url);
  if (!parsed) throw new Error("Link Google Docs không hợp lệ.");

  const endpoints = parsed.isPublished
    ? [
        { label: "pub", url: `https://docs.google.com/document/d/e/${parsed.id}/pub` },
        { label: "original", url },
      ]
    : [
        { label: "export-html", url: `https://docs.google.com/document/d/${parsed.id}/export?format=html` },
        { label: "mobilebasic", url: `https://docs.google.com/document/d/${parsed.id}/mobilebasic` },
        { label: "preview", url: `https://docs.google.com/document/d/${parsed.id}/preview` },
        { label: "edit", url: `https://docs.google.com/document/d/${parsed.id}/edit` },
      ];

  let docTitle = "";
  let bestBooks: BookItem[] = [];
  let sawLoginWall = false;
  let saw403 = false;

  for (const ep of endpoints) {
    progressCb?.(`Đang phân tích Google Docs (${ep.label})...`);
    try {
      const res = await fetchText(ep.url, { timeoutMs: 20000, retries: 1 });
      if (res.status === 401 || res.status === 403) {
        saw403 = true;
        continue;
      }
      if (res.finalUrl.includes("accounts.google.com")) {
        sawLoginWall = true;
        continue;
      }
      if (res.status >= 400 || !res.text) continue;

      const foundTitle = extractTitleFromHtml(res.text);
      if (foundTitle && !docTitle) docTitle = foundTitle;
      const effectiveCategory =
        requestedCategory && requestedCategory !== DEFAULT_CATEGORY
          ? requestedCategory
          : foundTitle || requestedCategory || "Google Docs";

      const tableBooks = parseTableHtmlToBooks(res.text, "google_docs", url, effectiveCategory);
      if (tableBooks.length > bestBooks.length) {
        bestBooks = tableBooks;
      }
      if (bestBooks.length > 0 && (ep.label === "export-html" || ep.label === "mobilebasic" || ep.label === "pub")) {
        return { books: bestBooks, category: effectiveCategory, docTitle: foundTitle || effectiveCategory };
      }

      const chunkBooks = parseGoogleDocsModelChunks(res.text, url, effectiveCategory);
      if (chunkBooks.length > bestBooks.length) {
        bestBooks = chunkBooks;
      }
      if (bestBooks.length > 0) {
        return { books: bestBooks, category: effectiveCategory, docTitle: foundTitle || effectiveCategory };
      }
    } catch {
      continue;
    }
  }

  if (bestBooks.length === 0) {
    if (sawLoginWall) {
      throw new Error(
        "Google Docs này đang để chế độ Riêng tư (cần đăng nhập). Hãy bật chia sẻ 'Bất kỳ ai có đường liên kết' hoặc dùng nút 'Dán bảng / danh sách link'!"
      );
    }
    if (saw403) {
      throw new Error(
        "Google Docs bị chủ sở hữu chặn xuất tự động (403). Bạn hãy mở tài liệu, copy bảng/nội dung rồi bấm nút '📋 Dán bảng / danh sách link' để hệ thống tách toàn bộ file ngay!"
      );
    }
    throw new Error("Không tìm thấy đường link tải file (Google Drive / PDF / EPUB) trong Google Docs này.");
  }

  return { books: bestBooks, category: docTitle || requestedCategory, docTitle };
}

async function crawlGoogleSheet(
  url: string,
  requestedCategory: string,
  progressCb?: (msg: string) => void
): Promise<{ books: BookItem[]; category: string; docTitle: string }> {
  const parsed = extractGoogleSheetId(url);
  if (!parsed) throw new Error("Link Google Sheets không hợp lệ.");

  const endpoints = parsed.isPublished
    ? [
        { label: "pubhtml", url: `https://docs.google.com/spreadsheets/d/e/${parsed.id}/pubhtml` },
        { label: "original", url },
      ]
    : [
        { label: "htmlview", url: `https://docs.google.com/spreadsheets/d/${parsed.id}/htmlview` },
        { label: "gviz", url: `https://docs.google.com/spreadsheets/d/${parsed.id}/gviz/tq?tqx=out:html` },
        { label: "export", url: `https://docs.google.com/spreadsheets/d/${parsed.id}/export?format=html` },
      ];

  for (const ep of endpoints) {
    progressCb?.(`Đang phân tích Google Sheets (${ep.label})...`);
    try {
      const res = await fetchText(ep.url, { timeoutMs: 20000, retries: 1 });
      if (res.status >= 400 || res.finalUrl.includes("accounts.google.com") || !res.text) continue;
      const foundTitle = extractTitleFromHtml(res.text);
      const effectiveCategory =
        requestedCategory && requestedCategory !== DEFAULT_CATEGORY
          ? requestedCategory
          : foundTitle || requestedCategory || "Google Sheets";
      const books = parseTableHtmlToBooks(res.text, "google_sheets", url, effectiveCategory);
      if (books.length > 0) {
        return { books, category: effectiveCategory, docTitle: foundTitle || effectiveCategory };
      }
    } catch {
      continue;
    }
  }

  throw new Error(
    "Không thể đọc được link từ Google Sheets này (có thể sheet đang đặt riêng tư). Hãy mở chia sẻ công khai hoặc dùng tính năng '📋 Dán bảng / danh sách link'."
  );
}

async function crawlDriveFolder(
  url: string,
  requestedCategory: string,
  progressCb?: (msg: string) => void
): Promise<{ books: BookItem[]; category: string; docTitle: string }> {
  const folderId = extractDriveFolderId(url);
  if (!folderId) throw new Error("Link thư mục Google Drive không hợp lệ.");

  progressCb?.("Đang quét danh sách file trong thư mục Google Drive...");
  const embedUrl = `https://drive.google.com/embeddedfolderview?id=${folderId}#list`;
  const res = await fetchText(embedUrl, { timeoutMs: 20000, retries: 2 });
  if (res.status >= 400 || res.finalUrl.includes("accounts.google.com")) {
    throw new Error("Không truy cập được thư mục Google Drive (hãy kiểm tra quyền chia sẻ công khai).");
  }

  const $ = cheerio.load(res.text);
  const folderTitle = sanitizeFolderName(
    $("title")
      .first()
      .text()
      .replace(/\s*[-–|]\s*Google Drive.*$/i, "")
      .trim()
  );
  const effectiveCategory =
    requestedCategory && requestedCategory !== DEFAULT_CATEGORY
      ? requestedCategory
      : folderTitle || requestedCategory || "Google Drive";

  const books: BookItem[] = [];
  const seen = new Set<string>();

  $(".flip-entry, a[href*='/file/d/']").each((_, el) => {
    const a = $(el).is("a") ? $(el) : $(el).find("a[href*='/file/d/']").first();
    const href = a.attr("href") || "";
    const driveId = extractDriveId(href);
    if (!driveId || seen.has(driveId)) return;
    seen.add(driveId);

    const titleText =
      $(el).find(".flip-entry-title").text().trim() ||
      a.text().trim() ||
      `File Drive ${driveId.slice(0, 8)}`;

    books.push(
      buildBookFromFileEntry({
        rawName: titleText,
        linkUrl: `https://drive.google.com/file/d/${driveId}/view`,
        sourceType: "google_drive_folder",
        sourceUrl: url,
        category: effectiveCategory,
        page: 1,
      })
    );
  });

  if (books.length === 0) {
    throw new Error("Không tìm thấy file nào trong thư mục Google Drive (hoặc thư mục trống / chưa công khai).");
  }

  return { books, category: effectiveCategory, docTitle: folderTitle || effectiveCategory };
}

async function crawlSingleDriveFile(
  url: string,
  requestedCategory: string,
  progressCb?: (msg: string) => void
): Promise<{ books: BookItem[]; category: string; docTitle: string }> {
  const driveId = extractDriveId(url);
  if (!driveId) throw new Error("Link file Google Drive không hợp lệ.");
  progressCb?.("Đang nhận diện thông tin file Google Drive...");

  const viewUrl = `https://drive.google.com/file/d/${driveId}/view`;
  let fileTitle = `Tài liệu Drive ${driveId.slice(0, 8)}.pdf`;
  try {
    const res = await fetchText(viewUrl, { timeoutMs: 15000, retries: 1 });
    if (res.status < 400 && res.text) {
      const $ = cheerio.load(res.text);
      const ogTitle = $('meta[property="og:title"]').attr("content")?.trim();
      const pageTitle = $("title")
        .first()
        .text()
        .replace(/\s*[-–|]\s*Google Drive.*$/i, "")
        .trim();
      if (ogTitle || pageTitle) {
        fileTitle = ogTitle || pageTitle;
      }
    }
  } catch {
    // fallback to default name
  }

  const book = buildBookFromFileEntry({
    rawName: fileTitle,
    linkUrl: viewUrl,
    sourceType: "google_drive",
    sourceUrl: url,
    category: requestedCategory || DEFAULT_CATEGORY,
    page: 1,
  });
  return { books: [book], category: requestedCategory || DEFAULT_CATEGORY, docTitle: book.title };
}

async function crawlGenericOrDirectUrl(
  url: string,
  requestedCategory: string,
  progressCb?: (msg: string) => void
): Promise<{ books: BookItem[]; category: string; docTitle: string }> {
  const cleanUrl = url.trim();
  if (/\.(pdf|epub|docx?|xlsx?|pptx?|zip|mp3|m4a|ogg|wav)(?:$|\?|#)/i.test(cleanUrl)) {
    const parsed = new URL(cleanUrl);
    const rawName = decodeURIComponent(path.basename(parsed.pathname) || "Tai_lieu.pdf");
    const book = buildBookFromFileEntry({
      rawName,
      linkUrl: cleanUrl,
      sourceType: "direct",
      sourceUrl: cleanUrl,
      category: requestedCategory || DEFAULT_CATEGORY,
      page: 1,
    });
    return { books: [book], category: requestedCategory || DEFAULT_CATEGORY, docTitle: book.title };
  }

  progressCb?.("Đang quét các đường link tài liệu (Drive/PDF/EPUB) trên trang...");
  const res = await fetchText(cleanUrl, { timeoutMs: 20000, retries: 2 });
  if (res.status >= 400) {
    throw new Error(`Trang trả về mã lỗi HTTP ${res.status}.`);
  }
  const foundTitle = extractTitleFromHtml(res.text);
  const effectiveCategory =
    requestedCategory && requestedCategory !== DEFAULT_CATEGORY
      ? requestedCategory
      : foundTitle || requestedCategory || "Tài Liệu Web";
  const books = parseTableHtmlToBooks(res.text, "direct", cleanUrl, effectiveCategory);
  if (books.length === 0) {
    throw new Error("Không tìm thấy đường link file Google Drive / PDF / EPUB trên trang này.");
  }
  return { books, category: effectiveCategory, docTitle: foundTitle || effectiveCategory };
}

// ============================================================
// Manual Paste / Table / HTML / Link List Parser
// ============================================================

export function parseManualContent(
  content: string,
  category: string,
  sourceLabel = "Nhập thủ công"
): BookItem[] {
  const trimmed = (content || "").trim();
  if (!trimmed) return [];

  // 1. If HTML markup is pasted (e.g. copied from Google Docs / webpage / saved HTML)
  if (/<(?:table|tr|td|a\s+href)/i.test(trimmed)) {
    const htmlBooks = parseTableHtmlToBooks(trimmed, "manual", sourceLabel, category);
    if (htmlBooks.length > 0) return htmlBooks;
  }

  // 2. Plain text / tab-separated / "Title | URL" / multiline blocks
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const books: BookItem[] = [];
  const seen = new Set<string>();
  let pendingTitle = "";

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const urlMatch = line.match(/https?:\/\/[^\s"'<>|]+/i);
    if (!urlMatch) {
      if (!HEADER_CELL_RE.test(line) && !/^\d{1,5}[.)]?$/.test(line) && !LINK_LABEL_IGNORE_RE.test(line)) {
        pendingTitle = line.replace(/^\d+[.):\-\s]+/, "").trim();
      }
      continue;
    }

    const rawUrl = unwrapGoogleRedirect(urlMatch[0].replace(/[),.;]+$/, ""));
    const driveId = extractDriveId(rawUrl);
    const dedupeKey = driveId || rawUrl;
    if (seen.has(dedupeKey)) {
      pendingTitle = "";
      continue;
    }
    seen.add(dedupeKey);

    let titleCandidate = line
      .replace(urlMatch[0], " ")
      .replace(/[|\t]+/g, " ")
      .replace(/\b(xem\s*ngay|tải\s*về|download|link|dest=[^|\s]+|title=)/gi, " ")
      .replace(/^\d+[.):\-\s]+/, "")
      .replace(/\s+/g, " ")
      .trim();

    if (!titleCandidate || LINK_LABEL_IGNORE_RE.test(titleCandidate)) {
      titleCandidate = pendingTitle;
    }
    if (!titleCandidate) {
      try {
        const u = new URL(rawUrl);
        const base = decodeURIComponent(path.basename(u.pathname));
        if (base && /\.(pdf|epub|docx?|xlsx?|pptx?|mp3|m4a|zip)$/i.test(base)) {
          titleCandidate = base;
        }
      } catch {
        // ignore
      }
    }
    if (!titleCandidate) {
      titleCandidate = driveId ? `Tài liệu Drive ${driveId.slice(0, 8)}` : `Tài liệu #${books.length + 1}`;
    }

    books.push(
      buildBookFromFileEntry({
        rawName: titleCandidate,
        linkUrl: rawUrl,
        sourceType: "manual",
        sourceUrl: sourceLabel,
        category,
        page: 1,
      })
    );
    pendingTitle = "";
  }

  return books;
}

// ============================================================
// dilib.vn Crawler (Preserved Full Feature Parity)
// ============================================================

function normalizeDilibUrl(rawUrl: string): string {
  const u = decodeHtmlEntities((rawUrl || "").trim());
  if (!u || /^(#|javascript:|mailto:|tel:)/i.test(u)) return "";
  if (u.startsWith("//")) return `https:${u}`;
  if (/^https?:\/\//i.test(u)) return u;
  return `${DILIB_BASE_URL}${u.startsWith("/") ? u : "/" + u}`;
}

export function extractPdfFromViewerHtml(viewerHtml: string): string {
  if (!viewerHtml) return "";
  const patterns = [
    /DEFAULT_URL\s*=\s*["']([^"']+\.pdf(?:\?[^"']*)?)["']/i,
    /(?:pdfUrl|fileUrl|docUrl|bookUrl|file)\s*[:=]\s*["']([^"']+\.pdf(?:\?[^"']*)?)["']/i,
    /window\.location(?:\.href)?\s*=\s*["']([^"']+\.pdf(?:\?[^"']*)?)["']/i,
    /<(?:iframe|embed)[^>]+src=["']([^"']+\.pdf(?:\?[^"']*)?)["']/i,
    /<object[^>]+data=["']([^"']+\.pdf(?:\?[^"']*)?)["']/i,
    /(\/img\/pdf\/[^\s"'<>]+\.pdf(?:\?[^\s"'<>]*)?)/i,
    /(https?:\/\/[^\s"'<>]+\.pdf(?:\?[^\s"'<>]*)?)/i,
  ];
  for (const pat of patterns) {
    const m = viewerHtml.match(pat);
    if (m) {
      const abs = normalizeDilibUrl(m[1]);
      if (abs) return abs;
    }
  }
  return "";
}

async function extractViewerPdfUrl(hexId: string): Promise<string> {
  if (!hexId) return "";
  try {
    const res = await fetchText(`${DILIB_BASE_URL}/pdf/viewer.php?id=${hexId}`, {
      timeoutMs: 12000,
      retries: 2,
    });
    return extractPdfFromViewerHtml(res.text);
  } catch {
    return "";
  }
}

async function extractEpubAndAudio(detailHtml: string, book: BookItem): Promise<void> {
  if (!detailHtml) return;
  const epubM = detailHtml.match(/\/download\/epub\/([A-Za-z0-9]+)/i);
  if (epubM) {
    const epubHex = epubM[1];
    const epubDl = `${DILIB_BASE_URL}/download/epub/${epubHex}`;
    book.epub_hex_id = epubHex;
    book.epub_download_url = epubDl;
    if (!book.epub_drive_url) {
      const loc = await resolveRedirectLocation(epubDl);
      if (loc && loc !== epubDl) {
        book.epub_drive_url = loc;
        const did = extractDriveId(loc);
        if (did) book.epub_drive_id = did;
      }
    }
  }

  const audioRaw: string[] = [];
  for (const m of detailHtml.matchAll(/<audio[^>]+src=["']([^"']+)["']/gi)) audioRaw.push(m[1]);
  for (const m of detailHtml.matchAll(
    /<source[^>]+src=["']([^"']+\.(?:mp3|m4a|ogg|wav|aac)(?:\?[^"']*)?)["']/gi
  )) {
    audioRaw.push(m[1]);
  }
  for (const m of detailHtml.matchAll(
    /(\/img\/audio\/[^\s"'<>]+\.(?:mp3|m4a|ogg|wav|aac))/gi
  )) {
    audioRaw.push(m[1]);
  }

  const audioUrls: string[] = [];
  const seen = new Set<string>();
  for (const raw of audioRaw) {
    const abs = normalizeDilibUrl(raw);
    if (abs && !seen.has(abs)) {
      seen.add(abs);
      audioUrls.push(abs);
    }
  }
  if (audioUrls.length > 0) {
    book.audio_urls = audioUrls;
    book.audio_url = audioUrls[0];
  }
}

export async function resolveBookLinks(book: BookItem): Promise<BookItem> {
  if ((book.drive_url || book.direct_pdf_url) && book.download_url) {
    return book;
  }

  // Non-dilib items already carry their direct / Drive link
  if (book.source_type && book.source_type !== "dilib") {
    return book;
  }

  try {
    let hexId = book.hex_id || "";
    let detailHtml = "";
    if (!hexId && book.detail_url) {
      const res = await fetchText(book.detail_url, { timeoutMs: 14000, retries: 2 });
      detailHtml = res.text;
      await extractEpubAndAudio(detailHtml, book);
      const hexM = detailHtml.match(
        /\/(?:readbook\/|download\/(?!epub\/))([A-Za-z0-9]+)|\/pdf\/viewer\.php\?id=([A-Za-z0-9]+)/i
      );
      if (hexM) hexId = hexM[1] || hexM[2] || "";
    }

    if (!hexId && detailHtml) {
      const directM = detailHtml.match(/(https?:\/\/[^\s"'<>]+\.pdf|\/img\/pdf\/[^\s"'<>]+\.pdf)/i);
      if (directM) {
        const directPdf = normalizeDilibUrl(directM[1]);
        book.direct_pdf_url = directPdf;
        book.download_url = directPdf;
        book.status = "pending";
        delete book.error;
        return book;
      }
    }

    if (!hexId && (book.epub_download_url || book.epub_drive_url || book.audio_url)) {
      if (!book.download_url) {
        book.download_url = book.epub_download_url || book.audio_url || "";
      }
      book.status = "pending";
      delete book.error;
      return book;
    }

    if (!hexId) {
      book.status = "no_link";
      book.error = "Không tìm thấy link tải (/readbook/, /download/, EPUB, Audio) trên trang chi tiết";
      return book;
    }

    const downloadUrl = `${DILIB_BASE_URL}/download/${hexId}`;
    book.hex_id = hexId;
    book.download_url = downloadUrl;

    if (detailHtml && !book.direct_pdf_url && detailHtml.includes(`/pdf/viewer.php?id=${hexId}`)) {
      book.direct_pdf_url = await extractViewerPdfUrl(hexId);
    }

    const location = await resolveRedirectLocation(downloadUrl);
    if (location && location !== downloadUrl) {
      const driveId = extractDriveId(location);
      const isDriveHost = location.includes("drive.google.com") || location.includes("drive.usercontent.google.com");
      if (driveId) {
        book.drive_url = location;
        book.drive_id = driveId;
        if (book.status === "error" || book.status === "no_link") {
          book.status = "pending";
          delete book.error;
        }
        return book;
      }
      if (!isDriveHost) {
        book.drive_url = location;
        if (book.status === "error" || book.status === "no_link") {
          book.status = "pending";
          delete book.error;
        }
        return book;
      }
    }

    if (!book.direct_pdf_url) {
      book.direct_pdf_url = await extractViewerPdfUrl(hexId);
    }
    if (book.direct_pdf_url || book.epub_download_url || book.audio_url) {
      book.status = "pending";
      delete book.error;
      return book;
    }

    book.status = "no_link";
    book.error = "Không lấy được link Drive/PDF từ trang tải";
  } catch (err) {
    book.status = "error";
    book.error = err instanceof Error ? err.message : String(err);
  }
  return book;
}

function isDilibDetailUrl(url: string): boolean {
  const clean = url.trim();
  return /-\d+\.html(?:[?#].*)?$/i.test(clean) || /\/pdf\/viewer\.php\?id=[A-Za-z0-9]+/i.test(clean);
}

function detectDilibMaxPage(htmlText: string): number {
  const plain = decodeHtmlEntities(htmlText.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "));
  const detected: number[] = [];
  for (const m of plain.matchAll(/Trang\s+\d+\s*\/\s*(\d+)/gi)) {
    detected.push(Number.parseInt(m[1], 10));
  }
  for (const m of htmlText.matchAll(/\/page\/(\d+)/g)) {
    detected.push(Number.parseInt(m[1], 10));
  }
  return detected.length > 0 ? Math.max(...detected) : 1;
}

function parseDilibListingPage(htmlText: string, pageNum: number, category: string): BookItem[] {
  const mainMatch = htmlText.match(/<main\b[\s\S]*?<\/main>/i);
  const scope = mainMatch ? mainMatch[0] : htmlText;
  const blocks = scope.split('<div class="block_product_thumbnail">').slice(1);
  const items: BookItem[] = [];
  const seen = new Set<string>();

  for (const block of blocks) {
    const hrefM = block.match(/href="(\/[^"]+-(\d+)\.html)"/);
    if (!hrefM) continue;
    const relUrl = hrefM[1];
    const bookId = hrefM[2];
    const detailUrl = `${DILIB_BASE_URL}${relUrl}`;
    if (seen.has(detailUrl)) continue;
    seen.add(detailUrl);

    const imgM = block.match(/<img[^>]+src="([^"]+)"/);
    const thumbUrl = imgM ? normalizeDilibUrl(imgM[1]) : "";
    const titleM = block.match(/<h3>\s*<a[^>]*>([\s\S]*?)<\/a>\s*<\/h3>/i);
    const rawTitle = normalizeVietnameseTitle(
      titleM ? titleM[1].replace(/<[^>]+>/g, "").trim() : `Sách ${bookId}`
    );
    const { title, author } = splitTitleAuthor(rawTitle);

    items.push({
      id: bookId,
      title,
      author,
      raw_title: rawTitle,
      page: pageNum,
      detail_url: detailUrl,
      thumb_url: thumbUrl,
      hex_id: "",
      download_url: "",
      drive_url: "",
      drive_id: "",
      file_name: `${sanitizeFilename(rawTitle)}.pdf`,
      status: "pending",
      drive_dest: category,
      category,
      source_type: "dilib",
    });
  }

  return items;
}

async function parseDilibSingleBook(detailUrl: string, category: string): Promise<BookItem> {
  const viewerM = detailUrl.trim().match(/\/pdf\/viewer\.php\?id=([A-Za-z0-9]+)/i);
  if (viewerM) {
    const hexId = viewerM[1];
    const cleanUrl = `${DILIB_BASE_URL}/pdf/viewer.php?id=${hexId}`;
    const res = await fetchText(cleanUrl, { timeoutMs: 15000, retries: 2 });
    const titleM = res.text.match(/<title>([\s\S]*?)<\/title>/i);
    let rawTitle = titleM ? titleM[1].replace(/<[^>]+>/g, "").trim() : `Sách ${hexId}`;
    rawTitle = rawTitle
      .replace(/^Đọc sách\s+/i, "")
      .replace(/\s+online,\s*Thư Viện Số.*$/i, "")
      .trim();
    rawTitle = normalizeVietnameseTitle(rawTitle);
    const { title, author } = splitTitleAuthor(rawTitle);
    const directPdf = extractPdfFromViewerHtml(res.text);
    const idFromPdf = directPdf.match(/\/(\d+)-/)?.[1];

    const book: BookItem = {
      id: idFromPdf || hexId,
      title,
      author,
      raw_title: rawTitle,
      page: 0,
      detail_url: cleanUrl,
      thumb_url: "",
      hex_id: hexId,
      download_url: `${DILIB_BASE_URL}/download/${hexId}`,
      direct_pdf_url: directPdf,
      drive_url: "",
      drive_id: "",
      file_name: `${sanitizeFilename(rawTitle)}.pdf`,
      status: "pending",
      drive_dest: category,
      category,
      source_type: "dilib",
    };
    return resolveBookLinks(book);
  }

  const cleanUrl = detailUrl.split("#")[0].split("?")[0].trim();
  const idM = cleanUrl.match(/-(\d+)\.html$/i);
  const bookId = idM ? idM[1] : makeShortHash(cleanUrl);
  const res = await fetchText(cleanUrl, { timeoutMs: 18000, retries: 2 });
  const $ = cheerio.load(res.text);
  const h1 = $("h1").first().text().trim();
  const pageTitle = $("title")
    .first()
    .text()
    .replace(/\s*[-|]\s*dilib\.vn.*$/i, "")
    .trim();
  const rawTitle = normalizeVietnameseTitle(h1 || pageTitle || `Sách ${bookId}`);
  const { title, author } = splitTitleAuthor(rawTitle);
  const ogImg = $('meta[property="og:image"]').attr("content")?.trim() || "";

  const book: BookItem = {
    id: bookId,
    title,
    author,
    raw_title: rawTitle,
    page: 0,
    detail_url: cleanUrl,
    thumb_url: ogImg ? normalizeDilibUrl(ogImg) : "",
    hex_id: "",
    download_url: "",
    drive_url: "",
    drive_id: "",
    file_name: `${sanitizeFilename(rawTitle)}.pdf`,
    status: "pending",
    drive_dest: category,
    category,
    source_type: "dilib",
  };
  return resolveBookLinks(book);
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
  signal?: AbortSignal
): Promise<R[]> {
  const results: R[] = [];
  let cursor = 0;
  const maxWorkers = Math.max(1, Math.min(limit, items.length || 1));

  const runners = Array.from({ length: maxWorkers }, async () => {
    while (cursor < items.length) {
      if (signal?.aborted) break;
      const idx = cursor;
      cursor += 1;
      try {
        results[idx] = await worker(items[idx]);
      } catch {
        // individual errors handled inside worker
      }
    }
  });

  await Promise.all(runners);
  return results;
}

export function mergeBooksIntoCatalog(
  incoming: BookItem[],
  category: string
): { ordered: BookItem[]; touchedIds: string[]; addedOrUpdated: number } {
  const existingList = getBooks();
  const existingMap = new Map<string, BookItem>();
  for (const b of existingList) {
    existingMap.set(String(b.id), b);
  }

  const touchedIds: string[] = [];
  let addedOrUpdated = 0;

  for (const item of incoming) {
    const old = existingMap.get(String(item.id));
    if (old) {
      if (old.status === "downloaded" && old.host_path && fs.existsSync(old.host_path)) {
        item.status = old.status;
        item.host_path = old.host_path;
        item.local_path = old.local_path;
        item.file_size_mb = old.file_size_mb;
      }
      if (!item.drive_url && old.drive_url) {
        item.drive_url = old.drive_url;
        item.drive_id = old.drive_id;
        item.download_url = old.download_url;
      }
      if (!item.thumb_url && old.thumb_url) {
        item.thumb_url = old.thumb_url;
      }
    }
    if (!item.category) item.category = category;
    if (!item.drive_dest) item.drive_dest = category;
    existingMap.set(String(item.id), item);
    touchedIds.push(String(item.id));
    addedOrUpdated += 1;
  }

  const ordered = Array.from(existingMap.values());
  assignUniqueFilenames(ordered);
  saveBooks(ordered, category);
  return { ordered, touchedIds, addedOrUpdated };
}

export async function crawlTarget(options: {
  targetUrl: string;
  driveDest: string;
  startPage?: number;
  endPage?: number;
  workers?: number;
  skipDownloaded?: boolean;
  signal?: AbortSignal;
  progressCb?: (info: {
    phase: "crawling";
    page: number;
    max_page: number;
    total_books?: number;
    message: string;
  }) => void;
}): Promise<CrawlResult> {
  const targetUrl = options.targetUrl.trim();
  const { category: requestedCategory } = resolveSafeCategoryDir(options.driveDest || DEFAULT_CATEGORY);
  const sourceType = detectSourceType(targetUrl);

  // 1. Google Docs / Google Sheets / Google Drive Folder / Single Drive File / Direct File
  if (sourceType !== "dilib") {
    let parsedRes: { books: BookItem[]; category: string; docTitle: string };
    const report = (msg: string) =>
      options.progressCb?.({ phase: "crawling", page: 1, max_page: 1, message: msg });

    if (sourceType === "google_docs") {
      parsedRes = await crawlGoogleDoc(targetUrl, requestedCategory, report);
    } else if (sourceType === "google_sheets") {
      parsedRes = await crawlGoogleSheet(targetUrl, requestedCategory, report);
    } else if (sourceType === "google_drive_folder") {
      parsedRes = await crawlDriveFolder(targetUrl, requestedCategory, report);
    } else if (sourceType === "google_drive") {
      parsedRes = await crawlSingleDriveFile(targetUrl, requestedCategory, report);
    } else {
      parsedRes = await crawlGenericOrDirectUrl(targetUrl, requestedCategory, report);
    }

    const { ordered, touchedIds, addedOrUpdated } = mergeBooksIntoCatalog(
      parsedRes.books,
      parsedRes.category
    );

    report(
      `Đã tách thành công ${addedOrUpdated} file từ "${parsedRes.docTitle || parsedRes.category}"!`
    );

    return {
      mode: sourceType,
      source_type: sourceType,
      category_name: parsedRes.category,
      max_page: 1,
      last_page: 1,
      resume_page: 0,
      total_books: ordered.length,
      added_or_updated: addedOrUpdated,
      touched_ids: touchedIds,
      skipped_downloaded: 0,
      stopped: false,
    };
  }

  // 2. dilib.vn single detail page or viewer.php
  if (isDilibDetailUrl(targetUrl)) {
    options.progressCb?.({
      phase: "crawling",
      page: 1,
      max_page: 1,
      message: `Đang nhận diện sách lẻ dilib.vn: ${targetUrl}`,
    });
    const book = await parseDilibSingleBook(targetUrl, requestedCategory);
    const { ordered, touchedIds } = mergeBooksIntoCatalog([book], requestedCategory);
    return {
      mode: "single",
      source_type: "dilib",
      category_name: requestedCategory,
      max_page: 1,
      last_page: 1,
      resume_page: 0,
      total_books: ordered.length,
      added_or_updated: 1,
      touched_ids: touchedIds,
      skipped_downloaded: 0,
      stopped: false,
    };
  }

  // 3. dilib.vn category listing crawl
  const startPage = Math.max(1, options.startPage || 1);
  const workers = Math.max(1, Math.min(15, options.workers || 8));
  const skipDownloaded = options.skipDownloaded ?? true;

  const firstRes = await fetchText(targetUrl, { timeoutMs: 20000, retries: 2 });
  const maxPage = options.endPage && options.endPage > 0 ? options.endPage : detectDilibMaxPage(firstRes.text);
  const baseCat = targetUrl.replace(/\/+$/, "").replace(/\/page\/\d+$/, "");

  options.progressCb?.({
    phase: "crawling",
    page: 0,
    max_page: maxPage,
    message: `Nhận diện tổng ${maxPage} trang dilib.vn • Bắt đầu quét song song...`,
  });

  const existingMap = new Map<string, BookItem>();
  for (const b of getBooks()) existingMap.set(String(b.id), b);

  const pageList = Array.from({ length: Math.max(0, maxPage - startPage + 1) }, (_, i) => startPage + i);
  const batchSize = Math.max(4, Math.min(12, workers));
  const touchedIds: string[] = [];
  let skippedDownloaded = 0;
  let stopped = false;
  let lastCompletedPage = startPage - 1;
  let resumePage = startPage;

  for (let i = 0; i < pageList.length; i += batchSize) {
    if (options.signal?.aborted) {
      stopped = true;
      resumePage = lastCompletedPage >= startPage ? lastCompletedPage + 1 : startPage;
      break;
    }

    const batchPages = pageList.slice(i, i + batchSize);
    const batchResults: { page: number; items: BookItem[] }[] = [];

    await runWithConcurrency(
      batchPages,
      workers,
      async (p) => {
        const htmlText =
          p === 1 && startPage === 1
            ? firstRes.text
            : (await fetchText(p === 1 ? `${baseCat}/` : `${baseCat}/page/${p}`, { timeoutMs: 18000, retries: 2 })).text;
        batchResults.push({ page: p, items: parseDilibListingPage(htmlText, p, requestedCategory) });
      },
      options.signal
    );

    batchResults.sort((a, b) => a.page - b.page);
    const toResolve: BookItem[] = [];
    const batchBooks: BookItem[] = [];

    for (const { items } of batchResults) {
      for (const item of items) {
        const old = existingMap.get(String(item.id));
        if (skipDownloaded && old && old.status === "downloaded") {
          skippedDownloaded += 1;
          continue;
        }
        touchedIds.push(item.id);
        batchBooks.push(item);
        if (!old || (!old.drive_url && !old.direct_pdf_url)) {
          toResolve.push(item);
        }
      }
    }

    if (toResolve.length > 0 && !options.signal?.aborted) {
      await runWithConcurrency(toResolve, Math.min(16, workers * 2), resolveBookLinks, options.signal);
    }

    const { ordered } = mergeBooksIntoCatalog(batchBooks, requestedCategory);
    for (const b of batchBooks) existingMap.set(String(b.id), b);

    const lastPageInBatch = batchPages[batchPages.length - 1];
    if (options.signal?.aborted) {
      stopped = true;
      resumePage = batchPages[0];
    } else {
      lastCompletedPage = lastPageInBatch;
      resumePage = lastPageInBatch < maxPage ? lastPageInBatch + 1 : 0;
    }

    const skipNote = skippedDownloaded ? ` • Bỏ qua đã tải: ${skippedDownloaded}` : "";
    options.progressCb?.({
      phase: "crawling",
      page: lastPageInBatch,
      max_page: maxPage,
      total_books: ordered.length,
      message: `Quét trang ${batchPages[0]}–${lastPageInBatch}/${maxPage} • Tích lũy: ${ordered.length} sách${skipNote}`,
    });

    if (stopped) break;
  }

  return {
    mode: "category",
    source_type: "dilib",
    category_name: requestedCategory,
    max_page: maxPage,
    last_page: Math.max(0, lastCompletedPage),
    resume_page: stopped ? resumePage : 0,
    total_books: existingMap.size,
    added_or_updated: touchedIds.length,
    touched_ids: touchedIds,
    skipped_downloaded: skippedDownloaded,
    stopped,
  };
}
