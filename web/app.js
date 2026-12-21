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
  const elLocalFolderPathPreview = document.getElementById("localFolderPathPreview");

  // Static-host fallback (GitHub Pages) & optional external Node.js Host connector
  const elStaticHostNotice = document.getElementById("staticHostNotice");
  const elStaticHostNoticeDesc = document.getElementById("staticHostNoticeDesc");
  const elInputApiBaseUrl = document.getElementById("inputApiBaseUrl");
  const elBtnConnectApiBase = document.getElementById("btnConnectApiBase");
  const elBtnClearApiBase = document.getElementById("btnClearApiBase");
  const elBtnOpenSourceToCopy = document.getElementById("btnOpenSourceToCopy");
  const elBtnJumpToManualPaste = document.getElementById("btnJumpToManualPaste");
  const elBtnExportZipTop = document.getElementById("btnExportZipTop");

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
  let hostConnected = false;

  const LS_API_BASE = "thu_vien_pdf_api_base";
  const LS_STATIC_BOOKS = "thu_vien_pdf_static_books_v1";
  const LS_STATIC_LINKS = "thu_vien_pdf_static_links_v1";
  let apiBase = (localStorage.getItem(LS_API_BASE) || "").trim().replace(/\/+$/, "");
  let staticMode = false;
  let staticDataLoaded = false;
  let staticLoadPromise = null;
  let staticBooks = [];
  let staticLinks = [];

  if (elInputApiBaseUrl && apiBase) {
    elInputApiBaseUrl.value = apiBase;
    if (elBtnClearApiBase) elBtnClearApiBase.hidden = false;
  }

  function apiUrl(pathStr) {
    const clean = pathStr.startsWith("/") ? pathStr : `/${pathStr}`;
    return apiBase ? `${apiBase}${clean}` : clean;
  }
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

  function updateLocalPathPreview() {
    if (!elLocalFolderPathPreview) return;
    const catVal = (elInputDriveDest?.value || "").trim();
    const useSub = Boolean(elChkCreateSubfolder?.checked);
    const subLabel = catVal || "Tự lấy theo tên Google Docs / Drive";

    if (localDirHandle) {
      elLocalFolderPathPreview.className = "local-path-preview active";
      if (useSub) {
        elLocalFolderPathPreview.innerHTML = `📍 File tải về sẽ ghi thẳng vào: <code>${escapeHtml(localDirHandle.name)} / ${escapeHtml(subLabel)} / ten-file.pdf</code> (bỏ tích "Tự tạo thư mục con" nếu muốn lưu thẳng vào <code>${escapeHtml(localDirHandle.name)}</code>).`;
      } else {
        elLocalFolderPathPreview.innerHTML = `📍 File tải về sẽ ghi thẳng vào: <code>${escapeHtml(localDirHandle.name)} / ten-file.pdf</code> (không tạo thư mục con).`;
      }
    } else if (storedDirHandle) {
      elLocalFolderPathPreview.className = "local-path-preview";
      elLocalFolderPathPreview.innerHTML = `📍 Đã nhớ thư mục <code>${escapeHtml(storedDirHandle.name)}</code> — bấm nút <strong>Kết nối lại</strong> bên phải để bật lại chế độ ghi thẳng.`;
    } else {
      elLocalFolderPathPreview.className = "local-path-preview";
      elLocalFolderPathPreview.innerHTML = `📍 Chưa chọn thư mục trên máy — bấm nút xanh <strong>📂 Chọn Thư Mục (Máy Tính / Drive)</strong> bên phải để chọn thư mục ổ cứng (<code>D:\\...</code>) hoặc ổ Google Drive cài trên máy (<code>L:\\My Drive\\...</code>).`;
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
    updateLocalPathPreview();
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

    const resp = await fetch(apiUrl(`/api/files/download/${encodeURIComponent(bookInfo.id)}`), { signal });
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
      res = await fetch(apiUrl(url), options);
    } catch {
      const err = new Error("Không thể kết nối tới máy chủ host.");
      err.status = 0;
      err.isNetwork = true;
      throw err;
    }
    const contentType = res.headers.get("content-type") || "";
    const isJson = contentType.includes("application/json");
    const data = isJson ? await res.json().catch(() => ({})) : {};
    if (!res.ok) {
      const err = new Error(data.error || `Máy chủ host phản hồi lỗi (${res.status}).`);
      err.status = res.status;
      err.isStatic = res.status === 404 || res.status === 405 || !isJson;
      throw err;
    }
    if (!isJson) {
      const err = new Error("Trang đang chạy ở chế độ web tĩnh (không có Node.js backend).");
      err.status = res.status;
      err.isStatic = true;
      throw err;
    }
    return data;
  }

  // ---- Static Host (GitHub Pages) Fallback Engine ----
  function loadScriptOnce(src) {
    return new Promise((resolve) => {
      const existing = document.querySelector(`script[data-dynamic-src="${src}"]`);
      if (existing) return resolve();
      const s = document.createElement("script");
      s.src = src;
      s.dataset.dynamicSrc = src;
      s.onload = () => resolve();
      s.onerror = () => resolve();
      document.body.appendChild(s);
    });
  }

  function normalizeSearchText(str) {
    return String(str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .toLowerCase();
  }

  function unwrapGoogleRedirect(rawUrl) {
    const u = String(rawUrl || "").trim();
    if (!u) return "";
    try {
      const parsed = new URL(u);
      if (/google\.com$/i.test(parsed.hostname) && parsed.pathname === "/url") {
        const target = parsed.searchParams.get("q") || parsed.searchParams.get("url");
        if (target) return target;
      }
    } catch {
      // ignore
    }
    return u;
  }

  function extractDriveIdBrowser(rawUrl) {
    const u = unwrapGoogleRedirect(rawUrl);
    if (!u) return "";
    const patterns = [
      /\/file\/d\/([a-zA-Z0-9_-]{15,})/,
      /\/document\/d\/([a-zA-Z0-9_-]{15,})/,
      /\/spreadsheets\/d\/([a-zA-Z0-9_-]{15,})/,
      /\/d\/([a-zA-Z0-9_-]{15,})/,
      /[?&]id=([a-zA-Z0-9_-]{15,})/,
    ];
    for (const p of patterns) {
      const m = u.match(p);
      if (m) return m[1];
    }
    return "";
  }

  function getStaticBookCategory(b) {
    if (b.category && String(b.category).trim()) return String(b.category).trim();
    if (b.drive_dest) {
      const parts = String(b.drive_dest).split(/[\\/]+/).filter(Boolean);
      if (parts.length) return parts[parts.length - 1];
    }
    return "Chưa phân loại";
  }

  function saveStaticExtras() {
    try {
      const extras = staticBooks.filter((b) => b._user_added);
      localStorage.setItem(LS_STATIC_BOOKS, JSON.stringify(extras));
    } catch {
      // ignore quota
    }
    try {
      localStorage.setItem(LS_STATIC_LINKS, JSON.stringify(staticLinks));
    } catch {
      // ignore quota
    }
  }

  async function ensureStaticDataLoaded() {
    if (staticDataLoaded) return;
    if (!staticLoadPromise) {
      staticLoadPromise = (async () => {
        await Promise.all([
          loadScriptOnce("books_data.js?v=20261223"),
          loadScriptOnce("saved_links_data.js?v=20261223"),
        ]);
        const baseBooks = Array.isArray(window.BOOKS_DATA) ? window.BOOKS_DATA : [];
        let extraBooks = [];
        try {
          extraBooks = JSON.parse(localStorage.getItem(LS_STATIC_BOOKS) || "[]");
          if (!Array.isArray(extraBooks)) extraBooks = [];
        } catch {
          extraBooks = [];
        }
        const byId = new Map();
        for (const b of baseBooks) {
          if (b && b.id) byId.set(String(b.id), b);
        }
        for (const b of extraBooks) {
          if (b && b.id) byId.set(String(b.id), { ...b, _user_added: true });
        }
        staticBooks = Array.from(byId.values());

        const baseLinks = Array.isArray(window.SAVED_LINKS_DATA) ? window.SAVED_LINKS_DATA : [];
        let storedLinks = null;
        try {
          const parsed = JSON.parse(localStorage.getItem(LS_STATIC_LINKS) || "null");
          if (Array.isArray(parsed)) storedLinks = parsed;
        } catch {
          storedLinks = null;
        }
        staticLinks = storedLinks || baseLinks.slice();
        staticDataLoaded = true;
      })();
    }
    await staticLoadPromise;
  }

  function computeStaticCounts(books) {
    let downloaded = 0;
    let pending = 0;
    let err = 0;
    let audio = 0;
    let epub = 0;
    for (const b of books) {
      if (b.status === "downloaded") downloaded += 1;
      else if (b.status === "error" || b.status === "no_link" || Boolean(b.error)) err += 1;
      else pending += 1;
      if (b.audio_url || (Array.isArray(b.audio_urls) && b.audio_urls.length)) audio += 1;
      if (b.epub_url || b.epub_download_url || b.epub_drive_url || b.epub_drive_id) epub += 1;
    }
    return {
      total_books: books.length,
      downloaded_books: downloaded,
      host_downloaded_books: 0,
      pending_books: pending,
      error_books: err,
      audio_books: audio,
      epub_books: epub,
    };
  }

  function computeStaticCategories(books) {
    const map = new Map();
    for (const b of books) {
      const cat = getStaticBookCategory(b);
      let entry = map.get(cat);
      if (!entry) {
        entry = { name: cat, total: 0, done: 0, host_done: 0, pending: 0, error: 0 };
        map.set(cat, entry);
      }
      entry.total += 1;
      if (b.status === "downloaded") entry.done += 1;
      else if (b.status === "error" || b.status === "no_link" || Boolean(b.error)) entry.error += 1;
      else entry.pending += 1;
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "vi"));
  }

  function filterStaticBooks(books, category, status, q) {
    const nq = normalizeSearchText(q);
    return books.filter((b) => {
      const cat = getStaticBookCategory(b);
      if (category && category !== "all" && cat !== category) return false;
      if (status && status !== "all") {
        if (status === "downloaded" && b.status !== "downloaded") return false;
        if (status === "host_ready") return false;
        if (status === "pending" && (b.status === "downloaded" || b.status === "error" || b.status === "no_link" || Boolean(b.error))) return false;
        if (status === "error" && !(b.status === "error" || b.status === "no_link" || Boolean(b.error))) return false;
        if (status === "audio" && !(b.audio_url || (Array.isArray(b.audio_urls) && b.audio_urls.length))) return false;
        if (status === "epub" && !(b.epub_url || b.epub_download_url || b.epub_drive_url || b.epub_drive_id)) return false;
        if (status === "google_docs" && !["google_docs", "google_sheets", "google_drive", "google_drive_folder", "manual", "direct"].includes(b.source_type || "")) return false;
      }
      if (nq) {
        const hay = normalizeSearchText(`${b.title || ""} ${b.raw_title || ""} ${b.author || ""} ${b.id || ""} ${cat}`);
        if (!hay.includes(nq)) return false;
      }
      return true;
    });
  }

  function parseManualContentInBrowser(rawContent, category) {
    const cleanCat = sanitizeLocalName(category || "01 Nội Khoa");
    const results = [];
    const seen = new Set();

    const addItem = (titleRaw, linkRaw, thumbRaw = "") => {
      const url = safeHref(unwrapGoogleRedirect(linkRaw));
      if (!url) return;
      const driveId = /drive\.(?:usercontent\.)?google\.com/i.test(url) ? extractDriveIdBrowser(url) : "";
      const key = driveId || url;
      if (seen.has(key)) return;
      seen.add(key);

      let title = String(titleRaw || "").replace(/\s+/g, " ").trim();
      if (!title || /^(xem ngay|tải ngay|download|link|mở|view)$/i.test(title)) {
        title = driveId ? `Tài liệu Drive ${driveId.slice(0, 8)}` : `Tài liệu ${results.length + 1}`;
      }
      const cleanName = sanitizeLocalName(title);
      const fileName = /\.[a-z0-9]{2,5}$/i.test(cleanName) ? cleanName : `${cleanName}.pdf`;
      const driveView = driveId ? `https://drive.google.com/file/d/${driveId}/view` : "";
      const downloadUrl = driveId ? `https://drive.google.com/uc?export=download&id=${driveId}` : url;

      results.push({
        id: `m_${driveId ? driveId.slice(0, 12) : Math.abs(Array.from(key).reduce((a, c) => ((a << 5) - a + c.charCodeAt(0)) | 0, 0)).toString(36)}`,
        title: title.replace(/\.(pdf|epub|docx?|zip|rar|mp3)$/i, ""),
        raw_title: title,
        author: "",
        category: cleanCat,
        drive_dest: cleanCat,
        source_type: "manual",
        drive_id: driveId,
        drive_url: driveView,
        download_url: downloadUrl,
        detail_url: driveView || url,
        thumb_url: safeHref(thumbRaw),
        file_name: fileName,
        status: "pending",
        _user_added: true,
      });
    };

    if (/<[a-z][\s\S]*>/i.test(rawContent)) {
      const doc = new DOMParser().parseFromString(rawContent, "text/html");
      const rows = Array.from(doc.querySelectorAll("tr"));
      for (const tr of rows) {
        const links = Array.from(tr.querySelectorAll("a[href]"))
          .map((a) => ({ href: unwrapGoogleRedirect(a.getAttribute("href") || ""), text: (a.textContent || "").trim() }))
          .filter((x) => /^https?:\/\//i.test(x.href) && !/docs\.google\.com\/document/i.test(x.href));
        if (!links.length) continue;

        const cells = Array.from(tr.querySelectorAll("td, th")).map((c) => (c.textContent || "").replace(/\s+/g, " ").trim());
        const img = tr.querySelector("img[src]");
        const thumb = img ? img.getAttribute("src") || "" : "";
        let title = "";
        for (const txt of cells) {
          if (!txt || /^\d{1,4}\.?$/.test(txt)) continue;
          if (/^(stt|tên file|ảnh trang đầu|xem ngay|qr|link|tải về)$/i.test(txt)) continue;
          if (/^https?:\/\//i.test(txt)) continue;
          title = txt;
          break;
        }
        const preferred = links.find((x) => /drive\.(?:usercontent\.)?google\.com/i.test(x.href)) || links[0];
        addItem(title || preferred.text, preferred.href, thumb);
      }

      if (!results.length) {
        for (const a of Array.from(doc.querySelectorAll("a[href]"))) {
          const href = unwrapGoogleRedirect(a.getAttribute("href") || "");
          if (!/^https?:\/\//i.test(href)) continue;
          addItem(a.textContent || "", href);
        }
      }
    }

    if (!results.length) {
      const lines = String(rawContent || "").split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const urlMatch = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
        if (!urlMatch) continue;
        const url = urlMatch[0];
        const titlePart = trimmed
          .replace(url, "")
          .replace(/[|;\t]+/g, " ")
          .replace(/^\d+[\.\)\-\s]+/, "")
          .trim();
        addItem(titlePart, url);
      }
    }
    return results;
  }

  function showStaticHostNotice(sourceUrl = "", emphasize = false) {
    if (!elStaticHostNotice) return;
    elStaticHostNotice.hidden = false;
    const safeSrc = safeHref(sourceUrl);
    if (elBtnOpenSourceToCopy) {
      if (safeSrc) {
        elBtnOpenSourceToCopy.href = safeSrc;
        elBtnOpenSourceToCopy.hidden = false;
      } else {
        elBtnOpenSourceToCopy.hidden = true;
      }
    }
    if (emphasize) {
      elStaticHostNotice.classList.remove("highlight");
      void elStaticHostNotice.offsetWidth;
      elStaticHostNotice.classList.add("highlight");
      elStaticHostNotice.scrollIntoView({ behavior: "smooth", block: "nearest" });
      setTimeout(() => elStaticHostNotice.classList.remove("highlight"), 2200);
    }
  }

  function refreshStaticUi() {
    const c = computeStaticCounts(staticBooks);
    if (elHeaderTotalCount) elHeaderTotalCount.textContent = c.total_books.toLocaleString("vi-VN");
    if (elHeaderHostCount) elHeaderHostCount.textContent = "0";
    if (elSidebarPendingCount) elSidebarPendingCount.textContent = c.pending_books.toLocaleString("vi-VN");
    if (elHeaderPendingBadge) elHeaderPendingBadge.textContent = c.pending_books.toLocaleString("vi-VN");
    if (elHeaderAudioCount) elHeaderAudioCount.textContent = c.audio_books.toLocaleString("vi-VN");
    if (elHeaderEpubCount) elHeaderEpubCount.textContent = c.epub_books.toLocaleString("vi-VN");
    if (elSidebarErrorCount) elSidebarErrorCount.textContent = c.error_books.toLocaleString("vi-VN");

    categoriesCache = computeStaticCategories(staticBooks);
    renderCategoryDropdown();

    if (elFolderSelect) {
      const cur = elInputDriveDest.value.trim();
      elFolderSelect.innerHTML =
        '<option value="">-- Tự đặt / Chọn danh mục --</option>' +
        categoriesCache
          .map(
            (cat) =>
              `<option value="${escapeHtml(cat.name)}" ${cat.name === cur ? "selected" : ""}>${escapeHtml(cat.name)} (${cat.total})</option>`
          )
          .join("");
    }

    savedLinks = staticLinks.slice();
    if (elSubtabSavedLinksCount) elSubtabSavedLinksCount.textContent = savedLinks.length.toLocaleString("vi-VN");
    if (currentView === "saved") {
      if (currentSubTab === "saved_links") renderSavedLinks();
      else void fetchBooks();
    }
  }

  async function enterStaticMode(sourceUrl = "") {
    staticMode = true;
    hostConnected = false;
    await ensureStaticDataLoaded();
    if (elTaskBadge) elTaskBadge.className = "status-dot idle";
    if (elTaskText) {
      elTaskText.textContent = `Chế độ Web Tĩnh (${staticBooks.length.toLocaleString("vi-VN")} tài liệu sẵn có) — dùng ô Dán Bảng bên dưới hoặc kết nối Host Node.js để quét tự động.`;
    }
    showStaticHostNotice(sourceUrl, false);
    refreshStaticUi();
    updateExportLinks();
  }

  function exportStaticFile(format) {
    const filtered = filterStaticBooks(
      staticBooks,
      selectedCategory,
      currentSubTab === "saved_links" ? "all" : currentSubTab,
      searchQuery
    );
    let blob;
    let filename;
    if (format === "csv") {
      const csvEsc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
      const header = ["STT", "ID", "Tên tài liệu", "Danh mục", "Link Drive", "Link Tải", "Tên file", "Trạng thái"];
      const rows = filtered.map((b, i) =>
        [
          i + 1,
          b.id,
          b.raw_title || b.title,
          getStaticBookCategory(b),
          b.drive_url || (b.drive_id ? `https://drive.google.com/file/d/${b.drive_id}/view` : ""),
          b.download_url || b.direct_pdf_url || "",
          b.file_name || "",
          b.status || "",
        ]
          .map(csvEsc)
          .join(",")
      );
      blob = new Blob(["\uFEFF" + [header.map(csvEsc).join(","), ...rows].join("\r\n")], {
        type: "text/csv;charset=utf-8",
      });
      filename = "thu-vien-pdf-links.csv";
    } else {
      const rowsHtml = filtered
        .map(
          (b, i) =>
            `<tr><td>${i + 1}</td><td>${escapeHtml(b.id)}</td><td>${escapeHtml(b.raw_title || b.title)}</td><td>${escapeHtml(getStaticBookCategory(b))}</td><td>${escapeHtml(b.drive_url || (b.drive_id ? `https://drive.google.com/file/d/${b.drive_id}/view` : ""))}</td><td>${escapeHtml(b.download_url || b.direct_pdf_url || "")}</td><td>${escapeHtml(b.file_name || "")}</td><td>${escapeHtml(b.status || "")}</td></tr>`
        )
        .join("");
      const html = `<!DOCTYPE html><html lang="vi"><head><meta charset="UTF-8"></head><body><table border="1"><thead><tr><th>STT</th><th>ID</th><th>Tên tài liệu</th><th>Danh mục</th><th>Link Drive</th><th>Link Tải</th><th>Tên file</th><th>Trạng thái</th></tr></thead><tbody>${rowsHtml}</tbody></table></body></html>`;
      blob = new Blob(["\uFEFF" + html], { type: "application/vnd.ms-excel;charset=utf-8" });
      filename = "thu-vien-pdf-links.xls";
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast(`Đã xuất ${filtered.length.toLocaleString("vi-VN")} tài liệu ra ${filename}.`);
  }

  function updateExportLinks() {
    const qs = new URLSearchParams({
      category: selectedCategory,
      status: currentSubTab === "saved_links" ? "all" : currentSubTab,
      q: searchQuery,
    }).toString();
    if (elBtnExportCsv) elBtnExportCsv.href = staticMode ? "#export-csv" : apiUrl(`/api/export/csv?${qs}`);
    if (elBtnExportExcel) elBtnExportExcel.href = staticMode ? "#export-xls" : apiUrl(`/api/export/excel?${qs}`);
    if (elBtnZipCategory) {
      elBtnZipCategory.href = apiUrl(`/api/files/zip?category=${encodeURIComponent(selectedCategory)}`);
      elBtnZipCategory.hidden = staticMode;
    }
    if (elBtnExportZipTop) {
      elBtnExportZipTop.href = apiUrl(`/api/files/zip?category=all`);
      elBtnExportZipTop.hidden = staticMode;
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
        const directDriveDownload = b.drive_id ? `https://drive.google.com/uc?export=download&id=${encodeURIComponent(b.drive_id)}` : "";
        const staticDlHref = safeHref(directDriveDownload || b.download_url || b.direct_pdf_url || driveHref);
        const detailHref = safeHref(b.detail_url);
        const thumbHref = safeHref(b.thumb_url);
        const dlHref = staticMode ? staticDlHref : apiUrl(`/api/files/download/${encodeURIComponent(b.id)}`);
        const catLabel = b.category || getStaticBookCategory(b);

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
                  <span class="tag">${escapeHtml(catLabel)}</span>
                </div>
              </div>
            </div>
            ${b.error ? `<div class="book-error-msg">${escapeHtml(b.error)}</div>` : ""}
            <div class="book-actions">
              ${
                dlHref
                  ? staticMode
                    ? `<a class="btn btn-green btn-xs" href="${escapeHtml(dlHref)}" target="_blank" rel="noopener noreferrer">⬇ Tải trực tiếp</a>`
                    : `<a class="btn btn-green btn-xs" href="${escapeHtml(dlHref)}" data-direct-download-id="${escapeHtml(b.id)}" data-direct-download-name="${escapeHtml(b.file_name || `${b.title}.pdf`)}" data-direct-download-cat="${escapeHtml(catLabel)}">⬇ Tải về máy</a>`
                  : ""
              }
              ${driveHref ? `<a class="btn btn-secondary btn-xs" href="${escapeHtml(driveHref)}" target="_blank" rel="noopener noreferrer">Mở Drive</a>` : ""}
              ${detailHref && detailHref !== driveHref ? `<a class="btn btn-outline btn-xs" href="${escapeHtml(detailHref)}" target="_blank" rel="noopener noreferrer">Nguồn</a>` : ""}
              ${staticMode ? "" : `<button type="button" class="btn btn-outline btn-xs" data-retry-id="${escapeHtml(b.id)}">🔄 Tải lại</button>`}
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
    if (staticMode) {
      await ensureStaticDataLoaded();
      const scopeBooks = filterStaticBooks(staticBooks, selectedCategory, "all", "");
      const c = computeStaticCounts(scopeBooks);
      const filtered = filterStaticBooks(
        staticBooks,
        selectedCategory,
        currentSubTab === "saved_links" ? "all" : currentSubTab,
        searchQuery
      );
      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const safePage = Math.max(1, Math.min(currentPage, totalPages));
      currentPage = safePage;
      lastItems = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
      renderBookCards(lastItems);
      renderPagination(safePage, totalPages);

      if (elResultSummary) {
        elResultSummary.textContent = `${total.toLocaleString("vi-VN")} kết quả • Trang ${safePage}/${totalPages}`;
      }
      if (elStatTotal) elStatTotal.textContent = (c.total_books || 0).toLocaleString("vi-VN");
      if (elStatHostReady) elStatHostReady.textContent = "0";
      if (elStatDownloaded) elStatDownloaded.textContent = (c.downloaded_books || 0).toLocaleString("vi-VN");
      if (elStatPending) elStatPending.textContent = (c.pending_books || 0).toLocaleString("vi-VN");
      if (elStatError) elStatError.textContent = (c.error_books || 0).toLocaleString("vi-VN");
      if (elStatMedia) elStatMedia.textContent = `${c.audio_books || 0} / ${c.epub_books || 0}`;

      if (elSubtabAllCount) elSubtabAllCount.textContent = (c.total_books || 0).toLocaleString("vi-VN");
      if (elSubtabHostCount) elSubtabHostCount.textContent = "0";
      if (elSubtabDoneCount) elSubtabDoneCount.textContent = (c.downloaded_books || 0).toLocaleString("vi-VN");
      if (elSubtabPendingCount) elSubtabPendingCount.textContent = (c.pending_books || 0).toLocaleString("vi-VN");
      if (elSubtabErrorCount) elSubtabErrorCount.textContent = (c.error_books || 0).toLocaleString("vi-VN");
      if (elSubtabAudioCount) elSubtabAudioCount.textContent = (c.audio_books || 0).toLocaleString("vi-VN");
      if (elSubtabEpubCount) elSubtabEpubCount.textContent = (c.epub_books || 0).toLocaleString("vi-VN");
      return;
    }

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
      if (err && err.isStatic) {
        await enterStaticMode();
        await fetchBooks();
        return;
      }
      showToast(err.message || "Không thể tải danh sách sách.");
    }
  }

  async function pollStatus() {
    if (staticMode) return;
    try {
      const st = await apiJson("/api/status");
      const justConnected = !hostConnected;
      hostConnected = true;
      if (elStaticHostNotice) elStaticHostNotice.hidden = true;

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

      if (justConnected) {
        updateExportLinks();
        void Promise.all([loadCategories(), loadFolders(), loadSavedLinks()]);
        if (currentView === "saved") {
          void fetchBooks();
        }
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
    } catch (err) {
      hostConnected = false;
      if (err && err.isStatic) {
        await enterStaticMode();
        return;
      }
      if (elTaskText) elTaskText.textContent = "Đang kết nối lại máy chủ host...";
    }
  }

  // Event listeners
  elInputUrl?.addEventListener("input", () => {
    detectUrlBadge(elInputUrl.value);
    updateLocalPathPreview();
  });

  elInputDriveDest?.addEventListener("input", () => updateLocalPathPreview());
  elChkCreateSubfolder?.addEventListener("change", () => updateLocalPathPreview());

  elFolderSelect?.addEventListener("change", () => {
    if (elFolderSelect.value) {
      elInputDriveDest.value = elFolderSelect.value;
    } else {
      elInputDriveDest.value = "";
    }
    updateLocalPathPreview();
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

  async function handleStaticCrawlSubmit(rawUrl, rawDest) {
    await enterStaticMode(rawUrl);
    const cleanUrl = safeHref(unwrapGoogleRedirect(rawUrl));
    const catName = sanitizeLocalName(rawDest || "01 Nội Khoa");

    // Direct Drive file or direct PDF/EPUB/ZIP/MP3 URL works 100% client-side without backend!
    const isDriveSingleFile =
      /drive\.(?:usercontent\.)?google\.com/i.test(cleanUrl) &&
      !/\/folders\//i.test(cleanUrl) &&
      Boolean(extractDriveIdBrowser(cleanUrl));
    const isDirectFile = /\.(pdf|epub|docx?|xlsx?|pptx?|zip|rar|mp3|m4a)(?:[?#]|$)/i.test(cleanUrl);

    if (isDriveSingleFile || isDirectFile) {
      const items = parseManualContentInBrowser(cleanUrl, catName);
      if (items.length) {
        const byId = new Map(staticBooks.map((b) => [String(b.id), b]));
        for (const it of items) byId.set(String(it.id), it);
        staticBooks = Array.from(byId.values());
        saveStaticExtras();
        refreshStaticUi();
        selectCategory(catName);
        showToast(`Đã thêm file vào danh mục "${catName}" — bấm "⬇ Tải trực tiếp" để tải ngay.`);
        return;
      }
    }

    if (rawDest && elManualCategory) {
      elManualCategory.value = catName;
    }
    showStaticHostNotice(cleanUrl, true);
    showToast("Web tĩnh (GitHub Pages) chặn POST (405). Hãy bấm mở link để Copy & dán vào ô bên dưới, hoặc kết nối Host Node.js.");
  }

  elCrawlForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const rawUrl = elInputUrl.value.trim();
    const rawDest = elInputDriveDest.value.trim();
    if (!rawUrl) return;

    if (staticMode) {
      await handleStaticCrawlSubmit(rawUrl, rawDest);
      return;
    }

    try {
      const data = await apiJson("/api/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: rawUrl,
          drive_dest: rawDest,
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
      if (err && (err.isStatic || err.status === 405 || err.status === 404)) {
        await handleStaticCrawlSubmit(rawUrl, rawDest);
        return;
      }
      showToast(err.message);
    }
  });

  elBtnSaveLinkOnly?.addEventListener("click", async () => {
    const rawUrl = elInputUrl.value.trim();
    const rawDest = elInputDriveDest.value.trim() || "01 Nội Khoa";
    if (!rawUrl) {
      showToast("Vui lòng nhập đường link trước.");
      return;
    }
    const saveLocally = async () => {
      await ensureStaticDataLoaded();
      const idx = staticLinks.findIndex((x) => x.url === rawUrl);
      const entry = {
        id: String(Date.now()),
        url: rawUrl,
        label: rawDest,
        drive_dest: rawDest,
        source_type: /docs\.google\.com\/document/i.test(rawUrl) ? "google_docs" : "direct",
        status: "saved",
        updated_at: new Date().toISOString().slice(0, 19).replace("T", " "),
      };
      if (idx >= 0) staticLinks[idx] = { ...staticLinks[idx], ...entry };
      else staticLinks.unshift(entry);
      saveStaticExtras();
      refreshStaticUi();
      showToast("Đã lưu link vào bộ nhớ trình duyệt.");
    };

    if (staticMode) {
      await saveLocally();
      return;
    }
    try {
      await apiJson("/api/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: rawUrl, drive_dest: rawDest }),
      });
      await loadSavedLinks();
      showToast("Đã lưu link vào danh sách.");
    } catch (err) {
      if (err && (err.isStatic || err.status === 405)) {
        await enterStaticMode(rawUrl);
        await saveLocally();
        return;
      }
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

  async function handleStaticManualImport(payloadContent, categoryName) {
    await ensureStaticDataLoaded();
    const extracted = parseManualContentInBrowser(payloadContent, categoryName);
    if (!extracted.length) {
      showToast("Không tìm thấy đường link tải nào trong nội dung đã dán. Hãy bôi đen cả cột 'Xem ngay' trên Google Docs rồi Ctrl+C.");
      return;
    }
    const byId = new Map(staticBooks.map((b) => [String(b.id), b]));
    for (const item of extracted) {
      byId.set(String(item.id), item);
    }
    staticBooks = Array.from(byId.values());
    saveStaticExtras();
    refreshStaticUi();

    elManualContent.value = "";
    capturedPastedHtml = "";
    elPasteDetectInfo.textContent = `✓ Đã tách ${extracted.length} tài liệu ngay trên trình duyệt`;
    elPasteDetectInfo.className = "source-pill detected-docs";
    selectCategory(extracted[0].category);
    showToast(`Đã tách thành công ${extracted.length} file vào danh mục "${extracted[0].category}" (chạy 100% không cần server)!`);
  }

  elManualForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const payloadContent = capturedPastedHtml || elManualContent.value.trim();
    const catName = elManualCategory.value.trim() || "01 Nội Khoa";
    if (!payloadContent) {
      showToast("Vui lòng dán bảng Google Docs hoặc danh sách link trước.");
      return;
    }
    if (staticMode) {
      await handleStaticManualImport(payloadContent, catName);
      return;
    }
    try {
      const data = await apiJson("/api/import-manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          content: payloadContent,
          category: catName,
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
      if (err && (err.isStatic || err.status === 405 || err.status === 404)) {
        await enterStaticMode();
        await handleStaticManualImport(payloadContent, catName);
        return;
      }
      showToast(err.message);
    }
  });

  // Static-host notice actions (optional Node.js Host connector + jump to manual paste)
  elBtnJumpToManualPaste?.addEventListener("click", () => {
    elManualContent?.scrollIntoView({ behavior: "smooth", block: "center" });
    elManualContent?.focus();
  });

  elBtnConnectApiBase?.addEventListener("click", async () => {
    const raw = (elInputApiBaseUrl?.value || "").trim().replace(/\/+$/, "");
    if (!raw || !/^https?:\/\//i.test(raw)) {
      showToast("Vui lòng nhập địa chỉ Host hợp lệ (bắt đầu bằng https:// hoặc http://).");
      return;
    }
    apiBase = raw;
    localStorage.setItem(LS_API_BASE, apiBase);
    if (elBtnClearApiBase) elBtnClearApiBase.hidden = false;
    staticMode = false;
    hostConnected = false;
    showToast(`Đang kiểm tra kết nối tới ${apiBase}...`);
    await pollStatus();
    if (hostConnected) {
      showToast("✓ Đã kết nối thành công tới Host Node.js! Có thể quét & tải tự động.");
    } else {
      showToast("Không kết nối được tới địa chỉ Host này — quay lại Chế Độ Web Tĩnh.");
    }
  });

  elBtnClearApiBase?.addEventListener("click", () => {
    apiBase = "";
    localStorage.removeItem(LS_API_BASE);
    if (elInputApiBaseUrl) elInputApiBaseUrl.value = "";
    if (elBtnClearApiBase) elBtnClearApiBase.hidden = true;
    staticMode = false;
    hostConnected = false;
    void pollStatus();
    showToast("Đã ngắt địa chỉ Host tùy chỉnh.");
  });

  elBtnExportCsv?.addEventListener("click", (e) => {
    if (!staticMode) return;
    e.preventDefault();
    exportStaticFile("csv");
  });

  elBtnExportExcel?.addEventListener("click", (e) => {
    if (!staticMode) return;
    e.preventDefault();
    exportStaticFile("xls");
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
      const delId = delBtn.dataset.deleteLinkId;
      const delUrl = delBtn.dataset.deleteLinkUrl;
      if (staticMode) {
        staticLinks = staticLinks.filter((x) => String(x.id) !== String(delId) && x.url !== delUrl);
        saveStaticExtras();
        refreshStaticUi();
        showToast("Đã xóa link khỏi danh sách lưu.");
        return;
      }
      try {
        await apiJson("/api/links/delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: delId, url: delUrl }),
        });
        await loadSavedLinks();
        showToast("Đã xóa link khỏi danh sách lưu.");
      } catch (err) {
        showToast(err.message);
      }
    }
  });

  elBtnRescanDownloadAllErrors?.addEventListener("click", async () => {
    if (staticMode) {
      showStaticHostNotice("", true);
      showToast("Tính năng quét hàng loạt cần Host Node.js. Bạn có thể kết nối Host hoặc dán link trực tiếp cho từng cuốn.");
      return;
    }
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
    if (staticMode) {
      const book = staticBooks.find((b) => String(b.id) === String(retryModalBookId));
      if (book) {
        const driveId = /drive\.(?:usercontent\.)?google\.com/i.test(customUrl) ? extractDriveIdBrowser(customUrl) : "";
        book.download_url = driveId ? `https://drive.google.com/uc?export=download&id=${driveId}` : customUrl;
        if (driveId) {
          book.drive_id = driveId;
          book.drive_url = `https://drive.google.com/file/d/${driveId}/view`;
        }
        book.status = "pending";
        book.error = "";
        book._user_added = true;
        saveStaticExtras();
        refreshStaticUi();
      }
      elRetryModal.hidden = true;
      showToast("Đã lưu link tải mới cho tài liệu.");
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
