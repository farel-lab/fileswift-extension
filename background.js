/**
 * FileSwift — Background Service Worker (Manifest V3)
 * 100% local download queue manager. Zero telemetry, zero external requests.
 */

const DEFAULT_SETTINGS = {
  subfolder: '',
  concurrency: 4,
  autoExpand: false,
  skipTinyImages: true,
  deepResolve: true, // Same-origin Moodle/LMS redirect & wrapper resolver + universal JSON API replay
  namingMode: 'title', // 'title' | 'original'
  autoZipThreshold: 5, // Auto-bundle into ZIP when selected files > 5 (0 = always ZIP, -1 = never auto)
  zipGroupByCategory: true // Split mixed categories (e.g. PDF + Audio) into folders inside ZIP
};

const CATEGORY_FOLDER_LABELS = {
  pdf: 'PDF',
  excel: 'Excel',
  ppt: 'PPT',
  audio: 'Audio',
  video: 'Video',
  document: 'Dokumen',
  archive: 'Arsip',
  image: 'Gambar',
  link: 'Tautan'
};

let batchState = {
  running: false,
  cancelled: false,
  mode: 'individual', // 'individual' | 'zip'
  phase: 'idle', // 'idle' | 'fetching' | 'packing' | 'saving' | 'fallback' | 'done'
  total: 0,
  completed: 0,
  failed: 0,
  inProgress: 0,
  bytesDownloaded: 0,
  zipFilename: '',
  zipPackedCount: 0,
  fallbackCount: 0,
  currentTitle: '',
  simanTabId: null,
  errors: []
};

const activeDownloadMap = new Map(); // downloadId -> { resolve, isBatch }
const tabScanCache = new Map(); // tabId -> { scanning, courseTitle, ... }

const VALID_CATEGORIES = new Set(['pdf', 'excel', 'ppt', 'audio', 'video', 'document', 'archive', 'image', 'link']);
let activeOpsCount = 0;
let keepAliveTimer = null;

function acquireKeepAlive() {
  activeOpsCount++;
  if (!keepAliveTimer) {
    keepAliveTimer = setInterval(() => {
      try {
        chrome.runtime?.getPlatformInfo?.(() => {});
      } catch {
        // ignore
      }
    }, 20000);
  }
}

function releaseKeepAlive() {
  activeOpsCount = Math.max(0, activeOpsCount - 1);
  if (activeOpsCount === 0 && keepAliveTimer) {
    clearInterval(keepAliveTimer);
    keepAliveTimer = null;
  }
}

function withTimeout(promise, ms, code = 'OPERATION_TIMEOUT') {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(code)), ms);
    Promise.resolve(promise).then(
      (val) => { clearTimeout(timer); resolve(val); },
      (err) => { clearTimeout(timer); reject(err); }
    );
  });
}

function hasSecretTokenInFiles(files) {
  if (!Array.isArray(files)) return false;
  return files.some((f) => typeof f?.url === 'string' && /[?&]token=/i.test(f.url));
}

function setTabScanState(tabId, data) {
  tabScanCache.set(tabId, data);
  // Persist non-token scans (e.g. Moodle / Dashboard / Universal) to session storage so they survive MV3 SW idle (>30s).
  // Never persist token-bearing URLs (e.g. HSI open-link/?token=...) to session storage.
  try {
    if (!data?.scanning && !hasSecretTokenInFiles(data?.files) && chrome.storage?.session?.set) {
      chrome.storage.session.set({ [`fsTabScan_${tabId}`]: data });
    }
  } catch {
    // ignore storage errors
  }
}

async function getTabScanState(tabId) {
  if (tabScanCache.has(tabId)) return tabScanCache.get(tabId);
  try {
    if (chrome.storage?.session?.get) {
      const key = `fsTabScan_${tabId}`;
      const res = await chrome.storage.session.get(key);
      if (res?.[key]) {
        tabScanCache.set(tabId, res[key]);
        return res[key];
      }
    }
  } catch {
    // ignore
  }
  return null;
}

function sanitizeLiveItem(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.url !== 'string') return null;
  try {
    const u = new URL(raw.url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  } catch {
    return null;
  }
  const category = VALID_CATEGORIES.has(raw.category) ? raw.category : '';
  if (!category) return null;
  return {
    url: raw.url,
    ext: typeof raw.ext === 'string' ? raw.ext.slice(0, 12).toLowerCase() : '',
    category,
    title: typeof raw.title === 'string' ? raw.title.slice(0, 180) : 'File',
    host: typeof raw.host === 'string' ? raw.host.slice(0, 120) : '',
    source: typeof raw.source === 'string' ? raw.source.slice(0, 60) : 'Live Capture'
  };
}

chrome.tabs.onRemoved.addListener((tabId) => {
  tabScanCache.delete(tabId);
  try {
    chrome.storage?.session?.remove?.([`fsUiState_${tabId}`, `fsTabScan_${tabId}`]);
  } catch {
    // ignore
  }
});

function setTabBadge(tabId, text, color = '#059669') {
  try {
    chrome.action.setBadgeText({ tabId, text: text ? String(text) : '' });
    if (text) {
      chrome.action.setBadgeBackgroundColor({ tabId, color });
    }
  } catch {
    // ignore if tab closed
  }
}

async function runHsiScanInBackground({ tabId, tabUrl, includePdf, includeAudio, scanMode }) {
  const existing = tabScanCache.get(tabId);
  if (existing?.scanning) {
    return { started: false, reason: 'Pemindaian sedang berjalan di tab ini...' };
  }

  tabScanCache.set(tabId, {
    scanning: true,
    scanType: 'hsi',
    tabUrl: tabUrl || existing?.tabUrl || '',
    method: scanMode === 'ui' ? 'ui' : 'api',
    elapsedMs: 0,
    courseTitle: existing?.courseTitle || '',
    totalCards: 0,
    isFlutter: true,
    semanticsCount: 0,
    files: existing?.files || [],
    schemaHint: null,
    error: '',
    updatedAt: Date.now()
  });

  setTabBadge(tabId, '...', '#2563eb');
  chrome.runtime.sendMessage({
    type: 'HSI_SCAN_UPDATE',
    tabId,
    data: tabScanCache.get(tabId)
  }).catch(() => {});

  acquireKeepAlive();
  try {
    await withTimeout(
      chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        files: ['content/hsi_preset.js']
      }),
      30000,
      'SCAN_INJECT_TIMEOUT'
    );

    const results = await withTimeout(
      chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        func: (opts) => window.__FileSwiftScanHsiEdu(opts),
        args: [{ includePdf, includeAudio, scanMode: scanMode || 'auto' }]
      }),
      120000,
      'SCAN_TIMEOUT'
    );

    const res = results?.[0]?.result;
    const finalState = {
      scanning: false,
      scanType: 'hsi',
      tabUrl: tabUrl || existing?.tabUrl || '',
      method: res?.method || 'api',
      elapsedMs: res?.elapsedMs || 0,
      courseTitle: res?.courseTitle || 'Materi HSI Edu',
      totalCards: res?.totalCards || (Array.isArray(res?.files) ? res.files.length : 0),
      isFlutter: Boolean(res?.isFlutter),
      semanticsCount: res?.semanticsCount || 0,
      files: Array.isArray(res?.files) ? res.files : [],
      schemaHint: res?.schemaHint || null,
      error: res ? '' : 'Tidak menerima hasil dari halaman.',
      updatedAt: Date.now()
    };

    setTabScanState(tabId, finalState);
    setTabBadge(tabId, finalState.files.length > 0 ? String(finalState.files.length) : '', '#059669');
    chrome.runtime.sendMessage({
      type: 'HSI_SCAN_UPDATE',
      tabId,
      data: finalState
    }).catch(() => {});

    return { started: true, data: finalState };
  } catch (err) {
    const failState = {
      scanning: false,
      scanType: 'hsi',
      tabUrl: tabUrl || existing?.tabUrl || '',
      method: scanMode === 'ui' ? 'ui' : 'api',
      elapsedMs: 0,
      courseTitle: '',
      totalCards: 0,
      isFlutter: false,
      semanticsCount: 0,
      files: [],
      schemaHint: null,
      error: err?.message === 'SCAN_TIMEOUT' ? 'Pemindaian HSI melebihi batas waktu. Coba ulangi.' : (err?.message || 'Gagal memindai halaman HSI.'),
      updatedAt: Date.now()
    };
    setTabScanState(tabId, failState);
    setTabBadge(tabId, '!', '#dc2626');
    chrome.runtime.sendMessage({
      type: 'HSI_SCAN_UPDATE',
      tabId,
      data: failState
    }).catch(() => {});
    return { started: false, reason: failState.error, data: failState };
  } finally {
    releaseKeepAlive();
  }
}

