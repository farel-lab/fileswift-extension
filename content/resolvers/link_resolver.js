/**
 * FileSwift — Same-Origin Indirect Link & Wrapper Page Resolver (Layer 2)
 * Resolves Moodle (mod/resource, mod/folder, mod/assign), SIAKAD, Laravel/PHP LMS,
 * and generic /download/ links strictly on the SAME ORIGIN as the active tab.
 * Never touches mutating URLs, validates post-redirect origin before wrapper GET,
 * caps HTML response reading with active timeout, and uses bounded concurrency.
 */

(() => {
  if (window.__FileSwiftLinkResolver) return;

  const MAX_CANDIDATES = 150;
  const CONCURRENCY = 4;
  const TIMEOUT_MS = 8000;
  const MAX_HTML_BYTES = 524288; // 512 KB cap for wrapper HTML parsing

  const MOODLE_RESOURCE_RE = /\/mod\/(resource|folder|assign|url|page|book)\/view\.php/i;
  const GENERIC_DOWNLOAD_PATH_RE = /\/(?:download|unduh|getfile|get_file|get-file|attachment|attachments|lampiran|berkas|materi\/(?:download|file|unduh)|files?\/(?:download|get|view)|article\/download\/|article\/view\/\d+\/\d+|bitstream\/|wpdmpro\/|pluginfile\.php|draftfile\.php|export[-_/]?(?:excel|xlsx?|xlsm|csv|tsv|ods|spreadsheet|data|table|rekap|laporan)|(?:download|unduh)[-_]?(?:excel|xlsx?|csv)|excel\b)/i;
  const FILE_ICON_HINT_RE = /\/f\/(pdf|powerpoint|document|spreadsheet|archive|audio|video|mpeg|mp3|text|writer|calc|impress)|(?:^|[\s_-])(pdf|doc|docx|ppt|pptx|xls|xlsx|xlsm|xlsb|csv|ods|excel|zip|rar|mp3|mp4)(?:$|[\s_-])|fa-file-excel/i;
  const DOWNLOAD_TEXT_HINT_RE = /\b(unduh|download|materi|modul|slide|handout|silabus|rps|pdf|ppt|pptx|docx?|excel|xlsx?|xlsm|xlsb|csv|ods|spreadsheet|ekspor|export|rekap|tabel|laporan|lampiran|berkas|rat|sat|inisia[st]i)\b/i;
  const PROTECTED_BTN_TEXT_RE = /\b(?:unduh|download|muat\s*turun)(?:\s+(?:pdf|epub|excel|xlsx?|csv|spreadsheet|file|berkas|dokumen|ebook|e-book|buku|kitab|materi|zip|gratis))?\b/i;
  const CAPTCHA_HINT_RE = /(?:recaptcha|hcaptcha|turnstile|g-recaptcha|cf-turnstile|captcha|verifikasi\s+manusia)/i;

  function isMoodlePage(doc) {
    try {
      if (doc.querySelector('a[href*="/mod/resource/view.php"], a[href*="/mod/folder/view.php"], a[href*="/pluginfile.php/"]')) {
        return true;
      }
      const cls = doc.body?.className || '';
      return /\bpath-course-view\b|\bpath-mod-\b|\bmoodle\b/i.test(cls);
    } catch {
      return false;
    }
  }

  function guessExtHintFromEl(el) {
    if (!el) return '';
    const dlAttr = el.getAttribute?.('download') || '';
    if (dlAttr) {
      const ext = window.__FileSwiftUtils?.detectExtFromFilename(dlAttr);
      if (ext) return ext;
    }
    const img = el.querySelector?.('img[src]');
    if (img) {
      const src = img.getAttribute('src') || '';
      const m = src.match(/\/f\/([a-z0-9_-]+)/i);
      if (m) {
        const icon = m[1].toLowerCase();
        if (icon.includes('pdf')) return 'pdf';
        if (icon.includes('powerpoint') || icon.includes('impress')) return 'pptx';
        if (icon.includes('document') || icon.includes('writer')) return 'docx';
        if (icon.includes('spreadsheet') || icon.includes('calc') || icon.includes('excel') || icon.includes('xlsx')) return 'xlsx';
        if (icon.includes('csv')) return 'csv';
        if (icon.includes('archive')) return 'zip';
        if (icon.includes('audio') || icon.includes('mp3')) return 'mp3';
        if (icon.includes('video') || icon.includes('mpeg')) return 'mp4';
      }
      if (/excel|xlsx|spreadsheet/i.test(src)) return 'xlsx';
      if (/(?:^|[\s/_-])csv(?:$|[\s._-])/i.test(src)) return 'csv';
    }
    const clsParts = [el.className || ''];
    if (typeof el.querySelectorAll === 'function') {
      el.querySelectorAll('i[class], span[class]').forEach((child) => {
        if (child?.className) clsParts.push(String(child.className));
      });
    }
    const combinedCls = clsParts.join(' ');
    if (/fa-file-excel|(?:^|[\s_-])(?:excel|xlsx)(?:$|[\s_-])/i.test(combinedCls)) return 'xlsx';
    if (/(?:^|[\s_-])csv(?:$|[\s_-])/i.test(combinedCls)) return 'csv';
    return '';
  }

  function collectIndirectCandidates(doc, baseHref, alreadyFoundUrls) {
    const utils = window.__FileSwiftUtils;
    if (!utils) return { list: [], total: 0, truncated: false };

    let pageUrl;
    try {
      pageUrl = new URL(baseHref);
    } catch {
      return { list: [], total: 0, truncated: false };
    }
    const pageOrigin = pageUrl.origin;

    const candidateMap = new Map();
    const anchors = doc.querySelectorAll('a[href]');

    for (const el of anchors) {
      const rawHref = el.getAttribute('href');
      const absUrl = utils.resolveUrl(rawHref, baseHref);
      if (!absUrl || alreadyFoundUrls.has(absUrl) || candidateMap.has(absUrl)) continue;

      let u;
      try {
        u = new URL(absUrl);
      } catch {
        continue;
      }

      // Strictly SAME-ORIGIN only
      if (u.origin !== pageOrigin) continue;
      // Skip same-page hash anchors
      if (u.pathname === pageUrl.pathname && u.search === pageUrl.search) continue;
      // Skip unsafe / mutating URLs
      if (!utils.isSafeReadOnlyUrl(absUrl)) continue;
      // Already has direct file extension? Skip (Layer 1 already handles it)
      if (utils.detectExtFromUrl(absUrl)) continue;

      const isMoodleLink = MOODLE_RESOURCE_RE.test(u.pathname);
      // Drop Moodle links carrying any action= query param (e.g. editsubmission/removesubmission)
      if (isMoodleLink && u.searchParams.has('action')) continue;

      const isGenericDlPath = GENERIC_DOWNLOAD_PATH_RE.test(u.pathname);
      const hasDownloadAttr = el.hasAttribute('download');
      const iconHint = guessExtHintFromEl(el);
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      const hasIconClass = FILE_ICON_HINT_RE.test(el.className || '') || Boolean(iconHint);
      const hasDownloadQuery =
        /[?&](download|file|attachment|berkas|lampiran|forcedownload|wpdmdl)=/i.test(u.search) ||
        /[?&](?:export|format|output|type|filetype)=(?:excel|xlsx?|xlsm|csv|tsv|ods)\b/i.test(u.search) ||
        /[?&](?:excel|xlsx|csv)=1\b/i.test(u.search);

      const isCandidate =
        isMoodleLink ||
        isGenericDlPath ||
        hasDownloadAttr ||
        hasDownloadQuery ||
        (hasIconClass && DOWNLOAD_TEXT_HINT_RE.test(text));

      if (!isCandidate) continue;

      const priority = isMoodleLink ? 1 : hasDownloadAttr || isGenericDlPath ? 2 : 3;
      const title = utils.inferTitleFromElement(el, absUrl);

      candidateMap.set(absUrl, {
        url: absUrl,
        title,
        extHint: iconHint,
        isMoodle: isMoodleLink,
        moodleKind: isMoodleLink ? (u.pathname.match(MOODLE_RESOURCE_RE)?.[1] || '').toLowerCase() : '',
        priority
      });
    }

    const sorted = Array.from(candidateMap.values()).sort((a, b) => a.priority - b.priority);
    return {
      list: sorted.slice(0, MAX_CANDIDATES),
      total: sorted.length,
      truncated: sorted.length > MAX_CANDIDATES
    };
  }

  function extractFilesFromWrapperHtml(html, baseUrl, parentTitle, sourceLabel, options = {}) {
    const utils = window.__FileSwiftUtils;
    const found = [];
    if (!html || !utils) return found;

    let parsedDoc;
    try {
      const parser = new DOMParser();
      parsedDoc = parser.parseFromString(html.slice(0, MAX_HTML_BYTES), 'text/html');
    } catch {
      return found;
    }

    let baseOrigin = '';
    try {
      baseOrigin = new URL(baseUrl).origin;
    } catch {
      baseOrigin = '';
    }

    const includeExternalLinks = Boolean(options.includeExternalLinks);
    const seen = new Set();
    const pushIfFile = (rawUrl, el, hint = '') => {
      const resolved = utils.resolveUrl(rawUrl, baseUrl);
      if (!resolved || seen.has(resolved)) return;

      // 1. YouTube links or embeds -> category 'link'
      const yt = utils.normalizeYouTubeUrl ? utils.normalizeYouTubeUrl(resolved) : null;
      if (yt) {
        if (seen.has(yt.url)) return;
        seen.add(yt.url);
        let title = utils.inferTitleFromElement(el, yt.url);
        if ((!title || title === 'File' || title === 'watch' || title.length < 3) && parentTitle) {
          title = parentTitle;
        }
        found.push({
          url: yt.url,
          ext: yt.ext,
          category: 'link',
          title,
          host: utils.getHostSafe(yt.url),
          source: `${sourceLabel} • YouTube`
        });
        return;
      }

      // 2. Cloud / Viewer URLs (Google Drive, Docs, Slides, Dropbox, PDF.js, GitHub Raw)
      const cloud = utils.normalizeCloudOrViewerUrl(resolved);
      if (cloud && utils.EXT_TO_CATEGORY[cloud.ext] && utils.isSafeReadOnlyUrl(cloud.url)) {
        if (seen.has(cloud.url)) return;
        seen.add(cloud.url);
        found.push({
          url: cloud.url,
          ext: cloud.ext,
          category: utils.EXT_TO_CATEGORY[cloud.ext],
          title: utils.inferTitleFromElement(el, cloud.url, cloud.titleHint) || parentTitle || 'File',
          host: utils.getHostSafe(cloud.url),
          source: `${sourceLabel} • ${cloud.sourceHint}`
        });
        return;
      }

      // 3. Direct file extension
      const ext = utils.detectExtFromUrl(resolved, hint);
      if (ext && utils.EXT_TO_CATEGORY[ext]) {
        if (utils.EXT_TO_CATEGORY[ext] === 'image' && /\/theme\/image\.php|\/pix\/|icon|logo|avatar|favicon/i.test(resolved)) {
          return;
        }

        seen.add(resolved);
        let title = utils.inferTitleFromElement(el, resolved);
        if ((!title || title === 'File' || title.length < 3) && parentTitle) {
          title = parentTitle;
        }

        found.push({
          url: resolved,
          ext,
          category: utils.EXT_TO_CATEGORY[ext],
          title,
          host: utils.getHostSafe(resolved),
          source: sourceLabel
        });
        return;
      }

      // 4. Meaningful external web material link (inside Moodle mod/url wrapper)
      if (includeExternalLinks && utils.isMeaningfulExternalMaterialLink?.(resolved, baseOrigin)) {
        seen.add(resolved);
        let title = utils.inferTitleFromElement(el, resolved);
        if ((!title || title === 'File' || title.length < 3) && parentTitle) {
          title = parentTitle;
        }
        found.push({
          url: resolved,
          ext: 'url',
          category: 'link',
          title: parentTitle || title,
          host: utils.getHostSafe(resolved),
          source: `${sourceLabel} • Tautan`
        });
      }
    };

    parsedDoc.querySelectorAll('a[href]').forEach((a) => {
      const href = a.getAttribute('href');
      const dl = a.getAttribute('download') || a.getAttribute('type') || '';
      pushIfFile(href, a, dl);
    });
    parsedDoc.querySelectorAll('iframe[src], embed[src]').forEach((el) => {
      pushIfFile(el.getAttribute('src'), el, el.getAttribute('type') || '');
    });
    parsedDoc.querySelectorAll('object[data]').forEach((el) => {
      pushIfFile(el.getAttribute('data'), el, el.getAttribute('type') || '');
    });
    parsedDoc.querySelectorAll('audio[src], audio source[src], video[src], video source[src]').forEach((el) => {
      pushIfFile(el.getAttribute('src'), el, el.getAttribute('type') || '');
    });

    return found;
  }

  async function readTextCapped(res, controller, maxBytes = MAX_HTML_BYTES) {
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let received = 0;
      let out = '';
      try {
        while (received < maxBytes) {
          const { done, value } = await reader.read();
          if (done) break;
          received += value.byteLength;
          out += decoder.decode(value, { stream: true });
          if (received >= maxBytes) {
            try { await reader.cancel(); } catch {}
            break;
          }
        }
        out += decoder.decode();
      } catch {
        try { controller?.abort(); } catch {}
      }
      return out.slice(0, maxBytes);
    }
    const text = await res.text();
    return (text || '').slice(0, maxBytes);
  }

  async function fetchWithBudget(url, options, timeoutMs = TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const cleanup = () => clearTimeout(timer);
    try {
      const res = await fetch(url, { ...options, signal: controller.signal });
      return { res, controller, cleanup };
    } catch (err) {
      cleanup();
      throw err;
    }
  }

  async function resolveSingleCandidate(cand, pageOrigin) {
    const utils = window.__FileSwiftUtils;
    const sourceLabel = cand.isMoodle ? 'Moodle Resolver' : 'LMS Resolver';

    // Special handling for Moodle URL Activity (/mod/url/view.php?id=...)
    if (cand.moodleKind === 'url') {
      const fallbackUrlItem = {
        url: cand.url,
        ext: 'url',
        category: 'link',
        title: cand.title && cand.title !== 'File' ? cand.title : 'Tautan Materi',
        host: utils.getHostSafe(cand.url),
        source: 'Moodle Tautan'
      };
      let urlReq = null;
      try {
        urlReq = await fetchWithBudget(cand.url, {
          method: 'GET',
          credentials: 'include',
          redirect: 'follow'
        });
      } catch {
        // Cross-origin 302 redirect (e.g. straight to YouTube / external site blocked by CORS) -> keep Moodle URL link!
        return [fallbackUrlItem];
      }
      try {
        const uRes = urlReq.res;
        if (!uRes || !uRes.ok) return [fallbackUrlItem];
        const finalUrl = uRes.url || cand.url;
        const yt = utils.normalizeYouTubeUrl?.(finalUrl);
        if (yt) {
          return [{
            url: yt.url,
            ext: yt.ext,
            category: 'link',
            title: fallbackUrlItem.title,
            host: utils.getHostSafe(yt.url),
            source: 'Moodle • YouTube'
          }];
        }
        const cloud = utils.normalizeCloudOrViewerUrl(finalUrl);
        if (cloud && utils.EXT_TO_CATEGORY[cloud.ext] && utils.isSafeReadOnlyUrl(cloud.url)) {
          return [{
            url: cloud.url,
            ext: cloud.ext,
            category: utils.EXT_TO_CATEGORY[cloud.ext],
            title: fallbackUrlItem.title,
            host: utils.getHostSafe(cloud.url),
            source: `Moodle • ${cloud.sourceHint}`
          }];
        }
        const finalOrigin = new URL(finalUrl).origin;
        const ct = (uRes.headers?.get('content-type') || '').toLowerCase();
        if (finalOrigin !== pageOrigin) {
          return [{
            url: finalUrl,
            ext: 'url',
            category: 'link',
            title: fallbackUrlItem.title,
            host: utils.getHostSafe(finalUrl),
            source: 'Moodle Tautan'
          }];
        }
        if (ct.includes('text/html') || ct.includes('application/xhtml')) {
          const html = await readTextCapped(uRes, urlReq.controller, MAX_HTML_BYTES);
          const extracted = extractFilesFromWrapperHtml(html, finalUrl, fallbackUrlItem.title, 'Moodle Tautan', {
            includeExternalLinks: true
          });
          return extracted.length > 0 ? extracted : [fallbackUrlItem];
        }
        return [fallbackUrlItem];
      } catch {
        return [fallbackUrlItem];
      } finally {
        urlReq.cleanup();
      }
    }

    let req = null;
    let usedGet = false;

    try {
      req = await fetchWithBudget(cand.url, {
        method: 'HEAD',
        credentials: 'include',
        redirect: 'follow'
      });
    } catch {
      req = null;
    }

    if (!req || req.res?.status === 405 || req.res?.status === 501) {
      req?.cleanup();
      try {
        req = await fetchWithBudget(cand.url, {
          method: 'GET',
          credentials: 'include',
          redirect: 'follow'
        });
        usedGet = true;
      } catch {
        return [];
      }
    }

    const res = req?.res;
    if (!res || !res.ok) {
      try { req?.controller?.abort(); } catch {}
      req?.cleanup();
      return [];
    }

    const finalUrl = res.url || cand.url;
    if (utils.isLoginRedirectUrl?.(finalUrl)) {
      try { req.controller.abort(); } catch {}
      req.cleanup();
      return { items: [], sessionExpired: true };
    }
    const contentType = (res.headers?.get('content-type') || '').toLowerCase();
    const contentDisp = res.headers?.get('content-disposition') || '';
    const dispFilename = utils.parseContentDispositionFilename(contentDisp);

    const isHtml = contentType.includes('text/html') || contentType.includes('application/xhtml');
    const isAttachmentFile = /attachment/i.test(contentDisp) && Boolean(utils.detectExtFromFilename(dispFilename));

    // Case 1: Redirected directly to a downloadable binary/document file
    if (!isHtml || isAttachmentFile) {
      if (usedGet) {
        try { req.controller.abort(); } catch {}
      }
      req.cleanup();

      const ext =
        utils.detectExtFromFilename(dispFilename) ||
        utils.detectExtFromUrl(finalUrl) ||
        utils.detectExtFromMime(contentType) ||
        cand.extHint;

      if (ext && utils.EXT_TO_CATEGORY[ext] && utils.isSafeReadOnlyUrl(finalUrl)) {
        const title =
          (cand.title && cand.title !== 'File' ? cand.title : '') ||
          (dispFilename ? dispFilename.replace(/\.[a-z0-9]{2,5}$/i, '').trim() : '') ||
          utils.inferTitleFromElement(null, finalUrl, dispFilename);

        return [
          {
            url: finalUrl,
            ext,
            category: utils.EXT_TO_CATEGORY[ext],
            title,
            host: utils.getHostSafe(finalUrl),
            source: sourceLabel
          }
        ];
      }
      return [];
    }

    // Case 2: Wrapper HTML page -> enforce SAME-ORIGIN & Read-Only check on post-redirect finalUrl
    let finalOrigin = '';
    try {
      finalOrigin = new URL(finalUrl).origin;
    } catch {
      req.cleanup();
      return [];
    }
    if (finalOrigin !== pageOrigin || !utils.isSafeReadOnlyUrl(finalUrl)) {
      try { req.controller.abort(); } catch {}
      req.cleanup();
      return [];
    }

    let htmlText = '';
    try {
      if (usedGet) {
        htmlText = await readTextCapped(res, req.controller, MAX_HTML_BYTES);
        req.cleanup();
      } else {
        req.cleanup();
        const getReq = await fetchWithBudget(finalUrl, {
          method: 'GET',
          credentials: 'include',
          redirect: 'follow'
        });
        try {
          const postOrigin = new URL(getReq.res?.url || finalUrl).origin;
          if (getReq.res?.ok && postOrigin === pageOrigin) {
            htmlText = await readTextCapped(getReq.res, getReq.controller, MAX_HTML_BYTES);
          }
        } finally {
          getReq.cleanup();
        }
      }
    } catch {
      return [];
    }

    return extractFilesFromWrapperHtml(htmlText, finalUrl, cand.title, sourceLabel);
  }

  async function fetchHtmlSafe(url, pageOrigin) {
    const utils = window.__FileSwiftUtils;
    if (!utils) return null;
    try {
      const u = new URL(url);
      if (u.origin !== pageOrigin || !utils.isSafeReadOnlyUrl(url)) return null;
    } catch {
      return null;
    }

    let req;
    try {
      req = await fetchWithBudget(url, {
        method: 'GET',
        credentials: 'include',
        redirect: 'follow'
      });
    } catch {
      return null;
    }

    try {
      const res = req.res;
      if (!res || !res.ok) return null;
      const finalUrl = res.url || url;
      const finalOrigin = new URL(finalUrl).origin;
      if (finalOrigin !== pageOrigin || !utils.isSafeReadOnlyUrl(finalUrl)) {
        const loginHit = Boolean(utils.isLoginRedirectUrl?.(finalUrl));
        try { req.controller.abort(); } catch {}
        return loginHit ? { html: '', finalUrl, sessionExpired: true } : null;
      }
      const ct = (res.headers?.get('content-type') || '').toLowerCase();
      if (!ct.includes('text/html') && !ct.includes('application/xhtml')) {
        try { req.controller.abort(); } catch {}
        return null;
      }
      const html = await readTextCapped(res, req.controller, MAX_HTML_BYTES);
      return { html, finalUrl };
    } catch {
      return null;
    } finally {
      req.cleanup();
    }
  }

  async function resolveIndirectLinks(doc, baseHref, alreadyFoundUrls, options = {}) {
    const moodleDetected = isMoodlePage(doc);
    const isCancelled = typeof options.isCancelled === 'function' ? options.isCancelled : () => false;
    let pageUrl;
    try {
      pageUrl = new URL(baseHref);
    } catch {
      return { files: [], resolvedCount: 0, candidatesCount: 0, candidatesTotal: 0, truncated: false, isMoodle: moodleDetected };
    }
    const pageOrigin = pageUrl.origin;

    const foundMap = new Map();
    const dedupeKey = (u) => (window.__FileSwiftUtils?.canonicalizeDedupeKey ? window.__FileSwiftUtils.canonicalizeDedupeKey(u) : u);
    const alreadyKeys = new Set(Array.from(alreadyFoundUrls || []).map(dedupeKey));
    const collected = collectIndirectCandidates(doc, baseHref, alreadyFoundUrls);
    const candidateMap = new Map(collected.list.map((c) => [c.url, c]));
    let sessionExpired = false;

    // Bonus for single Moodle course page (/course/view.php?id=<ID>):
    // Automatically inspect /course/resources.php?id=<ID>, /mod/folder/index.php?id=<ID>, & /mod/url/index.php?id=<ID>
    // so materials hidden in collapsed/tabbed sessions (Sesi 1..8) are all found in 1 click!
    const isSingleMoodleCoursePage =
      options.includeMoodleCourseIndex !== false &&
      /\/course\/view\.php$/i.test(pageUrl.pathname) &&
      /^\d+$/.test(pageUrl.searchParams.get('id') || '');

    if (isSingleMoodleCoursePage && !isCancelled()) {
      const cid = encodeURIComponent(pageUrl.searchParams.get('id'));
      const [resIdx, folderIdx, urlIdx] = await Promise.all([
        fetchHtmlSafe(`${pageOrigin}/course/resources.php?id=${cid}`, pageOrigin),
        fetchHtmlSafe(`${pageOrigin}/mod/folder/index.php?id=${cid}`, pageOrigin),
        fetchHtmlSafe(`${pageOrigin}/mod/url/index.php?id=${cid}`, pageOrigin)
      ]);
      for (const page of [resIdx, folderIdx, urlIdx]) {
        if (page?.sessionExpired) {
          sessionExpired = true;
          continue;
        }
        if (!page?.html || isCancelled()) continue;
        const directFromIdx = extractFilesFromWrapperHtml(page.html, page.finalUrl, '', 'Moodle Resources');
        for (const item of directFromIdx) {
          const k = dedupeKey(item?.url || '');
          if (item?.url && !foundMap.has(k) && !alreadyKeys.has(k)) {
            foundMap.set(k, item);
          }
        }
        try {
          const parsedIdx = new DOMParser().parseFromString(page.html, 'text/html');
          const idxCands = collectIndirectCandidates(parsedIdx, page.finalUrl, alreadyFoundUrls);
          for (const c of idxCands.list) {
            if (!candidateMap.has(c.url)) {
              candidateMap.set(c.url, c);
            }
          }
        } catch {
          // ignore parse error
        }
      }
    }

    const allCandidates = Array.from(candidateMap.values());
    const candidates = allCandidates.slice(0, MAX_CANDIDATES);
    const totalCandidates = Math.max(collected.total, allCandidates.length);
    const truncated = allCandidates.length > MAX_CANDIDATES || collected.truncated;

    if (candidates.length === 0 && foundMap.size === 0) {
      return { files: [], resolvedCount: 0, candidatesCount: 0, candidatesTotal: 0, truncated: false, isMoodle: moodleDetected || isSingleMoodleCoursePage, sessionExpired };
    }

    let cursor = 0;

    async function worker() {
      while (cursor < candidates.length && !isCancelled()) {
        const idx = cursor++;
        const cand = candidates[idx];
        const rawRes = await resolveSingleCandidate(cand, pageOrigin);
        if (rawRes && !Array.isArray(rawRes) && rawRes.sessionExpired) {
          sessionExpired = true;
          continue;
        }
        const items = Array.isArray(rawRes) ? rawRes : (rawRes?.items || []);
        for (const item of items) {
          const k = dedupeKey(item?.url || '');
          if (item?.url && !foundMap.has(k) && !alreadyKeys.has(k)) {
            foundMap.set(k, item);
          }
        }
      }
    }

    const workers = [];
    for (let i = 0; i < Math.min(CONCURRENCY, candidates.length); i++) {
      workers.push(worker());
    }
    await Promise.all(workers);

    return {
      files: Array.from(foundMap.values()),
      resolvedCount: foundMap.size,
      candidatesCount: candidates.length,
      candidatesTotal: totalCandidates,
      truncated,
      isMoodle: moodleDetected || isSingleMoodleCoursePage,
      sessionExpired
    };
  }

  function detectProtectedDownloadControls(doc) {
    const empty = { count: 0, sampleLabel: '', hasCaptchaHint: false };
    if (!doc || typeof doc.querySelectorAll !== 'function') return empty;
    try {
      const utils = window.__FileSwiftUtils;
      const controls = doc.querySelectorAll('button, input[type="submit"], input[type="button"], [role="button"]');
      let count = 0;
      let sampleLabel = '';

      for (const el of controls) {
        // Skip anchors with real navigable hrefs (handled by Layer 1 / Layer 2)
        if (el.tagName === 'A') {
          const href = (el.getAttribute('href') || '').trim();
          if (href && !href.startsWith('#') && !/^javascript:/i.test(href)) continue;
        }

        // Skip if element carries a direct downloadable data-* attribute
        const dataAttrs = ['data-href', 'data-url', 'data-src', 'data-file', 'data-download', 'data-pdf'];
        if (dataAttrs.some((a) => el.getAttribute?.(a))) continue;

        const rawLabel = (
          el.tagName === 'INPUT'
            ? (el.value || el.getAttribute('value') || '')
            : (el.textContent || el.getAttribute('aria-label') || '')
        ).replace(/\s+/g, ' ').trim();

        if (!rawLabel || rawLabel.length > 90) continue;
        if (!PROTECTED_BTN_TEXT_RE.test(rawLabel)) continue;

        // If inside a form whose action directly points to a file extension, skip (not opaque form)
        const form = typeof el.closest === 'function' ? el.closest('form') : null;
        const formAction = (form?.getAttribute?.('action') || '').trim();
        if (formAction && utils?.detectExtFromUrl?.(formAction)) continue;

        count++;
        if (!sampleLabel) {
          sampleLabel = rawLabel.slice(0, 48);
        }
      }

      if (count === 0) return empty;

      const hasCaptchaHint = Boolean(
        doc.querySelector?.('iframe[src*="captcha"], iframe[src*="turnstile"], .g-recaptcha, .h-captcha, .cf-turnstile') ||
        CAPTCHA_HINT_RE.test((doc.body?.textContent || '').slice(0, 12000))
      );

      return { count, sampleLabel, hasCaptchaHint };
    } catch {
      return empty;
    }
  }

  window.__FileSwiftLinkResolver = {
    isMoodlePage,
    collectIndirectCandidates,
    extractFilesFromWrapperHtml,
    detectProtectedDownloadControls,
    fetchHtmlSafe,
    resolveIndirectLinks
  };
})();
