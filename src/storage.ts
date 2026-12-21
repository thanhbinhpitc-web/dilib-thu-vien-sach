import fs from "node:fs";
import path from "node:path";
import type { BookCounts, BookItem, CrawlCheckpoint, SavedLink } from "./types.js";

export const PROJECT_DIR = path.resolve(process.cwd());
export const WEB_DIR = path.join(PROJECT_DIR, "web");
export const DATA_DIR = path.join(PROJECT_DIR, "data");
export const STORAGE_ROOT = path.resolve(PROJECT_DIR, "storage");

export const BOOKS_JSON_PATH = path.join(DATA_DIR, "books.json");
export const SAVED_LINKS_PATH = path.join(DATA_DIR, "saved_links.json");
export const CHECKPOINT_PATH = path.join(DATA_DIR, "crawl_checkpoint.json");

export const DEFAULT_CATEGORY = "Tôn Giáo - Tâm Linh";

const SLUG_TITLE_MAP: Record<string, string> = {
  "ton-giao-tam-linh": "Tôn Giáo - Tâm Linh",
  "y-hoc-suc-khoe": "Y Học - Sức Khỏe",
  "noi-khoa": "01 Nội Khoa",
};

const ROMAN_TOKEN_RE = /(?<![A-Za-zÀ-ỹ])([ivxlcdm]+)(?![A-Za-zÀ-ỹ])/giu;
const ROMAN_VALID_RE = /^m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/i;
const AMBIGUOUS_SHORT_ROMAN = new Set(["di", "mi", "ci", "li", "xi", "vi"]);
const ROMAN_PREFIX_RE = /(?:^|[\s(\[-])(?:phần|chương|tập|quyển|phẩm|mục)\s+$/i;

export function decodeHtmlEntities(input: string): string {
  return (input || "")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number.parseInt(num, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    });
}

export function normalizeVietnameseTitle(text: string): string {
  let cleaned = decodeHtmlEntities(text || "").normalize("NFC");
  cleaned = cleaned.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  if (cleaned === cleaned.toLowerCase()) {
    cleaned = cleaned
      .split(" ")
      .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
      .join(" ");
  }

  cleaned = cleaned.replace(ROMAN_TOKEN_RE, (full, token: string, offset: number) => {
    if (!ROMAN_VALID_RE.test(token)) return full;
    const before = cleaned.slice(0, offset);
    const after = cleaned.slice(offset + token.length);
    const hasPunctAfter = /^\s*[.:)\]-]/.test(after);
    const hasRomanPrefix = ROMAN_PREFIX_RE.test(before);
    const low = token.toLowerCase();
    if (token.length === 1) {
      if ((low === "i" || low === "v" || low === "x") && (hasPunctAfter || hasRomanPrefix)) {
        return token.toUpperCase();
      }
      return token;
    }
    if (AMBIGUOUS_SHORT_ROMAN.has(low) && !hasPunctAfter && !hasRomanPrefix) {
      return token;
    }
    return token.toUpperCase();
  });

  return cleaned.normalize("NFC");
}

export function splitTitleAuthor(rawTitle: string): { title: string; author: string } {
  const norm = normalizeVietnameseTitle(rawTitle);
  const m = norm.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
  if (m) {
    return { title: normalizeVietnameseTitle(m[1]), author: m[2].trim() };
  }
  return { title: norm.trim(), author: "" };
}

export function sanitizeFilename(name: string): string {
  const cleaned = (name || "")
    .normalize("NFC")
    .replace(/\.\.+/g, ".")
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\.+$/, "");
  return cleaned.slice(0, 160) || "Tai_lieu";
}

