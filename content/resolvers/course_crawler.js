/**
 * FileSwift — Universal Dashboard / Multi-Course Scanner (Layer 5, v1.5.0)
 * Detects course cards on Moodle Dashboards (elearning.ut.ac.id/my/, /my/courses.php)
 * and generic LMS portals with 0 automatic network requests.
 * Only scans user-selected courses on explicit click, strictly same-origin,
 * with live progress, cancellation, and Moodle full-course index (/course/resources.php).
 */

(() => {
  if (window.__FileSwiftCourseCrawler) return;

  const MAX_DETECTED_COURSES = 40;
  const MAX_BATCH_COURSES = 30;
  const COURSE_CONCURRENCY = 2;
  const CATALOG_CONCURRENCY = 3;

  const MOODLE_COURSE_PATH_RE = /\/course\/view\.php$/i;
  const MOODLE_NON_DASHBOARD_RE = /\/(?:course\/view\.php|mod\/[^/]+\/view\.php)$/i;
  const GENERIC_COURSE_PATH_RE = /^\/(?:courses?|kelas|matakuliah|mata-kuliah|subjects?|modules?|modul|classroom|classes)\/([a-z0-9_-]{2,})/i;
  const GENERIC_COURSE_CTA_RE = /^(?:enter\s+this\s+course|enter\s+course|go\s+to\s+course|view\s+course|open\s+course|access\s+course|start\s+course|continue\s+course|resume\s+course|access|enter|open|view|visit|launch|masuk(?:\s+kelas|\s+kursus)?|buka(?:\s+kelas|\s+kursus|\s+materi)?|lihat(?:\s+kelas|\s+kursus|\s+detail)?|mulai|selengkapnya|baca\s+selengkapnya|read\s+more|detail|unduh|download|click\s+here)$/i;
  const CATALOG_SKIP_PATH_RE = /(?:^|\/)(?:author|authors|penulis|publisher|penerbit|tag|tags|category|categories|kategori|topic|topics|page|pages|search|cari|filter|sort|cart|checkout|account|profile|profil|user|users|about|tentang|contact|kontak|privacy|privasi|terms|syarat|faq|help|bantuan|feed|rss|sitemap|wp-admin|wp-content|wp-json|api|assets|static|login|register|signup|signin|logout)(?:\/|$)/i;
  const CATALOG_DETAIL_PATH_RE = /(?:^|\/)(?:ebooks?|books?|buku|kitab|article\/view|issue\/view|id\/eprint|handle|items?|records?|publications?|documents?|papers?|repository|catalog|catalogue|katalog|library|pustaka|archive|materi|download-page|file-detail|modul|skripsi|thesis|journal|jurnal)\/[^/]+/i;
  const COVER_ALT_PREFIX_RE = /^(?:cover(?:\s+buku|\s+ebook)?|sampul(?:\s+buku|\s+ebook)?|thumbnail(?:\s+of)?)\s*[:\-]?\s*/i;

  function cleanCourseName(raw) {
    if (!raw || typeof raw !== 'string') return '';
    return raw
      .replace(/\b(?:course\s+name|course\s+is\s+starred|starred\s+course|nama\s+kursus)\b/gi, ' ')
      .replace(/\b\d{1,3}%\s*(?:complete|selesai)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 120);
  }

  function isUsableCourseTitle(text) {
    if (!text || text.length < 3) return false;
    return !GENERIC_COURSE_CTA_RE.test(text.trim());
  }

  function readCleanNodeText(node) {
    if (!node) return '';
    const clone = typeof node.cloneNode === 'function' ? node.cloneNode(true) : null;
    if (clone?.querySelectorAll) {
      clone.querySelectorAll('.sr-only, .accesshide').forEach((n) => n.remove());
    }
    return cleanCourseName((clone || node).textContent || '');
  }

  function extractCourseTitleFromAnchor(el) {
    if (!el) return '';
    // 1. Moodle 3.9–4.x inner title selectors inside the anchor itself
    if (typeof el.querySelector === 'function') {
      const nameEl = el.querySelector('.multiline, .coursename, .course-title, .card-title, h3, h4, span:not(.sr-only):not(.accesshide)');
      const t = readCleanNodeText(nameEl);
      if (isUsableCourseTitle(t)) return t;
    }

    const directCandidates = [
      cleanCourseName(el.textContent || ''),
      cleanCourseName(el.getAttribute?.('title') || ''),
      cleanCourseName(el.getAttribute?.('aria-label') || '')
    ];
    for (const c of directCandidates) {
      if (isUsableCourseTitle(c)) return c;
    }

    // 2. Anchor is a CTA button (e.g. "Enter This Course") or thumbnail image -> look up parent course card!
    if (typeof el.closest === 'function') {
      const card = el.closest('.dashboard-card, .course-card, .coursebox, .card, article, li, [data-course-id], [class*="course-item"], [class*="coursecard"], [class*="course-box"]');
      if (card && typeof card.querySelectorAll === 'function') {
        const headingEls = card.querySelectorAll('.coursename, .course-title, .card-title, .multiline, h1, h2, h3, h4, h5, [class*="title"], [class*="name"]');
        for (const h of headingEls) {
          const t = readCleanNodeText(h);
          if (isUsableCourseTitle(t)) return t;
        }
        const img = card.querySelector?.('img[alt]');
        const alt = cleanCourseName(img?.getAttribute?.('alt') || '');
        if (isUsableCourseTitle(alt)) return alt;
      }
    }

    return '';
  }

  function collectRoots(root, out = [], depth = 0) {
    if (!root || depth > 4 || out.length > 30) return out;
    out.push(root);
    try {
      const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
      for (let i = 0; i < all.length && out.length <= 30; i++) {
        if (all[i].shadowRoot) collectRoots(all[i].shadowRoot, out, depth + 1);
      }
    } catch {
      // ignore
    }
    return out;
  }

  function detectCoursesOnPage(doc, baseHref) {
    const utils = window.__FileSwiftUtils;
    if (!utils || !doc) return { isDashboard: false, courses: [] };

    let pageUrl;
    try {
      pageUrl = new URL(baseHref);
    } catch {
      return { isDashboard: false, courses: [] };
    }

    // Do not show Dashboard Course Picker when user is already inside a single Moodle course or activity page
    if (MOODLE_NON_DASHBOARD_RE.test(pageUrl.pathname)) {
      return { isDashboard: false, courses: [] };
    }

    const pageOrigin = pageUrl.origin;
    const moodleCourses = new Map(); // courseId -> { id, courseId, title, url, isMoodle }
    const genericCourses = new Map(); // normalizedUrl -> { id, courseId, title, url, isMoodle }

    const roots = collectRoots(doc);
    for (const root of roots) {
      const anchors = root.querySelectorAll ? root.querySelectorAll('a[href]') : [];
      for (const el of anchors) {
        const rawHref = el.getAttribute('href');
        const absUrl = utils.resolveUrl(rawHref, baseHref);
        if (!absUrl) continue;

        let u;
        try {
          u = new URL(absUrl);
        } catch {
          continue;
        }
        if (u.origin !== pageOrigin) continue;
        if (!utils.isSafeReadOnlyUrl(absUrl)) continue;
        if (utils.detectExtFromUrl(absUrl)) continue;

        // 1. Moodle course card link: /course/view.php?id=<numeric>
        if (MOODLE_COURSE_PATH_RE.test(u.pathname)) {
          const cid = u.searchParams.get('id') || '';
          if (!/^\d+$/.test(cid) || cid === '1') continue; // id=1 is Moodle site frontpage
          const title = extractCourseTitleFromAnchor(el);
          const cleanUrl = `${u.origin}${u.pathname}?id=${encodeURIComponent(cid)}`;
          const prev = moodleCourses.get(cid);
          if (!prev) {
            moodleCourses.set(cid, {
              id: `moodle_${cid}`,
              courseId: cid,
              title: isUsableCourseTitle(title) ? title : `Mata Kuliah #${cid}`,
              url: cleanUrl,
              isMoodle: true
            });
          } else if (
            isUsableCourseTitle(title) &&
            (prev.title.startsWith('Mata Kuliah #') || title.length > prev.title.length)
          ) {
            prev.title = title;
          }
          continue;
        }

        // 2. Generic LMS course card link
        const genMatch = u.pathname.match(GENERIC_COURSE_PATH_RE);
        if (genMatch && !u.pathname.endsWith('/courses') && !u.pathname.endsWith('/kelas')) {
          const title = extractCourseTitleFromAnchor(el);
          if (title.length < 3) continue;
          const normUrl = `${u.origin}${u.pathname}`;
          const prev = genericCourses.get(normUrl);
          if (!prev) {
            genericCourses.set(normUrl, {
              id: `course_${genericCourses.size + 1}`,
              courseId: '',
              title,
              url: absUrl,
              isMoodle: false
            });
          } else if (title.length > prev.title.length) {
            prev.title = title;
          }
        }
      }
    }

    if (moodleCourses.size > 0) {
      const list = Array.from(moodleCourses.values()).slice(0, MAX_DETECTED_COURSES);
      return { isDashboard: true, mode: 'moodle', courses: list };
    }

    // Require >= 2 generic course links to avoid false positives on ordinary nav links
    if (genericCourses.size >= 2) {
      const list = Array.from(genericCourses.values()).slice(0, MAX_DETECTED_COURSES);
      return { isDashboard: true, mode: 'lms', courses: list };
    }

    // Universal Catalog / Card-Grid Fallback (e-book libraries, OJS journals, EPrints/DSpace repos, WordPress catalogs)
    const catalog = detectCatalogItemsOnPage(doc, baseHref);
    if (catalog.courses.length >= 3) {
      return { isDashboard: true, mode: 'catalog', courses: catalog.courses };
    }

    return { isDashboard: false, mode: '', courses: [] };
  }

  function extractCatalogTitleFromAnchor(el) {
    if (!el) return '';
    if (typeof el.querySelector === 'function') {
      const heading = el.querySelector('h1, h2, h3, h4, h5, .card-title, .entry-title, .book-title, [class*="title"]');
      const ht = readCleanNodeText(heading);
      if (isUsableCourseTitle(ht) && ht.length >= 4) return ht;
    }

    const directText = cleanCourseName(el.textContent || '');
    if (isUsableCourseTitle(directText) && directText.length >= 4 && directText.length <= 130) {
      return directText;
    }

    const attrCandidates = [
      cleanCourseName(el.getAttribute?.('title') || ''),
      cleanCourseName(el.getAttribute?.('aria-label') || '')
    ];
    for (const c of attrCandidates) {
      if (isUsableCourseTitle(c) && c.length >= 4) return c;
    }

    const innerImg = el.querySelector?.('img[alt]');
    if (innerImg) {
      const alt = cleanCourseName((innerImg.getAttribute('alt') || '').replace(COVER_ALT_PREFIX_RE, ''));
      if (isUsableCourseTitle(alt) && alt.length >= 4) return alt;
    }

    if (typeof el.closest === 'function') {
      const card = el.closest('article, li, .card, [class*="card"], [class*="item"], [class*="book"], [class*="ebook"], [class*="post"], [class*="entry"], [class*="result"], tr');
      if (card && typeof card.querySelectorAll === 'function') {
        const heads = card.querySelectorAll('h1, h2, h3, h4, h5, .card-title, .entry-title, .book-title, [class*="title"]');
        for (const h of heads) {
          const t = readCleanNodeText(h);
          if (isUsableCourseTitle(t) && t.length >= 4) return t;
        }
        const img = card.querySelector?.('img[alt]');
        const alt = cleanCourseName((img?.getAttribute?.('alt') || '').replace(COVER_ALT_PREFIX_RE, ''));
        if (isUsableCourseTitle(alt) && alt.length >= 4) return alt;
      }
    }

    return '';
  }

  function detectCatalogItemsOnPage(doc, baseHref) {
    const utils = window.__FileSwiftUtils;
    if (!utils || !doc) return { courses: [] };

    let pageUrl;
    try {
      pageUrl = new URL(baseHref);
    } catch {
      return { courses: [] };
    }

    const pageOrigin = pageUrl.origin;
    const catalogMap = new Map();
    const roots = collectRoots(doc);

    for (const root of roots) {
      const anchors = root.querySelectorAll ? root.querySelectorAll('a[href]') : [];
      for (const el of anchors) {
        // Ignore site-wide chrome/navigation links
        if (typeof el.closest === 'function' && el.closest('header, nav, footer, aside, [role="navigation"], [role="banner"], [role="contentinfo"]')) {
          continue;
        }

        const rawHref = el.getAttribute('href');
        const absUrl = utils.resolveUrl(rawHref, baseHref);
        if (!absUrl) continue;

        let u;
        try {
          u = new URL(absUrl);
        } catch {
          continue;
        }

        if (u.origin !== pageOrigin) continue;
        if (u.pathname === pageUrl.pathname && u.search === pageUrl.search) continue;
        // Skip query-only pagination/sorting on same path
        if (u.pathname === pageUrl.pathname && /[?&](?:page|paged|sort|order|limit|filter|category)=/i.test(u.search)) continue;
        if (!utils.isSafeReadOnlyUrl(absUrl)) continue;
        if (utils.detectExtFromUrl(absUrl)) continue;
        if (CATALOG_SKIP_PATH_RE.test(u.pathname)) continue;

        const segs = u.pathname.split('/').filter(Boolean);
        if (segs.length === 0 && !/[?&](?:id|p|book|ebook|item|article|doc)=/i.test(u.search)) continue;

        const hasDetailPath = CATALOG_DETAIL_PATH_RE.test(u.pathname);
        const cardAncestor =
          typeof el.closest === 'function'
            ? el.closest('article, li, .card, [class*="card"], [class*="item"], [class*="book"], [class*="ebook"], [class*="post"], [class*="entry"], [class*="result"], .grid > div, [class*="grid"] > div, tbody tr')
            : null;
        const hasCardVisual = Boolean(
          cardAncestor &&
          (el.querySelector?.('h2, h3, h4, h5, img') || cardAncestor.querySelector?.('h2, h3, h4, h5, img'))
        );
        const hasDeepSlug = segs.length >= 2 || (segs.length === 1 && segs[0].length >= 8 && segs[0].includes('-')) || /[?&](?:id|p|book|ebook|item|article|doc)=/i.test(u.search);

        if (!hasDetailPath && !(hasCardVisual && hasDeepSlug)) continue;

        const title = extractCatalogTitleFromAnchor(el);
        if (title.length < 4) continue;

        const normKey = `${u.origin}${u.pathname}${u.search}`;
        const prev = catalogMap.get(normKey);
        if (!prev) {
          catalogMap.set(normKey, {
            id: `cat_${catalogMap.size + 1}`,
            courseId: '',
            title,
            url: absUrl,
            isMoodle: false,
            isCatalog: true
          });
        } else if (title.length > prev.title.length && !prev.title.includes(title)) {
          prev.title = title;
        }
      }
    }

    return {
      courses: Array.from(catalogMap.values()).slice(0, MAX_DETECTED_COURSES)
    };
  }

  function tagCourseFiles(items, course) {
    if (course?.isCatalog) {
      return (items || []).map((f) => {
        const rawTitle = (f.title || '').trim();
        const needsBetterTitle = !rawTitle || rawTitle.length < 4 || /^(?:file|download|unduh|pdf|ebook|dokumen|index|view)$/i.test(rawTitle);
        return {
          ...f,
          title: needsBetterTitle && course.title ? course.title : rawTitle
        };
      });
    }
    return (items || []).map((f) => ({
      ...f,
      courseName: course.title,
      courseId: course.id
    }));
  }

  function emitProgress(done, total, currentTitle, filesFound, mode = 'dashboard') {
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        chrome.runtime.sendMessage({
          type: 'COURSE_SCAN_PROGRESS',
          payload: { done, total, currentTitle, filesFound, mode }
        }).catch?.(() => {});
      }
    } catch {
      // ignore in non-extension test environments
    }
  }

  async function scanSingleCourse(course, pageOrigin, isCancelled) {
    const resolver = window.__FileSwiftLinkResolver;
    const utils = window.__FileSwiftUtils;
    if (!resolver || !utils || isCancelled()) return { files: [], sessionExpired: false };

    // Enforce same-origin strictly before fetching any course page
    let courseUrlObj;
    try {
      courseUrlObj = new URL(course.url);
    } catch {
      return { files: [], sessionExpired: false };
    }
    if (courseUrlObj.origin !== pageOrigin || !utils.isSafeReadOnlyUrl(course.url)) {
      return { files: [], sessionExpired: false };
    }

    const dedupeKey = (u) => (utils.canonicalizeDedupeKey ? utils.canonicalizeDedupeKey(u) : u);
    const foundMap = new Map();
    const seenUrls = new Set();
    let sessionExpired = false;

    const mergeDocResults = async (html, docUrl, sourceLabel) => {
      if (!html || isCancelled()) return 0;
      let added = 0;
      const direct = resolver.extractFilesFromWrapperHtml(html, docUrl, course.title, sourceLabel);
      for (const item of direct) {
        const k = dedupeKey(item?.url || '');
        if (item?.url && !foundMap.has(k)) {
          foundMap.set(k, item);
          seenUrls.add(item.url);
          added++;
        }
      }

      if (isCancelled()) return added;
      let parsedDoc;
      try {
        parsedDoc = new DOMParser().parseFromString(html, 'text/html');
      } catch {
        return added;
      }
      // If Dashboard only had fallback title ("Mata Kuliah #..."), upgrade from real course page heading
      if (!isUsableCourseTitle(course.title) || course.title.startsWith('Mata Kuliah #')) {
        const pageHeading = utils.extractPageCourseTitle(parsedDoc);
        if (isUsableCourseTitle(pageHeading)) {
          course = { ...course, title: pageHeading };
        }
      }
      const res = await resolver.resolveIndirectLinks(parsedDoc, docUrl, seenUrls, {
        isCancelled,
        includeMoodleCourseIndex: false
      });
      if (res?.sessionExpired) sessionExpired = true;
      for (const item of res.files || []) {
        const k = dedupeKey(item?.url || '');
        if (item?.url && !foundMap.has(k)) {
          foundMap.set(k, item);
          seenUrls.add(item.url);
          added++;
        }
      }
      return added;
    };

    if (course.isMoodle && course.courseId) {
      const cid = encodeURIComponent(course.courseId);
      const resourcesUrl = `${pageOrigin}/course/resources.php?id=${cid}`;
      const folderIndexUrl = `${pageOrigin}/mod/folder/index.php?id=${cid}`;
      const urlIndexUrl = `${pageOrigin}/mod/url/index.php?id=${cid}`;
      const modResourceIndexUrl = `${pageOrigin}/mod/resource/index.php?id=${cid}`;

      // 1. Fetch Moodle official Resources + Folder + URL index pages + course/view.php (for Labels/Section embeds)
      const [resPage, folderPage, urlPage, viewPage] = await Promise.all([
        resolver.fetchHtmlSafe(resourcesUrl, pageOrigin),
        resolver.fetchHtmlSafe(folderIndexUrl, pageOrigin),
        resolver.fetchHtmlSafe(urlIndexUrl, pageOrigin),
        resolver.fetchHtmlSafe(course.url, pageOrigin)
      ]);

      for (const p of [resPage, folderPage, urlPage, viewPage]) {
        if (p?.sessionExpired) sessionExpired = true;
      }

      let countFromIndex = 0;
      if (resPage?.html) {
        countFromIndex += await mergeDocResults(resPage.html, resPage.finalUrl, 'Moodle Resources');
      }
      if (folderPage?.html && !isCancelled()) {
        countFromIndex += await mergeDocResults(folderPage.html, folderPage.finalUrl, 'Moodle Folder');
      }
      if (urlPage?.html && !isCancelled()) {
        countFromIndex += await mergeDocResults(urlPage.html, urlPage.finalUrl, 'Moodle Tautan');
      }
      if (viewPage?.html && !isCancelled()) {
        // Also extract direct files/YouTube/Drive embedded in course Labels & Section Summaries + mod/page/book
        countFromIndex += await mergeDocResults(viewPage.html, viewPage.finalUrl, 'Moodle Course');
      }

      // 2. Fallback if /course/resources.php was unavailable (404/empty) or 0 items found -> try mod/resource/index.php
      if ((!resPage?.html || countFromIndex === 0) && !isCancelled()) {
        const modResPage = await resolver.fetchHtmlSafe(modResourceIndexUrl, pageOrigin);
        if (modResPage?.sessionExpired) sessionExpired = true;
        if (modResPage?.html && !isCancelled()) {
          await mergeDocResults(modResPage.html, modResPage.finalUrl, 'Moodle Resource Index');
        }
      }
    } else {
      const page = await resolver.fetchHtmlSafe(course.url, pageOrigin);
      if (page?.sessionExpired) sessionExpired = true;
      if (page?.html && !isCancelled()) {
        const added = await mergeDocResults(page.html, page.finalUrl, course.isCatalog ? 'Katalog Detail' : 'LMS Course');
        if (added === 0 && course.isCatalog && typeof resolver.detectProtectedDownloadControls === 'function') {
          try {
            const parsedDoc = new DOMParser().parseFromString(page.html, 'text/html');
            const prot = resolver.detectProtectedDownloadControls(parsedDoc);
            if (prot?.count > 0) {
              return {
                files: [],
                sessionExpired,
                protectedControl: prot
              };
            }
          } catch {
            // ignore
          }
        }
      }
    }

    return {
      files: tagCourseFiles(Array.from(foundMap.values()), course),
      sessionExpired,
      protectedControl: null
    };
  }

  async function scanSelectedCourses(courses, options = {}) {
    const startedAt = Date.now();
    window.__FileSwiftCourseScanCancelled = false;
    const isCancelled = () => Boolean(window.__FileSwiftCourseScanCancelled);

    const list = Array.isArray(courses) ? courses.slice(0, MAX_BATCH_COURSES) : [];
    const total = list.length;
    const isCatalogBatch = total > 0 && list.every((c) => Boolean(c.isCatalog));
    const batchMode = isCatalogBatch ? 'catalog' : 'dashboard';
    if (total === 0) {
      return {
        files: [],
        scannedCourses: 0,
        totalCourses: 0,
        mode: batchMode,
        protectedDetailCount: 0,
        protectedSampleLabel: '',
        cancelled: false,
        sessionExpired: false,
        elapsedMs: 0,
        strategiesUsed: []
      };
    }

    let pageOrigin = '';
    try {
      pageOrigin = new URL(options.baseHref || location.href).origin;
    } catch {
      return { files: [], scannedCourses: 0, totalCourses: total, mode: batchMode, protectedDetailCount: 0, protectedSampleLabel: '', cancelled: false, sessionExpired: false, elapsedMs: 0, strategiesUsed: [] };
    }

    const dedupeKey = (u) => (window.__FileSwiftUtils?.canonicalizeDedupeKey ? window.__FileSwiftUtils.canonicalizeDedupeKey(u) : u);
    const allFilesMap = new Map();
    let cursor = 0;
    let doneCount = 0;
    let sessionExpired = false;
    let protectedDetailCount = 0;
    let protectedSampleLabel = '';

    emitProgress(0, total, list[0]?.title || '', 0, batchMode);

    async function worker() {
      while (cursor < total && !isCancelled()) {
        const idx = cursor++;
        const course = list[idx];
        emitProgress(doneCount, total, course.title, allFilesMap.size, batchMode);

        const courseRes = await scanSingleCourse(course, pageOrigin, isCancelled);
        if (courseRes?.sessionExpired) sessionExpired = true;
        if (courseRes?.protectedControl?.count > 0) {
          protectedDetailCount++;
          if (!protectedSampleLabel && courseRes.protectedControl.sampleLabel) {
            protectedSampleLabel = courseRes.protectedControl.sampleLabel;
          }
        }
        for (const f of courseRes?.files || []) {
          const k = isCatalogBatch ? dedupeKey(f?.url || '') : `${course.id}::${dedupeKey(f?.url || '')}`;
          if (f?.url && !allFilesMap.has(k)) {
            allFilesMap.set(k, f);
          }
        }
        doneCount++;
        emitProgress(doneCount, total, course.title, allFilesMap.size, batchMode);
      }
    }

    const concurrency = isCatalogBatch ? CATALOG_CONCURRENCY : COURSE_CONCURRENCY;
    const workers = [];
    for (let i = 0; i < Math.min(concurrency, total); i++) {
      workers.push(worker());
    }
    await Promise.all(workers);

    return {
      files: Array.from(allFilesMap.values()),
      scannedCourses: doneCount,
      totalCourses: total,
      mode: batchMode,
      protectedDetailCount,
      protectedSampleLabel,
      cancelled: isCancelled(),
      sessionExpired,
      elapsedMs: Date.now() - startedAt,
      strategiesUsed: [
        isCatalogBatch
          ? 'Katalog Detail (1-Hop)'
          : list.some((c) => c.isMoodle)
            ? 'Dashboard Moodle'
            : 'Dashboard LMS'
      ]
    };
  }

  window.__FileSwiftCancelCourseScan = () => {
    window.__FileSwiftCourseScanCancelled = true;
    return { cancelled: true };
  };

  window.__FileSwiftCourseCrawler = {
    detectCoursesOnPage,
    detectCatalogItemsOnPage,
    scanSelectedCourses,
    cleanCourseName
  };
})();
