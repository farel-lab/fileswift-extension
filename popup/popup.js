/**
 * FileSwift Popup Controller
 * 100% local UI logic communicating only with the active tab and background service worker.
 */

const isSidePanel = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).get('mode') === 'sidepanel';
  } catch {
    return false;
  }
})();

const state = {
  tabId: null,
  windowId: null,
  tabUrl: '',
  hostname: '',
  isHsiEdu: false,
  isSimanKemenkeu: false,
  activeNavTab: 'scanner',
  files: [],
  selectedUrls: new Set(),
  detectedCourses: [],
  pickerMode: '', // 'moodle' | 'lms' | 'catalog' | ''
  selectedCourseIds: new Set(),
  activeCourseFilter: 'all',
  coursePickerCollapsed: false,
  autoSubfolderValue: '',
  activeCategory: 'all',
  searchQuery: '',
  liveActive: false,
  zipManualOverride: null, // null = auto by threshold, true/false = user override
  settings: {
    subfolder: '',
    concurrency: 4,
    autoExpand: false,
    skipTinyImages: true,
    deepResolve: true,
    namingMode: 'title',
    autoZipThreshold: 5,
    zipGroupByCategory: true
  }
};

// Elements
const elDomain = document.getElementById('activeDomain');
const btnOpenSidePanel = document.getElementById('btnOpenSidePanel');
const btnSyncActiveTab = document.getElementById('btnSyncActiveTab');
const elHsiBanner = document.getElementById('hsiBanner');
const elHsiPdf = document.getElementById('hsiIncludePdf');
const elHsiAudio = document.getElementById('hsiIncludeAudio');
const btnScanHsi = document.getElementById('btnScanHsi');
const elSimanBanner = document.getElementById('simanBanner');
const elSimanSemester = document.getElementById('simanIncludeSemester');
const elSimanTahunan = document.getElementById('simanIncludeTahunan');
const btnScanSiman = document.getElementById('btnScanSiman');
const elCourseBanner = document.getElementById('courseBanner');
const elCourseBannerBadge = document.getElementById('courseBannerBadge');
const elCoursePickerBody = document.getElementById('coursePickerBody');
const elCourseList = document.getElementById('courseList');
const btnCourseSelectAll = document.getElementById('btnCourseSelectAll');
const btnCourseDeselectAll = document.getElementById('btnCourseDeselectAll');
const btnToggleCoursePicker = document.getElementById('btnToggleCoursePicker');
const btnScanCourses = document.getElementById('btnScanCourses');
const btnCancelCourseScan = document.getElementById('btnCancelCourseScan');
const elCourseFilterRow = document.getElementById('courseFilterRow');
const elCourseFilterSelect = document.getElementById('courseFilterSelect');
const btnScanUniversal = document.getElementById('btnScanUniversal');
const btnToggleLive = document.getElementById('btnToggleLive');
const elLiveLabel = document.getElementById('liveStateLabel');
const chkAutoExpand = document.getElementById('chkAutoExpand');
const elStatusBar = document.getElementById('statusBar');
const elFilterRow = document.getElementById('filterRow');
const elSearchInput = document.getElementById('searchInput');
const btnSelectAll = document.getElementById('btnSelectAll');
const btnDeselectAll = document.getElementById('btnDeselectAll');
const elFileList = document.getElementById('fileList');
const elSubfolderLabel = document.getElementById('subfolderLabel');
const elSubfolderInput = document.getElementById('subfolderInput');
const elProgressWrap = document.getElementById('progressWrap');
const elProgressFill = document.getElementById('progressFill');
const elProgressText = document.getElementById('progressText');
const btnCancelBatch = document.getElementById('btnCancelBatch');
const elSelectedInfo = document.getElementById('selectedInfo');
const chkBundleZip = document.getElementById('chkBundleZip');
const btnDownloadSelected = document.getElementById('btnDownloadSelected');

// Hybrid Preview Modal elements
const elPreviewModal = document.getElementById('previewModal');
const elPreviewBackdrop = document.getElementById('previewBackdrop');
const elPreviewBadge = document.getElementById('previewBadge');
const elPreviewTitle = document.getElementById('previewTitle');
const elPreviewSub = document.getElementById('previewSub');
const elPreviewBody = document.getElementById('previewBody');
const btnClosePreview = document.getElementById('btnClosePreview');
const btnPreviewCopy = document.getElementById('btnPreviewCopy');
const btnPreviewOpenTab = document.getElementById('btnPreviewOpenTab');
const btnPreviewDownload = document.getElementById('btnPreviewDownload');
let currentPreviewFile = null;

// Settings & Privacy elements
const setConcurrency = document.getElementById('setConcurrency');
const setNamingMode = document.getElementById('setNamingMode');
const setAutoZipThreshold = document.getElementById('setAutoZipThreshold');
const setZipGroupByCategory = document.getElementById('setZipGroupByCategory');
const setDeepResolve = document.getElementById('setDeepResolve');
const setSkipTinyImages = document.getElementById('setSkipTinyImages');
const setDefaultSubfolder = document.getElementById('setDefaultSubfolder');
const btnSaveSettings = document.getElementById('btnSaveSettings');
const elSaveMsg = document.getElementById('saveMsg');
const elOptPermText = document.getElementById('optPermText');
const btnRevokePerms = document.getElementById('btnRevokePerms');

function showStatus(msg, type = 'info') {
  elStatusBar.innerHTML = '';
  const textDiv = document.createElement('div');
  textDiv.textContent = msg;
  elStatusBar.appendChild(textDiv);
  elStatusBar.className = `status-bar ${type === 'error' ? 'error' : type === 'success' ? 'success' : ''}`;
  elStatusBar.classList.remove('hidden');
}

function showStatusWithActions(msg, type = 'info', actions = []) {
  elStatusBar.innerHTML = '';
  const textDiv = document.createElement('div');
  textDiv.textContent = msg;
  elStatusBar.appendChild(textDiv);

  if (actions && actions.length > 0) {
    const actDiv = document.createElement('div');
    actDiv.className = 'status-actions';
    actions.forEach((act) => {
      const btn = document.createElement('button');
      btn.className = 'btn-status-action';
      btn.textContent = act.label;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        act.onClick(btn);
      });
      actDiv.appendChild(btn);
    });
    elStatusBar.appendChild(actDiv);
  }

  elStatusBar.className = `status-bar ${type === 'error' ? 'error' : type === 'success' ? 'success' : ''}`;
  elStatusBar.classList.remove('hidden');
}

function hideStatus() {
  elStatusBar.classList.add('hidden');
}

function isRestrictedUrl(url) {
  if (!url) return true;
  return /^(chrome|edge|about|chrome-extension|view-source|devtools):/i.test(url);
}

function getSessionStore() {
  return chrome.storage?.session || chrome.storage?.local || null;
}

function buildUiStateSnapshot() {
  // Never persist ephemeral token-bearing URLs (e.g. HSI open-link/?token=...) to session storage
  const safeSelectedUrls = Array.from(state.selectedUrls).filter((u) => !/[?&]token=/i.test(u));
  return {
    tabId: state.tabId,
    tabUrl: state.tabUrl,
    hostname: state.hostname,
    isHsiEdu: state.isHsiEdu,
    activeNavTab: state.activeNavTab,
    activeCategory: state.activeCategory,
    activeCourseFilter: state.activeCourseFilter,
    searchQuery: state.searchQuery,
    selectedUrls: safeSelectedUrls,
    pickerMode: state.pickerMode || '',
    selectedCourseIds: Array.from(state.selectedCourseIds),
    coursePickerCollapsed: state.coursePickerCollapsed,
    subfolderValue: elSubfolderInput?.value || '',
    autoSubfolderValue: state.autoSubfolderValue || '',
    zipManualOverride: state.zipManualOverride,
    listScrollTop: elFileList?.scrollTop || 0,
    updatedAt: Date.now()
  };
}

let saveUiTimer = null;
function saveUiStateNow() {
  if (!state.tabId) return;
  const store = getSessionStore();
  if (!store?.set) return;
  const snap = buildUiStateSnapshot();
  try {
    store.set({ [`fsUiState_${state.tabId}`]: snap, fsLastUiState: snap });
  } catch {
    // ignore storage errors
  }
}

function scheduleSaveUiState() {
  if (!state.tabId) return;
  if (saveUiTimer) clearTimeout(saveUiTimer);
  saveUiTimer = setTimeout(() => {
    saveUiTimer = null;
    saveUiStateNow();
  }, 80);
}