export function sanitizeFolderName(name: string): string {
  const cleaned = (name || "")
    .normalize("NFC")
    .replace(/\.\.+/g, " ")
    .replace(/[\\/:*?"<>|\x00-\x1f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, "");
  return cleaned.slice(0, 120) || "Tai Lieu Moi";
}

export function extractCategoryFromInput(inputPathOrName: string): string {
  const raw = (inputPathOrName || "").trim();
  if (!raw) return DEFAULT_CATEGORY;
  // Support legacy Windows paths like "L:\My Drive\4. Kho Sách\Tôn Giáo - Tâm Linh"
  const parts = raw.split(/[\\/]+/).filter(Boolean);
  const last = parts.length > 0 ? parts[parts.length - 1] : raw;
  return sanitizeFolderName(last);
}

export function resolveSafeCategoryDir(folderOrLegacyPath: string): {
  category: string;
  dirPath: string;
} {
  fs.mkdirSync(STORAGE_ROOT, { recursive: true });
  const category = extractCategoryFromInput(folderOrLegacyPath);
  const resolved = path.resolve(STORAGE_ROOT, category);
  if (!resolved.startsWith(STORAGE_ROOT + path.sep)) {
    throw new Error("Tên thư mục lưu không hợp lệ.");
  }
  return { category, dirPath: resolved };
}

export function resolveSafeFilePath(dirPath: string, fileName: string): string {
  const safeBase = sanitizeFilename(path.basename(fileName));
  const resolved = path.resolve(dirPath, safeBase);
  if (!resolved.startsWith(STORAGE_ROOT + path.sep)) {
    throw new Error("Đường dẫn file lưu không hợp lệ.");
  }
  return resolved;
}

export function suggestFolderNameFromUrl(url: string): string {
  try {
    const parsed = new URL(url.trim());
    const host = parsed.hostname.toLowerCase();
    if (host.includes("docs.google.com")) {
      if (parsed.pathname.includes("/document/")) return "Google Docs";
      if (parsed.pathname.includes("/spreadsheets/")) return "Google Sheets";
    }
    if (host.includes("drive.google.com")) {
      if (parsed.pathname.includes("/folders/")) return "Google Drive Folder";
      return "Google Drive";
    }
    const parts = parsed.pathname.split("/").filter(Boolean);
    let slug = "";
    const idx = parts.indexOf("thu-vien");
    if (idx >= 0 && idx + 1 < parts.length) {
      slug = parts[idx + 1];
    } else if (parts.length > 0) {
      slug = parts[parts.length - 1].replace(/-\d+\.html?$/i, "");
    }
    slug = slug.trim().toLowerCase();
    if (SLUG_TITLE_MAP[slug]) return SLUG_TITLE_MAP[slug];
    if (slug) {
      const words = slug.split(/[-_]+/).filter(Boolean);
      if (words.length > 0) {
        return sanitizeFolderName(words.map((w) => w[0].toUpperCase() + w.slice(1)).join(" "));
      }
    }
  } catch {
    // ignore
  }
  return "Sách Mới";
}

export function listHostFolders(books: BookItem[]): { name: string; path: string; hostFiles: number }[] {
  fs.mkdirSync(STORAGE_ROOT, { recursive: true });
  const map = new Map<string, { name: string; path: string; hostFiles: number }>();

  try {
    for (const entry of fs.readdirSync(STORAGE_ROOT, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const full = path.join(STORAGE_ROOT, entry.name);
      let count = 0;
      try {
        count = fs.readdirSync(full).filter((f) => !f.startsWith(".")).length;
      } catch {
        count = 0;
      }
      map.set(entry.name.toLowerCase(), { name: entry.name, path: entry.name, hostFiles: count });
    }
  } catch {
    // ignore
  }

  for (const b of books) {
    const cat = extractCategoryFromInput(b.category || b.drive_dest || "");
    if (cat && !map.has(cat.toLowerCase())) {
      map.set(cat.toLowerCase(), { name: cat, path: cat, hostFiles: 0 });
    }
  }

  if (!map.has(DEFAULT_CATEGORY.toLowerCase())) {
    map.set(DEFAULT_CATEGORY.toLowerCase(), {
      name: DEFAULT_CATEGORY,
      path: DEFAULT_CATEGORY,
      hostFiles: 0,
    });
  }

  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, "vi"));
}

export function assignUniqueFilenames(books: BookItem[]): void {
  const used = new Map<string, string>();
  for (const b of books) {
    const existingName = (b.file_name || "").trim();
    const extMatch = existingName.match(/\.(pdf|epub|docx?|xlsx?|pptx?|zip|rar|mp3|m4a|ogg|wav)$/i);
    const ext = extMatch ? extMatch[0].toLowerCase() : ".pdf";
    const rawBase = (b.raw_title || b.title || `Sách ${b.id}`).replace(
      /\.(pdf|epub|docx?|xlsx?|pptx?|zip|rar|mp3|m4a|ogg|wav)$/i,
      ""
    );
    const base = sanitizeFilename(rawBase);
    let candidate = `${base}${ext}`;
    let key = candidate.toLowerCase();
    const owner = used.get(key);
    if (owner && owner !== b.id) {
      candidate = `${base} (${b.id})${ext}`;
      key = candidate.toLowerCase();
    }
    used.set(key, b.id);
    b.file_name = candidate;
  }
}

function atomicWriteText(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, "utf-8");
  fs.renameSync(tmpPath, filePath);
}