async function runSimanScanInBackground({ tabId, tabUrl, includeSemester = true, includeTahunan = true }) {
  const existing = tabScanCache.get(tabId);
  if (existing?.scanning) {
    return { started: false, reason: 'Pemindaian sedang berjalan di tab ini...' };
  }

  tabScanCache.set(tabId, {
    scanning: true,
    scanType: 'siman',
    tabUrl: tabUrl || existing?.tabUrl || '',
    method: 'siman-preset',
    elapsedMs: 0,
    courseTitle: existing?.courseTitle || 'SIMAN_Wasdal_Laporan',
    sectionsFound: 0,
    groupsFound: 0,
    files: existing?.tabUrl === tabUrl ? (existing?.files || []) : [],
    error: '',
    updatedAt: Date.now()
  });

  setTabBadge(tabId, '...', '#059669');
  chrome.runtime.sendMessage({
    type: 'SIMAN_SCAN_UPDATE',
    tabId,
    data: tabScanCache.get(tabId)
  }).catch(() => {});

  acquireKeepAlive();
  try {
    await withTimeout(
      chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        files: ['content/siman_preset.js']
      }),
      30000,
      'SCAN_INJECT_TIMEOUT'
    );

    const results = await withTimeout(
      chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        func: (opts) => window.__FileSwiftScanSimanWasdal(opts),
        args: [{ includeSemester: Boolean(includeSemester), includeTahunan: Boolean(includeTahunan) }]
      }),
      30000,
      'SCAN_TIMEOUT'
    );

    const res = results?.[0]?.result;
    const finalState = {
      scanning: false,
      scanType: 'siman',
      tabUrl: tabUrl || existing?.tabUrl || '',
      method: 'siman-preset',
      elapsedMs: res?.elapsedMs || 0,
      courseTitle: res?.courseTitle || 'SIMAN_Wasdal_Laporan',
      sectionsFound: res?.sectionsFound || 0,
      groupsFound: res?.groupsFound || 0,
      files: Array.isArray(res?.files) ? res.files : [],
      error: res ? '' : 'Tidak menerima hasil dari halaman SIMAN.',
      updatedAt: Date.now()
    };

    setTabScanState(tabId, finalState);
    setTabBadge(tabId, finalState.files.length > 0 ? String(finalState.files.length) : '', '#059669');
    chrome.runtime.sendMessage({
      type: 'SIMAN_SCAN_UPDATE',
      tabId,
      data: finalState
    }).catch(() => {});

    return { started: true, data: finalState };
  } catch (err) {
    const failState = {
      scanning: false,
      scanType: 'siman',
      tabUrl: tabUrl || existing?.tabUrl || '',
      method: 'siman-preset',
      elapsedMs: 0,
      courseTitle: '',
      sectionsFound: 0,
      groupsFound: 0,
      files: [],
      error: err?.message === 'SCAN_TIMEOUT' ? 'Pemindaian SIMAN melebihi batas waktu. Coba ulangi.' : (err?.message || 'Gagal memindai tab Laporan SIMAN.'),
      updatedAt: Date.now()
    };
    setTabScanState(tabId, failState);
    setTabBadge(tabId, '!', '#dc2626');
    chrome.runtime.sendMessage({
      type: 'SIMAN_SCAN_UPDATE',
      tabId,
      data: failState
    }).catch(() => {});
    return { started: false, reason: failState.error, data: failState };
  } finally {
    releaseKeepAlive();
  }
}