function switchNavTab(target) {
  if (!target) return;
  state.activeNavTab = target;
  document.querySelectorAll('.tab-btn').forEach((b) => {
    const isMatch = b.dataset.tab === target;
    b.classList.toggle('active', isMatch);
    b.setAttribute('aria-selected', isMatch ? 'true' : 'false');
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${target}`);
  });
}

function setActiveCategoryPill(cat) {
  state.activeCategory = cat || 'all';
  elFilterRow.querySelectorAll('.pill').forEach((p) => {
    p.classList.toggle('active', p.dataset.cat === state.activeCategory);
  });
}

function applySavedUiState(saved) {
  if (!saved) return;
  if (saved.activeNavTab) {
    switchNavTab(saved.activeNavTab);
  }
  if (typeof saved.coursePickerCollapsed === 'boolean') {
    state.coursePickerCollapsed = saved.coursePickerCollapsed;
  }
  if (typeof saved.pickerMode === 'string' && saved.pickerMode) {
    state.pickerMode = saved.pickerMode;
  }
  if (Array.isArray(saved.selectedCourseIds) && state.detectedCourses.length > 0) {
    const validIds = new Set(state.detectedCourses.map((c) => c.id));
    state.selectedCourseIds = new Set(saved.selectedCourseIds.filter((id) => validIds.has(id)));
    renderCoursePicker(state.detectedCourses, state.pickerMode);
  }
  if (typeof saved.activeCourseFilter === 'string') {
    state.activeCourseFilter = saved.activeCourseFilter;
  }
  if (typeof saved.activeCategory === 'string') {
    setActiveCategoryPill(saved.activeCategory);
  }
  if (typeof saved.searchQuery === 'string') {
    state.searchQuery = saved.searchQuery;
    if (elSearchInput) elSearchInput.value = saved.searchQuery;
  }
  if (Array.isArray(saved.selectedUrls) && state.files.length > 0) {
    const validUrls = new Set(state.files.map((f) => f.url));
    state.selectedUrls = new Set(saved.selectedUrls.filter((u) => validUrls.has(u)));
  }
  if (typeof saved.subfolderValue === 'string' && saved.subfolderValue) {
    elSubfolderInput.value = saved.subfolderValue;
    state.autoSubfolderValue = saved.autoSubfolderValue || '';
  }
  if (saved.zipManualOverride === true || saved.zipManualOverride === false || saved.zipManualOverride === null) {
    state.zipManualOverride = saved.zipManualOverride;
  }

  renderFileList();
  if (elFileList && typeof saved.listScrollTop === 'number' && saved.listScrollTop > 0) {
    elFileList.scrollTop = saved.listScrollTop;
  }
}

// Configure Side Panel vs Popup header mode
if (isSidePanel) {
  document.body?.classList?.add('sidepanel-mode');
  btnOpenSidePanel?.classList?.add('hidden');
  btnSyncActiveTab?.classList?.remove('hidden');
} else if (btnOpenSidePanel && typeof chrome.sidePanel?.open !== 'function') {
  btnOpenSidePanel.classList.add('hidden');
}

if (btnOpenSidePanel) {
  btnOpenSidePanel.addEventListener('click', () => {
    saveUiStateNow();
    if (typeof chrome.sidePanel?.open === 'function' && state.windowId != null) {
      chrome.sidePanel
        .open({ windowId: state.windowId })
        .then(() => {
          try { window.close(); } catch {}
        })
        .catch(() => {
          showStatus('Gagal membuka Panel Samping. Pastikan Chrome versi terbaru.', 'error');
        });
    }
  });
}

if (btnSyncActiveTab) {
  btnSyncActiveTab.addEventListener('click', async () => {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (activeTab) {
      await connectToTab(activeTab, { preferLastSession: false });
    }
  });
}

// Tab switching
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    switchNavTab(btn.dataset.tab);
    scheduleSaveUiState();
  });
});

const CATEGORY_LABELS = {
  all: 'file',
  pdf: 'PDF',
  excel: 'Excel',
  ppt: 'PPT',
  link: 'Tautan',
  audio: 'Audio',
  video: 'Video',
  document: 'Dokumen',
  archive: 'Arsip',
  image: 'Gambar'
};

// Category filtering
elFilterRow.addEventListener('click', (e) => {
  const pill = e.target.closest('.pill');
  if (!pill) return;
  setActiveCategoryPill(pill.dataset.cat);
  state.zipManualOverride = null;
  renderFileList();
  scheduleSaveUiState();
});

elSearchInput.addEventListener('input', (e) => {
  state.searchQuery = e.target.value.trim().toLowerCase();
  renderFileList();
  scheduleSaveUiState();
});

btnSelectAll.addEventListener('click', () => {
  getFilteredFiles().forEach((f) => state.selectedUrls.add(f.url));
  renderFileList();
  scheduleSaveUiState();
});

btnDeselectAll.addEventListener('click', () => {
  getFilteredFiles().forEach((f) => state.selectedUrls.delete(f.url));
  renderFileList();
  scheduleSaveUiState();
});

if (elSubfolderInput) {
  elSubfolderInput.addEventListener('input', () => scheduleSaveUiState());
}

if (elFileList) {
  elFileList.addEventListener('scroll', () => scheduleSaveUiState());
}

function getFilesInActiveCourse() {
  if (state.activeCourseFilter === 'all') return state.files;
  return state.files.filter((f) => (f.courseName || '') === state.activeCourseFilter);
}

function getFilteredFiles() {
  return getFilesInActiveCourse().filter((f) => {
    if (state.activeCategory !== 'all' && f.category !== state.activeCategory) return false;
    if (state.searchQuery) {
      const hay = `${f.title} ${f.courseName || ''} ${f.url} ${f.ext} ${f.host}`.toLowerCase();
      if (!hay.includes(state.searchQuery)) return false;
    }
    return true;
  });
}

function getActiveCategoryLabel() {
  return CATEGORY_LABELS[state.activeCategory] || 'file';
}

function getActiveSelectedFiles() {
  return getFilteredFiles().filter((f) => state.selectedUrls.has(f.url));
}

function updateCounts() {
  const scopedFiles = getFilesInActiveCourse();
  const counts = { all: scopedFiles.length, pdf: 0, excel: 0, ppt: 0, link: 0, audio: 0, video: 0, document: 0, archive: 0, image: 0 };
  for (const f of scopedFiles) {
    if (counts[f.category] !== undefined) counts[f.category]++;
  }
  for (const [cat, val] of Object.entries(counts)) {
    const el = elFilterRow.querySelector(`[data-count="${cat}"]`);
    if (el) el.textContent = String(val);
  }
}

function refreshCourseFilterDropdown() {
  if (!elCourseFilterRow || !elCourseFilterSelect) return;
  const courseCounts = new Map();
  for (const f of state.files) {
    const cname = (f.courseName || '').trim();
    if (!cname) continue;
    courseCounts.set(cname, (courseCounts.get(cname) || 0) + 1);
  }

  if (courseCounts.size < 2) {
    elCourseFilterRow.classList.add('hidden');
    if (state.activeCourseFilter !== 'all') {
      state.activeCourseFilter = 'all';
    }
    return;
  }

  if (state.activeCourseFilter !== 'all' && !courseCounts.has(state.activeCourseFilter)) {
    state.activeCourseFilter = 'all';
  }

  elCourseFilterRow.classList.remove('hidden');
  elCourseFilterSelect.innerHTML = '';
  const isSimanList = state.files.some((f) => Boolean(f.simanMeta));
  const filterLabelEl = elCourseFilterRow.querySelector?.('.course-filter-label');
  if (filterLabelEl) {
    filterLabelEl.textContent = isSimanList ? 'Bagian:' : 'Mata Kuliah:';
  }

  const optAll = document.createElement('option');
  optAll.value = 'all';
  optAll.textContent = isSimanList
    ? `Semua Bagian (${state.files.length})`
    : `Semua Mata Kuliah (${state.files.length})`;
  elCourseFilterSelect.appendChild(optAll);

  for (const [cname, cnt] of courseCounts.entries()) {
    const opt = document.createElement('option');
    opt.value = cname;
    opt.textContent = `${cname} (${cnt})`;
    elCourseFilterSelect.appendChild(opt);
  }
  elCourseFilterSelect.value = state.activeCourseFilter;
}

function setAutoSubfolder(name) {
  const current = elSubfolderInput.value.trim();
  if (!current || current === state.autoSubfolderValue) {
    elSubfolderInput.value = name;
    state.autoSubfolderValue = name;
  }
}

function renderCoursePicker(courses, modeOverride = '') {
  if (!elCourseBanner || !elCourseList) return;
  if (!Array.isArray(courses) || courses.length === 0) {
    elCourseBanner.classList.add('hidden');
    return;
  }

  if (modeOverride) {
    state.pickerMode = modeOverride;
  } else if (!state.pickerMode) {
    state.pickerMode = courses.every((c) => Boolean(c.isCatalog)) ? 'catalog' : 'dashboard';
  }
  const isCatalog = state.pickerMode === 'catalog';

  const prevIds = new Set(state.detectedCourses.map((c) => c.id));
  const sameList =
    courses.length === state.detectedCourses.length && courses.every((c) => prevIds.has(c.id));

  state.detectedCourses = courses;
  if (!sameList) {
    state.selectedCourseIds = new Set(courses.map((c) => c.id));
  }

  elCourseBanner.classList.remove('hidden');
  if (elCourseBannerBadge) {
    elCourseBannerBadge.textContent = isCatalog
      ? `Katalog • ${courses.length} Item`
      : `Dashboard • ${courses.length} Mata Kuliah`;
  }
  if (elCoursePickerBody) {
    elCoursePickerBody.classList.toggle('hidden', state.coursePickerCollapsed);
  }
  if (btnToggleCoursePicker) {
    btnToggleCoursePicker.textContent = state.coursePickerCollapsed ? 'Tampilkan' : 'Lipat';
  }

  elCourseList.innerHTML = '';
  const frag = document.createDocumentFragment();
  for (const c of courses) {
    const row = document.createElement('label');
    row.className = 'course-row';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = state.selectedCourseIds.has(c.id);
    cb.addEventListener('change', () => {
      if (cb.checked) state.selectedCourseIds.add(c.id);
      else state.selectedCourseIds.delete(c.id);
      updateCourseScanButton();
    });

    const titleSpan = document.createElement('span');
    titleSpan.className = 'course-row-title';
    titleSpan.textContent = c.title;
    titleSpan.title = c.title;

    row.appendChild(cb);
    row.appendChild(titleSpan);
    frag.appendChild(row);
  }
  elCourseList.appendChild(frag);
  updateCourseScanButton();
}

function updateCourseScanButton(isScanning = false) {
  if (!btnScanCourses) return;
  const count = state.selectedCourseIds.size;
  const capped = Math.min(count, 30);
  const isCatalog = state.pickerMode === 'catalog';
  btnScanCourses.textContent = isScanning
    ? (isCatalog ? 'Memindai Halaman Detail...' : 'Memindai Mata Kuliah...')
    : count > 30
      ? (isCatalog ? `Pindai 30 dari ${count} Item (Maks 30)` : `Pindai 30 dari ${count} Mata Kuliah (Maks 30)`)
      : (isCatalog ? `Pindai Halaman Detail (${capped})` : `Pindai Mata Kuliah Terpilih (${capped})`);
  btnScanCourses.disabled = isScanning || count === 0;
  if (btnCancelCourseScan) {
    btnCancelCourseScan.classList.toggle('hidden', !isScanning);
  }
}

if (btnCourseSelectAll) {
  btnCourseSelectAll.addEventListener('click', () => {
    state.detectedCourses.forEach((c) => state.selectedCourseIds.add(c.id));
    renderCoursePicker(state.detectedCourses);
    scheduleSaveUiState();
  });
}

if (btnCourseDeselectAll) {
  btnCourseDeselectAll.addEventListener('click', () => {
    state.selectedCourseIds.clear();
    renderCoursePicker(state.detectedCourses);
    scheduleSaveUiState();
  });
}

if (btnToggleCoursePicker) {
  btnToggleCoursePicker.addEventListener('click', () => {
    state.coursePickerCollapsed = !state.coursePickerCollapsed;
    renderCoursePicker(state.detectedCourses);
    scheduleSaveUiState();
  });
}

if (elCourseFilterSelect) {
  elCourseFilterSelect.addEventListener('change', () => {
    state.activeCourseFilter = elCourseFilterSelect.value || 'all';
    state.zipManualOverride = null;
    if (state.activeCourseFilter !== 'all') {
      setAutoSubfolder(state.activeCourseFilter);
    } else if (state.hostname) {
      setAutoSubfolder(`Dashboard_${state.hostname.replace(/\./g, '_')}`);
    }
    renderFileList();
    scheduleSaveUiState();
  });
}

function runCourseBatchScan() {
  if (!state.tabId || state.detectedCourses.length === 0) return;
  const selected = state.detectedCourses.filter((c) => state.selectedCourseIds.has(c.id));
  const isCatalog = state.pickerMode === 'catalog';
  if (selected.length === 0) {
    showStatus(isCatalog ? 'Pilih minimal 1 item katalog terlebih dahulu.' : 'Pilih minimal 1 mata kuliah terlebih dahulu.', 'error');
    return;
  }

  btnScanUniversal.disabled = true;
  btnScanHsi.disabled = true;
  updateCourseScanButton(true);
  showStatus(
    isCatalog
      ? `Memulai pemindaian ${Math.min(selected.length, 30)} halaman detail katalog...`
      : `Memulai pemindaian ${Math.min(selected.length, 30)} mata kuliah dari Dashboard...`
  );

  chrome.runtime.sendMessage(
    {
      type: 'START_COURSE_BATCH_SCAN',
      payload: {
        tabId: state.tabId,
        tabUrl: state.tabUrl,
        courses: selected
      }
    },
    (res) => {
      if (chrome.runtime.lastError) {
        btnScanUniversal.disabled = false;
        btnScanHsi.disabled = false;
        updateCourseScanButton(false);
        showStatus(`Gagal menghubungi service worker: ${chrome.runtime.lastError.message}`, 'error');
        return;
      }
      if (res?.data) {
        applyUniversalScanResult(res.data);
      } else if (res && !res.started) {
        updateCourseScanButton(false);
        showStatus(res.reason || 'Pemindaian sedang berjalan...', 'info');
      }
    }
  );
}

if (btnScanCourses) {
  btnScanCourses.addEventListener('click', runCourseBatchScan);
}

if (btnCancelCourseScan) {
  btnCancelCourseScan.addEventListener('click', () => {
    if (!state.tabId) return;
    chrome.runtime.sendMessage({ type: 'CANCEL_COURSE_SCAN', tabId: state.tabId });
    showStatus('Membatalkan pemindaian mata kuliah...', 'info');
  });
}

function shouldAutoZip(count) {
  const threshold = Number(state.settings.autoZipThreshold ?? 5);
  if (count < 2) return false;
  if (threshold === 0) return true;
  if (threshold < 0) return false;
  return count > threshold;
}

function updateSelectedFooter() {
  const activeSelected = getActiveSelectedFiles();
  const count = activeSelected.length;
  const catLabel = getActiveCategoryLabel();
  const isFilteredCat = state.activeCategory !== 'all';

  elSelectedInfo.textContent = isFilteredCat
    ? `${count} ${catLabel} dipilih`
    : `${count} file dipilih`;

  if (count < 2) {
    chkBundleZip.checked = false;
    chkBundleZip.disabled = true;
  } else {
    chkBundleZip.disabled = false;
    if (state.zipManualOverride === null) {
      chkBundleZip.checked = shouldAutoZip(count);
    } else {
      chkBundleZip.checked = state.zipManualOverride;
    }
  }

  const useZip = count >= 2 && chkBundleZip.checked;
  if (useZip) {
    btnDownloadSelected.textContent = `Unduh ZIP (${count} ${catLabel})`;
    btnDownloadSelected.classList.add('zip-mode');
    elSubfolderLabel.textContent = 'Nama file ZIP:';
  } else {
    btnDownloadSelected.textContent = isFilteredCat
      ? `Unduh Terpilih (${count} ${catLabel})`
      : `Unduh Terpilih (${count})`;
    btnDownloadSelected.classList.remove('zip-mode');
    elSubfolderLabel.textContent = 'Folder di Downloads:';
  }
  btnDownloadSelected.disabled = count === 0;
}

chkBundleZip.addEventListener('change', () => {
  state.zipManualOverride = chkBundleZip.checked;
  updateSelectedFooter();
  scheduleSaveUiState();
});

function buildPreviewUrl(file) {
  const raw = file?.url || '';
  if (!/^https?:\/\//i.test(raw)) return '';
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();

    // 1. Moodle pluginfile.php: strip ?forcedownload=1 so Chrome opens PDF inline instead of downloading
    if (/\/pluginfile\.php\//i.test(u.pathname) || /\/draftfile\.php\//i.test(u.pathname)) {
      if (u.searchParams.has('forcedownload')) u.searchParams.delete('forcedownload');
      if (u.searchParams.get('download') === '1') u.searchParams.delete('download');
      return u.href;
    }

    // 2. Google Drive download URL -> interactive Drive preview page
    if (host === 'drive.google.com' && u.pathname === '/uc' && u.searchParams.get('id')) {
      return `https://drive.google.com/file/d/${encodeURIComponent(u.searchParams.get('id'))}/view`;
    }

    // 3. Google Docs/Slides/Sheets export URL -> interactive preview page
    if (host === 'docs.google.com') {
      const m = u.pathname.match(/^\/(document|presentation|spreadsheets)\/d\/([a-zA-Z0-9_-]{10,})\/export/);
      if (m) {
        return `https://docs.google.com/${m[1]}/d/${encodeURIComponent(m[2])}/preview`;
      }
    }

    // 4. Dropbox ?dl=1 -> ?dl=0 for browser preview
    if ((host === 'www.dropbox.com' || host === 'dropbox.com') && u.searchParams.get('dl') === '1') {
      u.searchParams.set('dl', '0');
      return u.href;
    }

    return u.href;
  } catch {
    return raw;
  }
}

function isGoogleOfficeExportUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    return u.hostname.toLowerCase() === 'docs.google.com' && /\/export$/.test(u.pathname);
  } catch {
    return false;
  }
}

function closePreviewModal() {
  if (!elPreviewModal) return;
  if (elPreviewBody && typeof elPreviewBody.querySelectorAll === 'function') {
    elPreviewBody.querySelectorAll('audio, video').forEach((media) => {
      try {
        media.pause?.();
        media.removeAttribute?.('src');
        media.load?.();
      } catch {
        // ignore
      }
    });
  }
  elPreviewModal.classList.add('hidden');
  if (elPreviewBody) elPreviewBody.innerHTML = '';
  currentPreviewFile = null;
}

function openFilePreview(file) {
  if (!file?.url || !/^https?:\/\//i.test(file.url)) return;
  const previewUrl = buildPreviewUrl(file);

  // Hybrid rule: PDF and Google Docs/Slides/Sheets open directly in a full Chrome preview tab
  if (file.category === 'pdf' || isGoogleOfficeExportUrl(file.url)) {
    saveUiStateNow();
    chrome.tabs.create({ url: previewUrl, active: true });
    return;
  }

  if (!elPreviewModal || !elPreviewBody) {
    chrome.tabs.create({ url: previewUrl, active: true });
    return;
  }

  currentPreviewFile = file;
  elPreviewBody.innerHTML = '';

  if (elPreviewBadge) {
    if (file.category === 'link' && file.ext === 'youtube') {
      elPreviewBadge.className = 'ext-badge ext-youtube';
      elPreviewBadge.textContent = 'YT';
    } else if (file.category === 'link') {
      elPreviewBadge.className = 'ext-badge ext-link';
      elPreviewBadge.textContent = 'LINK';
    } else {
      elPreviewBadge.className = `ext-badge ext-${file.category}`;
      elPreviewBadge.textContent = (file.ext || file.category || 'FILE').toUpperCase();
    }
  }
  if (elPreviewTitle) {
    elPreviewTitle.textContent = file.title || 'Pratinjau File';
    elPreviewTitle.title = file.title || file.url;
  }
  if (elPreviewSub) {
    elPreviewSub.textContent = file.courseName
      ? `${file.courseName} • ${file.source || file.host || ''}`
      : `${file.source || 'File'} • ${file.host || ''}`;
  }

  if (btnPreviewDownload) {
    btnPreviewDownload.classList.toggle('hidden', file.category === 'link');
  }
  if (btnPreviewCopy) {
    btnPreviewCopy.classList.toggle('hidden', Boolean(file.simanMeta));
  }
  if (btnPreviewOpenTab) {
    btnPreviewOpenTab.classList.toggle('hidden', Boolean(file.simanMeta));
  }

  const showFallbackNotice = (msg) => {
    const note = document.createElement('div');
    note.className = 'preview-note';
    note.textContent = msg;
    elPreviewBody.appendChild(note);
  };

  if (file.category === 'audio') {
    const audio = document.createElement('audio');
    audio.className = 'preview-audio';
    audio.controls = true;
    audio.preload = 'metadata';
    audio.src = previewUrl;
    audio.addEventListener('error', () => {
      showFallbackNotice('Server situs ini membatasi pemutaran langsung di popup — klik "Buka di Tab Baru" untuk memutarnya.');
    });
    elPreviewBody.appendChild(audio);
    showFallbackNotice('Pratinjau audio 100% lokal dari sesi browser aktif Anda.');
  } else if (file.category === 'image') {
    const img = document.createElement('img');
    img.className = 'preview-img';
    img.alt = file.title || 'Pratinjau gambar';
    img.src = previewUrl;
    img.addEventListener('error', () => {
      img.classList.add('hidden');
      showFallbackNotice('Gambar tidak dapat dimuat langsung di popup — klik "Buka di Tab Baru" untuk melihatnya.');
    });
    elPreviewBody.appendChild(img);
  } else if (file.category === 'video') {
    const video = document.createElement('video');
    video.className = 'preview-video';
    video.controls = true;
    video.preload = 'metadata';
    video.src = previewUrl;
    video.addEventListener('error', () => {
      showFallbackNotice('Format atau server video membatasi pratinjau di popup — klik "Buka di Tab Baru" untuk memutarnya.');
    });
    elPreviewBody.appendChild(video);
  } else {
    // PPT / Office / Archive / Link -> 100% local detail card (never uploads private docs to 3rd-party viewers)
    const box = document.createElement('div');
    box.className = 'preview-info-box';

    const titleLine = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = 'Nama: ';
    titleLine.appendChild(strong);
    titleLine.appendChild(document.createTextNode(file.title || 'File'));
    box.appendChild(titleLine);

    if (file.courseName) {
      const cLine = document.createElement('div');
      const cStrong = document.createElement('strong');
      cStrong.textContent = 'Mata Kuliah: ';
      cLine.appendChild(cStrong);
      cLine.appendChild(document.createTextNode(file.courseName));
      box.appendChild(cLine);
    }

    if (file.simanMeta) {
      const gLine = document.createElement('div');
      const gStrong = document.createElement('strong');
      gStrong.textContent = 'Bagian / Grup: ';
      gLine.appendChild(gStrong);
      gLine.appendChild(document.createTextNode(`${file.simanMeta.sectionLabel} • ${file.simanMeta.groupLabel}`));
      box.appendChild(gLine);

      const fLine = document.createElement('div');
      const fStrong = document.createElement('strong');
      fStrong.textContent = 'Format: ';
      fLine.appendChild(fStrong);
      fLine.appendChild(document.createTextNode(file.simanMeta.itemLabel));
      box.appendChild(fLine);
    } else {
      const urlBox = document.createElement('div');
      urlBox.className = 'preview-url-box';
      urlBox.textContent = previewUrl;
      box.appendChild(urlBox);
    }

    elPreviewBody.appendChild(box);
    showFallbackNotice(
      file.simanMeta
        ? 'Laporan SIMAN Wasdal dibuat lewat sesi aktif Anda (100% lokal). Klik "Unduh File" untuk mengambil format Excel ini sekarang.'
        : file.category === 'link'
          ? 'Klik "Buka di Tab Baru" untuk membuka tautan, atau "Salin URL" untuk menyalin.'
          : file.category === 'excel'
            ? 'File Excel/Spreadsheet siap diunduh langsung atau dibungkus massal dalam 1 arsip ZIP (100% lokal, tidak dikirim ke server luar).'
            : 'Format Office/Arsip tidak punya viewer offline bawaan Chrome. File tetap 100% lokal (tidak dikirim ke server luar) — klik "Unduh File" untuk membukanya.'
    );
  }

  elPreviewModal.classList.remove('hidden');
}

if (btnClosePreview) btnClosePreview.addEventListener('click', closePreviewModal);
if (elPreviewBackdrop) elPreviewBackdrop.addEventListener('click', closePreviewModal);
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && elPreviewModal && !elPreviewModal.classList.contains('hidden')) {
      closePreviewModal();
    }
  });
}

