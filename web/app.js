(() => {
  const elGrid = document.getElementById("booksGrid");
  const elPagination = document.getElementById("pagination");
  const elSearch = document.getElementById("searchInput");
  const elPageSize = document.getElementById("pageSizeSelect");
  const elResultSummary = document.getElementById("resultSummary");
  const elToast = document.getElementById("toast");

  const elCrawlForm = document.getElementById("crawlForm");
  const elInputUrl = document.getElementById("inputUrl");
  const elInputDriveDest = document.getElementById("inputDriveDest");
  const elFolderSelect = document.getElementById("folderSelect");
  const elInputNewFolderName = document.getElementById("inputNewFolderName");
  const elBtnAutoCreateFolder = document.getElementById("btnAutoCreateFolder");
  const elInputStartPage = document.getElementById("inputStartPage");
  const elInputEndPage = document.getElementById("inputEndPage");
  const elInputWorkers = document.getElementById("inputWorkers");
  const elChkAutoDownload = document.getElementById("chkAutoDownload");
  const elChkSkipDownloaded = document.getElementById("chkSkipDownloaded");
  const elBtnStartCrawl = document.getElementById("btnStartCrawl");
  const elBtnStopTask = document.getElementById("btnStopTask");
  const elBtnResumeCrawl = document.getElementById("btnResumeCrawl");
  const elBtnDownloadPending = document.getElementById("btnDownloadPending");
  const elBtnSaveLinkOnly = document.getElementById("btnSaveLinkOnly");
  const elSourceDetectBadge = document.getElementById("sourceDetectBadge");

  const elTaskBadge = document.getElementById("taskStatusBadge");
  const elTaskText = document.getElementById("taskStatusText");
  const elTaskProgressWrap = document.getElementById("taskProgressWrap");
  const elTaskProgressBar = document.getElementById("taskProgressBar");

  // Manual paste import elements
  const elManualForm = document.getElementById("manualImportForm");
  const elManualCategory = document.getElementById("manualCategoryInput");
  const elManualAutoDownload = document.getElementById("manualAutoDownload");
  const elManualContent = document.getElementById("manualContentInput");
  const elBtnClearManual = document.getElementById("btnClearManual");
  const elPasteDetectInfo = document.getElementById("pasteDetectInfo");
  let capturedPastedHtml = "";

  // Navigation & header counters
  const headerNavButtons = Array.from(document.querySelectorAll(".header-nav-item[data-view]"));
  const sectionGroups = Array.from(document.querySelectorAll("[data-section-group]"));
  const elHeaderCategoryCount = document.getElementById("headerCategoryCount");
  const elBtnCategoryMenu = document.getElementById("btnCategoryMenu");
  const elHeaderCategoryDropdown = document.getElementById("headerCategoryDropdown");
  const elHeaderCategoryList = document.getElementById("headerCategoryList");
  const elActiveCategoryName = document.getElementById("activeCategoryName");
  const elBtnShowAllCategories = document.getElementById("btnShowAllCategories");
  const elBtnSaveCategoryToLocal = document.getElementById("btnSaveCategoryToLocal");
  const elBtnDownloadCategoryToHost = document.getElementById("btnDownloadCategoryToHost");
  const elBtnZipCategory = document.getElementById("btnZipCategory");

  // Local hard drive / mounted Google Drive folder picker (File System Access API)
  const elLocalFolderStatus = document.getElementById("localFolderStatus");
  const elBtnPickLocalFolder = document.getElementById("btnPickLocalFolder");
  const elBtnRestoreLocalFolder = document.getElementById("btnRestoreLocalFolder");
  const elBtnClearLocalFolder = document.getElementById("btnClearLocalFolder");
  const elBtnStopLocalSave = document.getElementById("btnStopLocalSave");
  const elChkCreateSubfolder = document.getElementById("chkCreateSubfolder");
  const elChkAutoSaveToLocal = document.getElementById("chkAutoSaveToLocal");
  const elLocalSaveProgressBox = document.getElementById("localSaveProgressBox");
  const elLocalSaveDot = document.getElementById("localSaveDot");
  const elLocalSaveText = document.getElementById("localSaveText");
  const elLocalSaveBar = document.getElementById("localSaveBar");
  const elLocalFolderNotice = document.getElementById("localFolderNotice");
  const elLocalFolderNoticeText = document.getElementById("localFolderNoticeText");
  const elBtnOpenStandaloneTab = document.getElementById("btnOpenStandaloneTab");
  const elBtnPickFolderNameFallback = document.getElementById("btnPickFolderNameFallback");
  const elFallbackFolderInput = document.getElementById("fallbackFolderInput");

  const isInIframe = (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();

  let localDirHandle = null;
  let storedDirHandle = null;
  let localSaveAbort = null;
  let isSavingToLocal = false;
  const elBtnHeaderResumePending = document.getElementById("btnHeaderResumePending");
  const elHeaderPendingBadge = document.getElementById("headerPendingBadge");
  const elHeaderTotalCount = document.getElementById("headerTotalCount");
  const elHeaderHostCount = document.getElementById("headerHostCount");
  const elSidebarPendingCount = document.getElementById("sidebarPendingCount");
  const elHeaderAudioCount = document.getElementById("headerAudioCount");
  const elHeaderEpubCount = document.getElementById("headerEpubCount");
  const elSidebarErrorCount = document.getElementById("sidebarErrorCount");
  const elBtnHeaderViewAudio = document.getElementById("btnHeaderViewAudio");
  const elBtnHeaderViewEpub = document.getElementById("btnHeaderViewEpub");
  const elBtnHeaderViewErrors = document.getElementById("btnHeaderViewErrors");

  const elStatTotal = document.getElementById("statTotal");
  const elStatHostReady = document.getElementById("statHostReady");
  const elStatDownloaded = document.getElementById("statDownloaded");
  const elStatPending = document.getElementById("statPending");
  const elStatError = document.getElementById("statError");
  const elStatMedia = document.getElementById("statMedia");

  const elSavedSubTabs = document.getElementById("savedSubTabs");
  const elSavedLinksPanel = document.getElementById("savedLinksPanel");
  const elSavedLinksList = document.getElementById("savedLinksList");
  const elBtnCopySavedLinks = document.getElementById("btnCopySavedLinks");
  const elErrorActionsBar = document.getElementById("errorActionsBar");
  const elBtnRescanDownloadAllErrors = document.getElementById("btnRescanDownloadAllErrors");
  const elToolbarSection = document.querySelector(".toolbar");

  const elSubtabAllCount = document.getElementById("subtabAllCount");
  const elSubtabHostCount = document.getElementById("subtabHostCount");
  const elSubtabDoneCount = document.getElementById("subtabDoneCount");
  const elSubtabPendingCount = document.getElementById("subtabPendingCount");
  const elSubtabErrorCount = document.getElementById("subtabErrorCount");
  const elSubtabAudioCount = document.getElementById("subtabAudioCount");
  const elSubtabEpubCount = document.getElementById("subtabEpubCount");
  const elSubtabSavedLinksCount = document.getElementById("subtabSavedLinksCount");

  const elBtnCopyLinks = document.getElementById("btnCopyLinks");
  const elBtnExportCsv = document.getElementById("btnExportCsv");
  const elBtnExportExcel = document.getElementById("btnExportExcel");

  // Retry modal
  const elRetryModal = document.getElementById("retryModal");
  const elRetryModalBookName = document.getElementById("retryModalBookName");
  const elRetryModalUrlInput = document.getElementById("retryModalUrlInput");
  const elBtnRetryModalCancel = document.getElementById("btnRetryModalCancel");
  const elBtnRetryModalSubmit = document.getElementById("btnRetryModalSubmit");
  let retryModalBookId = "";

  // App state
  let currentView = "download";
  let currentSubTab = "all";
  let selectedCategory = "all";
  let currentPage = 1;
  let pageSize = 24;
  let searchQuery = "";
  let searchTimer = null;
  let lastItems = [];
  let savedLinks = [];
  let categoriesCache = [];
  let wasRunning = false;
  let toastTimer = null;

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeHref(rawUrl) {
    const u = String(rawUrl || "").trim();
    if (!u) return "";
    if (u.startsWith("/")) return u;
    try {
      const parsed = new URL(u);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.toString();
      }
    } catch {
      return "";
    }
    return "";
  }

  function showToast(msg) {
    if (!elToast) return;
    elToast.textContent = msg;
    elToast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      elToast.hidden = true;
    }, 3600);
  }

  // ---- IndexedDB persistence for local/Drive folder handle ----
  function openHandleDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error("No IndexedDB"));
      const req = indexedDB.open("thu_vien_pdf_fs", 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains("handles")) {
          req.result.createObjectStore("handles");
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveHandleToDb(handle) {
    try {
      const db = await openHandleDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction("handles", "readwrite");
        tx.objectStore("handles").put(handle, "save_dir");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // ignore storage errors
    }
  }

  async function loadHandleFromDb() {
    try {
      const db = await openHandleDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("handles", "readonly");
        const req = tx.objectStore("handles").get("save_dir");
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return null;
    }
  }

  async function clearHandleFromDb() {
    try {
      const db = await openHandleDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction("handles", "readwrite");
        tx.objectStore("handles").delete("save_dir");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // ignore
    }
  }

  function sanitizeLocalName(name) {
    return String(name || "Tai_lieu")
      .replace(/[\\/:*?"<>|\x00-\x1f]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/\.+$/, "")
      .slice(0, 150) || "Tai_lieu";
  }

  function syncStandaloneTabLink() {
    if (elBtnOpenStandaloneTab) {
      elBtnOpenStandaloneTab.href = window.location.href;
    }
  }

  function showLocalFolderNotice(customMessage, emphasize = false) {
    syncStandaloneTabLink();
    if (!elLocalFolderNotice) return;
    if (customMessage && elLocalFolderNoticeText) {
      elLocalFolderNoticeText.textContent = customMessage;
    }
    elLocalFolderNotice.hidden = false;
    if (emphasize) {
      elLocalFolderNotice.classList.remove("highlight");
      void elLocalFolderNotice.offsetWidth;
      elLocalFolderNotice.classList.add("highlight");
      elLocalFolderNotice.scrollIntoView({ behavior: "smooth", block: "nearest" });
      setTimeout(() => elLocalFolderNotice.classList.remove("highlight"), 2200);
    }
  }

  function updateLocalFolderUi() {
    syncStandaloneTabLink();
    if (!elLocalFolderStatus) return;
    if (localDirHandle) {
      elLocalFolderStatus.textContent = `✓ Đang chọn: ${localDirHandle.name} (Ghi trực tiếp)`;
      elLocalFolderStatus.className = "source-pill detected-docs";
      if (elBtnRestoreLocalFolder) elBtnRestoreLocalFolder.hidden = true;
      if (elBtnClearLocalFolder) elBtnClearLocalFolder.hidden = false;
      if (elLocalFolderNotice) elLocalFolderNotice.hidden = true;
    } else if (storedDirHandle) {
      elLocalFolderStatus.textContent = `Thư mục đã nhớ: ${storedDirHandle.name} (cần bấm kết nối lại)`;
      elLocalFolderStatus.className = "source-pill";
      if (elBtnRestoreLocalFolder) {
        elBtnRestoreLocalFolder.hidden = false;
        elBtnRestoreLocalFolder.textContent = `🔓 Kết nối lại "${storedDirHandle.name}"`;
      }
      if (elBtnClearLocalFolder) elBtnClearLocalFolder.hidden = false;
      if (elLocalFolderNotice) elLocalFolderNotice.hidden = !isInIframe;
    } else if (typeof window.showDirectoryPicker !== "function") {
      elLocalFolderStatus.textContent = "Trình duyệt chưa hỗ trợ ghi trực tiếp (dùng Chrome/Edge hoặc tải ZIP)";
      elLocalFolderStatus.className = "source-pill warning";
      if (elBtnRestoreLocalFolder) elBtnRestoreLocalFolder.hidden = true;
      if (elBtnClearLocalFolder) elBtnClearLocalFolder.hidden = true;
      showLocalFolderNotice(
        "Trình duyệt hiện tại không hỗ trợ chọn thư mục ghi trực tiếp. Hãy mở link bằng Chrome hoặc Edge trên máy tính để chọn thư mục ổ cứng / ổ Drive, hoặc tải từng file / tải ZIP bình thường."
      );
    } else if (isInIframe) {
      elLocalFolderStatus.textContent = "Đang ở khung xem trước — bấm 'Mở tab riêng' để chọn thư mục máy tính / Drive";
      elLocalFolderStatus.className = "source-pill warning";
      if (elBtnRestoreLocalFolder) elBtnRestoreLocalFolder.hidden = true;
      if (elBtnClearLocalFolder) elBtnClearLocalFolder.hidden = true;
      showLocalFolderNotice(
        "Chrome/Edge không cho phép chọn thư mục ổ cứng hoặc ổ Google Drive (L:\\My Drive\\...) khi đang nhúng trong khung xem trước. Bấm nút 'Mở tab riêng' bên cạnh để chọn thư mục ghi thẳng — không cần server nội bộ Windows."
      );
    } else {
      elLocalFolderStatus.textContent = "Chưa chọn thư mục trên máy (tải mặc định qua trình duyệt)";
      elLocalFolderStatus.className = "source-pill subtle";
      if (elBtnRestoreLocalFolder) elBtnRestoreLocalFolder.hidden = true;
      if (elBtnClearLocalFolder) elBtnClearLocalFolder.hidden = true;
      if (elLocalFolderNotice) elLocalFolderNotice.hidden = true;
    }
  }

  async function ensureDirPermission(handle) {
    if (!handle) return false;
    if (typeof handle.queryPermission === "function") {
      const q = await handle.queryPermission({ mode: "readwrite" });
      if (q === "granted") return true;
    }
    if (typeof handle.requestPermission === "function") {
      const r = await handle.requestPermission({ mode: "readwrite" });
      return r === "granted";
    }
    return true;
  }

  async function pickLocalFolder() {
    if (typeof window.showDirectoryPicker !== "function") {
      showLocalFolderNotice(
        "Trình duyệt này không hỗ trợ chọn thư mục ghi trực tiếp. Hãy mở bằng Chrome hoặc Edge trên máy tính để ghi thẳng vào ổ cứng / ổ Drive.",
        true
      );
      showToast("Hãy mở bằng Chrome hoặc Edge để chọn thư mục ghi trực tiếp.");
      return null;
    }
    try {
      const handle = await window.showDirectoryPicker({
        id: "thu-vien-pdf-save-dir",
        mode: "readwrite",
      });
      localDirHandle = handle;
      storedDirHandle = handle;
      await saveHandleToDb(handle);
      updateLocalFolderUi();
      showToast(`Đã chọn thư mục lưu trực tiếp: "${handle.name}"`);
      return handle;
    } catch (err) {
      if (err && err.name === "AbortError") return null;
      if (err && err.name === "SecurityError") {
        showLocalFolderNotice(
          "Trình duyệt chặn chọn thư mục ổ cứng / ổ Drive trong khung xem trước. Hãy bấm nút 'Mở tab riêng để chọn thư mục' ngay bên cạnh để chọn thư mục trên máy tính hoặc ổ Google Drive (L:\\My Drive\\...).",
          true
        );
        showToast("Hãy bấm 'Mở tab riêng để chọn thư mục' để cấp quyền lưu trực tiếp vào ổ cứng / ổ Drive.");
        return null;
      }
      showToast(`Không thể mở hộp thoại chọn thư mục: ${err?.message || err}`);
      return null;
    }
  }

  async function writeBookToLocalFolder(bookInfo, signal) {
    if (!localDirHandle) throw new Error("Chưa chọn thư mục lưu.");
    let targetDir = localDirHandle;
    if (elChkCreateSubfolder?.checked && bookInfo.category) {
      const subName = sanitizeLocalName(bookInfo.category);
      targetDir = await localDirHandle.getDirectoryHandle(subName, { create: true });
    }

    const safeFileName = sanitizeLocalName(bookInfo.file_name || `${bookInfo.title || bookInfo.id}.pdf`);
    const finalFileName = /\.[a-z0-9]{2,5}$/i.test(safeFileName) ? safeFileName : `${safeFileName}.pdf`;

    // Skip if already present and non-empty
    try {
      const existingHandle = await targetDir.getFileHandle(finalFileName, { create: false });
      const existingFile = await existingHandle.getFile();
      if (existingFile && existingFile.size > 512) {
        return "skipped";
      }
    } catch {
      // file does not exist yet
    }

    const resp = await fetch(`/api/files/download/${encodeURIComponent(bookInfo.id)}`, { signal });
    if (!resp.ok) {
      const errData = await resp.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP ${resp.status}`);
    }

    const fileHandle = await targetDir.getFileHandle(finalFileName, { create: true });
    const writable = await fileHandle.createWritable();
    try {
      if (resp.body && typeof resp.body.pipeTo === "function") {
        await resp.body.pipeTo(writable);
      } else {
        const blob = await resp.blob();
        await writable.write(blob);
        await writable.close();
      }
      return "saved";
    } catch (err) {
      try {
        await writable.abort();
      } catch {
        // ignore
      }
      throw err;
    }
  }

  async function saveCategoryToLocalFolder(categoryName, onlyHostReady = false) {
    if (isSavingToLocal) {
      showToast("Đang có tiến trình lưu vào thư mục chạy.");
      return;
    }
    if (!localDirHandle) {
      if (storedDirHandle) {
        const ok = await ensureDirPermission(storedDirHandle);
        if (ok) {
          localDirHandle = storedDirHandle;
          updateLocalFolderUi();
        }
      }
    }
    if (!localDirHandle) {
      const picked = await pickLocalFolder();
      if (!picked) return;
    } else {
      const ok = await ensureDirPermission(localDirHandle);
      if (!ok) {
        showToast("Chưa được cấp quyền ghi vào thư mục đã chọn.");
        return;
      }
    }

    const qs = new URLSearchParams({
      category: categoryName || "all",
      status: currentSubTab === "saved_links" ? "all" : currentSubTab,
      q: searchQuery || "",
      only_host_ready: onlyHostReady ? "1" : "0",
    });

    let listData;
    try {
      listData = await apiJson(`/api/books/batch-list?${qs.toString()}`);
    } catch (err) {
      showToast(err.message);
      return;
    }

    const items = Array.isArray(listData.items) ? listData.items : [];
    if (!items.length) {
      showToast("Không có file nào sẵn sàng để lưu vào thư mục.");
      return;
    }

    isSavingToLocal = true;
    localSaveAbort = new AbortController();
    if (elBtnStopLocalSave) elBtnStopLocalSave.hidden = false;
    if (elLocalSaveProgressBox) elLocalSaveProgressBox.hidden = false;
    if (elLocalSaveDot) elLocalSaveDot.className = "status-dot running";

    let saved = 0;
    let skipped = 0;
    let failed = 0;

    for (let i = 0; i < items.length; i += 1) {
      if (localSaveAbort.signal.aborted) break;
      const item = items[i];
      const pct = Math.round(((i + 1) / items.length) * 100);
      if (elLocalSaveText) {
        elLocalSaveText.textContent = `Đang lưu vào "${localDirHandle.name}" (${i + 1}/${items.length}): ${item.file_name} • Mới: ${saved} • Có sẵn: ${skipped} • Lỗi: ${failed}`;
      }
      if (elLocalSaveBar) elLocalSaveBar.style.width = `${pct}%`;

      try {
        const res = await writeBookToLocalFolder(item, localSaveAbort.signal);
        if (res === "skipped") skipped += 1;
        else saved += 1;
      } catch (err) {
        if (localSaveAbort.signal.aborted) break;
        failed += 1;
      }
    }

    const stopped = localSaveAbort.signal.aborted;
    isSavingToLocal = false;
    localSaveAbort = null;
    if (elBtnStopLocalSave) elBtnStopLocalSave.hidden = true;
    if (elLocalSaveDot) elLocalSaveDot.className = `status-dot ${stopped ? "stopped" : failed > 0 && saved === 0 ? "error" : "done"}`;
    const summary = stopped
      ? `Đã dừng lưu vào "${localDirHandle.name}" • Lưu mới: ${saved} • Có sẵn: ${skipped} • Lỗi: ${failed}.`
      : `Hoàn tất lưu vào "${localDirHandle.name}"! Lưu mới: ${saved} • Bỏ qua đã có: ${skipped} • Lỗi: ${failed}.`;
    if (elLocalSaveText) elLocalSaveText.textContent = summary;
    showToast(summary);
  }

  function detectUrlBadge(url) {
    const u = String(url || "").trim();
    if (!u) {
      elSourceDetectBadge.textContent = "Tự nhận diện nguồn link";
      elSourceDetectBadge.className = "source-pill";
      return;
    }
    if (/docs\.google\.com\/document\//i.test(u)) {
      elSourceDetectBadge.textContent = "📄 Google Docs — Tự tách bảng & link Drive";
      elSourceDetectBadge.className = "source-pill detected-docs";
    } else if (/docs\.google\.com\/spreadsheets\//i.test(u)) {
      elSourceDetectBadge.textContent = "📊 Google Sheets — Tự tách danh sách link";
      elSourceDetectBadge.className = "source-pill detected-docs";
    } else if (/drive\.google\.com\/(?:drive\/.*folders|folderview|embeddedfolderview)/i.test(u)) {
      elSourceDetectBadge.textContent = "📁 Thư mục Google Drive — Quét toàn bộ file";
      elSourceDetectBadge.className = "source-pill detected-docs";
    } else if (/drive\.(?:usercontent\.)?google\.com/i.test(u)) {
      elSourceDetectBadge.textContent = "📎 File Google Drive lẻ";
      elSourceDetectBadge.className = "source-pill detected-docs";
    } else if (/dilib\.vn/i.test(u)) {
      elSourceDetectBadge.textContent = "📚 Chuyên mục / Sách dilib.vn";
      elSourceDetectBadge.className = "source-pill";
    } else {
      elSourceDetectBadge.textContent = "🌐 Link web / File PDF trực tiếp";
      elSourceDetectBadge.className = "source-pill";
    }
  }

  function formatSourceLabel(sourceType) {
    switch (sourceType) {
      case "google_docs":
        return "Google Docs";
      case "google_sheets":
        return "Google Sheets";
      case "google_drive_folder":
        return "Drive Folder";
      case "google_drive":
        return "Google Drive";
      case "manual":
        return "Dán bảng/Link";
      case "direct":
        return "Link trực tiếp";
      default:
        return "dilib.vn";
    }
  }

  async function apiJson(url, options) {
    let res;
    try {
      res = await fetch(url, options);
    } catch {
      throw new Error("Không thể kết nối tới máy chủ host. Vui lòng tải lại trang hoặc kiểm tra mạng.");
    }
    const contentType = res.headers.get("content-type") || "";
    const isJson = contentType.includes("application/json");
    const data = isJson ? await res.json().catch(() => ({})) : {};
    if (!res.ok) {
      throw new Error(data.error || `Máy chủ host phản hồi lỗi (${res.status}).`);
    }
    if (!isJson) {
      throw new Error("Trang đang chạy ở chế độ tĩnh (không có API host). Hãy mở đúng địa chỉ host của ứng dụng.");
    }
    return data;
  }

  function updateExportLinks() {
    const qs = new URLSearchParams({
      category: selectedCategory,
      status: currentSubTab === "saved_links" ? "all" : currentSubTab,
      q: searchQuery,
    }).toString();
    if (elBtnExportCsv) elBtnExportCsv.href = `/api/export/csv?${qs}`;
    if (elBtnExportExcel) elBtnExportExcel.href = `/api/export/excel?${qs}`;
    if (elBtnZipCategory) {
      elBtnZipCategory.href = `/api/files/zip?category=${encodeURIComponent(selectedCategory)}`;
    }
  }

  function closeCategoryDropdown() {
    if (elHeaderCategoryDropdown) elHeaderCategoryDropdown.hidden = true;
    if (elBtnCategoryMenu) elBtnCategoryMenu.setAttribute("aria-expanded", "false");
  }

  function renderCategoryDropdown() {
    if (!elHeaderCategoryList) return;
    const totalAll = categoriesCache.reduce((sum, c) => sum + c.total, 0);
    if (elHeaderCategoryCount) {
      elHeaderCategoryCount.textContent = categoriesCache.length.toLocaleString("vi-VN");
    }

    const allRow = `
      <button type="button" class="category-dropdown-item ${selectedCategory === "all" ? "active" : ""}" data-category="all">
        <span class="category-dropdown-name">Tất cả danh mục</span>
        <span class="category-dropdown-counts">${totalAll.toLocaleString("vi-VN")} tài liệu</span>
      </button>
    `;
    const rows = categoriesCache
      .map(
        (cat) => `
          <button type="button" class="category-dropdown-item ${selectedCategory === cat.name ? "active" : ""}" data-category="${escapeHtml(cat.name)}">
            <span class="category-dropdown-name" title="${escapeHtml(cat.name)}">${escapeHtml(cat.name)}</span>
            <span class="category-dropdown-counts">${cat.total.toLocaleString("vi-VN")} (Host: ${cat.host_done})</span>
          </button>
        `
      )
      .join("");
    elHeaderCategoryList.innerHTML = allRow + rows;
    if (elActiveCategoryName) {
      elActiveCategoryName.textContent = selectedCategory === "all" ? "Tất cả danh mục" : selectedCategory;
    }
  }

  function switchView(viewName) {
    currentView = viewName || "download";
    headerNavButtons.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === currentView);
    });
    sectionGroups.forEach((sec) => {
      sec.hidden = sec.dataset.sectionGroup !== currentView;
    });
    if (currentView === "saved") {
      switchSubTab(currentSubTab);
    }
  }

  function switchSubTab(subtab) {
    currentSubTab = subtab || "all";
    if (elSavedSubTabs) {
      elSavedSubTabs.querySelectorAll(".subtab-btn[data-subtab]").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.subtab === currentSubTab);
      });
    }
    if (currentView !== "saved") return;

    const isSavedLinks = currentSubTab === "saved_links";
    const isErrorTab = currentSubTab === "error";
    if (elSavedLinksPanel) elSavedLinksPanel.hidden = !isSavedLinks;
    if (elErrorActionsBar) elErrorActionsBar.hidden = !isErrorTab;
    if (elToolbarSection) elToolbarSection.hidden = isSavedLinks;
    if (elGrid) elGrid.hidden = isSavedLinks;
    if (elPagination) elPagination.hidden = isSavedLinks;

    updateExportLinks();
    if (isSavedLinks) {
      renderSavedLinks();
    } else {
      currentPage = 1;
      void fetchBooks();
    }
  }

  function selectCategory(catName) {
    selectedCategory = catName || "all";
    currentPage = 1;
    renderCategoryDropdown();
    closeCategoryDropdown();
    switchView("saved");
    updateExportLinks();
    void fetchBooks();
  }

  async function loadCategories() {
    try {
      const data = await apiJson("/api/categories");
      categoriesCache = Array.isArray(data.categories) ? data.categories : [];
      renderCategoryDropdown();
    } catch {
      // ignore
    }
  }

  async function loadFolders() {
    try {
      const data = await apiJson("/api/folders");
      const folders = Array.isArray(data.folders) ? data.folders : [];
      if (elFolderSelect) {
        const cur = elInputDriveDest.value.trim();
        elFolderSelect.innerHTML =
          '<option value="">-- Chọn danh mục --</option>' +
          folders
            .map(
              (f) =>
                `<option value="${escapeHtml(f.name)}" ${f.name === cur ? "selected" : ""}>${escapeHtml(f.name)}${f.hostFiles ? ` (${f.hostFiles} file)` : ""}</option>`
            )
            .join("");
      }
    } catch {
      // ignore
    }
  }

  async function loadSavedLinks() {
    try {
      const data = await apiJson("/api/links");
      savedLinks = Array.isArray(data) ? data : [];
      if (elSubtabSavedLinksCount) {
        elSubtabSavedLinksCount.textContent = savedLinks.length.toLocaleString("vi-VN");
      }
      if (currentView === "saved" && currentSubTab === "saved_links") {
        renderSavedLinks();
      }
    } catch {
      // ignore
    }
  }

  function renderSavedLinks() {
    if (!elSavedLinksList) return;
    if (!savedLinks.length) {
      elSavedLinksList.innerHTML = '<div class="empty-state">Chưa có link nguồn nào được lưu.</div>';
      return;
    }
    elSavedLinksList.innerHTML = savedLinks
      .map((item) => {
        const href = safeHref(item.url);
        return `
          <div class="saved-link-row">
            <div class="saved-link-info">
              <div class="saved-link-title">${escapeHtml(item.label || item.drive_dest || item.url)} <span class="tag tag-docs">${escapeHtml(formatSourceLabel(item.source_type))}</span></div>
              ${href ? `<a class="saved-link-url" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.url)}</a>` : ""}
              <div class="saved-link-meta">Danh mục: ${escapeHtml(item.drive_dest || "")} • Trạng thái: ${escapeHtml(item.status || "saved")} • Cập nhật: ${escapeHtml(item.updated_at || "")}</div>
            </div>
            <div class="form-buttons">
              <button type="button" class="btn btn-primary btn-xs" data-rescan-url="${escapeHtml(item.url)}" data-rescan-dest="${escapeHtml(item.drive_dest || "")}">Quét lại</button>
              <button type="button" class="btn btn-danger btn-xs" data-delete-link-id="${escapeHtml(item.id)}" data-delete-link-url="${escapeHtml(item.url)}">Xóa</button>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function renderBookCards(items) {
    if (!elGrid) return;
    if (!items.length) {
      elGrid.innerHTML = '<div class="empty-state">Không có tài liệu nào khớp bộ lọc hiện tại.</div>';
      return;
    }

    elGrid.innerHTML = items
      .map((b) => {
        const isErr = b.status === "error" || b.status === "no_link" || Boolean(b.error);
        const statusTag = b.host_ready
          ? `<span class="tag tag-host">Sẵn trên Host${b.file_size_mb ? ` (${b.file_size_mb} MB)` : ""}</span>`
          : b.status === "downloaded"
            ? '<span class="tag tag-done">Đã tải trước đó</span>'
            : isErr
              ? '<span class="tag tag-error">Lỗi / Chưa tải được</span>'
              : '<span class="tag tag-pending">Chờ tải</span>';

        const driveHref = safeHref(b.drive_url || (b.drive_id ? `https://drive.google.com/file/d/${b.drive_id}/view` : ""));
        const detailHref = safeHref(b.detail_url);
        const thumbHref = safeHref(b.thumb_url);
        const dlHref = `/api/files/download/${encodeURIComponent(b.id)}`;

        return `
          <article class="book-card">
            <div class="book-card-top">
              ${
                thumbHref
                  ? `<img class="book-thumb" src="${escapeHtml(thumbHref)}" alt="" loading="lazy" onerror="this.style.display='none'" />`
                  : `<div class="book-thumb-placeholder">📄</div>`
              }
              <div class="book-info">
                <div class="book-title" title="${escapeHtml(b.raw_title || b.title)}">${escapeHtml(b.title || b.raw_title)}</div>
                ${b.author ? `<div class="book-author">${escapeHtml(b.author)}</div>` : ""}
                <div class="book-badges">
                  ${statusTag}
                  <span class="tag tag-docs">${escapeHtml(formatSourceLabel(b.source_type))}</span>
                  <span class="tag">${escapeHtml(b.category)}</span>
                </div>
              </div>
            </div>
            ${b.error ? `<div class="book-error-msg">${escapeHtml(b.error)}</div>` : ""}
            <div class="book-actions">
              <a class="btn btn-green btn-xs" href="${escapeHtml(dlHref)}" data-direct-download-id="${escapeHtml(b.id)}" data-direct-download-name="${escapeHtml(b.file_name || `${b.title}.pdf`)}" data-direct-download-cat="${escapeHtml(b.category)}">⬇ Tải về máy</a>
              ${driveHref ? `<a class="btn btn-secondary btn-xs" href="${escapeHtml(driveHref)}" target="_blank" rel="noopener noreferrer">Mở Drive</a>` : ""}
              ${detailHref && detailHref !== driveHref ? `<a class="btn btn-outline btn-xs" href="${escapeHtml(detailHref)}" target="_blank" rel="noopener noreferrer">Nguồn</a>` : ""}
              <button type="button" class="btn btn-outline btn-xs" data-retry-id="${escapeHtml(b.id)}">🔄 Tải lại</button>
              <button type="button" class="btn btn-outline btn-xs" data-paste-link-id="${escapeHtml(b.id)}" data-paste-link-title="${escapeHtml(b.title || b.raw_title)}">🔗 Dán link</button>
            </div>
          </article>
        `;
      })
      .join("");
  }

  function renderPagination(page, totalPages) {
    if (!elPagination) return;
    if (totalPages <= 1) {
      elPagination.innerHTML = "";
      return;
    }
    const buttons = [];
    buttons.push(`<button type="button" class="page-btn" data-page="${page - 1}" ${page <= 1 ? "disabled" : ""}>‹ Trước</button>`);
    const start = Math.max(1, page - 2);
    const end = Math.min(totalPages, page + 2);
    if (start > 1) buttons.push('<button type="button" class="page-btn" data-page="1">1</button>');
    if (start > 2) buttons.push('<span class="result-summary">…</span>');
    for (let p = start; p <= end; p += 1) {
      buttons.push(`<button type="button" class="page-btn ${p === page ? "active" : ""}" data-page="${p}">${p}</button>`);
    }
    if (end < totalPages - 1) buttons.push('<span class="result-summary">…</span>');
    if (end < totalPages) buttons.push(`<button type="button" class="page-btn" data-page="${totalPages}">${totalPages}</button>`);
    buttons.push(`<button type="button" class="page-btn" data-page="${page + 1}" ${page >= totalPages ? "disabled" : ""}>Sau ›</button>`);
    elPagination.innerHTML = buttons.join("");
  }

  async function fetchBooks() {
    try {
      const qs = new URLSearchParams({
        category: selectedCategory,
        status: currentSubTab === "saved_links" ? "all" : currentSubTab,
        q: searchQuery,
        page: String(currentPage),
        pageSize: String(pageSize),
      });
      const data = await apiJson(`/api/books?${qs.toString()}`);
      lastItems = Array.isArray(data.items) ? data.items : [];
      renderBookCards(lastItems);
      renderPagination(data.page || 1, data.totalPages || 1);

      if (elResultSummary) {
        elResultSummary.textContent = `${(data.total || 0).toLocaleString("vi-VN")} kết quả • Trang ${data.page}/${data.totalPages}`;
      }

      const c = data.counts || {};
      if (elStatTotal) elStatTotal.textContent = (c.total_books || 0).toLocaleString("vi-VN");
      if (elStatHostReady) elStatHostReady.textContent = (c.host_downloaded_books || 0).toLocaleString("vi-VN");
      if (elStatDownloaded) elStatDownloaded.textContent = (c.downloaded_books || 0).toLocaleString("vi-VN");
      if (elStatPending) elStatPending.textContent = (c.pending_books || 0).toLocaleString("vi-VN");
      if (elStatError) elStatError.textContent = (c.error_books || 0).toLocaleString("vi-VN");
      if (elStatMedia) elStatMedia.textContent = `${c.audio_books || 0} / ${c.epub_books || 0}`;

      if (elSubtabAllCount) elSubtabAllCount.textContent = (c.total_books || 0).toLocaleString("vi-VN");
      if (elSubtabHostCount) elSubtabHostCount.textContent = (c.host_downloaded_books || 0).toLocaleString("vi-VN");
      if (elSubtabDoneCount) elSubtabDoneCount.textContent = (c.downloaded_books || 0).toLocaleString("vi-VN");
      if (elSubtabPendingCount) elSubtabPendingCount.textContent = (c.pending_books || 0).toLocaleString("vi-VN");
      if (elSubtabErrorCount) elSubtabErrorCount.textContent = (c.error_books || 0).toLocaleString("vi-VN");
      if (elSubtabAudioCount) elSubtabAudioCount.textContent = (c.audio_books || 0).toLocaleString("vi-VN");
      if (elSubtabEpubCount) elSubtabEpubCount.textContent = (c.epub_books || 0).toLocaleString("vi-VN");
    } catch (err) {
      showToast(err.message || "Không thể tải danh sách sách.");
    }
  }

  async function pollStatus() {
    try {
      const st = await apiJson("/api/status");
      if (elHeaderTotalCount) elHeaderTotalCount.textContent = (st.total_books || 0).toLocaleString("vi-VN");
      if (elHeaderHostCount) elHeaderHostCount.textContent = (st.host_downloaded_books || 0).toLocaleString("vi-VN");
      if (elSidebarPendingCount) elSidebarPendingCount.textContent = (st.pending_books || 0).toLocaleString("vi-VN");
      if (elHeaderPendingBadge) elHeaderPendingBadge.textContent = (st.pending_books || 0).toLocaleString("vi-VN");
      if (elHeaderAudioCount) elHeaderAudioCount.textContent = (st.audio_books || 0).toLocaleString("vi-VN");
      if (elHeaderEpubCount) elHeaderEpubCount.textContent = (st.epub_books || 0).toLocaleString("vi-VN");
      if (elSidebarErrorCount) elSidebarErrorCount.textContent = (st.error_books || 0).toLocaleString("vi-VN");

      if (elTaskText) elTaskText.textContent = st.message || "Sẵn sàng.";
      if (elTaskBadge) {
        elTaskBadge.className = `status-dot ${st.running ? "running" : st.phase || "idle"}`;
      }
      if (elBtnStartCrawl) elBtnStartCrawl.disabled = Boolean(st.running);
      if (elBtnStopTask) elBtnStopTask.hidden = !st.running;
      if (elBtnResumeCrawl) elBtnResumeCrawl.hidden = Boolean(st.running) || !(st.crawl_resume && st.crawl_resume.can_resume);

      if (st.running && st.download_total > 0 && elTaskProgressWrap && elTaskProgressBar) {
        elTaskProgressWrap.hidden = false;
        const pct = Math.min(100, Math.round((st.download_current / st.download_total) * 100));
        elTaskProgressBar.style.width = `${pct}%`;
      } else if (elTaskProgressWrap) {
        elTaskProgressWrap.hidden = true;
      }

      if (wasRunning && !st.running) {
        await Promise.all([loadCategories(), loadFolders(), loadSavedLinks()]);
        if (currentView === "saved") {
          await fetchBooks();
        }
        if (
          st.phase === "done" &&
          localDirHandle &&
          elChkAutoSaveToLocal?.checked &&
          st.drive_dest &&
          !isSavingToLocal
        ) {
          void saveCategoryToLocalFolder(st.drive_dest, true);
        }
      }
      wasRunning = Boolean(st.running);
    } catch {
      if (elTaskText) elTaskText.textContent = "Đang kết nối lại máy chủ host...";
    }
  }

  // Event listeners
  elInputUrl?.addEventListener("input", () => detectUrlBadge(elInputUrl.value));

  elFolderSelect?.addEventListener("change", () => {
    if (elFolderSelect.value) {
      elInputDriveDest.value = elFolderSelect.value;
    }
  });

  elBtnAutoCreateFolder?.addEventListener("click", async () => {
    const requestedName = elInputNewFolderName.value.trim();
    try {
      const data = await apiJson("/api/folders/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: requestedName,
          url: elInputUrl.value.trim(),
        }),
      });
      elInputDriveDest.value = data.name;
      elInputNewFolderName.value = "";
      await loadFolders();
      showToast(`Đã tạo danh mục "${data.name}" trên host.`);
    } catch (err) {
      if (requestedName) {
        const cleanName = sanitizeLocalName(requestedName);
        elInputDriveDest.value = cleanName;
        elInputNewFolderName.value = "";
        showToast(`Đã đặt tên danh mục "${cleanName}".`);
      } else {
        showToast(err.message);
      }
    }
  });

  elCrawlForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const data = await apiJson("/api/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: elInputUrl.value.trim(),
          drive_dest: elInputDriveDest.value.trim(),
          start_page: Number(elInputStartPage.value || 1),
          end_page: Number(elInputEndPage.value || 0),
          workers: Number(elInputWorkers.value || 6),
          auto_download: elChkAutoDownload.checked,
          skip_downloaded: elChkSkipDownloaded.checked,
        }),
      });
      showToast(data.message || "Đã bắt đầu quét link.");
      void pollStatus();
    } catch (err) {
      showToast(err.message);
    }
  });

  elBtnSaveLinkOnly?.addEventListener("click", async () => {
    try {
      await apiJson("/api/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: elInputUrl.value.trim(),
          drive_dest: elInputDriveDest.value.trim(),
        }),
      });
      await loadSavedLinks();
      showToast("Đã lưu link vào danh sách.");
    } catch (err) {
      showToast(err.message);
    }
  });

  elBtnStopTask?.addEventListener("click", async () => {
    try {
      const data = await apiJson("/api/stop", { method: "POST" });
      showToast(data.message);
    } catch (err) {
      showToast(err.message);
    }
  });

  elBtnResumeCrawl?.addEventListener("click", async () => {
    try {
      const data = await apiJson("/api/resume-crawl", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workers: Number(elInputWorkers.value || 6) }),
      });
      showToast(data.message);
      void pollStatus();
    } catch (err) {
      showToast(err.message);
    }
  });

  async function triggerDownloadPending(category) {
    try {
      const data = await apiJson("/api/download-pending", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: category || "",
          drive_dest: elInputDriveDest.value.trim(),
          workers: Number(elInputWorkers.value || 6),
          pending_only: true,
        }),
      });
      showToast(data.message);
      void pollStatus();
    } catch (err) {
      showToast(err.message);
    }
  }

  elBtnDownloadPending?.addEventListener("click", () => void triggerDownloadPending(""));
  elBtnHeaderResumePending?.addEventListener("click", () => void triggerDownloadPending(""));
  elBtnDownloadCategoryToHost?.addEventListener("click", () => void triggerDownloadPending(selectedCategory));
  elBtnSaveCategoryToLocal?.addEventListener("click", () => void saveCategoryToLocalFolder(selectedCategory, false));

  elBtnPickLocalFolder?.addEventListener("click", () => void pickLocalFolder());
  elBtnPickFolderNameFallback?.addEventListener("click", () => {
    if (elFallbackFolderInput) {
      elFallbackFolderInput.value = "";
      elFallbackFolderInput.click();
    }
  });
  elFallbackFolderInput?.addEventListener("change", () => {
    const files = elFallbackFolderInput.files;
    if (!files || !files.length) return;
    const rel = files[0].webkitRelativePath || "";
    const topFolder = sanitizeLocalName(rel.split("/")[0] || "");
    if (topFolder) {
      if (elInputDriveDest) elInputDriveDest.value = topFolder;
      showToast(`Đã lấy tên thư mục "${topFolder}" làm danh mục lưu.`);
    }
  });
  elBtnRestoreLocalFolder?.addEventListener("click", async () => {
    if (!storedDirHandle) return;
    try {
      const ok = await ensureDirPermission(storedDirHandle);
      if (ok) {
        localDirHandle = storedDirHandle;
        updateLocalFolderUi();
        showToast(`Đã kết nối lại thư mục "${localDirHandle.name}".`);
      } else {
        showToast("Không được cấp quyền ghi. Hãy bấm Chọn Thư Mục lại.");
      }
    } catch (err) {
      if (err && err.name === "SecurityError") {
        showLocalFolderNotice(
          "Trình duyệt yêu cầu mở ở tab riêng để khôi phục quyền ghi vào thư mục đã nhớ.",
          true
        );
      } else {
        showToast("Hãy bấm Chọn Thư Mục để chọn lại.");
      }
    }
  });
  elBtnClearLocalFolder?.addEventListener("click", async () => {
    localDirHandle = null;
    storedDirHandle = null;
    await clearHandleFromDb();
    updateLocalFolderUi();
    showToast("Đã bỏ chọn thư mục trên máy.");
  });
  elBtnStopLocalSave?.addEventListener("click", () => {
    localSaveAbort?.abort();
  });

  // Rich HTML clipboard capture on paste (preserves hyperlinks from Google Docs tables!)
  elManualContent?.addEventListener("paste", (e) => {
    const html = e.clipboardData?.getData("text/html") || "";
    if (html && /<a\s+[^>]*href=/i.test(html)) {
      capturedPastedHtml = html;
      const linkMatches = html.match(/href=["'][^"']+["']/gi) || [];
      elPasteDetectInfo.textContent = `✓ Đã giữ ${linkMatches.length} liên kết ẩn từ bảng Google Docs`;
      elPasteDetectInfo.className = "source-pill detected-docs";
    } else {
      capturedPastedHtml = "";
      elPasteDetectInfo.textContent = "Đã dán văn bản / danh sách link";
      elPasteDetectInfo.className = "source-pill";
    }
  });

  elManualContent?.addEventListener("input", () => {
    if (!elManualContent.value.trim()) {
      capturedPastedHtml = "";
      elPasteDetectInfo.textContent = "Chưa dán dữ liệu";
      elPasteDetectInfo.className = "source-pill subtle";
    }
  });

  elBtnClearManual?.addEventListener("click", () => {
    elManualContent.value = "";
    capturedPastedHtml = "";
    elPasteDetectInfo.textContent = "Chưa dán dữ liệu";
    elPasteDetectInfo.className = "source-pill subtle";
  });

  elManualForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const payloadContent = capturedPastedHtml || elManualContent.value.trim();
    if (!payloadContent) {
      showToast("Vui lòng dán bảng Google Docs hoặc danh sách link trước.");
      return;
    }
    try {
      const data = await apiJson("/api/import-manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: payloadContent,
          category: elManualCategory.value.trim() || "01 Nội Khoa",
          auto_download: elManualAutoDownload.checked,
          workers: Number(elInputWorkers.value || 6),
        }),
      });
      showToast(data.message);
      elManualContent.value = "";
      capturedPastedHtml = "";
      elPasteDetectInfo.textContent = "✓ Nhập thành công";
      await Promise.all([loadCategories(), loadFolders()]);
      selectCategory(data.category);
      void pollStatus();
    } catch (err) {
      showToast(err.message);
    }
  });

  // Header navigation
  headerNavButtons.forEach((btn) => {
    if (btn.id === "btnCategoryMenu") return;
    btn.addEventListener("click", () => {
      closeCategoryDropdown();
      switchView(btn.dataset.view);
    });
  });

  elBtnCategoryMenu?.addEventListener("click", (e) => {
    e.stopPropagation();
    const willOpen = elHeaderCategoryDropdown.hidden;
    if (willOpen) {
      renderCategoryDropdown();
      elHeaderCategoryDropdown.hidden = false;
      elBtnCategoryMenu.setAttribute("aria-expanded", "true");
    } else {
      closeCategoryDropdown();
    }
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest("#headerCategoryMenu")) {
      closeCategoryDropdown();
    }
  });

  elHeaderCategoryList?.addEventListener("click", (e) => {
    const btn = e.target.closest(".category-dropdown-item[data-category]");
    if (!btn) return;
    selectCategory(btn.dataset.category);
  });

  elBtnShowAllCategories?.addEventListener("click", () => selectCategory("all"));

  elBtnHeaderViewAudio?.addEventListener("click", () => {
    switchView("saved");
    switchSubTab("audio");
  });
  elBtnHeaderViewEpub?.addEventListener("click", () => {
    switchView("saved");
    switchSubTab("epub");
  });
  elBtnHeaderViewErrors?.addEventListener("click", () => {
    switchView("saved");
    switchSubTab("error");
  });

  elSavedSubTabs?.addEventListener("click", (e) => {
    const btn = e.target.closest(".subtab-btn[data-subtab]");
    if (!btn) return;
    switchSubTab(btn.dataset.subtab);
  });

  elSearch?.addEventListener("input", () => {
    searchQuery = elSearch.value.trim();
    currentPage = 1;
    updateExportLinks();
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void fetchBooks(), 220);
  });

  elPageSize?.addEventListener("change", () => {
    pageSize = Number(elPageSize.value || 24);
    currentPage = 1;
    void fetchBooks();
  });

  elPagination?.addEventListener("click", (e) => {
    const btn = e.target.closest(".page-btn[data-page]");
    if (!btn || btn.disabled) return;
    currentPage = Number(btn.dataset.page || 1);
    void fetchBooks();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  elBtnCopyLinks?.addEventListener("click", async () => {
    const links = lastItems
      .map((b) => b.drive_url || b.download_url || b.detail_url)
      .filter(Boolean);
    if (!links.length) {
      showToast("Hãy mở danh mục tài liệu để copy danh sách link.");
      return;
    }
    try {
      await navigator.clipboard.writeText(links.join("\n"));
      showToast(`Đã copy ${links.length} link trong trang hiện tại.`);
    } catch {
      showToast("Trình duyệt không cho phép copy tự động.");
    }
  });

  elBtnCopySavedLinks?.addEventListener("click", async () => {
    const urls = savedLinks.map((x) => x.url).filter(Boolean);
    if (!urls.length) return;
    try {
      await navigator.clipboard.writeText(urls.join("\n"));
      showToast(`Đã copy ${urls.length} link nguồn đã lưu.`);
    } catch {
      showToast("Trình duyệt không cho phép copy tự động.");
    }
  });

  elSavedLinksList?.addEventListener("click", async (e) => {
    const rescanBtn = e.target.closest("[data-rescan-url]");
    if (rescanBtn) {
      elInputUrl.value = rescanBtn.dataset.rescanUrl || "";
      if (rescanBtn.dataset.rescanDest) elInputDriveDest.value = rescanBtn.dataset.rescanDest;
      detectUrlBadge(elInputUrl.value);
      switchView("download");
      elCrawlForm.requestSubmit();
      return;
    }
    const delBtn = e.target.closest("[data-delete-link-id]");
    if (delBtn) {
      try {
        await apiJson("/api/links/delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: delBtn.dataset.deleteLinkId,
            url: delBtn.dataset.deleteLinkUrl,
          }),
        });
        await loadSavedLinks();
        showToast("Đã xóa link khỏi danh sách lưu.");
      } catch (err) {
        showToast(err.message);
      }
    }
  });

  elBtnRescanDownloadAllErrors?.addEventListener("click", async () => {
    try {
      const data = await apiJson("/api/rescan-download-errors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: selectedCategory,
          workers: Number(elInputWorkers.value || 6),
        }),
      });
      showToast(data.message);
      void pollStatus();
    } catch (err) {
      showToast(err.message);
    }
  });

  // Card actions: direct save to picked local/Drive folder, retry & custom link modal
  elGrid?.addEventListener("click", async (e) => {
    const dlLink = e.target.closest("[data-direct-download-id]");
    if (dlLink && localDirHandle) {
      e.preventDefault();
      const origText = dlLink.textContent;
      dlLink.textContent = "Đang lưu...";
      try {
        const res = await writeBookToLocalFolder({
          id: dlLink.dataset.directDownloadId,
          file_name: dlLink.dataset.directDownloadName,
          category: dlLink.dataset.directDownloadCat,
        });
        showToast(
          res === "skipped"
            ? `File đã có sẵn trong thư mục "${localDirHandle.name}".`
            : `Đã lưu "${dlLink.dataset.directDownloadName}" vào thư mục "${localDirHandle.name}"!`
        );
      } catch (err) {
        showToast(err.message || "Không thể ghi vào thư mục đã chọn.");
      } finally {
        dlLink.textContent = origText;
      }
      return;
    }

    const retryBtn = e.target.closest("[data-retry-id]");
    if (retryBtn) {
      const bookId = retryBtn.dataset.retryId;
      retryBtn.disabled = true;
      retryBtn.textContent = "Đang tải...";
      try {
        const data = await apiJson("/api/retry-book", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: bookId }),
        });
        showToast(data.ok ? "Đã tải xong file về host!" : data.error || "Chưa tải được file này.");
        await Promise.all([fetchBooks(), loadCategories()]);
      } catch (err) {
        showToast(err.message);
      } finally {
        retryBtn.disabled = false;
        retryBtn.textContent = "🔄 Tải lại";
      }
      return;
    }

    const pasteBtn = e.target.closest("[data-paste-link-id]");
    if (pasteBtn) {
      retryModalBookId = pasteBtn.dataset.pasteLinkId || "";
      elRetryModalBookName.textContent = pasteBtn.dataset.pasteLinkTitle || "";
      elRetryModalUrlInput.value = "";
      elRetryModal.hidden = false;
      elRetryModalUrlInput.focus();
    }
  });

  elBtnRetryModalCancel?.addEventListener("click", () => {
    elRetryModal.hidden = true;
  });

  elBtnRetryModalSubmit?.addEventListener("click", async () => {
    const customUrl = elRetryModalUrlInput.value.trim();
    if (!customUrl) {
      showToast("Vui lòng dán đường link tải hợp lệ.");
      return;
    }
    elBtnRetryModalSubmit.disabled = true;
    try {
      const data = await apiJson("/api/retry-book", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: retryModalBookId, custom_url: customUrl }),
      });
      elRetryModal.hidden = true;
      showToast(data.ok ? "Đã lưu link mới và tải về host!" : data.error || "Đã lưu link mới.");
      await Promise.all([fetchBooks(), loadCategories()]);
    } catch (err) {
      showToast(err.message);
    } finally {
      elBtnRetryModalSubmit.disabled = false;
    }
  });

  // Restore saved folder handle info if available
  void (async () => {
    const savedHandle = await loadHandleFromDb();
    if (savedHandle) {
      storedDirHandle = savedHandle;
      if (typeof savedHandle.queryPermission === "function") {
        const perm = await savedHandle.queryPermission({ mode: "readwrite" }).catch(() => "prompt");
        if (perm === "granted") {
          localDirHandle = savedHandle;
        }
      }
    }
    updateLocalFolderUi();
  })();

  // Initial load
  void Promise.all([pollStatus(), loadCategories(), loadFolders(), loadSavedLinks()]);
  setInterval(() => void pollStatus(), 2500);
})();