async function runSimanDownloadInBackground({ tabId, items, useZip = false, subfolder = '', categoryFilter = 'excel', concurrency = 5 }) {
  if (batchState.running) {
    return { started: false, reason: 'Unduhan lain sedang berjalan.' };
  }
  const safeItems = Array.isArray(items) ? items.filter((it) => it?.simanMeta) : [];
  if (typeof tabId !== 'number' || safeItems.length === 0) {
    return { started: false, reason: 'Tidak ada item Excel SIMAN valid untuk diunduh.' };
  }

  const shouldZip = Boolean(useZip) && safeItems.length >= 2;
  const safeConcurrency = Math.min(Math.max(parseInt(concurrency, 10) || 5, 1), 6);
  const zipFilename = shouldZip ? buildZipFilename(subfolder || 'SIMAN_Wasdal', categoryFilter || 'excel') : '';

  batchState = {
    running: true,
    cancelled: false,
    mode: shouldZip ? 'zip' : 'individual',
    phase: 'fetching',
    total: safeItems.length,
    completed: 0,
    failed: 0,
    inProgress: 1,
    bytesDownloaded: 0,
    currentTitle: safeItems[0]?.title || '',
    zipFilename,
    zipPackedCount: 0,
    fallbackCount: 0,
    turboCount: 0,
    uiClickCount: 0,
    simanTabId: tabId,
    errors: []
  };
  broadcastProgress();

  acquireKeepAlive();
  let pollTimer = null;
  try {
    await withTimeout(
      chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        files: ['lib/zip_builder.js', 'content/siman_preset.js']
      }),
      30000,
      'SIMAN_INJECT_TIMEOUT'
    );

    pollTimer = setInterval(() => {
      if (!batchState.running || batchState.simanTabId !== tabId) return;
      chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        func: () => (window.__FileSwiftSimanProgress ? { ...window.__FileSwiftSimanProgress } : null)
      }).then((res) => {
        const p = res?.[0]?.result;
        if (!p || !batchState.running) return;
        batchState.phase = p.phase || batchState.phase;
        batchState.completed = p.completed ?? batchState.completed;
        batchState.failed = p.failed ?? batchState.failed;
        batchState.inProgress = p.inProgress ?? batchState.inProgress;
        batchState.bytesDownloaded = p.bytesDownloaded ?? batchState.bytesDownloaded;
        batchState.currentTitle = p.currentTitle || batchState.currentTitle;
        batchState.zipPackedCount = p.zipPackedCount ?? batchState.zipPackedCount;
        batchState.turboCount = p.turboCount ?? batchState.turboCount;
        batchState.uiClickCount = p.uiClickCount ?? batchState.uiClickCount;
        broadcastProgress();
      }).catch(() => {});
    }, 250);

    const execTimeout = Math.max(180000, safeItems.length * 30000);
    const results = await withTimeout(
      chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        func: (opts) => window.__FileSwiftDownloadSimanWasdal(opts),
        args: [{ items: safeItems, useZip: shouldZip, zipFilename, concurrency: safeConcurrency }]
      }),
      execTimeout,
      'SIMAN_DOWNLOAD_TIMEOUT'
    );

    const finalRes = results?.[0]?.result;
    if (finalRes) {
      batchState.completed = finalRes.completed ?? batchState.completed;
      batchState.failed = finalRes.failed ?? batchState.failed;
      batchState.bytesDownloaded = finalRes.bytesDownloaded ?? batchState.bytesDownloaded;
      batchState.zipPackedCount = finalRes.zipPackedCount ?? batchState.zipPackedCount;
      batchState.turboCount = finalRes.turboCount ?? batchState.turboCount;
      batchState.uiClickCount = finalRes.uiClickCount ?? batchState.uiClickCount;
      batchState.cancelled = Boolean(batchState.cancelled || finalRes.cancelled);
      batchState.errors = Array.isArray(finalRes.errors) ? finalRes.errors : batchState.errors;
    } else {
      batchState.errors.push({ title: zipFilename || 'SIMAN Batch', error: 'NO_SIMAN_RESULT' });
    }
  } catch (err) {
    batchState.errors.push({ title: zipFilename || 'SIMAN Batch', error: err?.message || 'SIMAN_DOWNLOAD_ERROR' });
  } finally {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    releaseKeepAlive();
  }

  batchState.running = false;
  batchState.phase = 'done';
  batchState.inProgress = 0;
  batchState.currentTitle = '';
  batchState.simanTabId = null;
  broadcastProgress();
  return { started: true, state: { ...batchState } };
}

async function runUniversalScanInBackground({ tabId, tabUrl, autoExpand, skipTinyImages, deepResolve }) {
  const existing = tabScanCache.get(tabId);
  if (existing?.scanning) {
    return { started: false, reason: 'Pemindaian sedang berjalan di tab ini...' };
  }

  tabScanCache.set(tabId, {
    scanning: true,
    scanType: 'universal',
    tabUrl: tabUrl || existing?.tabUrl || '',
    method: deepResolve !== false ? 'universal-deep' : 'universal-fast',
    elapsedMs: 0,
    courseTitle: existing?.tabUrl === tabUrl ? (existing?.courseTitle || '') : '',
    strategiesUsed: [],
    isMoodle: false,
    isFlutterApp: false,
    expandedCount: 0,
    liveActive: false,
    files: existing?.tabUrl === tabUrl ? (existing?.files || []) : [],
    error: '',
    updatedAt: Date.now()
  });

  setTabBadge(tabId, '...', '#2563eb');
  chrome.runtime.sendMessage({
    type: 'UNIVERSAL_SCAN_UPDATE',
    tabId,
    data: tabScanCache.get(tabId)
  }).catch(() => {});

  acquireKeepAlive();
  try {
    await withTimeout(
      chrome.scripting.executeScript({
        target: { tabId },
        files: [
          'content/resolvers/url_utils.js',
          'content/resolvers/link_resolver.js',
          'content/resolvers/api_walker.js',
          'content/resolvers/course_crawler.js',
          'content/scanner.js'
        ]
      }),
      30000,
      'SCAN_INJECT_TIMEOUT'
    );

    const results = await withTimeout(
      chrome.scripting.executeScript({
        target: { tabId },
        func: (opts) => window.__FileSwiftUniversalScan(opts),
        args: [{
          autoExpand: Boolean(autoExpand),
          skipTinyImages: skipTinyImages !== false,
          deepResolve: deepResolve !== false
        }]
      }),
      120000,
      'SCAN_TIMEOUT'
    );

    const res = results?.[0]?.result;
    let liveActive = false;
    let liveItems = [];
    try {
      const liveRes = await chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        func: () => (window.__FileSwiftGetLiveStatus ? window.__FileSwiftGetLiveStatus() : { active: false, items: [] })
      });
      if (liveRes?.[0]?.result) {
        liveActive = Boolean(liveRes[0].result.active);
        const rawLive = Array.isArray(liveRes[0].result.items) ? liveRes[0].result.items.slice(0, 500) : [];
        liveItems = rawLive.map(sanitizeLiveItem).filter(Boolean);
      }
    } catch {
      // ignore if live capture not initialized
    }

    const mergedMap = new Map();
    for (const f of [...(res?.files || []), ...liveItems]) {
      if (f?.url && !mergedMap.has(f.url)) {
        mergedMap.set(f.url, f);
      }
    }

    const finalFiles = Array.from(mergedMap.values());
    const finalState = {
      scanning: false,
      scanType: 'universal',
      tabUrl: tabUrl || existing?.tabUrl || '',
      method: deepResolve !== false ? 'universal-deep' : 'universal-fast',
      elapsedMs: res?.elapsedMs || 0,
      courseTitle: res?.courseTitle || '',
      strategiesUsed: Array.isArray(res?.strategiesUsed) ? res.strategiesUsed : [],
      isMoodle: Boolean(res?.isMoodle),
      sessionExpired: Boolean(res?.sessionExpired),
      isDashboard: Boolean(res?.isDashboard),
      pickerMode: res?.pickerMode || '',
      detectedCourses: Array.isArray(res?.detectedCourses) ? res.detectedCourses : [],
      protectedDownloadControls: res?.protectedDownloadControls || { count: 0, sampleLabel: '', hasCaptchaHint: false },
      blockedRelativePathsCount: res?.blockedRelativePathsCount || 0,
      isFlutterApp: Boolean(res?.isFlutterApp),
      expandedCount: res?.expandedCount || 0,
      resolvedLinksCount: res?.resolvedLinksCount || 0,
      indirectCandidatesCount: res?.indirectCandidatesCount || 0,
      candidatesTruncated: Boolean(res?.candidatesTruncated),
      apiEndpointsChecked: res?.apiEndpointsChecked || 0,
      liveActive,
      files: finalFiles,
      error: res ? '' : 'Tidak ada hasil dari pemindaian.',
      updatedAt: Date.now()
    };

    setTabScanState(tabId, finalState);
    setTabBadge(tabId, finalFiles.length > 0 ? String(finalFiles.length) : '', '#059669');
    chrome.runtime.sendMessage({
      type: 'UNIVERSAL_SCAN_UPDATE',
      tabId,
      data: finalState
    }).catch(() => {});

    return { started: true, data: finalState };
  } catch (err) {
    const failState = {
      scanning: false,
      scanType: 'universal',
      tabUrl: tabUrl || existing?.tabUrl || '',
      method: 'universal-deep',
      elapsedMs: 0,
      courseTitle: '',
      strategiesUsed: [],
      isMoodle: false,
      sessionExpired: false,
      isDashboard: false,
      detectedCourses: [],
      isFlutterApp: false,
      expandedCount: 0,
      liveActive: false,
      files: [],
      error: err?.message === 'SCAN_TIMEOUT' ? 'Pemindaian melebihi batas waktu (2 menit). Coba pindai ulang.' : (err?.message || 'Gagal memindai halaman aktif.'),
      updatedAt: Date.now()
    };
    setTabScanState(tabId, failState);
    setTabBadge(tabId, '!', '#dc2626');
    chrome.runtime.sendMessage({
      type: 'UNIVERSAL_SCAN_UPDATE',
      tabId,
      data: failState
    }).catch(() => {});
    return { started: false, reason: failState.error, data: failState };
  } finally {
    releaseKeepAlive();
  }
}