if (btnPreviewCopy) {
  btnPreviewCopy.addEventListener('click', () => {
    if (!currentPreviewFile?.url) return;
    const targetUrl = buildPreviewUrl(currentPreviewFile);
    navigator.clipboard?.writeText(targetUrl).then(() => {
      const old = btnPreviewCopy.textContent;
      btnPreviewCopy.textContent = 'Tersalin!';
      setTimeout(() => { btnPreviewCopy.textContent = old; }, 1600);
    }).catch(() => {});
  });
}

if (btnPreviewOpenTab) {
  btnPreviewOpenTab.addEventListener('click', () => {
    if (!currentPreviewFile?.url) return;
    chrome.tabs.create({ url: buildPreviewUrl(currentPreviewFile), active: true });
  });
}

if (btnPreviewDownload) {
  btnPreviewDownload.addEventListener('click', () => {
    if (!currentPreviewFile || currentPreviewFile.category === 'link') return;
    const targetFile = currentPreviewFile;
    btnPreviewDownload.disabled = true;
    chrome.runtime.sendMessage(
      {
        type: 'DOWNLOAD_SINGLE',
        payload: {
          tabId: state.tabId,
          item: targetFile,
          subfolder: elSubfolderInput.value.trim(),
          namingMode: state.settings.namingMode
        }
      },
      (res) => {
        btnPreviewDownload.disabled = false;
        if (res?.ok) {
          showStatus(`Berhasil mengunduh: ${targetFile.title}`, 'success');
          closePreviewModal();
        } else {
          showStatus(`Gagal mengunduh (${res?.error || 'error'})`, 'error');
        }
      }
    );
  });
}

function renderFileList() {
  refreshCourseFilterDropdown();
  updateCounts();
  updateSelectedFooter();

  const visible = getFilteredFiles();
  elFileList.innerHTML = '';

  if (visible.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.innerHTML = state.files.length === 0
      ? 'Belum ada file terdeteksi. Klik <strong>Scan Halaman</strong> (atau aktifkan <strong>Tangkap Live</strong> lalu klik file di halaman).'
      : 'Tidak ada file yang cocok dengan filter atau pencarian saat ini.';
    elFileList.appendChild(empty);
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const file of visible) {
    const isChecked = state.selectedUrls.has(file.url);

    const row = document.createElement('div');
    row.className = `file-row${isChecked ? ' selected' : ''}`;

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'file-check';
    checkbox.checked = isChecked;
    checkbox.setAttribute('aria-label', `Pilih ${file.title || 'file'}`);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) {
        state.selectedUrls.add(file.url);
        row.classList.add('selected');
      } else {
        state.selectedUrls.delete(file.url);
        row.classList.remove('selected');
      }
      updateSelectedFooter();
      scheduleSaveUiState();
    });

    const badge = document.createElement('span');
    if (file.category === 'link' && file.ext === 'youtube') {
      badge.className = 'ext-badge ext-youtube';
      badge.textContent = 'YT';
    } else if (file.category === 'link') {
      badge.className = 'ext-badge ext-link';
      badge.textContent = 'LINK';
    } else {
      badge.className = `ext-badge ext-${file.category}`;
      badge.textContent = file.ext || file.category;
    }

    const meta = document.createElement('div');
    meta.className = 'file-meta';

    const titleEl = document.createElement('div');
    titleEl.className = 'file-title';
    titleEl.textContent = file.title || 'File';
    titleEl.title = file.title || file.url;

    const subEl = document.createElement('div');
    subEl.className = 'file-sub';
    subEl.textContent = file.courseName
      ? `${file.courseName} • ${file.source}`
      : `${file.source} • ${file.host || 'halaman aktif'}`;
    subEl.title = file.url;

    meta.appendChild(titleEl);
    meta.appendChild(subEl);

    const dlBtn = document.createElement('button');
    dlBtn.className = 'icon-dl-btn';
    if (file.category === 'link') {
      dlBtn.title = 'Buka tautan di tab baru';
      dlBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M14 5h5v5M10 14L19 5M19 13v5a2 2 0 01-2 2H6a2 2 0 01-2-2V7a2 2 0 012-2h5" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      dlBtn.addEventListener('click', () => {
        if (/^https?:\/\//i.test(file.url)) {
          chrome.tabs.create({ url: file.url });
        }
      });
    } else {
      dlBtn.title = 'Unduh file ini saja';
      dlBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M12 4v12m0 0l-4-4m4 4l4-4M5 20h14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      dlBtn.addEventListener('click', () => {
        dlBtn.disabled = true;
        chrome.runtime.sendMessage(
          {
            type: 'DOWNLOAD_SINGLE',
            payload: {
              tabId: state.tabId,
              item: file,
              subfolder: elSubfolderInput.value.trim(),
              namingMode: state.settings.namingMode
            }
          },
          (res) => {
            dlBtn.disabled = false;
            if (res?.ok) {
              showStatus(`Berhasil mengunduh: ${file.title}`, 'success');
            } else {
              showStatus(`Gagal mengunduh (${res?.error || 'error'})`, 'error');
            }
          }
        );
      });
    }

    const actionsWrap = document.createElement('div');
    actionsWrap.className = 'row-actions';

    const previewBtn = document.createElement('button');
    previewBtn.className = 'icon-dl-btn';
    previewBtn.title = file.category === 'pdf' ? 'Pratinjau PDF di tab baru' : 'Pratinjau file';
    previewBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" stroke="currentColor" stroke-width="2"/></svg>`;
    previewBtn.addEventListener('click', () => openFilePreview(file));

    actionsWrap.appendChild(previewBtn);
    actionsWrap.appendChild(dlBtn);

    row.appendChild(checkbox);
    row.appendChild(badge);
    row.appendChild(meta);
    row.appendChild(actionsWrap);
    fragment.appendChild(row);
  }

  elFileList.appendChild(fragment);
}

