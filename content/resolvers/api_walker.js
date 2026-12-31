/**
 * FileSwift — Universal JSON API Replay & Recursive File Walker (Layer 3)
 * Generalizes the HSI Edu silent JSON-API discovery technique for any SPA/Flutter/React/Vue
 * web app that loads course/file lists via read-only GET JSON APIs.
 * Strictly read-only GET replay of observed PerformanceResourceTiming entries;
 * blocks auth/mutating/analytics endpoints and never sends cookies cross-origin.
 */

(() => {
  if (window.__FileSwiftApiWalker) return;

  const MAX_API_ENDPOINTS = 12;
  const CONCURRENCY = 3;
  const TIMEOUT_MS = 6000;
  const MAX_DEPTH = 10;
  const MAX_NODES = 2500;

  const API_PATH_HINT_RE = /(?:\/api\/|\/v[1-9]\d*\/|\/graphql\b|\/(?:lesson|lessons|module|modules|materi|material|materials|course|courses|file|files|resource|resources|content|contents|attachment|attachments|document|documents|media|lecture|lectures|chapter|chapters|syllabus|handout|recording|recordings|ebook|ebooks|book|books|catalog|catalogue|katalog|library|pustaka|kitab|journal|paper|papers|article|articles|publication|publications|repository|archive|archives|item|items|report|reports|laporan|rekap|export|exports|spreadsheet|spreadsheets|excel|sheet|sheets|dataset|datasets)\b|\.json(?:\?|$))/i;
  const OBJECT_STORAGE_HOST_RE = /(?:linodeobjects\.com|s3[.-][a-z0-9-]+\.amazonaws\.com|storage\.googleapis\.com|firebasestorage\.googleapis\.com|blob\.core\.windows\.net|r2\.dev|digitaloceanspaces\.com|cloudinary\.com|cloudfront\.net|backblazeb2\.com)/i;
  const RELATIVE_FILE_PATH_RE = /^\/[^\s"'<>\\]+\.([a-z0-9]{2,5})(?:[?#][^\s"'<>]*)?$/i;
  const COVER_IMAGE_HINT_RE = /(?:icon|logo|avatar|thumb|thumbnail|favicon|banner|profile|cover|poster|sampul|photo|picture|image|img)/i;
  const TITLE_KEYS = ['title', 'title_only', 'name', 'label', 'filename', 'fileName', 'file_name', 'displayName', 'display_name', 'subject', 'heading', 'moduleName', 'module_name'];
  const CODE_KEYS = ['code', 'kode', 'number', 'lessonCode', 'lesson_code'];

  function pickLocalTitle(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return '';
    let title = '';
    let code = '';
    for (const k of TITLE_KEYS) {
      if (typeof obj[k] === 'string' && obj[k].trim().length >= 2 && obj[k].trim().length <= 160) {
        title = obj[k].trim();
        break;
      }
    }
    for (const k of CODE_KEYS) {
      if (typeof obj[k] === 'string' && obj[k].trim().length >= 2 && obj[k].trim().length <= 32) {
        code = obj[k].trim();
        break;
      }
    }
    if (code && title && !title.toLowerCase().includes(code.toLowerCase())) {
      return `${code} - ${title}`;
    }
    return title || code;
  }

  function pickSiblingExtHint(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return '';
    const utils = window.__FileSwiftUtils;
    if (!utils) return '';
    const hintKeys = ['filename', 'fileName', 'file_name', 'ext', 'extension', 'mime', 'mimeType', 'mime_type', 'contentType', 'content_type', 'type', 'format'];
    for (const k of hintKeys) {
      const val = obj[k];
      if (typeof val !== 'string' || !val.trim()) continue;
      const ext = utils.detectExtFromFilename(val) || utils.detectExtFromMime(val);
      if (ext) return ext;
      const low = val.trim().toLowerCase();
      if (utils.EXT_TO_CATEGORY[low]) return low;
    }
    return '';
  }

  function resolveJsonCandidateUrl(raw, sourceUrl) {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^https?:\/\//i.test(trimmed)) {
      return { url: trimmed, isRelative: false };
    }
    if (sourceUrl && RELATIVE_FILE_PATH_RE.test(trimmed) && !/^\/(?:_next|static|assets)\//i.test(trimmed)) {
      const utils = window.__FileSwiftUtils;
      const resolved = utils?.resolveUrl ? utils.resolveUrl(trimmed, sourceUrl) : null;
      if (resolved) {
        return { url: resolved, isRelative: true };
      }
    }
    return null;
  }

  function walkJsonForFiles(rootData, sourceUrl) {
    const utils = window.__FileSwiftUtils;
    if (!utils || !rootData || typeof rootData !== 'object') return [];

    const foundMap = new Map();
    const visited = new WeakSet();
    let nodeCount = 0;

    function visit(node, depth, inheritedTitle) {
      if (depth > MAX_DEPTH || nodeCount > MAX_NODES || node == null) return;
      nodeCount++;

      if (typeof node === 'string') {
        const resolvedCand = resolveJsonCandidateUrl(node, sourceUrl);
        if (!resolvedCand) return;
        const trimmed = resolvedCand.url;

        // YouTube URLs inside JSON APIs -> category 'link'
        const yt = utils.normalizeYouTubeUrl ? utils.normalizeYouTubeUrl(trimmed) : null;
        if (yt) {
          if (!foundMap.has(yt.url)) {
            foundMap.set(yt.url, {
              url: yt.url,
              ext: yt.ext,
              category: 'link',
              title: inheritedTitle || 'Video YouTube',
              host: utils.getHostSafe(yt.url),
              source: 'API JSON • YouTube'
            });
          }
          return;
        }

        // Cloud/Viewer normalization first (e.g. Google Docs .../edit -> .../export?format=pdf)
        const cloud = utils.normalizeCloudOrViewerUrl(trimmed);
        if (cloud && utils.EXT_TO_CATEGORY[cloud.ext] && utils.isSafeReadOnlyUrl(cloud.url)) {
          if (!foundMap.has(cloud.url)) {
            foundMap.set(cloud.url, {
              url: cloud.url,
              ext: cloud.ext,
              category: utils.EXT_TO_CATEGORY[cloud.ext],
              title: inheritedTitle || utils.inferTitleFromElement(null, cloud.url),
              host: utils.getHostSafe(cloud.url),
              source: `API JSON • ${cloud.sourceHint}`
            });
          }
          return;
        }

        if (!utils.isSafeReadOnlyUrl(trimmed)) return;

        const ext = utils.detectExtFromUrl(trimmed);
        if (ext && utils.EXT_TO_CATEGORY[ext]) {
          // Skip UI icon/avatar/cover thumbnail images inside JSON payloads
          if (utils.EXT_TO_CATEGORY[ext] === 'image' && COVER_IMAGE_HINT_RE.test(trimmed)) {
            return;
          }
          if (!foundMap.has(trimmed)) {
            foundMap.set(trimmed, {
              url: trimmed,
              ext,
              category: utils.EXT_TO_CATEGORY[ext],
              title: inheritedTitle || utils.inferTitleFromElement(null, trimmed),
              host: utils.getHostSafe(trimmed),
              source: 'API JSON Replay',
              ...(resolvedCand.isRelative ? { _fromRelativePath: true } : {})
            });
          }
        }
        return;
      }

      if (typeof node !== 'object') return;
      if (visited.has(node)) return;
      visited.add(node);

      if (Array.isArray(node)) {
        for (const item of node) {
          visit(item, depth + 1, inheritedTitle);
          if (nodeCount > MAX_NODES) break;
        }
        return;
      }

      const localTitle = pickLocalTitle(node) || inheritedTitle;
      const siblingExtHint = pickSiblingExtHint(node);

      for (const [k, v] of Object.entries(node)) {
        if (nodeCount > MAX_NODES) break;
        const resolvedCand = typeof v === 'string' ? resolveJsonCandidateUrl(v, sourceUrl) : null;
        if (resolvedCand) {
          const urlStr = resolvedCand.url;

          const cloud = utils.normalizeCloudOrViewerUrl(urlStr);
          if (cloud && utils.EXT_TO_CATEGORY[cloud.ext] && utils.isSafeReadOnlyUrl(cloud.url)) {
            if (!foundMap.has(cloud.url)) {
              foundMap.set(cloud.url, {
                url: cloud.url,
                ext: cloud.ext,
                category: utils.EXT_TO_CATEGORY[cloud.ext],
                title: localTitle || utils.inferTitleFromElement(null, cloud.url),
                host: utils.getHostSafe(cloud.url),
                source: `API JSON • ${cloud.sourceHint}`
              });
            }
            continue;
          }

          if (!utils.isSafeReadOnlyUrl(urlStr)) continue;

          let ext = utils.detectExtFromUrl(urlStr);
          if (!ext && siblingExtHint && (OBJECT_STORAGE_HOST_RE.test(urlStr) || /(?:url|link|href|file|download|src|path)/i.test(k))) {
            ext = siblingExtHint;
          }

          if (ext && utils.EXT_TO_CATEGORY[ext]) {
            if (utils.EXT_TO_CATEGORY[ext] === 'image' && COVER_IMAGE_HINT_RE.test(`${k} ${urlStr}`)) {
              continue;
            }
            if (!foundMap.has(urlStr)) {
              foundMap.set(urlStr, {
                url: urlStr,
                ext,
                category: utils.EXT_TO_CATEGORY[ext],
                title: localTitle || utils.inferTitleFromElement(null, urlStr),
                host: utils.getHostSafe(urlStr),
                source: 'API JSON Replay',
                ...(resolvedCand.isRelative ? { _fromRelativePath: true } : {})
              });
            }
            continue;
          }
        }
        visit(v, depth + 1, localTitle);
      }
    }

    visit(rootData, 0, '');
    return Array.from(foundMap.values());
  }

  function collectApiCandidates(pageOrigin) {
    const utils = window.__FileSwiftUtils;
    if (!utils || typeof performance === 'undefined' || !performance.getEntriesByType) return [];

    const entries = performance.getEntriesByType('resource') || [];
    const seen = new Set();
    const candidates = [];

    // Iterate newest first (most relevant to current SPA route)
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i];
      if (!entry?.name) continue;
      if (entry.initiatorType && entry.initiatorType !== 'fetch' && entry.initiatorType !== 'xmlhttprequest') {
        continue;
      }

      const urlStr = entry.name;
      if (seen.has(urlStr)) continue;
      if (!utils.isSafeReadOnlyUrl(urlStr)) continue;
      if (!API_PATH_HINT_RE.test(urlStr)) continue;
      // Skip static JS/CSS/font/image resources
      if (/\.(?:js|mjs|css|woff2?|ttf|eot|svg|png|jpe?g|webp|gif|ico)(?:\?|$)/i.test(urlStr)) continue;

      let u;
      try {
        u = new URL(urlStr);
      } catch {
        continue;
      }

      seen.add(urlStr);
      candidates.push({
        url: urlStr,
        sameOrigin: u.origin === pageOrigin
      });

      if (candidates.length >= MAX_API_ENDPOINTS) break;
    }

    return candidates;
  }

  async function fetchJsonCandidate(cand) {
    const utils = window.__FileSwiftUtils;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      // Same-origin sends session cookies; cross-origin uses 'omit' to never leak cookies
      const res = await fetch(cand.url, {
        method: 'GET',
        credentials: cand.sameOrigin ? 'include' : 'omit',
        headers: { Accept: 'application/json, text/plain, */*' },
        signal: controller.signal
      });
      if (!res.ok) return null;
      if (res.url && utils && !utils.isSafeReadOnlyUrl(res.url)) return null;
      const ct = (res.headers?.get('content-type') || '').toLowerCase();
      if (!ct.includes('json') && !ct.includes('text/plain')) return null;
      const text = await res.text();
      if (!text || text.length > 5 * 1024 * 1024) return null;
      const trimmed = text.trim();
      if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
      return JSON.parse(trimmed);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function verifyRelativeSampleReachable(sampleUrl, sameOrigin) {
    const utils = window.__FileSwiftUtils;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(sampleUrl, {
        method: 'HEAD',
        credentials: sameOrigin ? 'include' : 'omit',
        redirect: 'follow',
        signal: controller.signal
      });
      if (!res || !res.ok) return false;
      if (res.url && utils?.isLoginRedirectUrl?.(res.url)) return false;
      const ct = (res.headers?.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html') || ct.includes('application/xhtml')) return false;
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async function discoverFromJsonApis(pageOrigin, alreadyFoundUrls) {
    const candidates = collectApiCandidates(pageOrigin);
    if (candidates.length === 0) {
      return { files: [], endpointsChecked: 0, blockedRelativePathsCount: 0 };
    }

    const foundMap = new Map();
    let blockedRelativePathsCount = 0;
    let cursor = 0;

    async function worker() {
      while (cursor < candidates.length) {
        const idx = cursor++;
        const cand = candidates[idx];
        const json = await fetchJsonCandidate(cand);
        if (!json) continue;
        const extracted = walkJsonForFiles(json, cand.url);

        // Verify relative-path candidates via 1 lightweight HEAD probe so private/internal storage paths
        // returning 404/403 (e.g. gated download APIs) are dropped instead of producing broken links.
        const relativeItems = extracted.filter((x) => x?._fromRelativePath);
        let relativeAllowed = true;
        if (relativeItems.length > 0) {
          relativeAllowed = await verifyRelativeSampleReachable(relativeItems[0].url, cand.sameOrigin);
          if (!relativeAllowed) {
            blockedRelativePathsCount += relativeItems.length;
          }
        }

        for (const rawItem of extracted) {
          if (!rawItem?.url) continue;
          if (rawItem._fromRelativePath && !relativeAllowed) continue;
          const item = rawItem._fromRelativePath ? { ...rawItem } : rawItem;
          if (item._fromRelativePath) delete item._fromRelativePath;
          if (!foundMap.has(item.url) && !alreadyFoundUrls.has(item.url)) {
            foundMap.set(item.url, item);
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
      endpointsChecked: candidates.length,
      blockedRelativePathsCount
    };
  }

  window.__FileSwiftApiWalker = {
    walkJsonForFiles,
    collectApiCandidates,
    discoverFromJsonApis
  };
})();