async function runCourseBatchScanInBackground({ tabId, tabUrl, courses }) {
  const existing = tabScanCache.get(tabId);
  if (existing?.scanning) {
    return { started: false, reason: 'Pemindaian sedang berjalan di tab ini...' };
  }
  const safeCourses = Array.isArray(courses) ? courses.slice(0, 30) : [];
  const isCatalogBatch = safeCourses.length > 0 && safeCourses.every((c) => Boolean(c.isCatalog));
  if (safeCourses.length === 0) {
    return { started: false, reason: isCatalogBatch ? 'Pilih minimal 1 item katalog untuk dipindai.' : 'Pilih minimal 1 mata kuliah untuk dipindai.' };
  }

  tabScanCache.set(tabId, {
    ...(existing || {}),
    scanning: true,
    scanType: 'course-batch',
    tabUrl: tabUrl || existing?.tabUrl || '',
    method: 'course-batch',
    pickerMode: isCatalogBatch ? 'catalog' : (existing?.pickerMode || 'dashboard'),
    courseProgress: { done: 0, total: safeCourses.length, currentTitle: safeCourses[0]?.title || '', filesFound: 0, mode: isCatalogBatch ? 'catalog' : 'dashboard' },
    error: '',
    updatedAt: Date.now()
  });

  setTabBadge(tabId, '...', '#2563eb');
  chrome.runtime.sendMessage({
    type: 'UNIVERSAL_SCAN_UPDATE',
    tabId,
    data: tabScanCache.get(tabId)
  }).catch(() => {});

  acquireKeepAlive();
  try {
    await withTimeout(
      chrome.scripting.executeScript({
        target: { tabId },
        files: [
          'content/resolvers/url_utils.js',
          'content/resolvers/link_resolver.js',
          'content/resolvers/course_crawler.js'
        ]
      }),
      30000,
      'SCAN_INJECT_TIMEOUT'
    );

    const results = await withTimeout(
      chrome.scripting.executeScript({
        target: { tabId },
        func: (list) => window.__FileSwiftCourseCrawler.scanSelectedCourses(list),
        args: [safeCourses]
      }),
      240000,
      'SCAN_TIMEOUT'
    );

    const res = results?.[0]?.result;
    const files = Array.isArray(res?.files) ? res.files : [];
    const finalState = {
      ...(tabScanCache.get(tabId) || {}),
      scanning: false,
      scanType: 'course-batch',
      tabUrl: tabUrl || existing?.tabUrl || '',
      method: 'course-batch',
      elapsedMs: res?.elapsedMs || 0,
      scannedCourses: res?.scannedCourses || 0,
      totalCourses: res?.totalCourses || safeCourses.length,
      pickerMode: res?.mode || (isCatalogBatch ? 'catalog' : (existing?.pickerMode || 'dashboard')),
      protectedDetailCount: res?.protectedDetailCount || 0,
      protectedSampleLabel: res?.protectedSampleLabel || '',
      cancelled: Boolean(res?.cancelled),
      sessionExpired: Boolean(res?.sessionExpired),
      strategiesUsed: Array.isArray(res?.strategiesUsed) ? res.strategiesUsed : [isCatalogBatch ? 'Katalog Detail (1-Hop)' : 'Dashboard LMS'],
      isDashboard: true,
      detectedCourses: existing?.detectedCourses || safeCourses,
      files,
      error: res ? '' : (isCatalogBatch ? 'Tidak menerima hasil pemindaian katalog.' : 'Tidak menerima hasil pemindaian mata kuliah.'),
      updatedAt: Date.now()
    };

    setTabScanState(tabId, finalState);
    setTabBadge(tabId, files.length > 0 ? String(files.length) : '', '#059669');
    chrome.runtime.sendMessage({
      type: 'UNIVERSAL_SCAN_UPDATE',
      tabId,
      data: finalState
    }).catch(() => {});

    return { started: true, data: finalState };
  } catch (err) {
    const failState = {
      ...(tabScanCache.get(tabId) || {}),
      scanning: false,
      scanType: 'course-batch',
      error: err?.message === 'SCAN_TIMEOUT' ? 'Pemindaian mata kuliah melebihi batas waktu (4 menit). Coba pilih lebih sedikit mata kuliah.' : (err?.message || 'Gagal memindai mata kuliah terpilih.'),
      updatedAt: Date.now()
    };
    setTabScanState(tabId, failState);
    setTabBadge(tabId, '!', '#dc2626');
    chrome.runtime.sendMessage({
      type: 'UNIVERSAL_SCAN_UPDATE',
      tabId,
      data: failState
    }).catch(() => {});
    return { started: false, reason: failState.error, data: failState };
  } finally {
    releaseKeepAlive();
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get('settings');
  if (!existing.settings) {
    await chrome.storage.local.set({ settings: DEFAULT_SETTINGS });
  }
});

/**
 * Sanitize a path segment (folder name or file name) safely across Windows/macOS/Linux.
 */
function sanitizeSegment(name, maxLen = 140) {
  if (!name || typeof name !== 'string') return '';
  let clean = name
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
    .replace(/\.+/g, (m) => (m.length > 1 ? '.' : m))
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');

  // Prevent reserved Windows filenames
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(clean)) {
    clean = '_' + clean;
  }

  if (clean.length > maxLen) {
    clean = clean.slice(0, maxLen).trim();
  }
  return clean;
}

function sanitizeSubfolder(subfolder) {
  if (!subfolder || typeof subfolder !== 'string') return '';
  const parts = subfolder
    .split(/[\\/]+/)
    .map((seg) => seg.trim())
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .map((seg) => sanitizeSegment(seg, 80))
    .filter(Boolean);
  return parts.join('/');
}