function mergeFiles(newFiles, autoSelectNew = true) {
  const map = new Map(state.files.map((f) => [f.url, f]));
  for (const f of newFiles) {
    if (!f?.url) continue;
    if (!map.has(f.url)) {
      map.set(f.url, f);
      if (autoSelectNew) state.selectedUrls.add(f.url);
    } else {
      // Prefer richer title (e.g., from HSI Smart Preset)
      const prev = map.get(f.url);
      if (f.source?.startsWith('HSI') && !prev.source?.startsWith('HSI')) {
        map.set(f.url, f);
      }
    }
  }
  state.files = Array.from(map.values());
  renderFileList();
}

function applyUniversalScanResult(data) {
  if (!data) return;

  if (data.pickerMode) {
    state.pickerMode = data.pickerMode;
  }
  if (Array.isArray(data.detectedCourses) && data.detectedCourses.length > 0) {
    renderCoursePicker(data.detectedCourses, data.pickerMode || '');
  }

  const isCatalog = state.pickerMode === 'catalog';

  if (data.scanning) {
    btnScanUniversal.disabled = true;
    btnScanHsi.disabled = true;
    if (data.scanType === 'course-batch') {
      updateCourseScanButton(true);
      const p = data.courseProgress;
      const progCatalog = p?.mode === 'catalog' || isCatalog;
      if (p && p.total > 0) {
        const label = p.currentTitle ? `: ${p.currentTitle}` : '';
        showStatus(
          progCatalog
            ? `Memindai halaman detail ${p.done}/${p.total}${label} (${p.filesFound || 0} file)...`
            : `Memindai mata kuliah ${p.done}/${p.total}${label} (${p.filesFound || 0} file)...`
        );
      } else {
        showStatus(
          progCatalog
            ? 'Memindai halaman detail katalog terpilih...'
            : 'Memindai mata kuliah terpilih dari Dashboard...'
        );
      }
    } else {
      showStatus('Memindai halaman & memecahkan tautan materi (DOM / LMS / API)...');
    }
    return;
  }

  btnScanUniversal.disabled = false;
  btnScanHsi.disabled = false;
  updateCourseScanButton(false);

  if (data.error) {
    showStatus(`Gagal memindai halaman: ${data.error}`, 'error');
    return;
  }

  if (typeof data.liveActive === 'boolean') {
    state.liveActive = data.liveActive;
    updateLiveButton();
  }

  if (data.scanType === 'course-batch') {
    if ((data.files || []).length > 0) {
      state.files = [];
      state.selectedUrls.clear();
      state.activeCourseFilter = 'all';
      state.coursePickerCollapsed = true;
      renderCoursePicker(state.detectedCourses, state.pickerMode);
      mergeFiles(data.files, true);
      const uniqueCourses = new Set(data.files.map((f) => f.courseName).filter(Boolean));
      const suggestedFolder = isCatalog
        ? `Katalog_${(state.hostname || 'Web').replace(/\./g, '_')}`
        : uniqueCourses.size === 1
          ? Array.from(uniqueCourses)[0]
          : `Dashboard_${(state.hostname || 'LMS').replace(/\./g, '_')}`;
      setAutoSubfolder(suggestedFolder);
      const sec = data.elapsedMs ? ` dalam ${(data.elapsedMs / 1000).toFixed(1)} dtk` : '';
      const cancelNote = data.cancelled ? ' (Dibatalkan sebagian)' : '';
      showStatus(
        isCatalog
          ? `Berhasil memindai ${data.scannedCourses || 0}/${data.totalCourses || 0} halaman detail katalog: ${data.files.length} file ditemukan${sec}${cancelNote}!`
          : `Berhasil memindai ${data.scannedCourses || 0}/${data.totalCourses || 0} mata kuliah: ${data.files.length} file ditemukan${sec}${cancelNote}!`,
        'success'
      );
    } else if (data.protectedDetailCount > 0) {
      const btnHint = data.protectedSampleLabel ? ` ("${data.protectedSampleLabel}")` : '';
      showStatus(
        `Dipindai ${data.scannedCourses || 0} halaman detail, namun tombol unduh${btnHint} di situs ini memakai form/API berproteksi (token/CAPTCHA) tanpa link file langsung — silakan klik unduh manual di halaman.`,
        'info'
      );
    } else {
      showStatus(
        data.cancelled
          ? (isCatalog ? 'Pemindaian katalog dibatalkan.' : 'Pemindaian mata kuliah dibatalkan.')
          : data.sessionExpired
            ? 'Sesi login di situs ini tampaknya sudah habis. Silakan login ulang di halaman tersebut lalu pindai lagi.'
            : isCatalog
              ? 'Tidak ada link file langsung ditemukan pada halaman detail katalog yang dipilih.'
              : 'Tidak ada file materi ditemukan pada mata kuliah yang dipilih.',
        data.sessionExpired ? 'error' : 'info'
      );
    }
    return;
  }

  if (data.courseTitle) {
    setAutoSubfolder(data.courseTitle);
  }

  if ((data.files || []).length > 0) {
    mergeFiles(data.files, true);
    const stratLabel =
      Array.isArray(data.strategiesUsed) && data.strategiesUsed.length > 0
        ? ` (${data.strategiesUsed.join(' + ')})`
        : '';
    const sec = data.elapsedMs ? ` dalam ${(data.elapsedMs / 1000).toFixed(1)} dtk` : '';
    const expNote = data.expandedCount > 0 ? `, ${data.expandedCount} bagian dibuka` : '';
    const truncNote = data.candidatesTruncated ? ' — dibatasi 150 tautan pertama' : '';
    const hintNote =
      data.method === 'universal-fast' && data.indirectCandidatesCount > 0
        ? ` (+${data.indirectCandidatesCount} tautan ${data.isMoodle ? 'Moodle' : 'LMS'} belum dipecahkan — klik Scan Halaman)`
        : '';
    showStatus(`Ditemukan ${state.files.length} file siap diunduh${sec}${stratLabel}${expNote}${truncNote}${hintNote}.`, 'success');
  } else if (data.sessionExpired) {
    showStatus(
      'Sesi login di situs ini tampaknya sudah habis. Silakan login ulang di halaman tersebut lalu klik "Scan Halaman" lagi.',
      'error'
    );
  } else if (data.protectedDownloadControls?.count > 0) {
    const labelHint = data.protectedDownloadControls.sampleLabel ? ` ("${data.protectedDownloadControls.sampleLabel}")` : '';
    const captchaNote = data.protectedDownloadControls.hasCaptchaHint ? ' & verifikasi CAPTCHA' : '/token';
    showStatus(
      `Terdeteksi tombol unduh berbasis form/API${labelHint} tanpa tautan langsung (kemungkinan dilindungi kuota${captchaNote}). Silakan klik tombol unduh langsung di halaman.`,
      'info'
    );
  } else if (Array.isArray(data.detectedCourses) && data.detectedCourses.length > 0) {
    showStatus(
      isCatalog
        ? `Terdeteksi ${data.detectedCourses.length} item di halaman Katalog! Centang item lalu klik "Pindai Halaman Detail" untuk memindai link file dari tiap halaman detail.`
        : `Terdeteksi ${data.detectedCourses.length} mata kuliah di Dashboard! Centang mata kuliah yang diinginkan lalu klik "Pindai Mata Kuliah Terpilih".`,
      'info'
    );
  } else if (data.method === 'universal-fast' && data.indirectCandidatesCount > 0) {
    showStatus(
      `Terdeteksi ${data.indirectCandidatesCount} tautan materi ${data.isMoodle ? 'Moodle' : 'LMS'}! Klik "Scan Halaman" untuk memecahkan & menampilkan semua filenya.`,
      'info'
    );
  } else {
    showStatus(
      state.isHsiEdu
        ? 'HSI Edu memakai tampilan Flutter Canvas. Klik tombol hijau "Scan Semua Materi HSI" di atas untuk mengambil semua PDF & Audio.'
        : state.isSimanKemenkeu
          ? 'SIMAN Wasdal memakai menu tombol dropdown Angular. Klik tombol hijau "Scan Excel SIMAN" di atas untuk mendeteksi seluruh format Excel di tab Laporan.'
          : data.isFlutterApp
            ? 'Halaman ini memakai Flutter Canvas. Aktifkan "Tangkap Live" lalu klik tombol file di halaman.'
            : 'Belum ada file terdeteksi di halaman ini. Coba aktifkan "Tangkap Live" lalu klik tombol unduh/putar file di halaman.',
      'info'
    );
  }
}

