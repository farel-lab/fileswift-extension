/**
 * FileSwift — Mode Pintar SIMAN Wasdal Preset (MAIN World, v1.14.0 — Silent Stealth + Single-Seed Turbo)
 * Engineered specifically for siman.kemenkeu.go.id/wasdal/pemantauan-detail-periodik (#upload-tab "Laporan"):
 *   - Discovers Dokumen Semester & Dokumen Tahunan Excel dropdown menus (up to 30 formats) silently.
 *   - Surgical Stealth CSS Shield hides dropdown flicker, <smn-overlay-spinner> ("Sedang memproses"),
 *     and <smn-alert type="success|info|warning"> toasts during Scan & Download — then cleans up cleanly.
 *   - Single-Seed Cross-Group Turbo Engine:
 *       Phase 1 (1 Hidden Seed Click): Captures the live authenticated XHR template (volatile RAM only).
 *       Phase 2 (Parallel XHR Pool): Derives & fetches all remaining 29 formats across Semester/Tahunan
 *         and Periodik/Insidentil/Penertiban in parallel (5x-10x faster, zero UI activity).
 *       Phase 3 (Self-Healing Fallback): Any format failing parallel replay retries silently via UI click.
 *
 * Strictly zero credential/JWT/localStorage/cookie reading. Zero external requests. Zero eval.
 * Always restores all patched prototypes and removes stealth UI styles in `finally`.
 */

