export type SourceType =
  | "dilib"
  | "google_docs"
  | "google_sheets"
  | "google_drive_folder"
  | "google_drive"
  | "direct"
  | "manual";

export interface BookItem {
  id: string;
  title: string;
  author: string;
  raw_title: string;
  page: number;
  detail_url: string;
  thumb_url: string;
  hex_id: string;
  download_url: string;
  direct_pdf_url?: string;
  drive_url: string;
  drive_id: string;
  file_name: string;
  status: string;
  local_path?: string;
  host_path?: string;
  file_size_mb?: number;
  drive_dest?: string;
  category?: string;
  error?: string;
  source_type?: SourceType;
  source_url?: string;
  epub_hex_id?: string;
  epub_download_url?: string;
  epub_drive_url?: string;
  epub_drive_id?: string;
  epub_path?: string;
  audio_url?: string;
  audio_urls?: string[];
  audio_path?: string;
  audio_paths?: string[];
  formats?: string[];
  saved_drive_url?: string;
  compressed?: boolean;
  saved_pct?: number;
}

export interface SavedLink {
  id: string;
  url: string;
  label: string;
  drive_dest: string;
  source_type?: SourceType;
  max_page: number;
  total_books: number;
  status: string;
  updated_at: string;
}

export interface CrawlCheckpoint {
  can_resume: boolean;
  url?: string;
  drive_dest?: string;
  last_page?: number;
  next_page?: number;
  max_page?: number;
  end_page?: number;
  auto_download?: boolean;
  auto_compress?: boolean;
  skip_downloaded?: boolean;
  workers?: number;
}

export interface TaskState {
  running: boolean;
  phase: "idle" | "crawling" | "downloading" | "done" | "stopped" | "error";
  message: string;
  url: string;
  drive_dest: string;
  page: number;
  max_page: number;
  crawl_current: number;
  crawl_total: number;
  download_current: number;
  download_total: number;
  download_done: number;
  download_error: number;
  crawl_resume: CrawlCheckpoint | null;
}

export interface BookCounts {
  total_books: number;
  downloaded_books: number;
  host_downloaded_books: number;
  pending_books: number;
  error_books: number;
  audio_files: number;
  audio_books: number;
  audio_pdf_books: number;
  epub_books: number;
  epub_downloaded: number;
  intro_no_file_books: number;
}

export interface CrawlResult {
  mode: string;
  source_type: SourceType;
  category_name: string;
  max_page: number;
  last_page: number;
  resume_page: number;
  total_books: number;
  added_or_updated: number;
  touched_ids: string[];
  skipped_downloaded: number;
  stopped: boolean;
}