async function runUniversalScan(overrideDeepResolve = null) {
  if (!state.tabId || isRestrictedUrl(state.tabUrl)) {
    showStatus('Halaman sistem browser tidak dapat dipindai. Buka halaman web biasa terlebih dahulu.', 'error');
    return;
  }

  const useDeep = overrideDeepResolve !== null ? Boolean(overrideDeepResolve) : state.settings.deepResolve !== false;
  btnScanUniversal.disabled = true;
  btnScanHsi.disabled = true;
  showStatus(
    useDeep
      ? 'Memindai halaman & memecahkan tautan materi (DOM / LMS / API)...'
      : 'Memindai cepat halaman aktif...'
  );

  chrome.runtime.sendMessage(
    {
      type: 'START_UNIVERSAL_SCAN',
      payload: {
        tabId: state.tabId,
        tabUrl: state.tabUrl,
        autoExpand: useDeep ? chkAutoExpand.checked : false,
        skipTinyImages: state.settings.skipTinyImages !== false,
        deepResolve: useDeep
      }
    },
    (res) => {
      if (chrome.runtime.lastError) {
        btnScanUniversal.disabled = false;
        btnScanHsi.disabled = false;
        showStatus(`Gagal menghubungi service worker: ${chrome.runtime.lastError.message}`, 'error');
        return;
      }
      if (res?.data) {
        applyUniversalScanResult(res.data);
      } else if (res && !res.started) {
        showStatus(res.reason || 'Pemindaian sedang berjalan...', 'info');
      }
    }
  );
}

function applyHsiScanResult(data) {
  if (!data) return;
  if (data.scanning) {
    btnScanHsi.disabled = true;
    btnScanUniversal.disabled = true;
    showStatus('Sedang membaca materi HSI... Mohon tunggu.');
    return;
  }

  btnScanHsi.disabled = false;
  btnScanUniversal.disabled = false;

  if (data.error) {
    showStatus(`Gagal scan HSI: ${data.error}`, 'error');
    return;
  }

  if (data.courseTitle) {
    setAutoSubfolder(data.courseTitle);
  }

  if ((data.files || []).length > 0) {
    state.files = [];
    state.selectedUrls.clear();
    mergeFiles(data.files, true);
    const modeLabel = data.method === 'ui' ? 'Mode UI' : 'Mode Senyap';
    const elapsedSec = (data.elapsedMs ? data.elapsedMs / 1000 : 0.4).toFixed(1);
    const totalCount = data.totalCards || data.files.length;
    showStatus(
      `Berhasil mengumpulkan ${data.files.length} file dari ${totalCount} materi HSI dalam ${elapsedSec} dtk (${modeLabel})! Siap diunduh 1 klik.`,
      'success'
    );
  } else if (data.schemaHint) {
    showStatusWithActions(
      'API merespons tetapi tidak ada file yang cocok dengan skema. Silakan coba Mode UI atau salin info struktur (aman/tanpa token).',
      'error',
      [
        {
          label: 'Coba Mode UI',
          onClick: () => runHsiSmartScan('ui')
        },
        {
          label: 'Salin Info Struktur (Aman)',
          onClick: (btn) => {
            navigator.clipboard.writeText(JSON.stringify(data.schemaHint, null, 2)).then(() => {
              const old = btn.textContent;
              btn.textContent = 'Tersalin!';
              setTimeout(() => {
                btn.textContent = old;
              }, 2000);
            });
          }
        }
      ]
    );
  } else {
    showStatus(
      `Kartu terdeteksi: ${data.totalCards || 0} (Flutter=${data.isFlutter ? 'Ya' : 'Tidak'}, node=${data.semanticsCount || 0}). Pastikan Anda sudah login dan berada di tab "Materi".`,
      'error'
    );
  }
}

async function runHsiSmartScan(scanMode = 'auto') {
  if (!state.tabId || !state.isHsiEdu) return;

  const includePdf = elHsiPdf.checked;
  const includeAudio = elHsiAudio.checked;
  if (!includePdf && !includeAudio) {
    showStatus('Centang minimal satu jenis materi (PDF Summary atau Audio).', 'error');
    return;
  }

  btnScanHsi.disabled = true;
  btnScanUniversal.disabled = true;
  const initialMsg =
    scanMode === 'ui'
      ? 'Menjalankan pemindaian Mode UI (menggulir halaman & memeriksa setiap kartu)...'
      : 'Membaca langsung daftar materi dari sesi aktif (< 1 dtk)...';
  showStatus(initialMsg);

  chrome.runtime.sendMessage(
    {
      type: 'START_HSI_SCAN',
      payload: {
        tabId: state.tabId,
        tabUrl: state.tabUrl,
        includePdf,
        includeAudio,
        scanMode
      }
    },
    (res) => {
      if (chrome.runtime.lastError) {
        btnScanHsi.disabled = false;
        btnScanUniversal.disabled = false;
        showStatus(`Gagal menghubungi service worker: ${chrome.runtime.lastError.message}`, 'error');
        return;
      }
      if (res?.data) {
        applyHsiScanResult(res.data);
      } else if (res && !res.started) {
        showStatus(res.reason || 'Pemindaian HSI sedang berjalan...', 'info');
      }
    }
  );
}

function applySimanScanResult(data) {
  if (!data) return;
  if (data.scanning) {
    if (btnScanSiman) btnScanSiman.disabled = true;
    btnScanUniversal.disabled = true;
    btnScanHsi.disabled = true;
    showStatus('Memindai menu dropdown Excel di tab Laporan SIMAN...');
    return;
  }

  if (btnScanSiman) btnScanSiman.disabled = false;
  btnScanUniversal.disabled = false;
  btnScanHsi.disabled = false;

  if (data.error) {
    showStatus(`Gagal scan SIMAN: ${data.error}`, 'error');
    return;
  }

  if (data.courseTitle) {
    setAutoSubfolder(data.courseTitle);
  }

  if ((data.files || []).length > 0) {
    state.files = [];
    state.selectedUrls.clear();
    state.activeCourseFilter = 'all';
    mergeFiles(data.files, true);
    const secCount = data.sectionsFound || 0;
    const grpCount = data.groupsFound || 0;
    const elapsedSec = (data.elapsedMs ? data.elapsedMs / 1000 : 0.3).toFixed(1);
    showStatus(
      `Berhasil mendeteksi ${data.files.length} format Excel SIMAN (${secCount} bagian, ${grpCount} grup) dalam ${elapsedSec} dtk! Siap diunduh massal atau 1 ZIP.`,
      'success'
    );
  } else {
    showStatus(
      'Belum menemukan tombol "Excel Periodik / Insidentil / Penertiban" di tab Laporan. Pastikan Anda berada di halaman Detail Laporan Wasdal.',
      'error'
    );
  }
}

async function runSimanSmartScan() {
  if (!state.tabId || !state.isSimanKemenkeu) return;
  const includeSemester = elSimanSemester ? elSimanSemester.checked : true;
  const includeTahunan = elSimanTahunan ? elSimanTahunan.checked : true;
  if (!includeSemester && !includeTahunan) {
    showStatus('Centang minimal satu bagian (Dokumen Semester atau Dokumen Tahunan).', 'error');
    return;
  }

  if (btnScanSiman) btnScanSiman.disabled = true;
  btnScanUniversal.disabled = true;
  btnScanHsi.disabled = true;
  showStatus('Membuka tab Laporan & memindai semua format Excel SIMAN...');

  chrome.runtime.sendMessage(
    {
      type: 'START_SIMAN_SCAN',
      payload: {
        tabId: state.tabId,
        tabUrl: state.tabUrl,
        includeSemester,
        includeTahunan
      }
    },
    (res) => {
      if (chrome.runtime.lastError) {
        if (btnScanSiman) btnScanSiman.disabled = false;
        btnScanUniversal.disabled = false;
        btnScanHsi.disabled = false;
        showStatus(`Gagal menghubungi service worker: ${chrome.runtime.lastError.message}`, 'error');
        return;
      }
      if (res?.data) {
        applySimanScanResult(res.data);
      } else if (res && !res.started) {
        if (btnScanSiman) btnScanSiman.disabled = false;
        showStatus(res.reason || 'Pemindaian SIMAN sedang berjalan...', 'info');
      }
    }
  );
}