function extractFilenameFromUrl(rawUrl, fallbackExt = '') {
  try {
    const u = new URL(rawUrl);
    const segments = u.pathname.split('/').filter(Boolean);
    let last = segments.length ? decodeURIComponent(segments[segments.length - 1]) : 'file';
    last = sanitizeSegment(last, 120) || 'file';
    if (fallbackExt && !last.toLowerCase().endsWith('.' + fallbackExt.toLowerCase())) {
      const hasExt = /\.[a-z0-9]{2,5}$/i.test(last);
      if (!hasExt) last += '.' + fallbackExt.toLowerCase();
    }
    return last;
  } catch {
    return 'file' + (fallbackExt ? '.' + fallbackExt.toLowerCase() : '');
  }
}

function buildTargetPath(item, subfolder, namingMode, usedNames) {
  const ext = (item.ext || '').replace(/^\./, '').toLowerCase();
  let baseName = '';

  if (namingMode === 'original') {
    baseName = extractFilenameFromUrl(item.url, ext);
  } else {
    const cleanTitle = sanitizeSegment(item.title || '', 130);
    if (cleanTitle) {
      baseName = cleanTitle;
      if (ext && !baseName.toLowerCase().endsWith('.' + ext)) {
        baseName += '.' + ext;
      }
    } else {
      baseName = extractFilenameFromUrl(item.url, ext);
    }
  }

  if (!baseName) {
    baseName = 'download' + (ext ? '.' + ext : '');
  }

  // Deduplicate filenames within the same batch
  let candidate = baseName;
  let counter = 2;
  const dotIdx = baseName.lastIndexOf('.');
  const stem = dotIdx > 0 ? baseName.slice(0, dotIdx) : baseName;
  const suffix = dotIdx > 0 ? baseName.slice(dotIdx) : '';

  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${stem} (${counter})${suffix}`;
    counter++;
  }
  usedNames.add(candidate.toLowerCase());

  const cleanFolder = sanitizeSubfolder(subfolder);
  return cleanFolder ? `${cleanFolder}/${candidate}` : candidate;
}

function broadcastProgress() {
  chrome.runtime.sendMessage({
    type: 'DOWNLOAD_PROGRESS',
    state: { ...batchState }
  }).catch(() => {
    // Popup might be closed; ignore safely.
  });
}

chrome.downloads.onChanged.addListener((delta) => {
  const entry = activeDownloadMap.get(delta.id);
  if (!entry) return;

  if (delta.state && (delta.state.current === 'complete' || delta.state.current === 'interrupted')) {
    activeDownloadMap.delete(delta.id);
    if (delta.state.current === 'complete') {
      entry.resolve({ ok: true });
    } else {
      const reason = delta.error?.current || 'INTERRUPTED';
      entry.resolve({ ok: false, error: reason });
    }
  }
});

function downloadSingleFile(url, filename, { checkBatchCancel = false, timeoutMs = 600000 } = {}) {
  return new Promise((resolve) => {
    if (checkBatchCancel && batchState.cancelled) {
      resolve({ ok: false, error: 'CANCELLED' });
      return;
    }

    const options = {
      url,
      conflictAction: 'uniquify',
      saveAs: false
    };
    if (filename) {
      options.filename = filename;
    }

    chrome.downloads.download(options, (downloadId) => {
      if (chrome.runtime.lastError || typeof downloadId !== 'number') {
        resolve({
          ok: false,
          error: chrome.runtime.lastError?.message || 'DOWNLOAD_START_FAILED'
        });
        return;
      }

      // Safety timeout (default 10 minutes) so queue never hangs indefinitely even on large videos/slow disks
      const timeoutId = setTimeout(() => {
        if (activeDownloadMap.has(downloadId)) {
          activeDownloadMap.delete(downloadId);
          resolve({ ok: false, error: 'TIMEOUT' });
        }
      }, timeoutMs);

      activeDownloadMap.set(downloadId, {
        isBatch: Boolean(checkBatchCancel),
        resolve: (result) => {
          clearTimeout(timeoutId);
          resolve(result);
        }
      });
    });
  });
}

async function ensureOffscreenDocument() {
  const offscreenUrl = chrome.runtime.getURL('offscreen/zipper.html');
  if (typeof chrome.runtime.getContexts === 'function') {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [offscreenUrl]
    });
    if (contexts.length > 0) return;
  }
  try {
    await chrome.offscreen.createDocument({
      url: 'offscreen/zipper.html',
      reasons: ['BLOBS'],
      justification: 'Create local ZIP archive Blob for batch downloads'
    });
  } catch (err) {
    // Ignore if already exists in older Chrome versions without getContexts
    if (!String(err?.message || '').includes('Only a single offscreen')) {
      throw err;
    }
  }
}

async function closeOffscreenDocument() {
  try {
    await chrome.offscreen.closeDocument();
  } catch {
    // Ignore if already closed
  }
}

function buildZipFilename(subfolder, categoryFilter = 'all') {
  const catLabel =
    categoryFilter && categoryFilter !== 'all' ? CATEGORY_FOLDER_LABELS[categoryFilter] || '' : '';

  const cleanFolder = sanitizeSubfolder(subfolder);
  if (cleanFolder) {
    const leaf = cleanFolder.split('/').pop() || 'FileSwift_Bundle';
    const stem = leaf.replace(/\.zip$/i, '').trim() || 'FileSwift_Bundle';
    if (catLabel) {
      const alreadyTagged = new RegExp(`(?:^|[\\s\\-_])${catLabel}$`, 'i').test(stem);
      if (!alreadyTagged) {
        const suffix = ` - ${catLabel}`;
        const trimmedStem = sanitizeSegment(stem, Math.max(20, 120 - suffix.length)) || 'FileSwift_Bundle';
        return `${trimmedStem}${suffix}.zip`;
      }
    }
    return `${sanitizeSegment(stem, 120)}.zip`;
  }
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const prefix = catLabel ? `FileSwift_${catLabel}` : 'FileSwift_Bundle';
  return `${prefix}_${y}${m}${d}_${hh}${mm}.zip`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeHttpUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function buildLinksHtml(linkItems, heading = 'Daftar Tautan Materi') {
  const safeItems = (linkItems || []).filter((it) => it?.url && isSafeHttpUrl(it.url));
  const groups = new Map();
  for (const it of safeItems) {
    const g = (it.courseName || '').trim() || 'Tautan Materi';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(it);
  }

  let sectionsHtml = '';
  for (const [groupName, list] of groups.entries()) {
    const showGroupHead = groups.size > 1 || groupName !== 'Tautan Materi';
    const rowsHtml = list
      .map((it, idx) => {
        const isYt = it.ext === 'youtube' || /youtube\.com|youtu\.be/i.test(it.url);
        const badge = isYt
          ? '<span class="badge yt">YouTube</span>'
          : '<span class="badge web">Tautan</span>';
        const safeUrl = escapeHtml(it.url);
        const safeTitle = escapeHtml(it.title || it.url);
        const safeHost = escapeHtml(it.host || '');
        return `<li><div class="row"><span class="num">${idx + 1}.</span>${badge}<div class="info"><a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${safeTitle}</a><div class="url">${safeHost ? `${safeHost} &bull; ` : ''}${safeUrl}</div></div></div></li>`;
      })
      .join('\n');
    sectionsHtml += `<section>${showGroupHead ? `<h2>${escapeHtml(groupName)} (${list.length})</h2>` : ''}<ul>${rowsHtml}</ul></section>`;
  }

  const generatedAt = escapeHtml(new Date().toLocaleString('id-ID'));
  return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(heading)} — FileSwift</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 24px; }
  .wrap { max-width: 860px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 22px 26px; }
  h1 { font-size: 20px; margin: 0 0 6px; }
  .meta { font-size: 12px; color: #64748b; margin-bottom: 18px; }
  h2 { font-size: 15px; margin: 18px 0 8px; padding-bottom: 4px; border-bottom: 1px solid #e2e8f0; color: #1e293b; }
  ul { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
  li { border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; background: #f8fafc; }
  .row { display: flex; align-items: flex-start; gap: 10px; }
  .num { font-weight: 700; color: #64748b; min-width: 22px; }
  .badge { font-size: 10px; font-weight: 700; text-transform: uppercase; padding: 2px 7px; border-radius: 999px; flex-shrink: 0; margin-top: 2px; }
  .badge.yt { background: #fee2e2; color: #b91c1c; }
  .badge.web { background: #e0e7ff; color: #3730a3; }
  .info { min-width: 0; flex: 1; }
  a { color: #1d4ed8; font-weight: 600; text-decoration: none; word-break: break-word; }
  a:hover { text-decoration: underline; }
  .url { font-size: 11px; color: #64748b; margin-top: 3px; word-break: break-all; }
</style>
</head>
<body>
<div class="wrap">
  <h1>${escapeHtml(heading)}</h1>
  <div class="meta">Diekspor lokal oleh FileSwift • ${safeItems.length} tautan • ${generatedAt}</div>
  ${sectionsHtml}
</div>
</body>
</html>`;
}