let booksCache: BookItem[] | null = null;

export function getBooks(): BookItem[] {
  if (booksCache !== null) return booksCache;
  if (!fs.existsSync(BOOKS_JSON_PATH)) {
    booksCache = [];
    return booksCache;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(BOOKS_JSON_PATH, "utf-8"));
    booksCache = Array.isArray(parsed) ? (parsed as BookItem[]) : [];
    // Detect already-downloaded files on host storage
    for (const b of booksCache) {
      if (b.host_path && !fs.existsSync(b.host_path)) {
        b.host_path = undefined;
      }
      if (!b.host_path && b.file_name) {
        try {
          const { dirPath } = resolveSafeCategoryDir(b.category || b.drive_dest || DEFAULT_CATEGORY);
          const candidate = resolveSafeFilePath(dirPath, b.file_name);
          if (fs.existsSync(candidate) && fs.statSync(candidate).size > 512) {
            b.host_path = candidate;
          }
        } catch {
          // ignore
        }
      }
    }
    return booksCache;
  } catch {
    booksCache = [];
    return booksCache;
  }
}

export function saveBooks(books: BookItem[], driveDest: string = DEFAULT_CATEGORY): void {
  booksCache = books;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(WEB_DIR, { recursive: true });

  atomicWriteText(BOOKS_JSON_PATH, JSON.stringify(books, null, 2));

  const lines: string[] = [];
  for (const b of books) {
    const u = b.drive_url || b.download_url || b.direct_pdf_url;
    if (u) {
      lines.push(`${u} | DEST=${b.category || driveDest} | TITLE=${b.raw_title || b.title}`);
    }
  }
  atomicWriteText(path.join(DATA_DIR, "links_autotransfer.txt"), lines.join("\n"));
}

export function readSavedLinks(): SavedLink[] {
  if (!fs.existsSync(SAVED_LINKS_PATH)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(SAVED_LINKS_PATH, "utf-8"));
    return Array.isArray(parsed) ? (parsed as SavedLink[]) : [];
  } catch {
    return [];
  }
}

export function writeSavedLinks(links: SavedLink[]): void {
  atomicWriteText(SAVED_LINKS_PATH, JSON.stringify(links, null, 2));
}

export function upsertSavedLink(input: {
  url: string;
  drive_dest: string;
  label?: string;
  source_type?: SavedLink["source_type"];
  max_page?: number;
  total_books?: number;
  status?: string;
}): SavedLink[] {
  const cleanUrl = (input.url || "").trim();
  if (!cleanUrl) return readSavedLinks();
  const links = readSavedLinks();
  const nowStr = new Date().toISOString().replace("T", " ").slice(0, 19);
  const existing = links.find((x) => x.url === cleanUrl);
  if (existing) {
    existing.drive_dest = input.drive_dest || existing.drive_dest || DEFAULT_CATEGORY;
    if (input.label) existing.label = input.label;
    if (input.source_type) existing.source_type = input.source_type;
    if (input.max_page) existing.max_page = input.max_page;
    if (input.total_books) existing.total_books = input.total_books;
    existing.status = input.status || existing.status || "saved";
    existing.updated_at = nowStr;
  } else {
    links.unshift({
      id: String(Date.now()),
      url: cleanUrl,
      label: input.label || suggestFolderNameFromUrl(cleanUrl),
      drive_dest: input.drive_dest || DEFAULT_CATEGORY,
      source_type: input.source_type,
      max_page: input.max_page || 0,
      total_books: input.total_books || 0,
      status: input.status || "saved",
      updated_at: nowStr,
    });
  }
  writeSavedLinks(links);
  return links;
}