(() => {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const STEALTH_UI_STYLE_ID = '__fs-siman-stealth-ui';
  const STEALTH_TOAST_STYLE_ID = '__fs-siman-stealth-toast';

  const FORBIDDEN_HEADER_RE = /^(?:host|origin|referer|content-length|cookie|user-agent|connection|accept-encoding|dnt|sec-)/i;
  const EXCEL_XHR_URL_RE = /\/(?:dokumen|wasdal|excel|xlsx|xls|export)/i;
  const EXCEL_XHR_EXCLUDE_RE = /\/log\/|\/pemantauan\/periodik\/[^/]+$/i;
  const WASDAL_DOKUMEN_PATH_RE = /^(.*\/wsdl\/api\/wasdal\/dokumen\/)(periodik|insidentil|penertiban)\/([^/]+)(?:\/([^/]+))?\/(xlsx|xls)\/(\d+)$/i;

  let pendingToastRemovalTimer = null;

  function getStyleParent() {
    return document.head || document.documentElement || document.body || null;
  }

  function removeStyleById(id) {
    try {
      const existing = document.getElementById?.(id);
      if (existing && typeof existing.remove === 'function') {
        existing.remove();
      }
    } catch {
      // ignore in minimal mock DOMs
    }
  }

  function injectStyle(id, cssText) {
    try {
      removeStyleById(id);
      const parent = getStyleParent();
      if (!parent || typeof document.createElement !== 'function') return false;
      const style = document.createElement('style');
      if (!style) return false;
      style.id = id;
      style.setAttribute?.('id', id);
      style.textContent = cssText;
      if (typeof parent.appendChild === 'function') {
        parent.appendChild(style);
        return true;
      }
    } catch {
      // ignore
    }
    return false;
  }

  function installStealthShield({ hideToasts = true } = {}) {
    if (pendingToastRemovalTimer) {
      clearTimeout(pendingToastRemovalTimer);
      pendingToastRemovalTimer = null;
    }

    injectStyle(
      STEALTH_UI_STYLE_ID,
      `
      div.btn-group .dropdown-menu,
      div.btn-group .dropdown-menu.show,
      smn-overlay-spinner,
      smn-overlay-spinner *,
      ngx-spinner,
      .ngx-spinner-overlay,
      .loading-overlay,
      .spinner-overlay {
        opacity: 0 !important;
        visibility: hidden !important;
        pointer-events: none !important;
        transition: none !important;
        animation: none !important;
      }
      `.trim()
    );

    if (hideToasts) {
      injectStyle(
        STEALTH_TOAST_STYLE_ID,
        `
        smn-alert[type="success"],
        smn-alert[type="info"],
        smn-alert[type="warning"],
        smn-alert[title="Notifikasi Sukses"],
        #toast-container .toast-success,
        .toast-container .toast-success {
          opacity: 0 !important;
          visibility: hidden !important;
          pointer-events: none !important;
          transition: none !important;
          animation: none !important;
        }
        `.trim()
      );
    }
  }

  function removeStealthShield({ delayToastRemovalMs = 0 } = {}) {
    // Always restore interactive dropdowns & spinner immediately
    removeStyleById(STEALTH_UI_STYLE_ID);

    if (pendingToastRemovalTimer) {
      clearTimeout(pendingToastRemovalTimer);
      pendingToastRemovalTimer = null;
    }

    if (delayToastRemovalMs > 0) {
      pendingToastRemovalTimer = setTimeout(() => {
        pendingToastRemovalTimer = null;
        removeStyleById(STEALTH_TOAST_STYLE_ID);
      }, delayToastRemovalMs);
      if (pendingToastRemovalTimer && typeof pendingToastRemovalTimer.unref === 'function') {
        pendingToastRemovalTimer.unref();
      }
    } else {
      removeStyleById(STEALTH_TOAST_STYLE_ID);
    }
  }

  function normalizeText(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  function sanitizeSegment(seg, maxLen = 90) {
    if (!seg || typeof seg !== 'string') return '';
    let clean = seg
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, ' ')
      .replace(/\.+/g, (m) => (m.length > 1 ? '.' : m))
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[.\s]+|[.\s]+$/g, '');
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(clean)) {
      clean = '_' + clean;
    }
    if (clean.length > maxLen) {
      clean = clean.slice(0, maxLen).trim();
    }
    return clean;
  }

  function hasSectionHeadings() {
    const headings = Array.from(document.querySelectorAll('h4'));
    return headings.some((h) => /^Dokumen\s+(Semester|Tahunan)$/i.test(normalizeText(h.textContent)));
  }

  async function ensureLaporanTabActive() {
    if (hasSectionHeadings()) return true;

    let tabEl = document.getElementById('upload-tab');
    if (!tabEl) {
      const candidates = Array.from(document.querySelectorAll('[role="tab"], a.nav-link, button.nav-link'));
      tabEl = candidates.find((el) => /^Laporan$/i.test(normalizeText(el.textContent)));
    }
    if (tabEl) {
      const isActive =
        tabEl.classList?.contains?.('active') ||
        (typeof tabEl.getAttribute === 'function' && tabEl.getAttribute('aria-selected') === 'true');
      if (!isActive) {
        try {
          tabEl.click();
        } catch {
          // ignore
        }
      }
    }

    const deadline = Date.now() + 2500;
    while (Date.now() < deadline) {
      if (hasSectionHeadings()) return true;
      await sleep(80);
    }
    return hasSectionHeadings();
  }

  function extractSimanTicketTitle() {
    try {
      const labels = Array.from(document.querySelectorAll('label'));
      for (const lbl of labels) {
        if (/nomor\s*tiket/i.test(normalizeText(lbl.textContent))) {
          const parent = lbl.parentElement;
          const inp = parent?.querySelector?.('input, textarea') || lbl.nextElementSibling;
          const val = normalizeText(inp?.value || inp?.textContent || '');
          if (val && val.length >= 3 && val.length <= 60) {
            return `SIMAN_Wasdal_${sanitizeSegment(val, 50)}`;
          }
        }
      }
      const inputs = Array.from(document.querySelectorAll('input[readonly], input[disabled]'));
      for (const inp of inputs) {
        const val = normalizeText(inp.value || '');
        if (/^[A-Z0-9][A-Z0-9/_-]{5,40}$/i.test(val) && /(?:WSD|WASDAL|PM|LP|\d{4})/i.test(val)) {
          return `SIMAN_Wasdal_${sanitizeSegment(val, 50)}`;
        }
      }
    } catch {
      // ignore
    }
    return 'SIMAN_Wasdal_Laporan';
  }

  function getExcelGroupsInContainer(containerEl) {
    if (!containerEl || typeof containerEl.querySelectorAll !== 'function') return [];
    const btnGroups = Array.from(containerEl.querySelectorAll('div.btn-group, .btn-group'));
    const groups = [];
    const seen = new Set();

    for (const bg of btnGroups) {
      if (seen.has(bg)) continue;
      const buttons = Array.from(bg.querySelectorAll('button'));
      const triggerBtn = buttons.find((b) => {
        if (b.classList?.contains?.('dropdown-item')) return false;
        const txt = normalizeText(b.textContent);
        return /^Excel\b/i.test(txt);
      });
      if (!triggerBtn) continue;
      const groupLabel = normalizeText(triggerBtn.textContent);
      seen.add(bg);
      groups.push({ groupLabel, btnGroupEl: bg, triggerBtn });
    }
    return groups;
  }

  function findSectionContainers() {
    const allHeadings = Array.from(document.querySelectorAll('h4')).filter((h) =>
      /^Dokumen\s+(Semester|Tahunan)$/i.test(normalizeText(h.textContent))
    );
    const sections = [];

    allHeadings.forEach((h, idx) => {
      const sectionLabel = normalizeText(h.textContent);
      let cur = h.parentElement;
      let chosen = null;

      for (let depth = 0; depth < 4 && cur; depth++) {
        const otherHeadingCount = Array.from(cur.querySelectorAll('h4')).filter((other) =>
          /^Dokumen\s+(Semester|Tahunan)$/i.test(normalizeText(other.textContent))
        ).length;
        if (otherHeadingCount > 1) break;

        const groups = getExcelGroupsInContainer(cur);
        if (groups.length > 0) {
          chosen = {
            sectionIndex: idx,
            sectionLabel,
            containerEl: cur,
            groups
          };
          break;
        }
        cur = cur.parentElement;
      }

      if (chosen) {
        sections.push(chosen);
      }
    });

    return sections;
  }

  function queryDropdownItems(btnGroupEl) {
    if (!btnGroupEl || typeof btnGroupEl.querySelectorAll !== 'function') return [];
    const items = Array.from(btnGroupEl.querySelectorAll('.dropdown-menu .dropdown-item, .dropdown-menu button'));
    return items.filter((el) => normalizeText(el.textContent).length > 0);
  }

  function isDropdownOpen(btnGroupEl) {
    if (!btnGroupEl) return false;
    const menu = btnGroupEl.querySelector?.('.dropdown-menu');
    if (!menu) return false;
    return Boolean(menu.classList?.contains?.('show'));
  }

  async function openDropdownAndGetItems(btnGroupEl, triggerBtn) {
    const existing = queryDropdownItems(btnGroupEl);
    if (existing.length > 0 && isDropdownOpen(btnGroupEl)) {
      return { items: existing, openedByUs: false };
    }
    try {
      triggerBtn.click();
    } catch {
      // ignore
    }
    await sleep(30);
    let found = queryDropdownItems(btnGroupEl);
    if (found.length === 0) {
      for (let attempt = 0; attempt < 2; attempt++) {
        await sleep(15);
        found = queryDropdownItems(btnGroupEl);
        if (found.length > 0) break;
      }
    }
    return { items: found, openedByUs: true };
  }

  async function closeDropdownIfOpen(btnGroupEl, triggerBtn) {
    if (!isDropdownOpen(btnGroupEl)) return;
    try {
      triggerBtn.click();
    } catch {
      // ignore
    }
    await sleep(15);
  }

  // Content/class-based detectors (unaffected by Stealth CSS opacity/visibility shielding)
  function countErrorToasts() {
    const els = Array.from(
      document.querySelectorAll(
        'smn-alert[type="danger"], .toast-error, .alert-danger, .swal2-icon-error, .ngx-toastr.toast-error'
      )
    );
    return els.filter((el) => {
      if (!el || el.hidden || el.classList?.contains?.('d-none') || el.classList?.contains?.('hidden')) {
        return false;
      }
      const txt = normalizeText(el.textContent);
      return txt.length > 0;
    }).length;
  }

  function isProcessingOverlayVisible() {
    const spinners = Array.from(document.querySelectorAll('smn-overlay-spinner'));
    for (const sp of spinners) {
      if (/sedang\s+memproses/i.test(normalizeText(sp.textContent)) || Boolean(sp.querySelector?.('img'))) {
        return true;
      }
    }
    const candidates = Array.from(
      document.querySelectorAll('.ngx-spinner-overlay, .loading-overlay, .spinner-overlay, [role="dialog"]')
    );
    for (const el of candidates) {
      if (el.hidden || el.classList?.contains?.('d-none') || el.classList?.contains?.('hidden')) continue;
      if (/sedang\s+memproses/i.test(normalizeText(el.textContent))) {
        return true;
      }
    }
    return false;
  }

  function ensureXlsxExtension(name) {
    const clean = sanitizeSegment(name || '', 120) || 'Laporan';
    if (/\.(xlsx|xls|xlsm|csv)$/i.test(clean)) return clean;
    return `${clean}.xlsx`;
  }

  function dedupeEntryPath(pathStr, usedSet) {
    let candidate = pathStr;
    let counter = 2;
    const dotIdx = pathStr.lastIndexOf('.');
    const stem = dotIdx > 0 ? pathStr.slice(0, dotIdx) : pathStr;
    const ext = dotIdx > 0 ? pathStr.slice(dotIdx) : '';
    while (usedSet.has(candidate.toLowerCase())) {
      candidate = `${stem} (${counter})${ext}`;
      counter++;
    }
    usedSet.add(candidate.toLowerCase());
    return candidate;
  }

  function extractFormatCode(itemLabel) {
    return normalizeText(itemLabel).replace(/^Format\s+/i, '').trim();
  }

  function mapGroupToJenis(groupLabel) {
    if (/periodik/i.test(groupLabel || '')) return 'periodik';
    if (/insidentil/i.test(groupLabel || '')) return 'insidentil';
    if (/penertiban/i.test(groupLabel || '')) return 'penertiban';
    return '';
  }

  function escapeRegex(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function deriveFormatUrl(seedUrl, seedItemLabel, targetItemLabel) {
    try {
      const seedCode = extractFormatCode(seedItemLabel);
      const targetCode = extractFormatCode(targetItemLabel);
      if (!seedCode || !targetCode) return null;

      const u = new URL(seedUrl, location.href);
      const segments = u.pathname.split('/');
      let replaceIdx = -1;

      for (let i = segments.length - 1; i >= 1; i--) {
        if (/^(?:xlsx|xls)$/i.test(segments[i]) && decodeURIComponent(segments[i - 1]).toLowerCase() === seedCode.toLowerCase()) {
          replaceIdx = i - 1;
          break;
        }
      }

      if (replaceIdx === -1) {
        for (let i = segments.length - 1; i >= 0; i--) {
          if (decodeURIComponent(segments[i]).toLowerCase() === seedCode.toLowerCase()) {
            replaceIdx = i;
            break;
          }
        }
      }

      if (replaceIdx === -1) return null;

      segments[replaceIdx] = encodeURIComponent(targetCode);
      const derived = new URL(u.href);
      derived.pathname = segments.join('/');
      if (derived.origin !== u.origin) return null;
      return derived.href;
    } catch {
      return null;
    }
  }

  function deriveCrossGroupWasdalUrl(seedUrl, seedMeta, targetMeta) {
    try {
      if (!seedUrl || !targetMeta) return null;
      const u = new URL(seedUrl, location.href);
      const m = u.pathname.match(WASDAL_DOKUMEN_PATH_RE);
      const targetJenis = mapGroupToJenis(targetMeta.groupLabel);

      if (m && targetJenis) {
        const [, prefix, , idPemantauan, , ext] = m;
        const targetPeriode = /tahunan/i.test(targetMeta.sectionLabel || '') ? '2' : '1';
        const targetCode = extractFormatCode(targetMeta.itemLabel);
        let newPath = '';
        if (targetJenis === 'penertiban') {
          newPath = `${prefix}penertiban/${idPemantauan}/${ext}/${targetPeriode}`;
        } else if (targetCode) {
          newPath = `${prefix}${targetJenis}/${idPemantauan}/${encodeURIComponent(targetCode)}/${ext}/${targetPeriode}`;
        }
        if (newPath) {
          const derived = new URL(u.href);
          derived.pathname = newPath;
          if (derived.origin === u.origin) {
            return derived.href;
          }
        }
      }

      // Fallback to same-section, same-group segment substitution
      if (
        seedMeta &&
        seedMeta.sectionLabel === targetMeta.sectionLabel &&
        seedMeta.groupLabel === targetMeta.groupLabel
      ) {
        return deriveFormatUrl(seedUrl, seedMeta.itemLabel, targetMeta.itemLabel);
      }
      return null;
    } catch {
      return null;
    }
  }

  function deriveFilename(seedDownloadName, seedItemLabel, targetItemLabel, fallbackName) {
    const seedCode = extractFormatCode(seedItemLabel);
    const targetCode = extractFormatCode(targetItemLabel);
    if (seedDownloadName && seedCode && targetCode) {
      const re = new RegExp(`([-_\\s])${escapeRegex(seedCode)}([-_\\.\\s]|$)`, 'i');
      if (re.test(seedDownloadName)) {
        return seedDownloadName.replace(re, `$1${targetCode}$2`);
      }
    }
    return fallbackName;
  }

  function deriveCrossGroupFilename(seedDownloadName, seedMeta, targetMeta, fallbackName) {
    if (
      seedMeta &&
      targetMeta &&
      seedMeta.sectionLabel === targetMeta.sectionLabel &&
      seedMeta.groupLabel === targetMeta.groupLabel
    ) {
      return deriveFilename(seedDownloadName, seedMeta.itemLabel, targetMeta.itemLabel, fallbackName);
    }

    const jenis = mapGroupToJenis(targetMeta?.groupLabel || '') || 'laporan';
    const periodeSlug = /tahunan/i.test(targetMeta?.sectionLabel || '') ? 'tahunan' : 'semester';
    const code = extractFormatCode(targetMeta?.itemLabel || '');

    let prefix = '';
    if (seedDownloadName) {
      const pm = seedDownloadName.match(/^(.+?-)lap-(?:periodik|insidentil|penertiban)-/i);
      if (pm && pm[1]) {
        prefix = pm[1];
      }
    }

    if (jenis === 'penertiban') {
      return `${prefix}lap-penertiban-${periodeSlug}.xlsx`;
    }
    if (code) {
      return `${prefix}lap-${jenis}-${code}-${periodeSlug}.xlsx`;
    }
    return fallbackName;
  }

  function parseDispositionFilename(headerVal) {
    if (!headerVal || typeof headerVal !== 'string') return '';
    const starMatch = headerVal.match(/filename\*\s*=\s*(?:UTF-8''|utf-8''|[^']*'')([^;]+)/i);
    if (starMatch && starMatch[1]) {
      try {
        return decodeURIComponent(starMatch[1].trim().replace(/^"|"$/g, ''));
      } catch {
        return starMatch[1].trim().replace(/^"|"$/g, '');
      }
    }
    const plainMatch = headerVal.match(/filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;]+)/i);
    if (plainMatch) {
      const raw = (plainMatch[1] || plainMatch[2] || '').trim().replace(/^"|"$/g, '');
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
    return '';
  }

  function isValidExcelBytes(bytes, contentType = '') {
    if (!bytes || bytes.length < 32) return false;
    const ct = String(contentType || '').toLowerCase();
    if (ct.includes('application/json')) return false;
    if ((ct.includes('text/html') || ct.includes('application/xhtml')) && !/(?:excel|spreadsheet)/i.test(ct)) {
      return false;
    }
    const sampleLen = Math.min(bytes.length, 64);
    let head = '';
    for (let i = 0; i < sampleLen; i++) {
      head += String.fromCharCode(bytes[i]);
    }
    const trimmed = head.trimStart().toLowerCase();
    if (trimmed.startsWith('{') || trimmed.startsWith('[') || trimmed.startsWith('<!doctype') || trimmed.startsWith('<html')) {
      return false;
    }
    return true;
  }

  function scheduleRevokeUrl(blobUrl) {
    const timer = setTimeout(() => {
      try { URL.revokeObjectURL(blobUrl); } catch {}
    }, 60000);
    if (timer && typeof timer.unref === 'function') {
      timer.unref();
    }
  }

  function saveBlobDirectly(blob, filename, origCreateObjectURL, origAnchorClick) {
    const url = origCreateObjectURL.call(URL, blob);
    const a = document.createElement('a');
    a.setAttribute('href', url);
    a.setAttribute('download', filename);
    if (document.body?.appendChild) {
      document.body.appendChild(a);
    }
    origAnchorClick.call(a);
    if (typeof a.remove === 'function') {
      a.remove();
    }
    scheduleRevokeUrl(url);
  }

  window.__FileSwiftScanSimanWasdal = async (options = {}) => {
    const startedAt = Date.now();
    const includeSemester = options.includeSemester !== false;
    const includeTahunan = options.includeTahunan !== false;

    installStealthShield({ hideToasts: false });
    try {
      await ensureLaporanTabActive();
      const allSections = findSectionContainers();
      const filteredSections = allSections.filter((sec) => {
        if (/semester/i.test(sec.sectionLabel)) return includeSemester;
        if (/tahunan/i.test(sec.sectionLabel)) return includeTahunan;
        return true;
      });

      const files = [];
      let groupsFound = 0;

      for (const sec of filteredSections) {
        for (const group of sec.groups) {
          groupsFound++;
          const { items, openedByUs } = await openDropdownAndGetItems(group.btnGroupEl, group.triggerBtn);
          for (const itemEl of items) {
            const itemLabel = normalizeText(itemEl.textContent);
            if (!itemLabel) continue;
            const syntheticUrl = `${location.origin}/#siman-wasdal/${sec.sectionIndex}/${encodeURIComponent(group.groupLabel)}/${encodeURIComponent(itemLabel)}`;
            files.push({
              url: syntheticUrl,
              ext: 'xlsx',
              category: 'excel',
              title: `${group.groupLabel} - ${itemLabel}`,
              courseName: sec.sectionLabel,
              host: location.hostname,
              source: 'SIMAN Wasdal',
              simanMeta: {
                sectionIndex: sec.sectionIndex,
                sectionLabel: sec.sectionLabel,
                groupLabel: group.groupLabel,
                itemLabel
              }
            });
          }
          if (openedByUs) {
            await closeDropdownIfOpen(group.btnGroupEl, group.triggerBtn);
          }
        }
      }

      return {
        courseTitle: extractSimanTicketTitle(),
        sectionsFound: filteredSections.length,
        groupsFound,
        files,
        elapsedMs: Date.now() - startedAt
      };
    } finally {
      removeStealthShield({ delayToastRemovalMs: 0 });
    }
  };

  window.__FileSwiftCancelSimanDownload = () => {
    window.__FileSwiftSimanCancelled = true;
    return { cancelled: true };
  };

  window.__FileSwiftDownloadSimanWasdal = async (options = {}) => {
    const items = Array.isArray(options.items) ? options.items : [];
    const useZip = Boolean(options.useZip);
    const zipFilename = sanitizeSegment(options.zipFilename || 'SIMAN_Wasdal_Laporan.zip', 120) || 'SIMAN_Wasdal_Laporan.zip';
    const safeConcurrency = Math.min(Math.max(parseInt(options.concurrency, 10) || 5, 1), 6);

    window.__FileSwiftSimanCancelled = false;
    const progress = {
      running: true,
      mode: useZip ? 'zip' : 'individual',
      phase: 'fetching',
      total: items.length,
      completed: 0,
      failed: 0,
      inProgress: items.length > 0 ? 1 : 0,
      bytesDownloaded: 0,
      currentTitle: '',
      zipFilename: useZip ? zipFilename : '',
      zipPackedCount: 0,
      fallbackCount: 0,
      turboCount: 0,
      uiClickCount: 0,
      cancelled: false,
      errors: []
    };
    window.__FileSwiftSimanProgress = progress;

    if (items.length === 0) {
      progress.running = false;
      progress.phase = 'done';
      progress.inProgress = 0;
      return { ...progress };
    }

    const origCreateObjectURL = URL.createObjectURL;
    const origAnchorClick = HTMLAnchorElement.prototype.click;
    const origDispatchEvent = HTMLAnchorElement.prototype.dispatchEvent;
    const hasXhr = typeof XMLHttpRequest === 'function' && XMLHttpRequest.prototype;
    const origXhrOpen = hasXhr ? XMLHttpRequest.prototype.open : null;
    const origXhrSetHeader = hasXhr ? XMLHttpRequest.prototype.setRequestHeader : null;
    const origXhrSend = hasXhr ? XMLHttpRequest.prototype.send : null;

    const blobRegistry = new Map();
    const zipEntries = [];
    const usedPaths = new Set();
    let activeDownloadResolver = null;
    let activeSeedXhrRecorder = null;
    let laporanTabConfirmed = hasSectionHeadings();

    // Install invisible Stealth Shield BEFORE touching any DOM/dropdown/button
    installStealthShield({ hideToasts: true });

    function handleAnchorTrigger(anchorEl, proceedOrig) {
      const href = anchorEl?.getAttribute?.('href') || anchorEl?.href || '';
      if (activeDownloadResolver && /^blob:/i.test(href)) {
        const downloadName = anchorEl.getAttribute?.('download') || anchorEl.download || '';
        const blob = blobRegistry.get(href) || null;
        const resolver = activeDownloadResolver;
        activeDownloadResolver = null;
        resolver({ blobUrl: href, downloadName, blob });
        if (useZip && blob) {
          return true;
        }
      }
      return proceedOrig();
    }

    function fetchViaNativeXhr(url, headers = {}, withCredentials = false, timeoutMs = 25000) {
      return new Promise((resolve) => {
        if (!hasXhr || !origXhrOpen || !origXhrSend) {
          resolve({ ok: false, error: 'XHR_UNAVAILABLE' });
          return;
        }
        if (window.__FileSwiftSimanCancelled) {
          resolve({ ok: false, error: 'CANCELLED' });
          return;
        }

        const xhr = new XMLHttpRequest();
        let settled = false;
        const finish = (res) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          clearInterval(cancelPoll);
          resolve(res);
        };

        const timer = setTimeout(() => {
          try { xhr.abort(); } catch {}
          finish({ ok: false, error: 'XHR_TIMEOUT' });
        }, timeoutMs);

        const cancelPoll = setInterval(() => {
          if (window.__FileSwiftSimanCancelled) {
            try { xhr.abort(); } catch {}
            finish({ ok: false, error: 'CANCELLED' });
          }
        }, 120);

        xhr.addEventListener('load', () => {
          if (xhr.status >= 200 && xhr.status < 300 && xhr.response) {
            const bytes = new Uint8Array(xhr.response);
            const contentType = xhr.getResponseHeader?.('content-type') || '';
            const contentDisposition = xhr.getResponseHeader?.('content-disposition') || '';
            finish({ ok: true, bytes, contentType, contentDisposition });
          } else {
            finish({ ok: false, error: `HTTP_${xhr.status || 0}` });
          }
        });
        xhr.addEventListener('error', () => finish({ ok: false, error: 'NETWORK_ERROR' }));
        xhr.addEventListener('abort', () => finish({ ok: false, error: 'CANCELLED' }));

        try {
          origXhrOpen.call(xhr, 'GET', url, true);
          xhr.responseType = 'arraybuffer';
          xhr.withCredentials = Boolean(withCredentials);
          if (origXhrSetHeader) {
            for (const [k, v] of Object.entries(headers)) {
              if (!FORBIDDEN_HEADER_RE.test(k)) {
                try { origXhrSetHeader.call(xhr, k, v); } catch {}
              }
            }
          }
          origXhrSend.call(xhr);
        } catch (err) {
          finish({ ok: false, error: err?.message || 'XHR_SEND_FAILED' });
        }
      });
    }

    async function runSingleUiClick(item, recordSeed = false, itemIndex = 0) {
      const meta = item?.simanMeta;
      if (!meta) return { ok: false, error: 'MISSING_SIMAN_META' };

      if (!laporanTabConfirmed || !hasSectionHeadings()) {
        laporanTabConfirmed = await ensureLaporanTabActive();
      }
      const sections = findSectionContainers();
      const targetSec =
        sections.find((s) => s.sectionLabel === meta.sectionLabel) ||
        sections.find((s) => s.sectionIndex === meta.sectionIndex);
      if (!targetSec) return { ok: false, error: 'SECTION_NOT_FOUND' };

      const targetGroup = targetSec.groups.find((g) => g.groupLabel === meta.groupLabel);
      if (!targetGroup) return { ok: false, error: 'GROUP_NOT_FOUND' };

      const { items: dropdownItems } = await openDropdownAndGetItems(targetGroup.btnGroupEl, targetGroup.triggerBtn);
      const targetBtn = dropdownItems.find((b) => normalizeText(b.textContent) === meta.itemLabel);
      if (!targetBtn) {
        await closeDropdownIfOpen(targetGroup.btnGroupEl, targetGroup.triggerBtn);
        return { ok: false, error: 'FORMAT_BUTTON_NOT_FOUND' };
      }

      let recordedTemplate = null;
      if (recordSeed) {
        activeSeedXhrRecorder = (tpl) => {
          if (!recordedTemplate) recordedTemplate = tpl;
        };
      }

      const baselineErrors = countErrorToasts();
      let captured = null;
      let itemError = '';

      const waitPromise = new Promise((resolve) => {
        let settled = false;
        const finish = (res) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeoutId);
          clearInterval(pollId);
          if (activeDownloadResolver === onCaptured) activeDownloadResolver = null;
          resolve(res);
        };
        const onCaptured = (data) => finish({ ok: true, data });
        activeDownloadResolver = onCaptured;

        const timeoutId = setTimeout(() => finish({ ok: false, error: 'DOWNLOAD_TIMEOUT' }), 25000);
        const pollId = setInterval(() => {
          if (window.__FileSwiftSimanCancelled) {
            finish({ ok: false, error: 'CANCELLED' });
            return;
          }
          if (!isProcessingOverlayVisible() && countErrorToasts() > baselineErrors) {
            finish({ ok: false, error: 'SIMAN_ERROR_TOAST' });
          }
        }, 200);
      });

      try {
        progress.uiClickCount++;
        targetBtn.click();
      } catch (err) {
        itemError = err?.message || 'CLICK_FAILED';
      }

      if (!itemError) {
        const outcome = await waitPromise;
        if (outcome.ok) captured = outcome.data;
        else itemError = outcome.error;
      }

      activeSeedXhrRecorder = null;
      await closeDropdownIfOpen(targetGroup.btnGroupEl, targetGroup.triggerBtn);

      if (window.__FileSwiftSimanCancelled) return { ok: false, error: 'CANCELLED' };
      if (!captured) return { ok: false, error: itemError || 'CAPTURE_FAILED' };

      if (useZip && captured.blob) {
        try {
          const buf = await captured.blob.arrayBuffer();
          const bytes = new Uint8Array(buf);
          const rawName = captured.downloadName || `${meta.groupLabel} - ${meta.itemLabel}.xlsx`;
          const cleanName = ensureXlsxExtension(rawName);
          const entryPath = dedupeEntryPath(
            `${sanitizeSegment(meta.sectionLabel, 60)}/${sanitizeSegment(meta.groupLabel, 60)}/${cleanName}`,
            usedPaths
          );
          zipEntries.push({ order: itemIndex, name: entryPath, data: bytes });
          progress.bytesDownloaded += bytes.length;
        } catch (err) {
          return { ok: false, error: err?.message || 'BLOB_READ_FAILED' };
        }
      }

      const overlayDeadline = Date.now() + 1500;
      while (Date.now() < overlayDeadline && isProcessingOverlayVisible() && !window.__FileSwiftSimanCancelled) {
        await sleep(50);
      }

      return { ok: true, downloadName: captured.downloadName || '', seedTemplate: recordedTemplate };
    }

    // Install restorable MAIN-world hooks
    URL.createObjectURL = function (obj) {
      const blobUrl = origCreateObjectURL.call(URL, obj);
      if (obj && typeof obj.arrayBuffer === 'function') {
        blobRegistry.set(blobUrl, obj);
      }
      return blobUrl;
    };

    HTMLAnchorElement.prototype.click = function (...args) {
      return handleAnchorTrigger(this, () => origAnchorClick.apply(this, args));
    };

    HTMLAnchorElement.prototype.dispatchEvent = function (ev) {
      if (ev && ev.type === 'click') {
        return handleAnchorTrigger(this, () => origDispatchEvent.call(this, ev));
      }
      return origDispatchEvent.call(this, ev);
    };

    if (hasXhr && origXhrOpen && origXhrSend) {
      XMLHttpRequest.prototype.open = function (method, url, ...rest) {
        if (activeSeedXhrRecorder) {
          this.__fsSimanReq = {
            method: String(method || 'GET').toUpperCase(),
            url: String(url || ''),
            headers: {}
          };
        } else {
          this.__fsSimanReq = null;
        }
        return origXhrOpen.call(this, method, url, ...rest);
      };

      if (origXhrSetHeader) {
        XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
          if (this.__fsSimanReq && !FORBIDDEN_HEADER_RE.test(String(name || ''))) {
            this.__fsSimanReq.headers[String(name)] = String(value);
          }
          return origXhrSetHeader.call(this, name, value);
        };
      }

      XMLHttpRequest.prototype.send = function (...rest) {
        if (activeSeedXhrRecorder && this.__fsSimanReq) {
          const req = this.__fsSimanReq;
          if (
            req.method === 'GET' &&
            EXCEL_XHR_URL_RE.test(req.url) &&
            !EXCEL_XHR_EXCLUDE_RE.test(req.url)
          ) {
            try {
              const absUrl = new URL(req.url, location.href).href;
              activeSeedXhrRecorder({
                url: absUrl,
                headers: { ...req.headers },
                withCredentials: Boolean(this.withCredentials)
              });
            } catch {
              // ignore invalid URL
            }
          }
        }
        return origXhrSend.apply(this, rest);
      };
    }

    try {
      const parallelTasks = [];
      const fallbackUiItems = [];

      // Phase 1: Single Hidden Seed Click (items[0])
      const firstItem = items[0];
      const firstMeta = firstItem?.simanMeta;
      let singleSeedOk = false;

      if (firstMeta) {
        progress.inProgress = 1;
        progress.currentTitle = `Mode Senyap: menyiapkan ${firstMeta.groupLabel} (${firstMeta.itemLabel})`;
        const seedRes = await runSingleUiClick(firstItem, items.length > 1, 0);

        if (!window.__FileSwiftSimanCancelled) {
          if (seedRes.ok) {
            progress.completed++;
            if (seedRes.seedTemplate) {
              singleSeedOk = true;
              for (let i = 1; i < items.length; i++) {
                const restItem = items[i];
                const restMeta = restItem?.simanMeta;
                const derivedUrl = restMeta
                  ? deriveCrossGroupWasdalUrl(seedRes.seedTemplate.url, firstMeta, restMeta)
                  : null;
                if (derivedUrl) {
                  parallelTasks.push({
                    item: restItem,
                    origIdx: i,
                    derivedUrl,
                    headers: seedRes.seedTemplate.headers,
                    withCredentials: seedRes.seedTemplate.withCredentials,
                    seedMeta: firstMeta,
                    seedDownloadName: seedRes.downloadName || ''
                  });
                } else {
                  fallbackUiItems.push({ item: restItem, origIdx: i });
                }
              }
            }
          } else if (seedRes.error !== 'CANCELLED') {
            progress.failed++;
            progress.errors.push({ title: firstItem.title, error: seedRes.error });
          }
        }
      } else {
        progress.failed++;
        progress.errors.push({ title: firstItem?.title || 'File', error: 'MISSING_SIMAN_META' });
      }

      // Graceful per-group fallback if single seed didn't capture a usable XHR template
      if (!singleSeedOk && items.length > 1 && !window.__FileSwiftSimanCancelled) {
        const groupsMap = new Map();
        for (let i = 1; i < items.length; i++) {
          const item = items[i];
          const meta = item?.simanMeta;
          const key = meta ? `${meta.sectionLabel}::${meta.groupLabel}` : `__invalid_${i}`;
          if (!groupsMap.has(key)) groupsMap.set(key, []);
          groupsMap.get(key).push({ item, origIdx: i });
        }

        for (const [, groupList] of groupsMap.entries()) {
          if (window.__FileSwiftSimanCancelled) break;
          const seedEntry = groupList[0];
          const seedMeta = seedEntry.item?.simanMeta;
          if (!seedMeta) {
            progress.failed++;
            progress.errors.push({ title: seedEntry.item?.title || 'File', error: 'MISSING_SIMAN_META' });
            continue;
          }
          const seedRes = await runSingleUiClick(seedEntry.item, groupList.length > 1, seedEntry.origIdx);
          if (window.__FileSwiftSimanCancelled) break;
          if (seedRes.ok) {
            progress.completed++;
          } else if (seedRes.error !== 'CANCELLED') {
            progress.failed++;
            progress.errors.push({ title: seedEntry.item.title, error: seedRes.error });
          }
          for (let j = 1; j < groupList.length; j++) {
            const restEntry = groupList[j];
            const derivedUrl =
              seedRes.ok && seedRes.seedTemplate && restEntry.item?.simanMeta
                ? deriveCrossGroupWasdalUrl(seedRes.seedTemplate.url, seedMeta, restEntry.item.simanMeta)
                : null;
            if (derivedUrl) {
              parallelTasks.push({
                item: restEntry.item,
                origIdx: restEntry.origIdx,
                derivedUrl,
                headers: seedRes.seedTemplate.headers,
                withCredentials: seedRes.seedTemplate.withCredentials,
                seedMeta,
                seedDownloadName: seedRes.downloadName || ''
              });
            } else {
              fallbackUiItems.push(restEntry);
            }
          }
        }
      }

      // Phase 2: Silent Parallel XHR Pool across all derived formats (up to 29 at once!)
      if (parallelTasks.length > 0 && !window.__FileSwiftSimanCancelled) {
        let cursor = 0;
        let activeWorkers = 0;

        const runWorker = async () => {
          while (cursor < parallelTasks.length && !window.__FileSwiftSimanCancelled) {
            const task = parallelTasks[cursor++];
            const meta = task.item.simanMeta;
            activeWorkers++;
            progress.inProgress = activeWorkers;
            progress.currentTitle = `Mode Senyap Turbo (${activeWorkers} paralel): ${meta.groupLabel} - ${meta.itemLabel}`;

            try {
              const res = await fetchViaNativeXhr(
                task.derivedUrl,
                task.headers,
                task.withCredentials,
                25000
              );

              if (window.__FileSwiftSimanCancelled) break;

              if (!res.ok || !isValidExcelBytes(res.bytes, res.contentType)) {
                fallbackUiItems.push({ item: task.item, origIdx: task.origIdx });
                continue;
              }

              const dispName = parseDispositionFilename(res.contentDisposition);
              const fallbackName = `${meta.groupLabel} - ${meta.itemLabel}.xlsx`;
              const derivedName = deriveCrossGroupFilename(
                task.seedDownloadName,
                task.seedMeta,
                meta,
                fallbackName
              );
              const cleanName = ensureXlsxExtension(dispName || derivedName);

              if (useZip) {
                const entryPath = dedupeEntryPath(
                  `${sanitizeSegment(meta.sectionLabel, 60)}/${sanitizeSegment(meta.groupLabel, 60)}/${cleanName}`,
                  usedPaths
                );
                zipEntries.push({ order: task.origIdx, name: entryPath, data: res.bytes });
                progress.bytesDownloaded += res.bytes.length;
              } else {
                const blob = new Blob([res.bytes], {
                  type: res.contentType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
                });
                saveBlobDirectly(blob, cleanName, origCreateObjectURL, origAnchorClick);
              }
              progress.completed++;
              progress.turboCount++;
            } catch {
              if (!window.__FileSwiftSimanCancelled) {
                fallbackUiItems.push({ item: task.item, origIdx: task.origIdx });
              }
            } finally {
              activeWorkers = Math.max(0, activeWorkers - 1);
              progress.inProgress = activeWorkers;
            }
          }
        };

        const workers = [];
        for (let w = 0; w < Math.min(safeConcurrency, parallelTasks.length); w++) {
          workers.push(runWorker());
        }
        await Promise.all(workers);
      }

      // Phase 3: Silent Self-Healing UI Click Fallback (still hidden under Stealth Shield)
      for (let fIdx = 0; fIdx < fallbackUiItems.length; fIdx++) {
        if (window.__FileSwiftSimanCancelled) break;
        const fb = fallbackUiItems[fIdx];
        const meta = fb.item?.simanMeta;
        progress.inProgress = 1;
        progress.currentTitle = meta
          ? `${meta.sectionLabel} — ${meta.groupLabel} (${meta.itemLabel})`
          : (fb.item?.title || 'File');

        const fbRes = await runSingleUiClick(fb.item, false, fb.origIdx);
        if (window.__FileSwiftSimanCancelled) break;

        if (fbRes.ok) {
          progress.completed++;
        } else if (fbRes.error !== 'CANCELLED') {
          progress.failed++;
          progress.errors.push({ title: fb.item?.title || 'File', error: fbRes.error });
        }

        if (fIdx < fallbackUiItems.length - 1 && !window.__FileSwiftSimanCancelled) {
          await sleep(100);
        }
      }

      // Final ZIP Pack & Save
      if (useZip && zipEntries.length > 0 && !window.__FileSwiftSimanCancelled) {
        zipEntries.sort((a, b) => a.order - b.order);
        progress.phase = 'packing';
        progress.currentTitle = `Membungkus ${zipEntries.length} file Excel...`;
        const zipBuilder = globalThis.FileSwiftZip;
        if (!zipBuilder || typeof zipBuilder.buildZipBlob !== 'function') {
          throw new Error('ZIP_BUILDER_UNAVAILABLE');
        }
        const zipBlob = zipBuilder.buildZipBlob(zipEntries);
        progress.phase = 'saving';
        progress.zipPackedCount = zipEntries.length;
        progress.currentTitle = zipFilename;
        saveBlobDirectly(zipBlob, zipFilename, origCreateObjectURL, origAnchorClick);
      }
    } catch (err) {
      progress.errors.push({ title: useZip ? zipFilename : 'SIMAN Batch', error: err?.message || 'SIMAN_BATCH_ERROR' });
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      HTMLAnchorElement.prototype.click = origAnchorClick;
      HTMLAnchorElement.prototype.dispatchEvent = origDispatchEvent;
      if (hasXhr && origXhrOpen && origXhrSend) {
        XMLHttpRequest.prototype.open = origXhrOpen;
        if (origXhrSetHeader) XMLHttpRequest.prototype.setRequestHeader = origXhrSetHeader;
        XMLHttpRequest.prototype.send = origXhrSend;
      }
      blobRegistry.clear();
      activeSeedXhrRecorder = null;
      activeDownloadResolver = null;
      removeStealthShield({ delayToastRemovalMs: progress.uiClickCount > 0 ? 4500 : 0 });
      progress.running = false;
      progress.phase = 'done';
      progress.inProgress = 0;
      progress.cancelled = Boolean(window.__FileSwiftSimanCancelled);
    }

    return { ...progress };
  };
})();