function buildLinksTxt(linkItems, heading = 'Daftar Tautan Materi') {
  const safeItems = (linkItems || []).filter((it) => it?.url && isSafeHttpUrl(it.url));
  const groups = new Map();
  for (const it of safeItems) {
    const g = (it.courseName || '').trim() || 'Tautan Materi';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(it);
  }
  const lines = [`=== ${heading} (${safeItems.length} tautan) ===`, ''];
  for (const [groupName, list] of groups.entries()) {
    if (groups.size > 1 || groupName !== 'Tautan Materi') {
      lines.push(`[${groupName}]`);
    }
    list.forEach((it, idx) => {
      const tag = it.ext === 'youtube' || /youtube\.com|youtu\.be/i.test(it.url) ? '[YouTube]' : '[Tautan]';
      lines.push(`${idx + 1}. ${tag} ${it.title || 'Tautan'}`);
      lines.push(`   ${it.url}`);
    });
    lines.push('');
  }
  return lines.join('\r\n');
}

function utf8ToDataUrl(content, mimeType) {
  const bytes = new TextEncoder().encode(content);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `data:${mimeType};charset=utf-8;base64,${btoa(binary)}`;
}

async function runBatchDownload({ items, subfolder, concurrency, namingMode }) {
  if (batchState.running) {
    return { started: false, reason: 'Batch download sedang berjalan.' };
  }

  const safeConcurrency = Math.min(Math.max(parseInt(concurrency, 10) || 4, 1), 6);
  const usedNames = new Set();

  const binaryItems = items.filter((it) => it.category !== 'link');
  const linkItems = items.filter((it) => it.category === 'link');

  const distinctCourses = new Set(items.map((it) => (it.courseName || '').trim()).filter(Boolean));
  const groupByCourse = distinctCourses.size > 1;

  const queue = binaryItems.map((item) => {
    const courseSeg = groupByCourse && item.courseName ? sanitizeSegment(item.courseName, 80) : '';
    const itemFolder = courseSeg ? (subfolder ? `${subfolder}/${courseSeg}` : courseSeg) : subfolder;
    return {
      item,
      url: item.url,
      targetPath: buildTargetPath(item, itemFolder, namingMode, usedNames)
    };
  });

  // Export any selected Tautan (YouTube / external links) locally as Daftar_Tautan.html + Daftar_Tautan.txt
  if (linkItems.length > 0) {
    const heading = sanitizeSubfolder(subfolder) || 'Daftar Tautan Materi';
    const cleanSub = sanitizeSubfolder(subfolder);
    const htmlPath = cleanSub ? `${cleanSub}/Daftar_Tautan.html` : 'Daftar_Tautan.html';
    const txtPath = cleanSub ? `${cleanSub}/Daftar_Tautan.txt` : 'Daftar_Tautan.txt';
    queue.push({
      item: { title: 'Daftar_Tautan.html' },
      url: utf8ToDataUrl(buildLinksHtml(linkItems, heading), 'text/html'),
      targetPath: htmlPath
    });
    queue.push({
      item: { title: 'Daftar_Tautan.txt' },
      url: utf8ToDataUrl(buildLinksTxt(linkItems, heading), 'text/plain'),
      targetPath: txtPath
    });
  }

  batchState = {
    running: true,
    cancelled: false,
    mode: 'individual',
    phase: 'saving',
    total: queue.length,
    completed: 0,
    failed: 0,
    inProgress: 0,
    bytesDownloaded: 0,
    zipFilename: '',
    zipPackedCount: 0,
    fallbackCount: 0,
    errors: []
  };
  broadcastProgress();

  let cursor = 0;

  async function worker() {
    while (cursor < queue.length && !batchState.cancelled) {
      const currentIdx = cursor++;
      const job = queue[currentIdx];
      batchState.inProgress++;
      broadcastProgress();

      const res = await downloadSingleFile(job.url, job.targetPath, { checkBatchCancel: true });

      batchState.inProgress--;
      if (res.ok) {
        batchState.completed++;
      } else if (!batchState.cancelled) {
        batchState.failed++;
        batchState.errors.push({
          title: job.item.title || job.targetPath,
          error: res.error
        });
      }
      broadcastProgress();
    }
  }

  acquireKeepAlive();
  try {
    const workers = [];
    for (let i = 0; i < Math.min(safeConcurrency, queue.length); i++) {
      workers.push(worker());
    }
    await Promise.all(workers);
  } finally {
    releaseKeepAlive();
  }

  batchState.running = false;
  batchState.phase = 'done';
  batchState.inProgress = 0;
  broadcastProgress();
  return { started: true, state: { ...batchState } };
}

