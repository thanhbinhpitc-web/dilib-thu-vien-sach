(() => {
  const rawBooks = Array.isArray(window.BOOKS_DATA) ? window.BOOKS_DATA : [];

  const normalizeVi = (str) =>
    (str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .toLowerCase();

  let indexedBooks = rawBooks.map((b) => ({
    ...b,
    _search: normalizeVi(`${b.title} ${b.author} ${b.id} ${b.file_name || ""}`),
  }));

  let filtered = indexedBooks;
  let currentPage = 1;
  let pageSize = 24;
  const isHttp = location.protocol === "http:" || location.protocol === "https:";
  let hasBackendApi = isHttp;
  let pollTimer = null;

  const elGrid = document.getElementById("booksGrid");
  const elPagination = document.getElementById("pagination");
  const elSearch = document.getElementById("searchInput");
  const elStatus = document.getElementById("statusFilter");
  const elPageSize = document.getElementById("pageSizeSelect");
  const elToast = document.getElementById("toast");
  const elCrawlForm = document.getElementById("crawlForm");
  const elInputUrl = document.getElementById("inputUrl");
  const elInputDriveDest = document.getElementById("inputDriveDest");
  const elInputStartPage = document.getElementById("inputStartPage");
  const elInputEndPage = document.getElementById("inputEndPage");
  const elInputWorkers = document.getElementById("inputWorkers");
  const elChkAutoDownload = document.getElementById("chkAutoDownload");
  const elChkAutoCompress = document.getElementById("chkAutoCompress");
  const elChkSkipDownloaded = document.getElementById("chkSkipDownloaded");
  const elBtnStartCrawl = document.getElementById("btnStartCrawl");
  const elBtnStopTask = document.getElementById("btnStopTask");
  const elBtnResumeCrawl = document.getElementById("btnResumeCrawl");
  const elBtnDownloadPending = document.getElementById("btnDownloadPending");
  const elBtnSaveLinkOnly = document.getElementById("btnSaveLinkOnly");
  const elBtnCompressNow = document.getElementById("btnCompressNow");
  const elBtnCopySavedLinks = document.getElementById("btnCopySavedLinks");
  const elSavedLinksList = document.getElementById("savedLinksList");
  const elHeaderCategoryCount = document.getElementById("headerCategoryCount");
  const elHeaderCategoryMenu = document.getElementById("headerCategoryMenu");
  const elBtnCategoryMenu = document.getElementById("btnCategoryMenu");
  const elHeaderCategoryDropdown = document.getElementById("headerCategoryDropdown");
  const elHeaderCategoryList = document.getElementById("headerCategoryList");
  const elActiveCategoryName = document.getElementById("activeCategoryName");
  const elBtnShowAllCategories = document.getElementById("btnShowAllCategories");
  const elSidebarDoneCount = document.getElementById("sidebarDoneCount");
  const elSidebarPendingCount = document.getElementById("sidebarPendingCount");
  const elSidebarErrorCount = document.getElementById("sidebarErrorCount");
  const elBtnHeaderViewErrors = document.getElementById("btnHeaderViewErrors");
  const elBtnHeaderViewAudio = document.getElementById("btnHeaderViewAudio");
  const elHeaderAudioCount = document.getElementById("headerAudioCount");
  const elStatAudio = document.getElementById("statAudio");
  const elBtnHeaderViewEpub = document.getElementById("btnHeaderViewEpub");
  const elHeaderEpubCount = document.getElementById("headerEpubCount");
  const elStatEpub = document.getElementById("statEpub");
  const elSubtabAllCount = document.getElementById("subtabAllCount");
  const elSubtabDoneCount = document.getElementById("subtabDoneCount");
  const elSubtabPendingCount = document.getElementById("subtabPendingCount");
  const elSubtabErrorCount = document.getElementById("subtabErrorCount");
  const elSubtabAudioCount = document.getElementById("subtabAudioCount");
  const elSubtabAudioPdfCount = document.getElementById("subtabAudioPdfCount");
  const elSubtabEpubCount = document.getElementById("subtabEpubCount");
  const elSubtabIntroNoFileCount = document.getElementById("subtabIntroNoFileCount");
  const elSubtabSavedLinksCount = document.getElementById("subtabSavedLinksCount");
  const elSavedSubTabs = document.getElementById("savedSubTabs");
  const elSavedLinksPanel = document.getElementById("savedLinksPanel");
  const elErrorLinksPanel = document.getElementById("errorLinksPanel");
  const elToolbarSection = document.querySelector(".toolbar");
  const elBtnResumeFromList = document.getElementById("btnResumeFromList");
  const elBtnHeaderResumePending = document.getElementById("btnHeaderResumePending");
  const elHeaderPendingBadge = document.getElementById("headerPendingBadge");
  const headerNavButtons = Array.from(document.querySelectorAll(".header-nav-item[data-view]"));
  const sectionGroups = Array.from(document.querySelectorAll("[data-section-group]"));
  let currentView = "download";
  let currentSavedSubTab = "all";
  let selectedCategory = "all";
  const elBtnOpenFolder = document.getElementById("btnOpenFolder");
  const elTaskBadge = document.getElementById("taskStatusBadge");
  const elTaskText = document.getElementById("taskStatusText");
  const elFolderSelect = document.getElementById("folderSelect");
  const elInputNewFolderName = document.getElementById("inputNewFolderName");
  const elBtnAutoCreateFolder = document.getElementById("btnAutoCreateFolder");
  const elBtnBrowseFolder = document.getElementById("btnBrowseFolder");
  const elErrorLinksCount = document.getElementById("errorLinksCount");
  const elErrorCategoryTabs = document.getElementById("errorCategoryTabs");
  const elErrorLinksList = document.getElementById("errorLinksList");
  let activeErrorCategory = "all";
  const elChkSelectAllErrors = document.getElementById("chkSelectAllErrors");
  const elBtnRescanDownloadAllErrors = document.getElementById("btnRescanDownloadAllErrors");
  const elBtnRetryAllErrors = document.getElementById("btnRetryAllErrors");
  const elBtnCopyErrorLinks = document.getElementById("btnCopyErrorLinks");
  const elBtnToggleErrorPanel = document.getElementById("btnToggleErrorPanel");
  const elStatError = document.getElementById("statError");
  let savedLinks = Array.isArray(window.SAVED_LINKS_DATA) ? window.SAVED_LINKS_DATA : [];

  function switchSavedSubTab(subtab) {
    currentSavedSubTab = subtab || "all";
    if (elSavedSubTabs) {
      elSavedSubTabs.querySelectorAll(".subtab-btn[data-subtab]").forEach((btn) => {
        btn.classList.toggle("active", btn.dataset.subtab === currentSavedSubTab);
      });
    }
    if (currentView !== "saved") return;

    const isSavedLinksTab = currentSavedSubTab === "saved_links";
    if (elSavedLinksPanel) elSavedLinksPanel.hidden = !isSavedLinksTab;
    if (elErrorLinksPanel) elErrorLinksPanel.hidden = isSavedLinksTab || (currentSavedSubTab !== "error" && currentSavedSubTab !== "all");
    if (elToolbarSection) elToolbarSection.hidden = isSavedLinksTab;
    if (elGrid) elGrid.hidden = isSavedLinksTab;
    if (elPagination) elPagination.hidden = isSavedLinksTab;

    if (!isSavedLinksTab && elStatus && elStatus.value !== currentSavedSubTab) {
      elStatus.value = currentSavedSubTab;
      applyFilter();
    }
  }

  function getBookCategory(book) {
    if (book && book.category) return String(book.category).trim();
    if (book && book.local_path) {
      const parts = String(book.local_path).split(/[\\/]+/).filter(Boolean);
      if (parts.length >= 2) return parts[parts.length - 2];
    }
    if (book && book.drive_dest) {
      const parts = String(book.drive_dest).split(/[\\/]+/).filter(Boolean);
      if (parts.length >= 1) return parts[parts.length - 1];
    }
    if (Array.isArray(savedLinks) && savedLinks.length > 0) {
      const destFolders = Array.from(
        new Set(
          savedLinks
            .map((x) => {
              const parts = String((x && x.drive_dest) || "").split(/[\\/]+/).filter(Boolean);
              return parts.length >= 1 ? parts[parts.length - 1] : "";
            })
            .filter(Boolean)
        )
      );
      if (destFolders.length === 1) return destFolders[0];
    }
    return "Chưa phân loại";
  }

  function getCategoryBooks() {
    if (selectedCategory === "all") return indexedBooks;
    return indexedBooks.filter((b) => getBookCategory(b) === selectedCategory);
  }

  function closeCategoryDropdown() {
    if (elHeaderCategoryDropdown) elHeaderCategoryDropdown.hidden = true;
    if (elBtnCategoryMenu) elBtnCategoryMenu.setAttribute("aria-expanded", "false");
  }

  function renderCategoryDropdown() {
    if (!elHeaderCategoryList) return;
    const map = new Map();
    indexedBooks.forEach((b) => {
      const cat = getBookCategory(b);
      if (!map.has(cat)) {
        map.set(cat, { name: cat, total: 0, done: 0 });
      }
      const entry = map.get(cat);
      entry.total += 1;
      if (b.status === "downloaded") entry.done += 1;
    });

    const categories = Array.from(map.values()).sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, "vi"));
    if (elHeaderCategoryCount) {
      elHeaderCategoryCount.textContent = categories.length.toLocaleString("vi-VN");
    }

    const allRow = `
      <button type="button" class="category-dropdown-item ${selectedCategory === "all" ? "active" : ""}" data-category="all">
        <span class="category-dropdown-name">Tất cả danh mục</span>
        <span class="category-dropdown-counts">${indexedBooks.length.toLocaleString("vi-VN")} sách</span>
      </button>
    `;
    const rows = categories
      .map(
        (cat) => `
          <button type="button" class="category-dropdown-item ${selectedCategory === cat.name ? "active" : ""}" data-category="${escapeHtml(cat.name)}">
            <span class="category-dropdown-name" title="${escapeHtml(cat.name)}">${escapeHtml(cat.name)}</span>
            <span class="category-dropdown-counts">${cat.done.toLocaleString("vi-VN")}/${cat.total.toLocaleString("vi-VN")}</span>
          </button>
        `
      )
      .join("");
    elHeaderCategoryList.innerHTML = allRow + rows;
    if (elActiveCategoryName) {
      elActiveCategoryName.textContent = selectedCategory === "all" ? "Tất cả danh mục" : selectedCategory;
    }
  }

  function selectCategory(catName) {
    selectedCategory = catName || "all";
    renderCategoryDropdown();
    closeCategoryDropdown();
    switchView("saved");
    applyFilter();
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
      switchSavedSubTab(currentSavedSubTab);
    }
  }

  if (elSavedSubTabs) {
    elSavedSubTabs.addEventListener("click", (e) => {
      const btn = e.target.closest(".subtab-btn[data-subtab]");
      if (!btn) return;
      switchSavedSubTab(btn.dataset.subtab);
    });
  }

  if (elBtnCategoryMenu) {
    elBtnCategoryMenu.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!elHeaderCategoryDropdown) return;
      const willOpen = elHeaderCategoryDropdown.hidden;
      if (willOpen) {
        renderCategoryDropdown();
        elHeaderCategoryDropdown.hidden = false;
        elBtnCategoryMenu.setAttribute("aria-expanded", "true");
      } else {
        closeCategoryDropdown();
      }
    });
  }

  if (elHeaderCategoryList) {
    elHeaderCategoryList.addEventListener("click", (e) => {
      const btn = e.target.closest(".category-dropdown-item[data-category]");
      if (!btn) return;
      selectCategory(btn.dataset.category);
    });
  }

  if (elBtnShowAllCategories) {
    elBtnShowAllCategories.addEventListener("click", () => {
      selectCategory("all");
    });
  }

  if (elBtnHeaderViewErrors) {
    elBtnHeaderViewErrors.addEventListener("click", () => {
      closeCategoryDropdown();
      selectedCategory = "all";
      renderCategoryDropdown();
      switchView("saved");
      switchSavedSubTab("error");
      applyFilter();
    });
  }

  if (elBtnHeaderViewAudio) {
    elBtnHeaderViewAudio.addEventListener("click", () => {
      closeCategoryDropdown();
      selectedCategory = "all";
      renderCategoryDropdown();
      switchView("saved");
      switchSavedSubTab("audio");
      applyFilter();
    });
  }

  if (elBtnHeaderViewEpub) {
    elBtnHeaderViewEpub.addEventListener("click", () => {
      closeCategoryDropdown();
      selectedCategory = "all";
      renderCategoryDropdown();
      switchView("saved");
      switchSavedSubTab("epub");
      applyFilter();
    });
  }

  document.addEventListener("click", (e) => {
    if (elHeaderCategoryMenu && !elHeaderCategoryMenu.contains(e.target)) {
      closeCategoryDropdown();
    }
  });

  headerNavButtons.forEach((btn) => {
    if (btn.id === "btnCategoryMenu") return;
    btn.addEventListener("click", () => {
      closeCategoryDropdown();
      switchView(btn.dataset.view || "download");
    });
  });

  function showToast(msg) {
    elToast.textContent = msg;
    elToast.hidden = false;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => {
      elToast.hidden = true;
    }, 2600);
  }

  function isBookDone(b) {
    return Boolean(b) && b.status === "downloaded";
  }

  function isBookError(b) {
    return Boolean(b) && !isBookDone(b) && (b.status === "error" || b.status === "no_link" || Boolean(b.error));
  }

  function isBookPending(b) {
    return Boolean(b) && !isBookDone(b) && !isBookError(b);
  }

  function getBookAudioFilesCount(b) {
    if (!b) return 0;
    if (Array.isArray(b.audio_paths) && b.audio_paths.length > 0) return b.audio_paths.length;
    if (b.audio_path) return 1;
    const lp = String(b.local_path || "").toLowerCase();
    if (/\.(mp3|m4a|ogg|wav|aac)$/.test(lp)) return 1;
    return 0;
  }

  function hasBookAudio(b) {
    if (!b) return false;
    return (
      getBookAudioFilesCount(b) > 0 ||
      Boolean(b.audio_url) ||
      (Array.isArray(b.audio_urls) && b.audio_urls.length > 0)
    );
  }

  function hasBookPdf(b) {
    if (!b) return false;
    const lp = String(b.local_path || "").toLowerCase();
    return Boolean(
      lp.endsWith(".pdf") ||
      b.direct_pdf_url ||
      b.drive_id ||
      b.drive_url ||
      b.hex_id ||
      b.file_size_bytes
    );
  }

  function hasBookAudioAndPdf(b) {
    return hasBookAudio(b) && hasBookPdf(b);
  }

  function hasBookEpub(b) {
    if (!b) return false;
    const ep = String(b.epub_path || "").toLowerCase();
    return Boolean(
      ep.endsWith(".epub") ||
      b.epub_download_url ||
      b.epub_drive_url ||
      b.epub_drive_id ||
      b.epub_hex_id
    );
  }

  function isIntroNoFileBook(b) {
    if (!b) return false;
    return isBookError(b) && !hasBookPdf(b) && !hasBookAudio(b) && !hasBookEpub(b);
  }

  const ERROR_CATEGORY_DEFS = [
    { key: "all", label: "Tất cả lỗi" },
    { key: "intro_no_file", label: "Chỉ giới thiệu (Không có PDF & Audio)" },
    { key: "no_link_page", label: "Không có link trên trang" },
    { key: "no_link_google", label: "Không thấy trên Trang & Google" },
    { key: "timeout_network", label: "Lỗi mạng / Timeout" },
    { key: "blocked_html", label: "Bị chặn tải / HTML / Drive" },
    { key: "invalid_file", label: "File hỏng / Sai định dạng" },
    { key: "other", label: "Lỗi khác" },
  ];

  function classifyBookError(book) {
    if (isIntroNoFileBook(book)) {
      return { key: "intro_no_file", label: "Chỉ giới thiệu (Không có PDF & Audio)" };
    }
    const err = String(book?.error || "").toLowerCase();
    const st = String(book?.status || "").toLowerCase();
    if (err.includes("google/web") || err.includes("google")) {
      return { key: "no_link_google", label: "Không thấy trên Trang & Google" };
    }
    if (st === "no_link" || err.includes("không tìm thấy link tải")) {
      return { key: "no_link_page", label: "Không có link trên trang" };
    }
    if (
      err.includes("timed out") ||
      err.includes("timeout") ||
      err.includes("connection") ||
      err.includes("ssl") ||
      err.includes("reset") ||
      err.includes("429") ||
      err.includes("502") ||
      err.includes("503") ||
      err.includes("504")
    ) {
      return { key: "timeout_network", label: "Lỗi mạng / Timeout" };
    }
    if (
      err.includes("html") ||
      err.includes("bị chặn") ||
      err.includes("403") ||
      err.includes("401") ||
      err.includes("404") ||
      err.includes("quyền") ||
      err.includes("quota") ||
      err.includes("virus")
    ) {
      return { key: "blocked_html", label: "Bị chặn tải / HTML / Drive" };
    }
    if (
      err.includes("định dạng") ||
      err.includes("octet-stream") ||
      err.includes("không hợp lệ") ||
      err.includes("hỏng") ||
      err.includes("corrupt") ||
      err.includes("empty") ||
      err.includes("0 byte")
    ) {
      return { key: "invalid_file", label: "File hỏng / Sai định dạng" };
    }
    return { key: "other", label: "Lỗi khác" };
  }

  function getFilteredErrorBooks() {
    const errBooks = getCategoryBooks().filter(isBookError);
    if (activeErrorCategory === "all") return errBooks;
    return errBooks.filter((b) => getBookCategory(b) === activeErrorCategory);
  }

  function renderErrorLinks() {
    if (!elErrorLinksList) return;
    const errBooks = getCategoryBooks().filter(isBookError);
    if (elErrorLinksCount) {
      elErrorLinksCount.textContent = errBooks.length.toLocaleString("vi-VN");
    }
    if (elStatError) {
      elStatError.textContent = errBooks.length.toLocaleString("vi-VN");
    }
    if (errBooks.length === 0) {
      activeErrorCategory = "all";
      if (elErrorCategoryTabs) elErrorCategoryTabs.innerHTML = "";
      elErrorLinksList.innerHTML = `<div class="saved-link-empty">Không có link nào bị lỗi. Tất cả sách đều hợp lệ.</div>`;
      return;
    }

    const catCounts = new Map();
    if (selectedCategory === "all") {
      if (Array.isArray(savedLinks)) {
        for (const sl of savedLinks) {
          const slCat = extractFolderName(sl.drive_dest);
          if (slCat && !catCounts.has(slCat)) {
            catCounts.set(slCat, 0);
          }
        }
      }
      for (const b of allBooks) {
        const bookCat = getBookCategory(b);
        if (bookCat && !catCounts.has(bookCat)) {
          catCounts.set(bookCat, 0);
        }
      }
    }
    for (const b of errBooks) {
      const bookCat = getBookCategory(b);
      catCounts.set(bookCat, (catCounts.get(bookCat) || 0) + 1);
    }
    if (activeErrorCategory !== "all" && !catCounts.has(activeErrorCategory)) {
      activeErrorCategory = "all";
    }

    const sortedBookCats = Array.from(catCounts.entries()).sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return a[0].localeCompare(b[0], "vi");
    });

    if (elErrorCategoryTabs) {
      const tabItems = [{ key: "all", label: "Tất cả danh mục", count: errBooks.length }].concat(
        sortedBookCats.map(([name, count]) => ({ key: name, label: name, count }))
      );
      elErrorCategoryTabs.innerHTML = tabItems
        .map((tab) => {
          const activeClass = activeErrorCategory === tab.key ? " active" : "";
          return `<button type="button" class="error-cat-btn${activeClass}" data-error-cat="${escapeHtml(tab.key)}">
            <span>${escapeHtml(tab.label)}</span>
            <span class="error-cat-count">${tab.count.toLocaleString("vi-VN")}</span>
          </button>`;
        })
        .join("");
    }

    const buildErrorFolderOptionsHtml = (selectedPath) => {
      const target = String(selectedPath || "").trim();
      const targetLower = target.toLowerCase();
      const opts = [];
      let matched = false;
      if (elFolderSelect && elFolderSelect.options) {
        Array.from(elFolderSelect.options).forEach((opt) => {
          const val = String(opt.value || "").trim();
          if (!val) return;
          const isSel = target && val.toLowerCase() === targetLower;
          if (isSel) matched = true;
          opts.push(`<option value="${escapeHtml(val)}" ${isSel ? "selected" : ""}>${escapeHtml(opt.textContent || val)}</option>`);
        });
      }
      if (target && !matched) {
        opts.unshift(`<option value="${escapeHtml(target)}" selected>${escapeHtml(target)}</option>`);
      }
      if (!opts.length) {
        const fallback = (elInputDriveDest && elInputDriveDest.value.trim()) || DEFAULT_DRIVE_DIR;
        opts.push(`<option value="${escapeHtml(fallback)}" selected>${escapeHtml(fallback)}</option>`);
      }
      return opts.join("");
    };

    const allChecked = elChkSelectAllErrors ? elChkSelectAllErrors.checked : true;
    const renderErrorBookItem = (b) => {
      const bookCat = getBookCategory(b);
      const errType = classifyBookError(b);
      const title = escapeHtml(b.raw_title || b.title || "(Không rõ tên)");
      const reason = escapeHtml(
        b.error || (b.status === "no_link" ? "Không tìm thấy link tải trên trang" : "Lỗi tải xuống")
      );
      const detailLink = b.detail_url
        ? `<a href="${escapeHtml(b.detail_url)}" target="_blank" rel="noopener">Trang sách: ${escapeHtml(b.detail_url)}</a>`
        : "";
      const dlLink = b.download_url
        ? `<a href="${escapeHtml(b.download_url)}" target="_blank" rel="noopener">Link tải web: ${escapeHtml(b.download_url)}</a>`
        : "";
      const driveLink = b.drive_url
        ? `<a href="${escapeHtml(b.drive_url)}" target="_blank" rel="noopener">Google Drive: ${escapeHtml(b.drive_url)}</a>`
        : "";
      const copyTarget = b.drive_url || b.download_url || b.detail_url || "";
      const cleanTitleForSearch = String(b.title || b.raw_title || "").replace(/\s*\([^)]*\)\s*$/, "").trim();
      const rawAuthor = String(b.author || "").trim();
      const cleanAuthorForSearch = /^(nhiều tác giả|khuyết danh|sưu tầm|không rõ|unknown)$/i.test(rawAuthor) ? "" : rawAuthor;
      const searchTerms = [cleanTitleForSearch ? `"${cleanTitleForSearch}"` : "", cleanAuthorForSearch, "(filetype:pdf OR site:drive.google.com)"].filter(Boolean).join(" ");
      const googleSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(searchTerms)}`;
      const defaultDest = (b.drive_dest || (elInputDriveDest && elInputDriveDest.value.trim()) || DEFAULT_DRIVE_DIR);
      const folderOptsHtml = buildErrorFolderOptionsHtml(defaultDest);
      return `
        <div class="error-link-item">
          <div class="error-link-info">
            <div class="error-link-title">
              <input type="checkbox" class="err-item-chk" data-err-check-id="${escapeHtml(b.id)}" ${allChecked ? "checked" : ""} aria-label="Chọn ${title}" />
              <span>${title}</span>
              <span class="tag tag-id">#${escapeHtml(b.id)}</span> ${statusLabel(b.status)} ${isIntroNoFileBook(b) ? `<span class="tag tag-intro">📄 Chỉ giới thiệu</span>` : ""} <span class="tag tag-err-cat">${escapeHtml(bookCat)}</span>
            </div>
            <div class="error-link-reason">Lý do (${escapeHtml(errType.label)}): ${reason}</div>
            <div class="error-link-urls">${detailLink}${dlLink}${driveLink}</div>
            <div class="error-link-folder-row">
              <span class="err-folder-label">📁 Lưu vào:</span>
              <select class="err-folder-select" data-err-folder-id="${escapeHtml(b.id)}" title="Chọn thư mục lưu cho sách này">${folderOptsHtml}</select>
              <button type="button" class="btn btn-outline btn-xs" data-err-browse-id="${escapeHtml(b.id)}" title="Chọn thư mục lưu trên máy / Drive">Chọn...</button>
            </div>
          </div>
          <div class="saved-link-actions error-link-actions">
            <button type="button" class="btn btn-primary btn-xs" data-rescan-book-id="${escapeHtml(b.id)}">🔄 Quét &amp; tải lại</button>
            <a class="btn btn-outline btn-xs" href="${escapeHtml(googleSearchUrl)}" target="_blank" rel="noopener">🔎 Tìm Google</a>
            <button type="button" class="btn btn-secondary btn-xs" data-paste-book-id="${escapeHtml(b.id)}" data-paste-book-title="${title}">📥 Dán link tải</button>
            ${copyTarget ? `<button type="button" class="btn btn-outline btn-xs" data-copy-err-link="${escapeHtml(copyTarget)}">Copy link</button>` : ""}
            <button type="button" class="btn btn-outline btn-xs" data-copy-err-title="${title}">📋 Copy tên sách</button>
          </div>
        </div>
      `;
    };

    const visibleErrBooks =
      activeErrorCategory === "all"
        ? errBooks
        : errBooks.filter((b) => getBookCategory(b) === activeErrorCategory);

    if (visibleErrBooks.length === 0) {
      elErrorLinksList.innerHTML = `<div class="saved-link-empty">Danh mục "${escapeHtml(activeErrorCategory)}" không có link lỗi nào.</div>`;
      return;
    }

    const grouped = new Map();
    for (const b of visibleErrBooks) {
      const cat = getBookCategory(b);
      if (!grouped.has(cat)) grouped.set(cat, []);
      grouped.get(cat).push(b);
    }

    const orderedGroups = [];
    for (const [catName] of sortedBookCats) {
      if (grouped.has(catName)) {
        orderedGroups.push([catName, grouped.get(catName)]);
      }
    }
    for (const [catName, items] of grouped.entries()) {
      if (!sortedBookCats.some(([n]) => n === catName)) {
        orderedGroups.push([catName, items]);
      }
    }

    elErrorLinksList.innerHTML = orderedGroups
      .map(([catName, items]) => {
        const header = `
          <div class="error-cat-group-header">
            <span class="error-cat-group-title">📁 ${escapeHtml(catName)}</span>
            <span class="error-cat-group-badge">${items.length.toLocaleString("vi-VN")} link lỗi</span>
          </div>
        `;
        return header + items.map(renderErrorBookItem).join("");
      })
      .join("");
  }

  function updateStats() {
    const scopeBooks = getCategoryBooks();
    document.getElementById("statTotal").textContent = scopeBooks.length.toLocaleString("vi-VN");
    document.getElementById("statDrive").textContent = scopeBooks
      .filter((b) => b.drive_url)
      .length.toLocaleString("vi-VN");
    const doneCount = scopeBooks.filter(isBookDone).length;
    const errorCount = scopeBooks.filter(isBookError).length;
    const pendingCount = scopeBooks.filter(isBookPending).length;
    const scopeAudioFiles = scopeBooks.reduce((sum, b) => sum + getBookAudioFilesCount(b), 0);
    const scopeAudioBooks = scopeBooks.filter(hasBookAudio).length;
    const scopeAudioPdfBooks = scopeBooks.filter(hasBookAudioAndPdf).length;
    const scopeEpubBooks = scopeBooks.filter(hasBookEpub).length;
    const scopeIntroNoFileBooks = scopeBooks.filter(isIntroNoFileBook).length;
    document.getElementById("statDownloaded").textContent = doneCount.toLocaleString("vi-VN");
    if (elStatAudio) elStatAudio.textContent = scopeAudioFiles.toLocaleString("vi-VN");
    if (elStatEpub) elStatEpub.textContent = scopeEpubBooks.toLocaleString("vi-VN");
    document.getElementById("statFiltered").textContent = filtered.length.toLocaleString("vi-VN");

    const totalDone = indexedBooks.filter(isBookDone).length;
    const totalError = indexedBooks.filter(isBookError).length;
    const totalPending = indexedBooks.filter(isBookPending).length;
    const totalAudioFiles = indexedBooks.reduce((sum, b) => sum + getBookAudioFilesCount(b), 0);
    const totalEpubBooks = indexedBooks.filter(hasBookEpub).length;
    if (elSidebarDoneCount) elSidebarDoneCount.textContent = totalDone.toLocaleString("vi-VN");
    if (elSidebarPendingCount) elSidebarPendingCount.textContent = totalPending.toLocaleString("vi-VN");
    if (elSidebarErrorCount) elSidebarErrorCount.textContent = totalError.toLocaleString("vi-VN");
    if (elHeaderAudioCount) elHeaderAudioCount.textContent = totalAudioFiles.toLocaleString("vi-VN");
    if (elHeaderEpubCount) elHeaderEpubCount.textContent = totalEpubBooks.toLocaleString("vi-VN");
    if (elHeaderPendingBadge) elHeaderPendingBadge.textContent = totalPending.toLocaleString("vi-VN");
    if (elBtnHeaderResumePending) {
      elBtnHeaderResumePending.classList.toggle("has-pending", totalPending > 0);
    }
    if (elSubtabAllCount) elSubtabAllCount.textContent = scopeBooks.length.toLocaleString("vi-VN");
    if (elSubtabDoneCount) elSubtabDoneCount.textContent = doneCount.toLocaleString("vi-VN");
    if (elSubtabPendingCount) elSubtabPendingCount.textContent = pendingCount.toLocaleString("vi-VN");
    if (elSubtabErrorCount) elSubtabErrorCount.textContent = errorCount.toLocaleString("vi-VN");
    if (elSubtabAudioCount) elSubtabAudioCount.textContent = scopeAudioBooks.toLocaleString("vi-VN");
    if (elSubtabAudioPdfCount) elSubtabAudioPdfCount.textContent = scopeAudioPdfBooks.toLocaleString("vi-VN");
    if (elSubtabEpubCount) elSubtabEpubCount.textContent = scopeEpubBooks.toLocaleString("vi-VN");
    if (elSubtabIntroNoFileCount) elSubtabIntroNoFileCount.textContent = scopeIntroNoFileBooks.toLocaleString("vi-VN");
    renderCategoryDropdown();
    renderErrorLinks();
  }

  function applyFilter(preservePage = false) {
    const q = normalizeVi(elSearch.value.trim());
    const st = elStatus.value;
    const scopeBooks = getCategoryBooks();

    filtered = scopeBooks.filter((b) => {
      if (st === "downloaded") {
        if (!isBookDone(b)) return false;
      } else if (st === "error") {
        if (!isBookError(b)) return false;
      } else if (st === "pending") {
        if (!isBookPending(b)) return false;
      } else if (st === "audio") {
        if (!hasBookAudio(b)) return false;
      } else if (st === "audio_pdf") {
        if (!hasBookAudioAndPdf(b)) return false;
      } else if (st === "epub") {
        if (!hasBookEpub(b)) return false;
      } else if (st === "intro_no_file") {
        if (!isIntroNoFileBook(b)) return false;
      } else if (st !== "all" && b.status !== st) {
        return false;
      }
      if (q && !b._search.includes(q)) return false;
      return true;
    });

    if (!preservePage) {
      currentPage = 1;
    }
    updateStats();
    render();
  }

  function statusLabel(status) {
    if (status === "downloaded") return `<span class="tag tag-downloaded">Đã tải Drive</span>`;
    if (status === "no_link") return `<span class="tag tag-error">Không có link</span>`;
    if (status === "error") return `<span class="tag tag-error">Lỗi tải</span>`;
    return `<span class="tag tag-pending">Chờ tải</span>`;
  }

  function render() {
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    if (currentPage > totalPages) currentPage = totalPages;

    const start = (currentPage - 1) * pageSize;
    const slice = filtered.slice(start, start + pageSize);

    if (slice.length === 0) {
      elGrid.innerHTML = `<div class="empty-state">Không tìm thấy cuốn sách nào phù hợp.</div>`;
    } else {
      elGrid.innerHTML = slice
        .map((b) => {
          const driveBtn = b.drive_url
            ? `<a class="btn btn-drive" href="${escapeHtml(b.drive_url)}" target="_blank" rel="noopener" title="Xem link Google Drive gốc từ trang chủ">Xem link Drive gốc</a>`
            : b.download_url
              ? `<a class="btn btn-drive" href="${escapeHtml(b.download_url)}" target="_blank" rel="noopener" title="Mở link tải trực tiếp đã tìm được">Xem link tải gốc</a>`
              : `<button class="btn btn-secondary" disabled>Chưa có Drive</button>`;
          const thumb = b.thumb_url
            ? `<img class="book-thumb" loading="lazy" src="${b.thumb_url}" alt="${escapeHtml(b.title)}" />`
            : `<div class="book-thumb"></div>`;

          const localPath = b.local_path || (b.file_name ? `${elInputDriveDest.value.trim() || DEFAULT_DRIVE_DIR}\\${b.file_name}` : "");
          const savedDriveBtn = b.saved_drive_url
            ? `<a class="btn btn-green" href="${escapeHtml(b.saved_drive_url)}" target="_blank" rel="noopener" title="Mở file sách đã lưu trên Google Drive của bạn">Xem link Drive nơi đã lưu</a>`
            : isHttp && localPath
              ? `<button type="button" class="btn btn-green btn-open-local" data-saved-drive="1" data-open-path="${escapeHtml(localPath)}" title="Mở link Google Drive đã lưu (hoặc file trên máy)">Xem link Drive nơi đã lưu</button>`
              : `<button type="button" class="btn btn-secondary" disabled title="Chưa có file lưu hoặc hãy chạy start_web.bat">Xem link Drive nơi đã lưu</button>`;
          const detailBtn = b.detail_url
            ? `<a class="btn btn-secondary" href="${b.detail_url}" target="_blank" rel="noopener">Trang Chi Tiết</a>`
            : "";

          const audioCount = getBookAudioFilesCount(b);
          const audioTag = hasBookAudioAndPdf(b)
            ? `<span class="tag tag-audio-pdf">🎧+📄 Audio &amp; PDF${audioCount > 0 ? ` (${audioCount} audio)` : ""}</span>`
            : hasBookAudio(b)
              ? `<span class="tag tag-audio">🎧 ${audioCount > 0 ? `${audioCount} file audio` : "Có audio"}</span>`
              : isIntroNoFileBook(b)
                ? `<span class="tag tag-intro">📄 Chỉ giới thiệu</span>`
                : "";

          return `
            <article class="book-card">
              <div class="book-top">
                ${thumb}
                <div class="book-meta">
                  <div class="book-title" title="${escapeHtml(b.title)}">${escapeHtml(b.title)}</div>
                  <div class="book-author">${escapeHtml(b.author || "Chưa rõ tác giả")}</div>
                  <div class="book-tags">
                    <span class="tag tag-id">#${escapeHtml(b.id)}</span>
                    ${statusLabel(b.status)}
                    ${audioTag}
                  </div>
                </div>
              </div>
              ${localPath ? `<div class="book-local-path" title="${escapeHtml(localPath)}">Lưu: ${escapeHtml(localPath)}</div>` : ""}
              <div class="book-actions">
                ${driveBtn}
                ${savedDriveBtn}
                ${detailBtn}
              </div>
            </article>
          `;
        })
        .join("");
    }

    renderPagination(totalPages);
  }

  function renderPagination(totalPages) {
    if (totalPages <= 1) {
      elPagination.innerHTML = "";
      return;
    }
    const buttons = [];
    buttons.push(`<button class="page-btn" ${currentPage === 1 ? "disabled" : ""} data-p="${currentPage - 1}">« Trước</button>`);

    const windowSize = 2;
    const pages = new Set([1, totalPages]);
    for (let p = Math.max(1, currentPage - windowSize); p <= Math.min(totalPages, currentPage + windowSize); p++) {
      pages.add(p);
    }

    const sorted = Array.from(pages).sort((a, b) => a - b);
    let prev = 0;
    for (const p of sorted) {
      if (prev && p - prev > 1) {
        buttons.push(`<span class="page-btn" disabled>...</span>`);
      }
      buttons.push(`<button class="page-btn ${p === currentPage ? "active" : ""}" data-p="${p}">${p}</button>`);
      prev = p;
    }

    buttons.push(`<button class="page-btn" ${currentPage === totalPages ? "disabled" : ""} data-p="${currentPage + 1}">Sau »</button>`);
    elPagination.innerHTML = buttons.join("");
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  elPagination.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-p]");
    if (!btn || btn.disabled) return;
    currentPage = Number(btn.dataset.p);
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  elSearch.addEventListener("input", applyFilter);
  elStatus.addEventListener("change", applyFilter);
  elPageSize.addEventListener("change", () => {
    pageSize = Number(elPageSize.value);
    currentPage = 1;
    render();
  });

  document.getElementById("btnCopyLinks").addEventListener("click", async () => {
    const links = filtered.map((b) => b.drive_url || b.download_url).filter(Boolean).join("\n");
    if (!links) return showToast("Không có link để sao chép");
    await navigator.clipboard.writeText(links);
    showToast(`Đã copy ${links.split("\n").length} link tải!`);
  });

  const DEFAULT_DRIVE_DIR = "L:\\My Drive\\4. Kho Sách\\Tôn Giáo - Tâm Linh";

  function getDriveLocalPath(b) {
    if (b.local_path) return b.local_path;
    const baseDir = (elInputDriveDest && elInputDriveDest.value.trim()) || DEFAULT_DRIVE_DIR;
    if (b.file_name) return `${baseDir}\\${b.file_name}`;
    return baseDir;
  }

  let isRefreshingBooks = false;
  let lastBooksRefreshAt = 0;

  function applyStatusCounts(st) {
    if (!st || typeof st.total_books !== "number") return;
    const total = Number(st.total_books || 0);
    const done = Number(st.downloaded_books || 0);
    const pending = Number(st.pending_books || 0);
    const err = Number(st.error_books || 0);
    const audioFiles = Number(st.audio_files || 0);
    const audioBooks = Number(st.audio_books || 0);
    const epubBooks = Number(st.epub_books || 0);

    if (elSidebarDoneCount) elSidebarDoneCount.textContent = done.toLocaleString("vi-VN");
    if (elSidebarPendingCount) elSidebarPendingCount.textContent = pending.toLocaleString("vi-VN");
    if (elSidebarErrorCount) elSidebarErrorCount.textContent = err.toLocaleString("vi-VN");
    if (elHeaderAudioCount) elHeaderAudioCount.textContent = audioFiles.toLocaleString("vi-VN");
    if (elHeaderEpubCount) elHeaderEpubCount.textContent = epubBooks.toLocaleString("vi-VN");
    if (elHeaderPendingBadge) elHeaderPendingBadge.textContent = pending.toLocaleString("vi-VN");
    if (elBtnHeaderResumePending) {
      elBtnHeaderResumePending.classList.toggle("has-pending", pending > 0);
    }

    if (selectedCategory === "all") {
      const elStatTotal = document.getElementById("statTotal");
      const elStatDone = document.getElementById("statDownloaded");
      if (elStatTotal) elStatTotal.textContent = total.toLocaleString("vi-VN");
      if (elStatDone) elStatDone.textContent = done.toLocaleString("vi-VN");
      if (elStatError) elStatError.textContent = err.toLocaleString("vi-VN");
      if (elStatAudio) elStatAudio.textContent = audioFiles.toLocaleString("vi-VN");
      if (elStatEpub) elStatEpub.textContent = epubBooks.toLocaleString("vi-VN");
      if (elErrorLinksCount) elErrorLinksCount.textContent = err.toLocaleString("vi-VN");
      if (elSubtabAllCount) elSubtabAllCount.textContent = total.toLocaleString("vi-VN");
      if (elSubtabDoneCount) elSubtabDoneCount.textContent = done.toLocaleString("vi-VN");
      if (elSubtabPendingCount) elSubtabPendingCount.textContent = pending.toLocaleString("vi-VN");
      if (elSubtabErrorCount) elSubtabErrorCount.textContent = err.toLocaleString("vi-VN");
      if (elSubtabAudioCount) elSubtabAudioCount.textContent = audioBooks.toLocaleString("vi-VN");
      if (elSubtabAudioPdfCount && typeof st.audio_pdf_books === "number") {
        elSubtabAudioPdfCount.textContent = Number(st.audio_pdf_books).toLocaleString("vi-VN");
      }
      if (elSubtabEpubCount && typeof st.epub_books === "number") {
        elSubtabEpubCount.textContent = epubBooks.toLocaleString("vi-VN");
      }
      if (elSubtabIntroNoFileCount && typeof st.intro_no_file_books === "number") {
        elSubtabIntroNoFileCount.textContent = Number(st.intro_no_file_books).toLocaleString("vi-VN");
      }
    }
  }

  function reloadBooksFromList(list, { preservePage = false } = {}) {
    indexedBooks = (Array.isArray(list) ? list : []).map((b) => ({
      ...b,
      _search: normalizeVi(`${b.title} ${b.author} ${b.id} ${b.file_name || ""}`),
    }));
    applyFilter(preservePage);
  }

  async function refreshBooksFromServer() {
    if (!hasBackendApi || isRefreshingBooks) return;
    isRefreshingBooks = true;
    try {
      const resp = await fetch(`/api/books?t=${Date.now()}`, { cache: "no-store" });
      if (resp.ok) {
        const list = await resp.json();
        reloadBooksFromList(list, { preservePage: true });
      }
    } catch (_) {
    } finally {
      isRefreshingBooks = false;
    }
  }

  async function openFolderPath(path) {
    if (!hasBackendApi) {
      showToast("Chế độ Web Tĩnh không mở được ổ đĩa máy. Hãy chạy start_web.bat trên máy.");
      return;
    }
    try {
      const resp = await fetch("/api/open-folder", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        showToast(data.error || "Không mở được thư mục");
      } else {
        showToast(`Đã mở: ${data.opened}`);
      }
    } catch (err) {
      showToast("Lỗi kết nối server nội bộ.");
    }
  }

  function enableStaticWebMode(reasonMsg) {
    hasBackendApi = false;
    clearTimeout(pollTimer);
    if (elTaskBadge) elTaskBadge.className = "status-dot idle";
    if (elTaskText) {
      elTaskText.textContent =
        reasonMsg ||
        "Đang chạy ở chế độ Web Tĩnh (GitHub Pages): xem danh mục, tìm sách, mở link Drive, tìm Google và xuất Excel/CSV hoạt động đầy đủ. Chạy start_web.bat trên máy để quét & tải file mới.";
    }
    try {
      const local = JSON.parse(localStorage.getItem("dilib_saved_links") || "[]");
      if (Array.isArray(local) && local.length) {
        savedLinks = local;
        renderSavedLinks();
      }
    } catch (_) {}
    if (currentView === "download") {
      switchView("saved");
    }
  }

  async function pollStatus() {
    if (!hasBackendApi) return;
    clearTimeout(pollTimer);
    try {
      const resp = await fetch(`/api/status?t=${Date.now()}`, { cache: "no-store" });
      const ctype = resp.headers.get("content-type") || "";
      if (!resp.ok || !ctype.includes("application/json")) {
        enableStaticWebMode();
        return;
      }
      const st = await resp.json();
      elTaskBadge.className = `status-dot ${st.phase || "idle"}`;
      elTaskText.textContent = st.message || "Sẵn sàng.";
      elBtnStartCrawl.disabled = Boolean(st.running);
      if (elBtnDownloadPending) elBtnDownloadPending.disabled = Boolean(st.running);
      if (elBtnResumeFromList) elBtnResumeFromList.disabled = Boolean(st.running);
      if (elBtnHeaderResumePending) elBtnHeaderResumePending.disabled = Boolean(st.running);
      if (elBtnStopTask) {
        elBtnStopTask.hidden = !st.running;
        elBtnStopTask.textContent = st.phase === "crawling" ? "Dừng quét" : "Dừng tải";
        if (!st.running) elBtnStopTask.disabled = false;
      }
      if (elBtnResumeCrawl) {
        const cr = st.crawl_resume;
        elBtnResumeCrawl.hidden = Boolean(st.running);
        elBtnResumeCrawl.disabled = Boolean(st.running);
        if (cr && cr.can_resume && cr.next_page > 0) {
          elBtnResumeCrawl.textContent = `Tiếp tục quét (trang ${cr.next_page}/${cr.max_page || "?"})`;
        } else {
          elBtnResumeCrawl.textContent = "Tiếp tục quét";
        }
      }
      if (st.drive_dest && document.activeElement !== elInputDriveDest && !elInputDriveDest.dataset.edited) {
        elInputDriveDest.value = st.drive_dest;
      }
      applyStatusCounts(st);
      if (st.running) {
        const now = Date.now();
        if (now - lastBooksRefreshAt >= 4000) {
          lastBooksRefreshAt = now;
          refreshBooksFromServer();
        }
        clearTimeout(pollTimer);
        pollTimer = setTimeout(pollStatus, 1000);
      } else {
        clearTimeout(pollTimer);
        await refreshBooksFromServer();
      }
    } catch (_) {
      elTaskBadge.className = "status-dot error";
      elTaskText.textContent = "Mất kết nối server nội bộ (chạy start_web.bat để bật lại).";
    }
  }

  elInputDriveDest.addEventListener("input", () => {
    elInputDriveDest.dataset.edited = "1";
  });

  function populateFolderSelect(folders, currentPath) {
    if (!elFolderSelect) return;
    const opts = [`<option value="">-- Chọn thư mục có sẵn --</option>`];
    (folders || []).forEach((f) => {
      const selected = currentPath && f.path.toLowerCase() === currentPath.toLowerCase() ? "selected" : "";
      opts.push(`<option value="${escapeHtml(f.path)}" ${selected}>${escapeHtml(f.name)}</option>`);
    });
    elFolderSelect.innerHTML = opts.join("");
  }

  async function loadFolders() {
    if (!hasBackendApi || !elFolderSelect) return;
    try {
      const resp = await fetch("/api/folders", { cache: "no-store" });
      if (!resp.ok) return;
      const data = await resp.json();
      if (data.ok) {
        populateFolderSelect(data.folders, elInputDriveDest.value.trim());
      }
    } catch (_) {}
  }

  if (elFolderSelect) {
    elFolderSelect.addEventListener("change", () => {
      if (elFolderSelect.value) {
        elInputDriveDest.value = elFolderSelect.value;
        elInputDriveDest.dataset.edited = "1";
        showToast(`Đã chọn thư mục: ${elFolderSelect.value}`);
      }
    });
  }

  if (elBtnAutoCreateFolder) {
    elBtnAutoCreateFolder.addEventListener("click", async () => {
      if (!hasBackendApi) {
        showToast("Hãy chạy start_web.bat trên máy để tự tạo thư mục.");
        return;
      }
      const name = elInputNewFolderName ? elInputNewFolderName.value.trim() : "";
      const url = elInputUrl.value.trim();
      elBtnAutoCreateFolder.disabled = true;
      try {
        const resp = await fetch("/api/folders/create", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, url }),
        });
        const data = await resp.json();
        if (resp.ok && data.ok) {
          elInputDriveDest.value = data.path;
          elInputDriveDest.dataset.edited = "1";
          if (elInputNewFolderName) elInputNewFolderName.value = "";
          populateFolderSelect(data.folders, data.path);
          showToast(`Đã tạo & chọn thư mục: ${data.path}`);
        } else {
          showToast(data.error || "Không thể tạo thư mục.");
        }
      } catch (_) {
        showToast("Lỗi kết nối server nội bộ.");
      } finally {
        elBtnAutoCreateFolder.disabled = false;
      }
    });
  }

  if (elBtnBrowseFolder) {
    elBtnBrowseFolder.addEventListener("click", async () => {
      if (!isHttp) {
        showToast("Hãy chạy start_web.bat để mở hộp thoại chọn thư mục.");
        return;
      }
      elBtnBrowseFolder.disabled = true;
      try {
        const resp = await fetch("/api/folders/browse", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ initial_dir: elInputDriveDest.value.trim() }),
        });
        const data = await resp.json();
        if (resp.ok && data.ok && data.path) {
          elInputDriveDest.value = data.path;
          elInputDriveDest.dataset.edited = "1";
          populateFolderSelect(data.folders, data.path);
          showToast(`Đã chọn thư mục: ${data.path}`);
        } else if (data.error) {
          showToast(data.error);
        }
      } catch (_) {
        showToast("Lỗi kết nối server nội bộ.");
      } finally {
        elBtnBrowseFolder.disabled = false;
      }
    });
  }

  function getErrorItemDriveDest(bookId) {
    if (!elErrorLinksList || !bookId) return "";
    const sel = elErrorLinksList.querySelector(`select[data-err-folder-id="${CSS.escape(String(bookId))}"]`);
    return sel ? sel.value.trim() : "";
  }

  async function retrySingleBook(bookId, customUrl, triggerBtn, customDriveDest) {
    if (!isHttp) {
      showToast("Hãy chạy start_web.bat để tự tìm và tải sách.");
      return;
    }
    const origText = triggerBtn ? triggerBtn.textContent : "";
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = customUrl ? "Đang tải..." : "Đang quét & tải...";
    }
    try {
      const drive_dest =
        (customDriveDest && String(customDriveDest).trim()) ||
        (elInputDriveDest ? elInputDriveDest.value.trim() : "") ||
        DEFAULT_DRIVE_DIR;
      const auto_compress = Boolean(elChkAutoCompress ? elChkAutoCompress.checked : true);
      const resp = await fetch("/api/retry-book", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: bookId, custom_url: customUrl || "", drive_dest, auto_compress }),
      });
      const data = await resp.json();
      if (resp.ok && data.ok && data.book) {
        await refreshBooksFromServer();
        const audioCnt = getBookAudioFilesCount(data.book);
        const audioNote = audioCnt > 0 ? ` • 🎧 ${audioCnt} file audio` : "";
        if (data.book.saved_drive_url) {
          showToast(`Đã tải xong: ${data.book.title || "#" + bookId}${audioNote}`);
        } else {
          showToast(`Đã tải xong: ${data.book.title || "#" + bookId}${audioNote} (Đang chờ Google Drive đồng bộ link...)`);
          setTimeout(() => refreshBooksFromServer(), 6000);
          setTimeout(() => refreshBooksFromServer(), 15000);
        }
      } else {
        await refreshBooksFromServer();
        showToast(data.error || "Chưa tìm thấy file PDF hợp lệ. Hãy bấm 'Tìm Google' rồi 'Dán link tải'!");
      }
    } catch (_) {
      showToast("Lỗi kết nối server nội bộ.");
    } finally {
      if (triggerBtn && triggerBtn.isConnected) {
        triggerBtn.disabled = false;
        triggerBtn.textContent = origText;
      }
    }
  }

  if (elErrorCategoryTabs) {
    elErrorCategoryTabs.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-error-cat]");
      if (!btn) return;
      activeErrorCategory = btn.dataset.errorCat || "all";
      renderErrorLinks();
    });
  }

  if (elErrorLinksList) {
    elErrorLinksList.addEventListener("click", async (e) => {
      const copyBtn = e.target.closest("button[data-copy-err-link]");
      if (copyBtn) {
        await navigator.clipboard.writeText(copyBtn.dataset.copyErrLink || "");
        showToast("Đã copy link lỗi!");
        return;
      }
      const copyTitleBtn = e.target.closest("button[data-copy-err-title]");
      if (copyTitleBtn) {
        const bookTitle = copyTitleBtn.dataset.copyErrTitle || "";
        await navigator.clipboard.writeText(bookTitle);
        showToast(`Đã copy tên sách: ${bookTitle}`);
        return;
      }
      const browseBtn = e.target.closest("button[data-err-browse-id]");
      if (browseBtn) {
        const bookId = browseBtn.dataset.errBrowseId || "";
        const sel = elErrorLinksList.querySelector(`select[data-err-folder-id="${CSS.escape(bookId)}"]`);
        const initialDir = (sel && sel.value.trim()) || (elInputDriveDest ? elInputDriveDest.value.trim() : "");
        browseBtn.disabled = true;
        try {
          const resp = await fetch("/api/folders/browse", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ initial_dir: initialDir }),
          });
          const data = await resp.json();
          if (resp.ok && data.ok && data.path && sel) {
            const exists = Array.from(sel.options).some(
              (o) => o.value.trim().toLowerCase() === data.path.trim().toLowerCase()
            );
            if (!exists) {
              const opt = document.createElement("option");
              opt.value = data.path;
              opt.textContent = data.path;
              sel.insertBefore(opt, sel.firstChild);
            }
            sel.value = data.path;
            showToast(`Đã chọn thư mục lưu: ${data.path}`);
          } else if (data && data.cancelled) {
            showToast("Đã hủy chọn thư mục.");
          } else {
            showToast((data && data.error) || "Không thể mở hộp thoại chọn thư mục.");
          }
        } catch (_) {
          showToast("Lỗi kết nối server nội bộ.");
        } finally {
          browseBtn.disabled = false;
        }
        return;
      }
      const rescanBtn = e.target.closest("button[data-rescan-book-id]");
      if (rescanBtn) {
        const bid = rescanBtn.dataset.rescanBookId || "";
        await retrySingleBook(bid, "", rescanBtn, getErrorItemDriveDest(bid));
        return;
      }
      const retryBtn = e.target.closest("button[data-retry-book-id]");
      if (retryBtn) {
        const bid = retryBtn.dataset.retryBookId || "";
        await retrySingleBook(bid, "", retryBtn, getErrorItemDriveDest(bid));
        return;
      }
      const itemChk = e.target.closest("input.err-item-chk");
      if (itemChk && elChkSelectAllErrors) {
        const allChks = Array.from(elErrorLinksList.querySelectorAll("input.err-item-chk"));
        elChkSelectAllErrors.checked = allChks.length > 0 && allChks.every((c) => c.checked);
        return;
      }
      const pasteBtn = e.target.closest("button[data-paste-book-id]");
      if (pasteBtn) {
        const bid = pasteBtn.dataset.pasteBookId || "";
        const bookTitle = pasteBtn.dataset.pasteBookTitle || "sách này";
        const pasted = window.prompt(
          `Dán link Google Drive hoặc link file PDF tìm được trên Google cho:\n${bookTitle}`
        );
        if (pasted && pasted.trim()) {
          await retrySingleBook(bid, pasted.trim(), pasteBtn, getErrorItemDriveDest(bid));
        }
      }
    });
  }

  if (elChkSelectAllErrors && elErrorLinksList) {
    elChkSelectAllErrors.addEventListener("change", () => {
      const checked = elChkSelectAllErrors.checked;
      elErrorLinksList.querySelectorAll("input.err-item-chk").forEach((chk) => {
        chk.checked = checked;
      });
    });
  }

  if (elBtnRescanDownloadAllErrors) {
    elBtnRescanDownloadAllErrors.addEventListener("click", async () => {
      if (!isHttp) {
        showToast("Hãy chạy start_web.bat để quét & tải lại hàng loạt.");
        return;
      }
      let bookIds = [];
      if (elErrorLinksList) {
        bookIds = Array.from(elErrorLinksList.querySelectorAll("input.err-item-chk:checked"))
          .map((chk) => chk.dataset.errCheckId || "")
          .filter(Boolean);
      }
      if (!bookIds.length) {
        showToast("Vui lòng chọn ít nhất 1 link lỗi để quét & tải lại.");
        return;
      }
      const drive_dest = elInputDriveDest.value.trim() || DEFAULT_DRIVE_DIR;
      const workers = Math.max(1, Math.min(25, Number(elInputWorkers?.value || 25)));
      const auto_compress = Boolean(elChkAutoCompress ? elChkAutoCompress.checked : true);
      elBtnRescanDownloadAllErrors.disabled = true;
      try {
        const resp = await fetch("/api/rescan-download-errors", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            book_ids: bookIds,
            category: activeErrorCategory,
            drive_dest,
            workers,
            auto_compress,
          }),
        });
        const data = await resp.json();
        if (resp.ok && data.ok) {
          showToast(data.message || `Đang quét lại ${bookIds.length} link lỗi rồi tải lại!`);
          pollStatus();
        } else {
          showToast(data.error || "Không thể bắt đầu quét & tải lại link lỗi.");
        }
      } catch (_) {
        showToast("Lỗi kết nối server nội bộ.");
      } finally {
        elBtnRescanDownloadAllErrors.disabled = false;
      }
    });
  }

  if (elBtnRetryAllErrors) {
    elBtnRetryAllErrors.addEventListener("click", async () => {
      if (!isHttp) {
        showToast("Hãy chạy start_web.bat để tự tìm & tải hàng loạt.");
        return;
      }
      const drive_dest = elInputDriveDest.value.trim() || DEFAULT_DRIVE_DIR;
      const workers = Math.max(1, Math.min(25, Number(elInputWorkers?.value || 25)));
      const auto_compress = Boolean(elChkAutoCompress ? elChkAutoCompress.checked : true);
      const resp = await fetch("/api/retry-errors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ drive_dest, workers, auto_compress }),
      });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        showToast(data.message || "Đang tự tìm trên Google & tải lại sách lỗi!");
        pollStatus();
      } else {
        showToast(data.error || "Không thể bắt đầu tìm & tải lại sách lỗi.");
      }
    });
  }

  if (elBtnCopyErrorLinks) {
    elBtnCopyErrorLinks.addEventListener("click", async () => {
      const errBooks = getFilteredErrorBooks();
      if (!errBooks.length) return showToast("Không có link lỗi để copy.");
      const text = errBooks
        .map(
          (b) =>
            `[${getBookCategory(b)}] ${b.raw_title || b.title} | ${b.detail_url || ""} | ${b.drive_url || b.download_url || ""} | ${b.error || b.status}`
        )
        .join("\n");
      await navigator.clipboard.writeText(text);
      showToast(`Đã copy ${errBooks.length} dòng link lỗi!`);
    });
  }

  if (elBtnToggleErrorPanel && elErrorLinksList) {
    elBtnToggleErrorPanel.addEventListener("click", () => {
      const hidden = elErrorLinksList.style.display === "none";
      elErrorLinksList.style.display = hidden ? "" : "none";
      if (elErrorCategoryTabs) elErrorCategoryTabs.style.display = hidden ? "" : "none";
      elBtnToggleErrorPanel.textContent = hidden ? "Thu gọn" : "Mở rộng";
    });
  }

  elBtnOpenFolder.addEventListener("click", () => {
    openFolderPath(elInputDriveDest.value.trim() || DEFAULT_DRIVE_DIR);
  });

  elGrid.addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-open-path]");
    if (!btn) return;
    const targetPath = btn.dataset.openPath;
    if (btn.dataset.savedDrive === "1") {
      try {
        const resp = await fetch("/api/saved-drive-link", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: targetPath }),
        });
        const data = await resp.json();
        if (resp.ok && data.ok && data.drive_url) {
          window.open(data.drive_url, "_blank", "noopener");
          refreshBooksFromServer();
          return;
        }
        if (resp.ok && data.ok && data.opened) {
          showToast(`Chưa thấy đồng bộ Drive web, đã mở file: ${data.opened}`);
          return;
        }
      } catch (_) {}
    }
    openFolderPath(targetPath);
  });

  elCrawlForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!isHttp) {
      showToast("Hãy chạy start_web.bat để quét & tải trực tiếp từ web.");
      return;
    }
    const payload = {
      url: elInputUrl.value.trim(),
      drive_dest: elInputDriveDest.value.trim() || DEFAULT_DRIVE_DIR,
      start_page: Number(elInputStartPage.value) || 1,
      end_page: Number(elInputEndPage.value) || 0,
      auto_download: elChkAutoDownload.checked,
      auto_compress: elChkAutoCompress ? elChkAutoCompress.checked : true,
      skip_downloaded: elChkSkipDownloaded ? elChkSkipDownloaded.checked : true,
      compress_min_mb: 3.0,
      workers: Math.max(1, Math.min(25, Number(elInputWorkers?.value || 25))),
    };
    elBtnStartCrawl.disabled = true;
    try {
      const resp = await fetch("/api/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        showToast(data.error || "Không thể bắt đầu tác vụ");
        elBtnStartCrawl.disabled = false;
        return;
      }
      showToast("Đã bắt đầu quét link!");
      pollStatus();
      loadSavedLinks();
  loadFolders();
    } catch (err) {
      showToast("Lỗi kết nối server nội bộ.");
      elBtnStartCrawl.disabled = false;
    }
  });

  function renderSavedLinks() {
    if (elSubtabSavedLinksCount) {
      elSubtabSavedLinksCount.textContent = String(savedLinks ? savedLinks.length : 0);
    }
    if (!elSavedLinksList) return;
    if (!savedLinks || savedLinks.length === 0) {
      elSavedLinksList.innerHTML = `<div class="saved-link-empty">Chưa có link nào được lưu. Dán link phía trên và bấm "Lưu link vào web" hoặc "Quét &amp; Tải Nhanh Về Drive".</div>`;
      return;
    }
    elSavedLinksList.innerHTML = savedLinks
      .map((item) => {
        const metaParts = [];
        if (item.max_page) metaParts.push(`${item.max_page} trang`);
        if (item.total_books) metaParts.push(`${item.total_books} sách`);
        if (item.updated_at) metaParts.push(item.updated_at);
        const safeUrl = escapeHtml(item.url || "");
        const safeDest = escapeHtml(item.drive_dest || DEFAULT_DRIVE_DIR);
        const safeLabel = escapeHtml(item.label || item.url || "");
        return `
          <div class="saved-link-item" data-link-id="${escapeHtml(item.id || "")}" data-link-url="${safeUrl}">
            <div class="saved-link-info">
              <div class="saved-link-title">${safeLabel}</div>
              <div class="saved-link-url">${safeUrl}</div>
              <div class="saved-link-meta">Lưu tại: <code>${safeDest}</code>${metaParts.length ? " • " + escapeHtml(metaParts.join(" • ")) : ""}</div>
            </div>
            <div class="saved-link-actions">
              <button type="button" class="btn btn-primary btn-xs" data-action="use-link">Nạp &amp; Tải</button>
              <a class="btn btn-secondary btn-xs" href="${safeUrl}" target="_blank" rel="noopener">Mở web</a>
              <button type="button" class="btn btn-outline btn-xs" data-action="del-link">Xoá</button>
            </div>
          </div>
        `;
      })
      .join("");
  }

  async function loadSavedLinks() {
    if (!hasBackendApi) {
      try {
        const local = JSON.parse(localStorage.getItem("dilib_saved_links") || "[]");
        if (Array.isArray(local) && local.length) savedLinks = local;
      } catch (_) {}
      renderSavedLinks();
      return;
    }
    try {
      const resp = await fetch("/api/links");
      const ctype = resp.headers.get("content-type") || "";
      if (resp.ok && ctype.includes("application/json")) {
        savedLinks = await resp.json();
        renderSavedLinks();
      } else {
        renderSavedLinks();
      }
    } catch (_) {
      renderSavedLinks();
    }
  }

  if (elBtnSaveLinkOnly) {
    elBtnSaveLinkOnly.addEventListener("click", async () => {
      const url = elInputUrl.value.trim();
      const drive_dest = elInputDriveDest.value.trim() || DEFAULT_DRIVE_DIR;
      if (!url) {
        showToast("Vui lòng nhập link trước khi lưu.");
        return;
      }
      if (!hasBackendApi) {
        savedLinks = [{ id: String(Date.now()), url, drive_dest, label: url, updated_at: new Date().toLocaleString("vi-VN") }, ...savedLinks.filter((x) => x.url !== url)];
        localStorage.setItem("dilib_saved_links", JSON.stringify(savedLinks));
        renderSavedLinks();
        showToast("Đã lưu link vào trình duyệt!");
        return;
      }
      const resp = await fetch("/api/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, drive_dest }),
      });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        savedLinks = data.links || [];
        renderSavedLinks();
        showToast("Đã lưu link lên web!");
      } else {
        showToast(data.error || "Không thể lưu link.");
      }
    });
  }

  if (elBtnCompressNow) {
    elBtnCompressNow.addEventListener("click", async () => {
      if (!isHttp) {
        showToast("Hãy chạy start_web.bat để nén PDF.");
        return;
      }
      const drive_dest = elInputDriveDest.value.trim() || DEFAULT_DRIVE_DIR;
      const resp = await fetch("/api/compress", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ drive_dest, min_size_mb: 3.0 }),
      });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        showToast("Đang nén tối ưu các PDF nặng trong thư mục...");
        pollStatus();
      } else {
        showToast(data.error || "Không thể bắt đầu nén.");
      }
    });
  }

  if (elBtnStopTask) {
    elBtnStopTask.addEventListener("click", async () => {
      if (!isHttp) return;
      elBtnStopTask.disabled = true;
      try {
        const resp = await fetch("/api/stop", { method: "POST" });
        const data = await resp.json();
        showToast(data.message || data.error || "Đang dừng tác vụ...");
        pollStatus();
      } catch (_) {
        showToast("Lỗi khi gửi lệnh dừng.");
        elBtnStopTask.disabled = false;
      }
    });
  }

  if (elBtnResumeCrawl) {
    elBtnResumeCrawl.addEventListener("click", async () => {
      if (!isHttp) {
        showToast("Hãy chạy start_web.bat để tiếp tục quét.");
        return;
      }
      elBtnResumeCrawl.disabled = true;
      try {
        const resp = await fetch("/api/resume-crawl", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            drive_dest: elInputDriveDest.value.trim() || DEFAULT_DRIVE_DIR,
            auto_download: Boolean(elChkAutoDownload?.checked),
            auto_compress: Boolean(elChkAutoCompress ? elChkAutoCompress.checked : true),
            skip_downloaded: Boolean(elChkSkipDownloaded ? elChkSkipDownloaded.checked : true),
            workers: Math.max(1, Math.min(25, Number(elInputWorkers?.value || 25))),
          }),
        });
        const data = await resp.json();
        if (resp.ok && data.ok) {
          showToast(data.message || "Đang tiếp tục quét...");
          pollStatus();
        } else {
          showToast(data.error || "Không thể tiếp tục quét.");
          elBtnResumeCrawl.disabled = false;
        }
      } catch (_) {
        showToast("Lỗi kết nối server nội bộ.");
        elBtnResumeCrawl.disabled = false;
      }
    });
  }

  async function startResumeDownload() {
    if (!isHttp) {
      showToast("Hãy chạy start_web.bat để tiếp tục tải các file đang chờ.");
      return;
    }
    const drive_dest = elInputDriveDest.value.trim() || DEFAULT_DRIVE_DIR;
    const workers = Math.max(1, Math.min(25, Number(elInputWorkers?.value || 25)));
    const auto_compress = Boolean(elChkAutoCompress ? elChkAutoCompress.checked : true);
    const resp = await fetch("/api/download-pending", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ drive_dest, workers, auto_compress, pending_only: true }),
    });
    const data = await resp.json();
    if (resp.ok && data.ok) {
      showToast("Đang tiếp tục tải các file sách đang chờ đợi về Drive!");
      pollStatus();
    } else {
      showToast(data.error || "Không thể bắt đầu tiếp tục tải.");
    }
  }

  if (elBtnDownloadPending) {
    elBtnDownloadPending.addEventListener("click", startResumeDownload);
  }
  if (elBtnResumeFromList) {
    elBtnResumeFromList.addEventListener("click", startResumeDownload);
  }
  if (elBtnHeaderResumePending) {
    elBtnHeaderResumePending.addEventListener("click", () => {
      closeCategoryDropdown();
      switchView("download");
      startResumeDownload();
    });
  }

  if (elBtnCopySavedLinks) {
    elBtnCopySavedLinks.addEventListener("click", async () => {
      if (!savedLinks.length) {
        showToast("Chưa có link nào để copy.");
        return;
      }
      const text = savedLinks.map((x) => `${x.url}\t${x.drive_dest || ""}`).join("\n");
      try {
        await navigator.clipboard.writeText(text);
        showToast(`Đã copy ${savedLinks.length} link!`);
      } catch (_) {
        showToast("Không truy cập được clipboard.");
      }
    });
  }

  if (elSavedLinksList) {
    elSavedLinksList.addEventListener("click", async (e) => {
      const btn = e.target.closest("button[data-action]");
      if (!btn) return;
      const row = btn.closest(".saved-link-item");
      if (!row) return;
      const linkId = row.dataset.linkId || "";
      const linkUrl = row.dataset.linkUrl || "";
      const found = savedLinks.find((x) => x.id === linkId || x.url === linkUrl);

      if (btn.dataset.action === "use-link" && found) {
        elInputUrl.value = found.url;
        if (found.drive_dest) elInputDriveDest.value = found.drive_dest;
        switchView("download");
        showToast("Đã nạp link vào form — bấm Quét Link để chạy!");
        elInputUrl.focus();
      } else if (btn.dataset.action === "del-link") {
        if (!hasBackendApi) {
          savedLinks = savedLinks.filter((x) => x.id !== linkId && x.url !== linkUrl);
          localStorage.setItem("dilib_saved_links", JSON.stringify(savedLinks));
          renderSavedLinks();
          return;
        }
        const resp = await fetch("/api/links/delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: linkId, url: linkUrl }),
        });
        const data = await resp.json();
        if (resp.ok && data.ok) {
          savedLinks = data.links || [];
          renderSavedLinks();
          showToast("Đã xoá link khỏi kho lưu trữ.");
        }
      }
    });
  }

  const elImportPasteBox = document.getElementById("importPasteBox");
  const elImportFileInput = document.getElementById("importFileInput");
  const elImportFileName = document.getElementById("importFileName");
  const elImportSourceName = document.getElementById("importSourceName");
  const elImportDetectBadge = document.getElementById("importDetectBadge");
  const elBtnClearImport = document.getElementById("btnClearImport");
  const elBtnRunImport = document.getElementById("btnRunImport");

  let capturedImportHtml = "";
  let selectedImportFile = null;

  function countLinksInString(str) {
    if (!str) return 0;
    const matches = str.match(/https?:\/\/(?:drive\.google\.com|drive\.usercontent\.google\.com|docs\.google\.com|[^\s"'<>]+\.(?:pdf|epub|mp3|m4a))/gi);
    return matches ? new Set(matches).size : 0;
  }

  function updateImportBadge() {
    if (!elImportDetectBadge) return;
    if (selectedImportFile) {
      elImportDetectBadge.textContent = `Đã chọn file: ${selectedImportFile.name}`;
      elImportDetectBadge.classList.add("has-data");
      return;
    }
    const htmlLinks = countLinksInString(capturedImportHtml);
    const txtLinks = countLinksInString(elImportPasteBox ? elImportPasteBox.value : "");
    const found = Math.max(htmlLinks, txtLinks);
    if (found > 0) {
      elImportDetectBadge.textContent = capturedImportHtml
        ? `Đã giữ bảng HTML (~${found} link Drive/PDF)`
        : `Phát hiện ~${found} link Drive/PDF`;
      elImportDetectBadge.classList.add("has-data");
    } else if (capturedImportHtml) {
      elImportDetectBadge.textContent = "Đã nhận dữ liệu bảng HTML";
      elImportDetectBadge.classList.add("has-data");
    } else {
      elImportDetectBadge.textContent = "Sẵn sàng nhận bảng / file";
      elImportDetectBadge.classList.remove("has-data");
    }
  }

  if (elImportPasteBox) {
    elImportPasteBox.addEventListener("paste", (e) => {
      const cd = e.clipboardData || window.clipboardData;
      if (!cd) return;
      const htmlData = cd.getData("text/html") || "";
      if (htmlData && (htmlData.includes("<a ") || htmlData.includes("<table") || htmlData.includes("drive.google.com"))) {
        capturedImportHtml = htmlData;
        selectedImportFile = null;
        if (elImportFileInput) elImportFileInput.value = "";
        if (elImportFileName) elImportFileName.textContent = "Chưa chọn file nào";
      } else {
        capturedImportHtml = "";
      }
      setTimeout(updateImportBadge, 0);
    });

    elImportPasteBox.addEventListener("input", () => {
      if (!elImportPasteBox.value.trim()) {
        capturedImportHtml = "";
      }
      updateImportBadge();
    });
  }

  if (elImportFileInput) {
    elImportFileInput.addEventListener("change", () => {
      const file = elImportFileInput.files && elImportFileInput.files[0];
      selectedImportFile = file || null;
      if (elImportFileName) {
        elImportFileName.textContent = file
          ? `${file.name} (${(file.size / 1024).toFixed(1)} KB)`
          : "Chưa chọn file nào";
      }
      if (file && elImportSourceName && !elImportSourceName.value.trim()) {
        elImportSourceName.value = file.name.replace(/\.[^.]+$/, "");
      }
      updateImportBadge();
    });
  }

  if (elBtnClearImport) {
    elBtnClearImport.addEventListener("click", () => {
      capturedImportHtml = "";
      selectedImportFile = null;
      if (elImportPasteBox) elImportPasteBox.value = "";
      if (elImportFileInput) elImportFileInput.value = "";
      if (elImportFileName) elImportFileName.textContent = "Chưa chọn file nào";
      if (elImportSourceName) elImportSourceName.value = "";
      updateImportBadge();
    });
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Không đọc được file đã chọn."));
      reader.readAsDataURL(file);
    });
  }

  if (elBtnRunImport) {
    elBtnRunImport.addEventListener("click", async () => {
      if (!isHttp) {
        showToast("Hãy chạy start_web.bat để phân tích và tải file về ổ Drive.");
        return;
      }
      const rawText = elImportPasteBox ? elImportPasteBox.value.trim() : "";
      if (!selectedImportFile && !capturedImportHtml && !rawText) {
        showToast("Vui lòng dán bảng Google Docs/Sheets, danh sách link hoặc chọn file trước.");
        return;
      }

      elBtnRunImport.disabled = true;
      const oldLabel = elBtnRunImport.textContent;
      elBtnRunImport.textContent = "⏳ Đang phân tích...";

      try {
        const payload = {
          mode: selectedImportFile ? "file" : (capturedImportHtml ? "html" : "auto"),
          content: selectedImportFile ? "" : (capturedImportHtml || rawText),
          file_name: selectedImportFile ? selectedImportFile.name : "",
          file_b64: selectedImportFile ? await readFileAsBase64(selectedImportFile) : "",
          source_url: elInputUrl && elInputUrl.value.trim().startsWith("http") ? elInputUrl.value.trim() : "",
          source_name: elImportSourceName ? elImportSourceName.value.trim() : "",
          drive_dest: elInputDriveDest.value.trim() || DEFAULT_DRIVE_DIR,
          auto_download: Boolean(elChkAutoDownload ? elChkAutoDownload.checked : true),
          auto_compress: Boolean(elChkAutoCompress ? elChkAutoCompress.checked : true),
          skip_downloaded: Boolean(elChkSkipDownloaded ? elChkSkipDownloaded.checked : true),
          workers: Math.max(1, Math.min(25, Number(elInputWorkers?.value || 25))),
        };

        const resp = await fetch("/api/import-content", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await resp.json();
        if (!resp.ok || !data.ok) {
          showToast(data.error || "Không thể phân tích nội dung đã nhập.");
          return;
        }
        showToast(data.message || `Đã nhập ${data.extracted || 0} tài liệu!`);
        pollStatus();
        loadSavedLinks();
        loadFolders();
        if (typeof refreshBooksFromServer === "function") {
          refreshBooksFromServer();
        }
      } catch (err) {
        showToast("Lỗi kết nối server nội bộ khi nhập bảng/file.");
      } finally {
        elBtnRunImport.disabled = false;
        elBtnRunImport.textContent = oldLabel;
      }
    });
  }

  loadSavedLinks();
  loadFolders();

  if (isHttp) {
    pollStatus();
  } else {
    elTaskBadge.className = "status-dot idle";
    elTaskText.textContent = "Đang mở ở chế độ tĩnh (file://). Chạy start_web.bat để dùng Form tải & Mở thư mục.";
  }

  function buildExportRows(list) {
    const rows = [[
      "STT",
      "Tên sách",
      "Link trang web sách",
      "Link tải từ website",
      "Link tải Google Drive",
      "Đường dẫn lưu ổ Drive",
      "Trạng thái"
    ]];
    list.forEach((b, idx) => {
      rows.push([
        String(idx + 1),
        b.raw_title || b.title || "",
        b.detail_url || "",
        b.download_url || "",
        b.drive_url || "",
        getDriveLocalPath(b),
        b.status || ""
      ]);
    });
    return rows;
  }

  function escapeXml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  document.getElementById("btnExportCsv").addEventListener("click", () => {
    const rows = buildExportRows(filtered);
    const csv = "\uFEFF" + rows.map((r) => r.map((v) => `"${String(v || "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "dilib_ton_giao_tam_linh.csv";
    a.click();
    showToast("Đã xuất file CSV!");
  });

  document.getElementById("btnExportExcel").addEventListener("click", () => {
    const rows = buildExportRows(filtered);
    const xmlRows = rows
      .map((r, rIdx) => {
        const style = rIdx === 0 ? ' ss:StyleID="Header"' : "";
        const cells = r
          .map((v) => `<Cell${style}><Data ss:Type="String">${escapeXml(v)}</Data></Cell>`)
          .join("");
        return `<Row>${cells}</Row>`;
      })
      .join("");
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Header">
   <Font ss:Bold="1" ss:Color="#FFFFFF"/>
   <Interior ss:Color="#1F4E78" ss:Pattern="Solid"/>
  </Style>
 </Styles>
 <Worksheet ss:Name="Danh sach sach">
  <Table>${xmlRows}</Table>
 </Worksheet>
</Workbook>`;
    const blob = new Blob([xml], { type: "application/vnd.ms-excel;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "dilib_ton_giao_tam_linh.xls";
    a.click();
    showToast(`Đã xuất file Excel (${filtered.length} sách)!`);
  });

  updateStats();
  render();
})();