function updateLiveButton() {
  elLiveLabel.textContent = state.liveActive ? 'ON' : 'OFF';
  btnToggleLive.classList.toggle('live-on', state.liveActive);
}

async function toggleLiveCapture() {
  if (!state.tabId || isRestrictedUrl(state.tabUrl)) {
    showStatus('Tidak dapat mengaktifkan Tangkap Live di halaman ini.', 'error');
    return;
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId: state.tabId },
      world: 'MAIN',
      files: ['content/live_capture.js']
    });

    const nextState = !state.liveActive;
    const res = await chrome.scripting.executeScript({
      target: { tabId: state.tabId },
      world: 'MAIN',
      func: (enable) => window.__FileSwiftSetLiveCapture(enable),
      args: [nextState]
    });

    state.liveActive = Boolean(res?.[0]?.result?.active);
    updateLiveButton();

    if (state.liveActive) {
      showStatus('Tangkap Live AKTIF! Klik link/putar file di halaman ini, lalu buka FileSwift lagi untuk melihat file tertangkap.', 'success');
    } else {
      showStatus('Tangkap Live dimatikan. Semua fungsi halaman dikembalikan normal.', 'info');
    }
  } catch (err) {
    showStatus(`Gagal mengubah mode Live: ${err.message}`, 'error');
  }
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function computeZipOrigins(items) {
  const origins = new Set();
  for (const item of items) {
    // Link items (YouTube / external URLs) are exported locally as Daftar_Tautan.html/.txt — never need host permissions
    if (item.category === 'link') continue;
    try {
      const u = new URL(item.url);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        origins.add(`${u.origin}/*`);
        if (u.hostname === 'edu-api.hsi.id' || u.hostname === 'edu.hsi.id') {
          origins.add('https://edu-api.hsi.id/*');
          origins.add('https://kbm.ap-south-1.linodeobjects.com/*');
        }
      }
    } catch {
      // ignore invalid URL
    }
  }
  return Array.from(origins);
}

async function refreshOptionalPermissionsUI() {
  if (!chrome.permissions?.getAll) return;
  try {
    const perms = await chrome.permissions.getAll();
    const origins = (perms.origins || []).filter((o) => /^https?:\/\//i.test(o));
    if (origins.length === 0) {
      elOptPermText.textContent = 'Izin situs opsional aktif: 0 domain';
      btnRevokePerms.classList.add('hidden');
    } else {
      const hosts = origins.map((o) => o.replace(/^https?:\/\//i, '').replace(/\/\*$/, ''));
      elOptPermText.textContent = `Izin opsional (${origins.length}): ${hosts.slice(0, 2).join(', ')}${hosts.length > 2 ? ', ...' : ''}`;
      elOptPermText.title = hosts.join('\n');
      btnRevokePerms.classList.remove('hidden');
    }
  } catch {
    // ignore
  }
}

btnRevokePerms.addEventListener('click', async () => {
  try {
    const perms = await chrome.permissions.getAll();
    const origins = (perms.origins || []).filter((o) => /^https?:\/\//i.test(o));
    if (origins.length > 0) {
      await chrome.permissions.remove({ origins });
    }
    await refreshOptionalPermissionsUI();
  } catch {
    // ignore
  }
});

function updateProgressUI(batch) {
  if (!batch) return;
  const done = batch.completed + batch.failed;
  const pct = batch.total > 0 ? Math.min(100, Math.round((done / batch.total) * 100)) : 0;

  if (batch.running) {
    elProgressWrap.classList.remove('hidden');
    btnDownloadSelected.disabled = true;

    if (batch.mode === 'zip') {
      if (batch.phase === 'fetching') {
        elProgressFill.style.width = `${Math.max(4, Math.round(pct * 0.85))}%`;
        const sizeLabel = batch.bytesDownloaded > 0 ? ` (${formatBytes(batch.bytesDownloaded)})` : '';
        const itemLabel = batch.currentTitle ? ` — ${batch.currentTitle}` : '';
        elProgressText.textContent = `Mengambil file ${done} / ${batch.total}${sizeLabel}${itemLabel}...`;
      } else if (batch.phase === 'packing') {
        elProgressFill.style.width = '92%';
        elProgressText.textContent = `Membungkus ${batch.completed} file ke dalam .zip...`;
      } else if (batch.phase === 'saving') {
        elProgressFill.style.width = '98%';
        elProgressText.textContent = `Menyimpan ${batch.zipFilename || 'arsip.zip'}...`;
      } else if (batch.phase === 'fallback') {
        elProgressFill.style.width = `${pct}%`;
        elProgressText.textContent = `Mengunduh sisa file secara terpisah (${done} / ${batch.total})...`;
      }
    } else {
      elProgressFill.style.width = `${pct}%`;
      const itemLabel = batch.currentTitle ? ` — ${batch.currentTitle}` : ` (${batch.inProgress} paralel)`;
      elProgressText.textContent = `Mengunduh ${done} / ${batch.total}${itemLabel}...`;
    }
  } else if (batch.total > 0) {
    elProgressWrap.classList.remove('hidden');
    elProgressFill.style.width = `${pct}%`;
    const failNote = batch.failed > 0 ? `, ${batch.failed} gagal` : '';
    const cancelNote = batch.cancelled ? ' (Dibatalkan)' : '';

    if (batch.mode === 'zip' && !batch.cancelled && batch.zipPackedCount > 0) {
      const fbNote = batch.fallbackCount > 0 ? ` + ${batch.fallbackCount} terpisah` : '';
      elProgressText.textContent = `Selesai: ${batch.zipPackedCount} file di ${batch.zipFilename}${fbNote}${failNote}`;
      if (batch.failed === 0) {
        showStatus(
          `Selesai! ${batch.zipPackedCount} file berhasil dibungkus ke "${batch.zipFilename}" di folder Downloads${fbNote}.`,
          'success'
        );
      }
    } else {
      elProgressText.textContent = `Selesai: ${batch.completed} / ${batch.total} berhasil${failNote}${cancelNote}`;
      if (!batch.cancelled && batch.failed === 0) {
        showStatus(`Semua ${batch.completed} file selesai diunduh ke folder Downloads!`, 'success');
      }
    }
    updateSelectedFooter();
  }
}

btnScanUniversal.addEventListener('click', () => runUniversalScan(null));
btnScanHsi.addEventListener('click', () => runHsiSmartScan('auto'));
if (btnScanSiman) btnScanSiman.addEventListener('click', () => runSimanSmartScan());
btnToggleLive.addEventListener('click', toggleLiveCapture);

btnDownloadSelected.addEventListener('click', async () => {
  const items = getActiveSelectedFiles();
  if (items.length === 0) return;

  const catLabel = getActiveCategoryLabel();
  const useZip = items.length >= 2 && chkBundleZip.checked;
  const isSimanBatch = items.every((it) => Boolean(it.simanMeta));

  if (isSimanBatch) {
    const conc = Math.min(Math.max(parseInt(state.settings.concurrency, 10) || 5, 1), 6);
    showStatus(
      useZip
        ? `Mode Senyap Turbo (${conc} paralel) sedang memproses ${items.length} Excel SIMAN ke 1 ZIP di latar...`
        : `Mode Senyap Turbo (${conc} paralel) sedang mengunduh ${items.length} Excel SIMAN di latar...`
    );
    chrome.runtime.sendMessage(
      {
        type: 'START_SIMAN_DOWNLOAD',
        payload: {
          tabId: state.tabId,
          items,
          useZip,
          subfolder: elSubfolderInput.value.trim(),
          categoryFilter: state.activeCategory,
          concurrency: conc
        }
      },
      (res) => {
        if (res && !res.started) {
          showStatus(res.reason || 'Gagal memulai unduhan SIMAN.', 'error');
        }
      }
    );
    return;
  }

  if (useZip) {
    const origins = computeZipOrigins(items);
    let granted = true;
    if (origins.length > 0 && chrome.permissions?.request) {
      try {
        granted = await chrome.permissions.request({ origins });
        refreshOptionalPermissionsUI();
      } catch {
        granted = false;
      }
    }

    if (granted) {
      showStatus(`Menyiapkan arsip ZIP untuk ${items.length} ${catLabel} (${state.settings.concurrency} paralel)...`);
    } else {
      showStatus(`Izin domain opsional ditolak — mencoba bungkus ZIP (file yang diblokir CORS akan diunduh terpisah).`, 'info');
    }

    chrome.runtime.sendMessage(
      {
        type: 'START_ZIP_DOWNLOAD',
        payload: {
          items,
          subfolder: elSubfolderInput.value.trim(),
          categoryFilter: state.activeCategory,
          concurrency: state.settings.concurrency,
          namingMode: state.settings.namingMode,
          zipGroupByCategory: state.settings.zipGroupByCategory !== false
        }
      },
      (res) => {
        if (res && !res.started) {
          showStatus(res.reason || 'Gagal memulai pembuatan ZIP.', 'error');
        }
      }
    );
    return;
  }

  showStatus(`Memulai unduhan massal ${items.length} ${catLabel} (${state.settings.concurrency} paralel)...`);
  chrome.runtime.sendMessage(
    {
      type: 'START_BATCH_DOWNLOAD',
      payload: {
        items,
        subfolder: elSubfolderInput.value.trim(),
        concurrency: state.settings.concurrency,
        namingMode: state.settings.namingMode
      }
    },
    (res) => {
      if (res && !res.started) {
        showStatus(res.reason || 'Gagal memulai unduhan.', 'error');
      }
    }
  );
});

btnCancelBatch.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'CANCEL_BATCH_DOWNLOAD' });
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === 'DOWNLOAD_PROGRESS') {
    updateProgressUI(msg.state);
  }
  if (msg?.type === 'HSI_SCAN_UPDATE' && msg.tabId === state.tabId) {
    applyHsiScanResult(msg.data);
  }
  if (msg?.type === 'SIMAN_SCAN_UPDATE' && msg.tabId === state.tabId) {
    applySimanScanResult(msg.data);
  }
  if (msg?.type === 'UNIVERSAL_SCAN_UPDATE' && msg.tabId === state.tabId) {
    applyUniversalScanResult(msg.data);
  }
});