function buildZipJobs(items, { subfolder = '', namingMode = 'title', zipGroupByCategory = true } = {}) {
  const binaryItems = items.filter((it) => it.category !== 'link');
  const linkItems = items.filter((it) => it.category === 'link');

  const distinctCats = new Set(items.map((it) => it.category || 'other'));
  const shouldGroupCat = Boolean(zipGroupByCategory) && distinctCats.size > 1;

  const distinctCourses = new Set(items.map((it) => (it.courseName || '').trim()).filter(Boolean));
  const shouldGroupCourse = distinctCourses.size > 1;

  const usedZipNamesByFolder = new Map();
  const usedFallbackNames = new Set();

  const jobs = binaryItems.map((item) => {
    const courseFolder = shouldGroupCourse && item.courseName ? sanitizeSegment(item.courseName, 80) : '';
    const catFolder = shouldGroupCat ? (CATEGORY_FOLDER_LABELS[item.category] || 'Lainnya') : '';
    const folderPrefix = [courseFolder, catFolder].filter(Boolean).join('/');
    if (!usedZipNamesByFolder.has(folderPrefix)) {
      usedZipNamesByFolder.set(folderPrefix, new Set());
    }
    const flatFileName = buildTargetPath(item, '', namingMode, usedZipNamesByFolder.get(folderPrefix));
    const entryPath = folderPrefix ? `${folderPrefix}/${flatFileName}` : flatFileName;

    const fbFolder = courseFolder ? (subfolder ? `${subfolder}/${courseFolder}` : courseFolder) : subfolder;
    const fallbackPath = buildTargetPath(item, fbFolder, namingMode, usedFallbackNames);
    return {
      item,
      url: item.url,
      ext: (item.ext || '').replace(/^\./, '').toLowerCase(),
      entryPath,
      fallbackPath
    };
  });

  // Pack Tautan (YouTube / external material links) locally as Daftar_Tautan.html + Daftar_Tautan.txt (0 external fetches!)
  if (linkItems.length > 0) {
    if (shouldGroupCourse) {
      const byCourse = new Map();
      for (const it of linkItems) {
        const key = (it.courseName || '').trim() || 'Tautan';
        if (!byCourse.has(key)) byCourse.set(key, []);
        byCourse.get(key).push(it);
      }
      for (const [courseLabel, list] of byCourse.entries()) {
        const courseFolder = sanitizeSegment(courseLabel, 80) || 'Tautan';
        const catFolder = shouldGroupCat ? 'Tautan' : '';
        const prefix = [courseFolder, catFolder].filter(Boolean).join('/');
        jobs.push({
          item: { title: `${courseLabel} - Daftar_Tautan.html`, category: 'link' },
          inlineText: buildLinksHtml(list, `Daftar Tautan — ${courseLabel}`),
          ext: 'html',
          entryPath: `${prefix}/Daftar_Tautan.html`,
          fallbackPath: `${prefix}/Daftar_Tautan.html`
        });
        jobs.push({
          item: { title: `${courseLabel} - Daftar_Tautan.txt`, category: 'link' },
          inlineText: buildLinksTxt(list, `Daftar Tautan — ${courseLabel}`),
          ext: 'txt',
          entryPath: `${prefix}/Daftar_Tautan.txt`,
          fallbackPath: `${prefix}/Daftar_Tautan.txt`
        });
      }
    } else {
      const heading = sanitizeSubfolder(subfolder) || 'Daftar Tautan Materi';
      const prefix = shouldGroupCat ? 'Tautan' : '';
      const htmlEntry = prefix ? `${prefix}/Daftar_Tautan.html` : 'Daftar_Tautan.html';
      const txtEntry = prefix ? `${prefix}/Daftar_Tautan.txt` : 'Daftar_Tautan.txt';
      jobs.push({
        item: { title: 'Daftar_Tautan.html', category: 'link' },
        inlineText: buildLinksHtml(linkItems, heading),
        ext: 'html',
        entryPath: htmlEntry,
        fallbackPath: htmlEntry
      });
      jobs.push({
        item: { title: 'Daftar_Tautan.txt', category: 'link' },
        inlineText: buildLinksTxt(linkItems, heading),
        ext: 'txt',
        entryPath: txtEntry,
        fallbackPath: txtEntry
      });
    }
  }

  return jobs;
}

