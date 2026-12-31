/**
 * FileSwift — Universal Multi-Strategy On-Demand Scanner (v1.4.0)
 * Orchestrates:
 *   Layer 1: Direct URL, Static DOM, Shadow DOM, Cloud/Viewer Normalizer, Network Cache
 *   Layer 2: Same-Origin Indirect Link & Wrapper Resolver (Moodle, SIAKAD, PHP/Laravel LMS)
 *   Layer 3: Universal JSON API Replay & Recursive File Walker (SPA/Flutter/React/Vue)
 * Injected ONLY when the user scans the active tab. 100% local, zero telemetry.
 */

(() => {
  function getUtils() {
    return window.__FileSwiftUtils || null;
  }

  function addFileCandidate(collectedMap, rawUrl, el, source, hintType = '', skipTinyImages = true, baseHref = location.href) {
    const utils = getUtils();
    if (!utils) return;
    const dedupeKey = (u) => (utils.canonicalizeDedupeKey ? utils.canonicalizeDedupeKey(u) : u);

    const url = utils.resolveUrl(rawUrl, baseHref);
    if (!url || collectedMap.has(dedupeKey(url))) return;

    // 0. YouTube links or embedded videos -> category 'link'
    const yt = utils.normalizeYouTubeUrl ? utils.normalizeYouTubeUrl(url) : null;
    if (yt) {
      const yk = dedupeKey(yt.url);
      if (!collectedMap.has(yk)) {
        collectedMap.set(yk, {
          url: yt.url,
          ext: yt.ext,
          category: 'link',
          title: utils.inferTitleFromElement(el, yt.url),
          host: utils.getHostSafe(yt.url),
          source: `${source} • YouTube`
        });
      }
      return;
    }

    // 1. Check cloud/viewer URLs first (Google Drive, Docs/Slides/Sheets, Dropbox, PDF.js, GitHub blob)
    const cloud = utils.normalizeCloudOrViewerUrl(url);
    if (cloud && utils.EXT_TO_CATEGORY[cloud.ext]) {
      const ck = dedupeKey(cloud.url);
      if (!collectedMap.has(ck)) {
        collectedMap.set(ck, {
          url: cloud.url,
          ext: cloud.ext,
          category: utils.EXT_TO_CATEGORY[cloud.ext],
          title: utils.inferTitleFromElement(el, cloud.url, cloud.titleHint),
          host: utils.getHostSafe(cloud.url),
          source: `${source} • ${cloud.sourceHint}`
        });
      }
      return;
    }

    // 2. Direct extension or download-attribute / MIME hint
    const dlAttr = el?.getAttribute?.('download') || '';
    const ext =
      utils.detectExtFromUrl(url, hintType) ||
      utils.detectExtFromFilename(dlAttr);

    if (!ext) return;
    const category = utils.EXT_TO_CATEGORY[ext];
    if (!category) return;

    if (category === 'image' && skipTinyImages && el?.tagName === 'IMG') {
      const w = el.naturalWidth || el.width || 0;
      const h = el.naturalHeight || el.height || 0;
      if ((w > 0 && w < 80) || (h > 0 && h < 80)) return;
    }
    if (category === 'image' && skipTinyImages && /\/theme\/image\.php|\/pix\/|favicon|sprite/i.test(url)) {
      return;
    }

    collectedMap.set(dedupeKey(url), {
      url,
      ext,
      category,
      title: utils.inferTitleFromElement(el, url, dlAttr),
      host: utils.getHostSafe(url),
      source
    });
  }

  function collectShadowRoots(root, out = [], depth = 0) {
    if (!root || depth > 5 || out.length > 40) return out;
    out.push(root);
    try {
      const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
      for (let i = 0; i < all.length && out.length <= 40; i++) {
        if (all[i].shadowRoot) {
          collectShadowRoots(all[i].shadowRoot, out, depth + 1);
        }
      }
    } catch {
      // ignore closed/inaccessible roots
    }
    return out;
  }

  function scanRoot(root, baseHref, skipTinyImages, collectedMap) {
    if (!root || typeof root.querySelectorAll !== 'function') return;

    // 1. Anchors & areas
    root.querySelectorAll('a[href], area[href]').forEach((el) => {
      const hint = el.getAttribute('type') || el.getAttribute('download') || '';
      addFileCandidate(collectedMap, el.getAttribute('href'), el, 'DOM Link', hint, skipTinyImages, baseHref);
    });

    // 2. Media elements
    root.querySelectorAll('audio[src], audio source[src]').forEach((el) => {
      addFileCandidate(collectedMap, el.getAttribute('src'), el, 'Audio', el.getAttribute('type') || 'audio/mpeg', skipTinyImages, baseHref);
    });
    root.querySelectorAll('video[src], video source[src]').forEach((el) => {
      addFileCandidate(collectedMap, el.getAttribute('src'), el, 'Video', el.getAttribute('type') || 'video/mp4', skipTinyImages, baseHref);
    });

    // 3. Embeds, objects, iframes
    root.querySelectorAll('embed[src], iframe[src]').forEach((el) => {
      addFileCandidate(collectedMap, el.getAttribute('src'), el, 'Embed', el.getAttribute('type') || '', skipTinyImages, baseHref);
    });
    root.querySelectorAll('object[data]').forEach((el) => {
      addFileCandidate(collectedMap, el.getAttribute('data'), el, 'Object', el.getAttribute('type') || '', skipTinyImages, baseHref);
    });

    // 4. Images
    root.querySelectorAll('img[src]').forEach((el) => {
      addFileCandidate(collectedMap, el.getAttribute('src'), el, 'Image', '', skipTinyImages, baseHref);
    });

    // 5. Common data-* attributes holding file URLs
    const dataAttrs = ['data-href', 'data-url', 'data-src', 'data-file', 'data-download', 'data-pdf', 'data-excel', 'data-xlsx', 'data-xls', 'data-csv', 'data-export'];
    const dataAttrHints = {
      'data-pdf': 'application/pdf',
      'data-excel': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'data-xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'data-xls': 'application/vnd.ms-excel',
      'data-csv': 'text/csv'
    };
    root.querySelectorAll(dataAttrs.map((a) => `[${a}]`).join(',')).forEach((el) => {
      for (const attr of dataAttrs) {
        const val = el.getAttribute(attr);
        if (val) {
          addFileCandidate(collectedMap, val, el, 'Data Attr', dataAttrHints[attr] || '', skipTinyImages, baseHref);
        }
      }
    });
  }

  function scanDocument(doc, baseHref, skipTinyImages, collectedMap) {
    // Check if the current page URL itself is a direct file (e.g., Chrome built-in PDF viewer tab)
    addFileCandidate(collectedMap, baseHref, null, 'Halaman Aktif', document.contentType || '', skipTinyImages, baseHref);

    // Scan main DOM + open Shadow DOM trees
    const roots = collectShadowRoots(doc);
    for (const r of roots) {
      scanRoot(r, baseHref, skipTinyImages, collectedMap);
    }

    // Scan same-origin iframes (skip cross-origin safely)
    doc.querySelectorAll('iframe').forEach((frame) => {
      try {
        if (frame.contentDocument) {
          scanDocument(frame.contentDocument, frame.contentWindow.location.href, skipTinyImages, collectedMap);
        }
      } catch {
        // Cross-origin iframe — browser security isolates this, skip safely
      }
    });
  }

  function scanPerformanceResources(collectedMap) {
    const utils = getUtils();
    if (!utils || typeof performance === 'undefined' || !performance.getEntriesByType) return;
    const entries = performance.getEntriesByType('resource') || [];
    for (const entry of entries) {
      const url = utils.resolveUrl(entry.name);
      if (!url || collectedMap.has(url)) continue;

      const ext = utils.detectExtFromUrl(url);
      if (!ext) continue;
      const category = utils.EXT_TO_CATEGORY[ext];
      if (!category) continue;
      // Skip UI/icon assets from resource timing
      if (category === 'image' && /icon|logo|favicon|sprite|avatar|\/theme\/image\.php|\/pix\//i.test(url)) continue;

      collectedMap.set(url, {
        url,
        ext,
        category,
        title: utils.inferTitleFromElement(null, url),
        host: utils.getHostSafe(url),
        source: 'Network Cache'
      });
    }
  }

  async function maybeAutoExpand() {
    const expandRegex = /^(selengkapnya|lihat semua|tampilkan semua|show more|load more|expand all|buka semua)$/i;
    const buttons = Array.from(document.querySelectorAll('button, a, [role="button"]')).filter((el) => {
      if (el.tagName === 'A') {
        const href = (el.getAttribute('href') || '').trim();
        if (href && !href.startsWith('#') && !/^javascript:/i.test(href)) return false;
      }
      const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
      return expandRegex.test(txt) && el.offsetParent !== null;
    });
    if (buttons.length === 0) return 0;

    const targets = buttons.slice(0, 80);
    targets.forEach((btn) => {
      try {
        btn.click();
      } catch {
        // ignore
      }
    });
    await new Promise((r) => setTimeout(r, 600));
    return targets.length;
  }

  window.__FileSwiftUniversalScan = async (options = {}) => {
    const startedAt = Date.now();
    const skipTinyImages = options.skipTinyImages !== false;
    const deepResolve = options.deepResolve !== false;
    const utils = getUtils();
    let expandedCount = 0;

    if (options.autoExpand) {
      expandedCount = await maybeAutoExpand();
    }

    const collectedMap = new Map();
    const strategiesUsed = [];

    // Layer 1: Static DOM + Shadow DOM + Cloud/Viewer + Direct Tab URL + Network Cache
    scanDocument(document, location.href, skipTinyImages, collectedMap);
    scanPerformanceResources(collectedMap);
    if (collectedMap.size > 0) {
      strategiesUsed.push('DOM');
    }

    // Layer 2: Same-Origin Indirect Link & Wrapper Resolver (Moodle, SIAKAD, LMS /download/)
    let isMoodle = false;
    let sessionExpired = false;
    let resolvedLinksCount = 0;
    let indirectCandidatesCount = 0;
    let candidatesTruncated = false;
    const dedupeKey = (u) => (utils?.canonicalizeDedupeKey ? utils.canonicalizeDedupeKey(u) : u);
    if (deepResolve && window.__FileSwiftLinkResolver) {
      try {
        const res = await window.__FileSwiftLinkResolver.resolveIndirectLinks(
          document,
          location.href,
          new Set(Array.from(collectedMap.values()).map((f) => f.url))
        );
        isMoodle = Boolean(res.isMoodle);
        sessionExpired = Boolean(res.sessionExpired);
        resolvedLinksCount = res.resolvedCount || 0;
        indirectCandidatesCount = res.candidatesTotal || res.candidatesCount || 0;
        candidatesTruncated = Boolean(res.truncated);
        for (const item of res.files || []) {
          const k = dedupeKey(item?.url || '');
          if (item?.url && !collectedMap.has(k)) {
            collectedMap.set(k, item);
          }
        }
        if ((res.files || []).length > 0) {
          strategiesUsed.push(isMoodle ? 'Moodle Resolver' : 'LMS Resolver');
        }
      } catch {
        // Never fail the whole scan if Layer 2 errors
      }
    } else if (window.__FileSwiftLinkResolver) {
      isMoodle = window.__FileSwiftLinkResolver.isMoodlePage(document);
      const preview = window.__FileSwiftLinkResolver.collectIndirectCandidates(
        document,
        location.href,
        new Set(Array.from(collectedMap.values()).map((f) => f.url))
      );
      indirectCandidatesCount = preview?.total || 0;
    }

    // Layer 3: Universal JSON API Replay (generalized HSI Edu pattern for any SPA/Flutter/React app)
    let apiEndpointsChecked = 0;
    let blockedRelativePathsCount = 0;
    const isHsiEdu = location.hostname === 'edu.hsi.id';
    if (deepResolve && !isHsiEdu && window.__FileSwiftApiWalker) {
      try {
        const apiRes = await window.__FileSwiftApiWalker.discoverFromJsonApis(
          location.origin,
          new Set(Array.from(collectedMap.values()).map((f) => f.url))
        );
        apiEndpointsChecked = apiRes.endpointsChecked || 0;
        blockedRelativePathsCount = apiRes.blockedRelativePathsCount || 0;
        for (const item of apiRes.files || []) {
          const k = dedupeKey(item?.url || '');
          if (item?.url && !collectedMap.has(k)) {
            collectedMap.set(k, item);
          }
        }
        if ((apiRes.files || []).length > 0) {
          strategiesUsed.push('JSON API Replay');
        }
      } catch {
        // Never fail the whole scan if Layer 3 errors
      }
    }

    const courseTitle = utils ? utils.extractPageCourseTitle(document) : '';
    const dashboardInfo = window.__FileSwiftCourseCrawler
      ? window.__FileSwiftCourseCrawler.detectCoursesOnPage(document, location.href)
      : { isDashboard: false, mode: '', courses: [] };
    const protectedDownloadControls = window.__FileSwiftLinkResolver?.detectProtectedDownloadControls
      ? window.__FileSwiftLinkResolver.detectProtectedDownloadControls(document)
      : { count: 0, sampleLabel: '', hasCaptchaHint: false };

    return {
      pageTitle: document.title || location.hostname,
      courseTitle,
      hostname: location.hostname,
      isHsiEdu,
      isMoodle,
      sessionExpired,
      isDashboard: Boolean(dashboardInfo.isDashboard),
      pickerMode: dashboardInfo.mode || '',
      detectedCourses: Array.isArray(dashboardInfo.courses) ? dashboardInfo.courses : [],
      protectedDownloadControls,
      blockedRelativePathsCount,
      isFlutterApp: Boolean(document.querySelector('flutter-view, flt-glass-pane, flt-semantics-placeholder')),
      expandedCount,
      resolvedLinksCount,
      indirectCandidatesCount,
      candidatesTruncated,
      apiEndpointsChecked,
      strategiesUsed,
      elapsedMs: Date.now() - startedAt,
      files: Array.from(collectedMap.values())
    };
  };
})();