// Settings persistence
btnSaveSettings.addEventListener('click', async () => {
  state.settings = {
    subfolder: setDefaultSubfolder.value.trim(),
    concurrency: parseInt(setConcurrency.value, 10) || 4,
    autoExpand: chkAutoExpand.checked,
    skipTinyImages: setSkipTinyImages.checked,
    deepResolve: setDeepResolve ? setDeepResolve.checked : true,
    namingMode: setNamingMode.value,
    autoZipThreshold: parseInt(setAutoZipThreshold.value, 10),
    zipGroupByCategory: setZipGroupByCategory.checked
  };
  state.zipManualOverride = null;
  await chrome.storage.local.set({ settings: state.settings });
  if (!elSubfolderInput.value.trim() && state.settings.subfolder) {
    elSubfolderInput.value = state.settings.subfolder;
  }
  updateSelectedFooter();
  elSaveMsg.classList.remove('hidden');
  setTimeout(() => elSaveMsg.classList.add('hidden'), 2000);
});

async function loadSavedUiState(tabId, expectedUrl) {
  const store = getSessionStore();
  if (!store?.get) return null;
  try {
    const key = `fsUiState_${tabId}`;
    const res = await store.get([key, 'fsLastUiState']);
    const saved = res?.[key] || (res?.fsLastUiState?.tabId === tabId ? res.fsLastUiState : null);
    if (!saved) return null;
    if (expectedUrl && saved.tabUrl && saved.tabUrl !== expectedUrl) return null;
    return saved;
  } catch {
    return null;
  }
}

async function connectToTab(tab, { preferLastSession = false } = {}) {
  let targetTabId = tab?.id ?? null;
  let targetTabUrl = tab?.url || '';
  if (tab?.windowId != null) {
    state.windowId = tab.windowId;
  }

  // In Side Panel mode on initial open, keep staying on the last active FileSwift session
  // even if the user just opened a PDF preview tab or switched tabs!
  let restoredSessionUi = null;
  if (preferLastSession) {
    const store = getSessionStore();
    try {
      const res = await store?.get?.('fsLastUiState');
      const last = res?.fsLastUiState;
      if (last?.tabId && last.tabUrl) {
        const lastCache = await new Promise((resolve) => {
          chrome.runtime.sendMessage({ type: 'GET_TAB_SCAN', tabId: last.tabId }, (r) => resolve(r?.data || null));
        });
        if (lastCache && (lastCache.files?.length > 0 || lastCache.detectedCourses?.length > 0 || lastCache.scanning)) {
          targetTabId = last.tabId;
          targetTabUrl = last.tabUrl;
          restoredSessionUi = last;
        }
      }
    } catch {
      // fall through to current tab
    }
  }

  if (targetTabId == null) {
    elDomain.textContent = 'Tidak ada tab aktif';
    return;
  }

  state.tabId = targetTabId;
  state.tabUrl = targetTabUrl;
  state.files = [];
  state.selectedUrls.clear();
  state.detectedCourses = [];
  state.pickerMode = '';
  state.selectedCourseIds.clear();
  state.activeCourseFilter = 'all';
  state.searchQuery = '';
  if (elSearchInput) elSearchInput.value = '';
  setActiveCategoryPill('all');

  if (!state.tabUrl && isSidePanel) {
    elDomain.textContent = 'Perlu izin tab aktif';
    elHsiBanner.classList.add('hidden');
    elSimanBanner?.classList?.add('hidden');
    elCourseBanner?.classList?.add('hidden');
    renderFileList();
    showStatus(
      'Tab baru ini belum terhubung ke FileSwift. Klik ikon FileSwift di toolbar Chrome pada tab tersebut sekali untuk memberi izin sementara, lalu klik "Tab Aktif".',
      'info'
    );
    return;
  }

  if (isRestrictedUrl(state.tabUrl)) {
    elDomain.textContent = 'Halaman sistem browser';
    elHsiBanner.classList.add('hidden');
    elSimanBanner?.classList?.add('hidden');
    elCourseBanner?.classList?.add('hidden');
    renderFileList();
    showStatus('Buka halaman web (https://...) lalu klik Scan Halaman.', 'info');
    return;
  }

  try {
    const u = new URL(state.tabUrl);
    state.hostname = u.hostname;
    state.isHsiEdu = u.hostname === 'edu.hsi.id';
    state.isSimanKemenkeu = u.hostname === 'siman.kemenkeu.go.id';
    elDomain.textContent = u.hostname;
  } catch {
    elDomain.textContent = 'Halaman aktif';
  }

  elHsiBanner.classList.toggle('hidden', !state.isHsiEdu);
  elSimanBanner?.classList?.toggle('hidden', !state.isSimanKemenkeu);

  const cached = await new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: 'GET_TAB_SCAN', tabId: state.tabId }, (res) => resolve(res?.data || null));
  });

  const savedUi = restoredSessionUi || (await loadSavedUiState(state.tabId, state.tabUrl));
  const isSamePageCache = cached && (!cached.tabUrl || cached.tabUrl === state.tabUrl);

  if (isSamePageCache && cached.scanning) {
    if (cached.scanType === 'hsi') {
      applyHsiScanResult(cached);
    } else if (cached.scanType === 'siman') {
      applySimanScanResult(cached);
    } else {
      applyUniversalScanResult(cached);
    }
    if (savedUi?.activeNavTab) switchNavTab(savedUi.activeNavTab);
    return;
  }

  if (isSamePageCache && (cached.files?.length > 0 || cached.detectedCourses?.length > 0)) {
    if (cached.pickerMode) {
      state.pickerMode = cached.pickerMode;
    }
    if (Array.isArray(cached.detectedCourses) && cached.detectedCourses.length > 0) {
      state.coursePickerCollapsed = cached.files?.length > 0;
      renderCoursePicker(cached.detectedCourses, cached.pickerMode || '');
    }
    if (cached.courseTitle) {
      setAutoSubfolder(cached.courseTitle);
    }
    if (cached.files?.length > 0) {
      mergeFiles(cached.files, true);
      const modeLabel =
        cached.scanType === 'hsi'
          ? cached.method === 'ui' ? 'Mode UI' : 'Mode Senyap'
          : cached.scanType === 'siman'
            ? 'SIMAN Wasdal'
            : Array.isArray(cached.strategiesUsed) && cached.strategiesUsed.length > 0
              ? cached.strategiesUsed.join(' + ')
              : 'Universal';
      showStatus(`Menampilkan ${cached.files.length} file dari hasil scan terakhir (${modeLabel}).`, 'success');
    } else {
      showStatus(
        state.pickerMode === 'catalog'
          ? `Terdeteksi ${cached.detectedCourses.length} item di halaman Katalog! Centang item lalu klik "Pindai Halaman Detail".`
          : `Terdeteksi ${cached.detectedCourses.length} mata kuliah di Dashboard! Centang mata kuliah yang diinginkan lalu klik "Pindai Mata Kuliah Terpilih".`,
        'info'
      );
    }
    if (savedUi) {
      applySavedUiState(savedUi);
    }
    return;
  }

  if (savedUi?.activeNavTab) {
    switchNavTab(savedUi.activeNavTab);
  }

  // Auto-run fast passive Layer-1 scan on open (0 extra network requests; Deep Resolve runs only on explicit Scan click)
  await runUniversalScan(false);
}

async function init() {
  // Load saved local settings
  const stored = await chrome.storage.local.get('settings');
  if (stored.settings) {
    state.settings = { ...state.settings, ...stored.settings };
  }
  setConcurrency.value = String(state.settings.concurrency);
  setNamingMode.value = state.settings.namingMode;
  setAutoZipThreshold.value = String(state.settings.autoZipThreshold ?? 5);
  setZipGroupByCategory.checked = state.settings.zipGroupByCategory !== false;
  if (setDeepResolve) {
    setDeepResolve.checked = state.settings.deepResolve !== false;
  }
  setSkipTinyImages.checked = state.settings.skipTinyImages !== false;
  setDefaultSubfolder.value = state.settings.subfolder || '';
  chkAutoExpand.checked = Boolean(state.settings.autoExpand);
  if (state.settings.subfolder) {
    elSubfolderInput.value = state.settings.subfolder;
  }

  refreshOptionalPermissionsUI();

  // Check active batch status if any
  chrome.runtime.sendMessage({ type: 'GET_BATCH_STATUS' }, (res) => {
    if (res?.state?.running) {
      updateProgressUI(res.state);
    }
  });

  // Query active tab
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await connectToTab(tab, { preferLastSession: isSidePanel });
}

init();