async function runZipDownload({ items, subfolder, categoryFilter = 'all', concurrency, namingMode, zipGroupByCategory = true }) {
  if (batchState.running) {
    return { started: false, reason: 'Unduhan lain sedang berjalan.' };
  }

  const safeConcurrency = Math.min(Math.max(parseInt(concurrency, 10) || 4, 1), 6);
  const zipFilename = buildZipFilename(subfolder, categoryFilter);
  const jobs = buildZipJobs(items, { subfolder, namingMode, zipGroupByCategory });

  batchState = {
    running: true,
    cancelled: false,
    mode: 'zip',
    phase: 'fetching',
    total: jobs.length,
    completed: 0,
    failed: 0,
    inProgress: 0,
    bytesDownloaded: 0,
    zipFilename,
    zipPackedCount: 0,
    fallbackCount: 0,
    errors: []
  };
  broadcastProgress();

  let blobUrl = '';
  let failedItems = [];
  const allBinaryFallback = () =>
    jobs
      .filter((j) => typeof j.inlineText !== 'string' && j.item?.url)
      .map((j) => ({ item: j.item, targetPath: j.fallbackPath, error: 'ZIP_FALLBACK' }));

  acquireKeepAlive();
  try {
    await ensureOffscreenDocument();

    const zipRes = await chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'BUILD_ZIP',
      payload: {
        jobs,
        concurrency: safeConcurrency
      }
    });

    if (batchState.cancelled || zipRes?.cancelled) {
      batchState.cancelled = true;
    } else if (zipRes?.ok && zipRes.blobUrl) {
      blobUrl = zipRes.blobUrl;
      failedItems = Array.isArray(zipRes.failedItems) ? zipRes.failedItems : [];

      batchState.phase = 'saving';
      batchState.zipPackedCount = zipRes.totalPacked || 0;
      batchState.bytesDownloaded = zipRes.bytesDownloaded || batchState.bytesDownloaded;
      broadcastProgress();

      const saveRes = await downloadSingleFile(blobUrl, zipFilename, { checkBatchCancel: true, timeoutMs: 600000 });
      if (!saveRes.ok && !batchState.cancelled) {
        batchState.errors.push({ title: zipFilename, error: saveRes.error });
        batchState.zipPackedCount = 0;
        // Fallback to downloading all binary files individually when ZIP save fails
        failedItems = allBinaryFallback();
      }
    } else {
      failedItems = Array.isArray(zipRes?.failedItems) && zipRes.failedItems.length > 0
        ? zipRes.failedItems
        : allBinaryFallback();
      if (failedItems.length === 0) {
        batchState.errors.push({ title: zipFilename, error: zipRes?.error || 'ZIP_FAILED' });
      }
    }
  } catch (err) {
    batchState.errors.push({ title: zipFilename, error: err?.message || 'OFFSCREEN_ERROR' });
    // Fallback to individual downloads for all items if offscreen failed before any packing
    if (!batchState.cancelled && batchState.zipPackedCount === 0) {
      failedItems = allBinaryFallback();
    }
  } finally {
    if (blobUrl) {
      await chrome.runtime.sendMessage({
        target: 'offscreen',
        type: 'REVOKE_BLOB_URL',
        blobUrl
      }).catch(() => {});
    }
    await closeOffscreenDocument();
  }

  // Graceful parallel fallback: download any CORS-blocked / failed items individually so 0 files are missed
  if (!batchState.cancelled && failedItems.length > 0) {
    batchState.phase = 'fallback';
    broadcastProgress();

    let fallbackOk = 0;
    let fallbackFail = 0;
    let fbCursor = 0;
    const fbConcurrency = Math.min(safeConcurrency, 4);

    async function fallbackWorker() {
      while (fbCursor < failedItems.length && !batchState.cancelled) {
        const f = failedItems[fbCursor++];
        if (!f?.item?.url) continue;
        const res = await downloadSingleFile(f.item.url, f.targetPath, { checkBatchCancel: true });
        if (res.ok) {
          fallbackOk++;
        } else if (!batchState.cancelled) {
          fallbackFail++;
          batchState.errors.push({ title: f.item.title || f.targetPath, error: res.error });
        }
        batchState.completed = batchState.zipPackedCount + fallbackOk;
        batchState.failed = fallbackFail;
        batchState.fallbackCount = fallbackOk;
        broadcastProgress();
      }
    }

    const fbWorkers = [];
    for (let i = 0; i < Math.min(fbConcurrency, failedItems.length); i++) {
      fbWorkers.push(fallbackWorker());
    }
    await Promise.all(fbWorkers);
  }

  releaseKeepAlive();
  batchState.running = false;
  batchState.phase = 'done';
  batchState.inProgress = 0;
  broadcastProgress();
  return { started: true, state: { ...batchState } };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'OFFSCREEN_ZIP_PROGRESS' && batchState.running && batchState.mode === 'zip') {
    const p = message.payload || {};
    batchState.phase = p.phase || batchState.phase;
    batchState.completed = p.completed ?? batchState.completed;
    batchState.failed = p.failed ?? batchState.failed;
    batchState.inProgress = p.inProgress ?? batchState.inProgress;
    batchState.bytesDownloaded = p.bytesDownloaded ?? batchState.bytesDownloaded;
    broadcastProgress();
    return false;
  }

  if (message?.type === 'START_BATCH_DOWNLOAD') {
    runBatchDownload(message.payload).then((result) => sendResponse(result));
    return true;
  }

  if (message?.type === 'START_ZIP_DOWNLOAD') {
    runZipDownload(message.payload).then((result) => sendResponse(result));
    return true;
  }

  if (message?.type === 'DOWNLOAD_SINGLE') {
    const { item, subfolder, namingMode, tabId } = message.payload;
    if (item?.simanMeta && typeof tabId === 'number') {
      runSimanDownloadInBackground({
        tabId,
        items: [item],
        useZip: false,
        subfolder: ''
      }).then((result) => {
        const ok = Boolean(result?.started && result?.state?.failed === 0 && !result?.state?.cancelled);
        sendResponse({ ok, error: result?.state?.errors?.[0]?.error || (ok ? '' : result?.reason || 'DOWNLOAD_FAILED') });
      });
      return true;
    }
    const targetPath = buildTargetPath(item, subfolder, namingMode, new Set());
    downloadSingleFile(item.url, targetPath, { checkBatchCancel: false }).then((res) => sendResponse(res));
    return true;
  }

  if (message?.type === 'CANCEL_BATCH_DOWNLOAD') {
    batchState.cancelled = true;
    if (typeof batchState.simanTabId === 'number') {
      chrome.scripting.executeScript({
        target: { tabId: batchState.simanTabId },
        world: 'MAIN',
        func: () => (window.__FileSwiftCancelSimanDownload ? window.__FileSwiftCancelSimanDownload() : { cancelled: true })
      }).catch(() => {});
    }
    if (batchState.mode === 'zip' && batchState.simanTabId == null) {
      chrome.runtime.sendMessage({ target: 'offscreen', type: 'CANCEL_ZIP' }).catch(() => {});
    }
    // Actively cancel all in-flight batch downloads in Chrome
    for (const [dlId, entry] of activeDownloadMap.entries()) {
      if (entry?.isBatch) {
        try {
          chrome.downloads?.cancel?.(dlId, () => {});
        } catch {
          // ignore
        }
      }
    }
    broadcastProgress();
    sendResponse({ ok: true });
    return false;
  }

  if (message?.type === 'GET_BATCH_STATUS') {
    sendResponse({ state: { ...batchState } });
    return false;
  }

  if (message?.type === 'START_HSI_SCAN') {
    runHsiScanInBackground(message.payload).then((result) => sendResponse(result));
    return true;
  }

  if (message?.type === 'START_SIMAN_SCAN') {
    runSimanScanInBackground(message.payload).then((result) => sendResponse(result));
    return true;
  }

  if (message?.type === 'START_SIMAN_DOWNLOAD') {
    runSimanDownloadInBackground(message.payload).then((result) => sendResponse(result));
    return true;
  }

  if (message?.type === 'START_UNIVERSAL_SCAN') {
    runUniversalScanInBackground(message.payload).then((result) => sendResponse(result));
    return true;
  }

  if (message?.type === 'START_COURSE_BATCH_SCAN') {
    runCourseBatchScanInBackground(message.payload).then((result) => sendResponse(result));
    return true;
  }

  if (message?.type === 'CANCEL_COURSE_SCAN') {
    const targetTabId = message.tabId;
    if (typeof targetTabId === 'number') {
      chrome.scripting.executeScript({
        target: { tabId: targetTabId },
        func: () => (window.__FileSwiftCancelCourseScan ? window.__FileSwiftCancelCourseScan() : { cancelled: true })
      }).catch(() => {});
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message?.type === 'COURSE_SCAN_PROGRESS') {
    const senderTabId = sender?.tab?.id;
    if (typeof senderTabId === 'number') {
      const prev = tabScanCache.get(senderTabId);
      if (prev?.scanning) {
        const updated = { ...prev, courseProgress: message.payload };
        tabScanCache.set(senderTabId, updated);
        chrome.runtime.sendMessage({
          type: 'UNIVERSAL_SCAN_UPDATE',
          tabId: senderTabId,
          data: updated
        }).catch(() => {});
      }
    }
    return false;
  }

  if (message?.type === 'GET_TAB_SCAN') {
    getTabScanState(message.tabId).then((cached) => sendResponse({ data: cached }));
    return true;
  }

  if (message?.type === 'SAVE_TAB_SCAN') {
    const { tabId, tabUrl, files, courseTitle } = message.payload || {};
    if (typeof tabId === 'number') {
      const prev = tabScanCache.get(tabId) || {};
      setTabScanState(tabId, {
        ...prev,
        scanning: false,
        tabUrl: tabUrl || prev.tabUrl || '',
        courseTitle: courseTitle || prev.courseTitle || '',
        files: Array.isArray(files) ? files : [],
        updatedAt: Date.now()
      });
      setTabBadge(tabId, files?.length ? String(files.length) : '', '#059669');
    }
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