export function deleteSavedLink(linkId: string, url = ""): SavedLink[] {
  const links = readSavedLinks().filter(
    (x) => x.id !== linkId && (!url || x.url !== url)
  );
  writeSavedLinks(links);
  return links;
}

export function readCrawlCheckpoint(): CrawlCheckpoint | null {
  if (!fs.existsSync(CHECKPOINT_PATH)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(CHECKPOINT_PATH, "utf-8")) as CrawlCheckpoint;
    if (data && data.can_resume && Number(data.next_page || 0) > 0) {
      return data;
    }
  } catch {
    // ignore
  }
  return null;
}

export function writeCrawlCheckpoint(cp: CrawlCheckpoint | null): CrawlCheckpoint | null {
  const payload: CrawlCheckpoint = cp && cp.can_resume ? cp : { can_resume: false };
  atomicWriteText(CHECKPOINT_PATH, JSON.stringify(payload, null, 2));
  return payload.can_resume ? payload : null;
}

export function countBookAudioFiles(b: BookItem): number {
  if (Array.isArray(b.audio_paths) && b.audio_paths.length > 0) return b.audio_paths.length;
  if (b.audio_path) return 1;
  const lp = String(b.host_path || b.local_path || "").toLowerCase();
  if (/\.(mp3|m4a|ogg|wav|aac)$/.test(lp)) return 1;
  return 0;
}

export function hasBookAudio(b: BookItem): boolean {
  return Boolean(
    countBookAudioFiles(b) > 0 ||
      b.audio_url ||
      (Array.isArray(b.audio_urls) && b.audio_urls.length > 0)
  );
}

export function hasBookPdf(b: BookItem): boolean {
  const lp = String(b.host_path || b.local_path || "").toLowerCase();
  return Boolean(
    lp.endsWith(".pdf") ||
      b.direct_pdf_url ||
      b.drive_id ||
      b.drive_url ||
      b.hex_id ||
      b.file_size_mb
  );
}

export function hasBookEpub(b: BookItem): boolean {
  const ep = String(b.epub_path || "").toLowerCase();
  return Boolean(
    ep.endsWith(".epub") ||
      b.epub_download_url ||
      b.epub_drive_url ||
      b.epub_drive_id ||
      b.epub_hex_id
  );
}

export function isIntroNoFile(b: BookItem): boolean {
  const isErr = b.status === "error" || b.status === "no_link" || Boolean(b.error);
  return Boolean(isErr && !hasBookPdf(b) && !hasBookAudio(b) && !hasBookEpub(b));
}

export function computeBookCounts(books: BookItem[]): BookCounts {
  let done = 0;
  let hostDone = 0;
  let err = 0;
  let pending = 0;
  let audioFiles = 0;
  let audioBooks = 0;
  let audioPdfBooks = 0;
  let epubBooks = 0;
  let epubDownloaded = 0;
  let introNoFile = 0;

  for (const b of books) {
    if (b.status === "downloaded") done += 1;
    else if (b.status === "error" || b.status === "no_link" || Boolean(b.error)) err += 1;
    else pending += 1;

    if (b.host_path && fs.existsSync(b.host_path)) hostDone += 1;

    audioFiles += countBookAudioFiles(b);
    if (hasBookAudio(b)) {
      audioBooks += 1;
      if (hasBookPdf(b)) audioPdfBooks += 1;
    }
    if (hasBookEpub(b)) epubBooks += 1;
    if (b.epub_path) epubDownloaded += 1;
    if (isIntroNoFile(b)) introNoFile += 1;
  }

  return {
    total_books: books.length,
    downloaded_books: done,
    host_downloaded_books: hostDone,
    pending_books: pending,
    error_books: err,
    audio_files: audioFiles,
    audio_books: audioBooks,
    audio_pdf_books: audioPdfBooks,
    epub_books: epubBooks,
    epub_downloaded: epubDownloaded,
    intro_no_file_books: introNoFile,
  };
}
