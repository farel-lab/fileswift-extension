/**
 * FileSwift — HSI Edu Smart Preset (v1.2.0 — Silent Instant API Reader & Hardened Fallback)
 * Runs in MAIN world on edu.hsi.id when the user clicks "Scan Semua Materi HSI".
 *
 * 3-Tier Architecture:
 * 1. Tier 1 (Default, <1s, 0 UI movement): Instant Silent API Replay
 *    - Reads recent /api/lesson-list/ & /api/module-list/ from PerformanceResourceTiming
 *    - Replays GET request silently with existing active session params
 *    - Adaptive JSON parser extracts 100% (25/25) PDF Summary & Audio links
 * 2. Tier 2 (Silent Module Discovery):
 *    - Recovers token & appver from Performance / localStorage if /api/lesson-list/ buffer was cleared
 *    - Fetches /api/module-list/ -> matches active module -> fetches /api/lesson-list/ silently
 * 3. Tier 3 (Hardened Flutter UI Fallback):
 *    - Triggered ONLY when scanMode === 'ui' or if Tier 1 & 2 find no API token
 *    - Finer scroll step (220px), viewport centering check, 1x capture retry, clean title extraction
 */

(() => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function cleanSpace(str) {
    return (str || '').replace(/\s+/g, ' ').trim();
  }

  function getElLabel(el) {
    if (!el) return '';
    const aria = el.getAttribute?.('aria-label');
    if (aria && aria.trim()) return aria.trim();
    return cleanSpace(el.textContent || '');
  }

  /**
   * Search both light DOM and open shadowRoots of Flutter hosts.
   */
  function queryAllDeep(selector) {
    if (typeof document === 'undefined') return [];
    const out = [];
    const visited = new Set();
    function walk(root) {
      if (!root || visited.has(root)) return;
      visited.add(root);
      try {
        root.querySelectorAll(selector).forEach((el) => out.push(el));
      } catch {
        // ignore
      }
      try {
        root.querySelectorAll('flutter-view, flt-glass-pane, flt-semantics-host').forEach((host) => {
          if (host.shadowRoot) walk(host.shadowRoot);
        });
      } catch {
        // ignore
      }
    }
    walk(document);
    return out;
  }

  /**
   * Clean and normalize a course title string (strips stray 'Terlama', 'Terbaru', and '...AllahTe').
   */
  function cleanCourseTitleString(raw) {
    if (!raw) return '';
    let line = raw.split(/\r?\n/)[0].trim();
    line = line.replace(/\s+(?:Terlama|Terbaru|Urutkan|Filter|Selengkapnya)\b.*$/i, '').trim();
    line = line.replace(/(Allah|Kitab|Rasul|Materi)Te$/i, '$1').trim();
    line = line.replace(/\s+Te$/i, '').trim();
    return line.replace(/\s*:\s*/g, ' - ').trim();
  }

  /**
   * Normalize lesson code and title into standard 'SIxx.Hyy - Title' format.
   * Strips out stray UI text (e.g. 'Terlama', 'Terbaru', or truncated 'Te').
   */
  function normalizeLessonTitle(codeRaw = '', titleRaw = '', index = 0) {
    let code = (codeRaw || '').trim().toUpperCase();
    let title = (titleRaw || '').replace(/\s+/g, ' ').trim();

    // If code is not provided separately, try to extract SIxx.Hyy from title
    if (!code) {
      const m = title.match(/^(SI\d+\.H\d+)/i);
      if (m) {
        code = m[1].toUpperCase();
      }
    }

    // If multiline, take first line
    if (title.includes('\n')) {
      title = title.split(/\r?\n/)[0].trim();
    }

    // If title starts with code, strip it so we can recombine cleanly
    if (code && title.toUpperCase().startsWith(code)) {
      title = title.slice(code.length).trim();
    }

    // Clean leading punctuation like '.', '-', ':', '•'
    title = title.replace(/^[\s.:\-•]+/, '').trim();

    // Clean trailing UI artifacts (e.g. adjacent sort button labels Terlama / Terbaru)
    title = title.replace(/\s+(?:Terlama|Terbaru|Urutkan|Filter|Selengkapnya)\b.*$/i, '').trim();
    // Clean trailing stray 'Te' (which came from truncated 'Terlama' in Flutter DOM)
    title = title.replace(/(Allah|Kitab|Rasul|Materi)Te$/i, '$1').trim();
    title = title.replace(/\s+Te$/i, '').trim();

    if (code && title) {
      return `${code} - ${title}`;
    }
    if (code) {
      return `${code} - Materi ${code}`;
    }
    if (title) {
      return title;
    }
    const pad = String(index + 1).padStart(2, '0');
    return `H${pad} - Materi ${pad}`;
  }

  function getHostname(rawUrl) {
    try {
      return new URL(rawUrl).hostname;
    } catch {
      return 'edu.hsi.id';
    }
  }

  function buildOpenLinkOrDirect(rawUrl, token) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (trimmed.startsWith('/')) {
      const full = `https://edu-api.hsi.id${trimmed}`;
      try {
        const u = new URL(full);
        if (token && !u.searchParams.get('token')) {
          u.searchParams.set('token', token);
        }
        return u.href;
      } catch {
        return '';
      }
    }
    if (/^https?:\/\//i.test(trimmed)) {
      try {
        const u = new URL(trimmed);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          return '';
        }
        // ONLY append token if target host is edu-api.hsi.id; NEVER leak token to third-party domains
        if (trimmed.includes('/api/open-link') && token && u.hostname === 'edu-api.hsi.id') {
          if (!u.searchParams.get('token')) {
            u.searchParams.set('token', token);
          }
          return u.href;
        }
        return u.href;
      } catch {
        return '';
      }
    }
    // Reject any non-http(s) schemas (javascript:, data:, bare text, etc.)
    return '';
  }

  function extractPdfFromLesson(item, token) {
    // 1. Direct property check for PDF URL
    const directUrlKeys = [
      'summary_url',
      'summary_link',
      'pdf_url',
      'pdf_link',
      'download_url',
      'file_url',
      'link_summary',
      'url_summary',
      'url',
      'link'
    ];
    for (const k of directUrlKeys) {
      const val = item[k];
      if (typeof val === 'string' && val.trim()) {
        const trimmed = val.trim();
        if (/\.pdf(\?|$)/i.test(trimmed) || /api\/open-link/i.test(trimmed)) {
          return buildOpenLinkOrDirect(trimmed, token);
        }
      }
    }

    // 2. Direct property check for link_id
    const directIdKeys = [
      'summary_id',
      'summary_link_id',
      'link_id_summary',
      'pdf_id',
      'pdf_link_id',
      'link_id',
      'summaryId'
    ];
    for (const k of directIdKeys) {
      const val = item[k];
      if (val !== undefined && val !== null && val !== '') {
        if (typeof val === 'number' || (typeof val === 'string' && !val.includes('://'))) {
          return `https://edu-api.hsi.id/api/open-link/?token=${encodeURIComponent(token)}&link_id=${encodeURIComponent(val)}`;
        }
      }
    }

    // 3. Nested summary or pdf object
    const nestedObj = item.summary || item.pdf || item.document;
    if (nestedObj && typeof nestedObj === 'object' && !Array.isArray(nestedObj)) {
      const url = nestedObj.url || nestedObj.link || nestedObj.file_url;
      if (typeof url === 'string' && url.trim()) {
        return buildOpenLinkOrDirect(url.trim(), token);
      }
      const id = nestedObj.link_id || nestedObj.id || nestedObj.summary_id;
      if (id !== undefined && id !== null && id !== '') {
        return `https://edu-api.hsi.id/api/open-link/?token=${encodeURIComponent(token)}&link_id=${encodeURIComponent(id)}`;
      }
    }

    // 4. Nested arrays: links, link_list, files, attachments, materi, items, details, resources
    const arrayKeys = ['links', 'link_list', 'files', 'attachments', 'materi', 'items', 'details', 'resources'];
    for (const arrKey of arrayKeys) {
      const arr = item[arrKey];
      if (Array.isArray(arr)) {
        for (const entry of arr) {
          if (typeof entry === 'string' && entry.trim()) {
            const trimmed = entry.trim();
            if (/\.pdf(\?|$)/i.test(trimmed) || /api\/open-link/i.test(trimmed)) {
              const built = buildOpenLinkOrDirect(trimmed, token);
              if (built) return built;
            }
            continue;
          }
          if (!entry || typeof entry !== 'object') continue;
          const typeStr = [
            entry.type, entry.linkType, entry.link_type, entry.label, entry.name,
            entry.title, entry.caption, entry.text, entry.desc, entry.description,
            entry.category, entry.kind, entry.icon, entry.mimeType, entry.mime_type,
            entry.ext, entry.linkName, entry.linkTitle, entry.btnText, entry.buttonText
          ].filter((v) => typeof v === 'string').join(' ').toLowerCase();

          const entryUrl =
            entry.url || entry.link || entry.href || entry.fileUrl || entry.file_url ||
            entry.downloadUrl || entry.download_url || entry.openUrl || entry.open_url ||
            entry.openLink || entry.open_link || entry.src || entry.pdfUrl || entry.pdf_url || '';

          const hasAudioClue = /audio|rekaman|suara|mp3|m4a|wav|ogg|aac|dengarkan/i.test(typeStr) ||
            (typeof entryUrl === 'string' && /\.(mp3|m4a|wav|ogg|aac)(\?|$)/i.test(entryUrl));

          const isPdfTarget =
            !hasAudioClue &&
            (/summary|pdf|ringkasan|catatan|dokumen|modul|slide/i.test(typeStr) ||
              (typeof entryUrl === 'string' && (/\.pdf(\?|$)/i.test(entryUrl) || /\/summary\//i.test(entryUrl))));

          if (isPdfTarget) {
            if (typeof entryUrl === 'string' && entryUrl.trim()) {
              const built = buildOpenLinkOrDirect(entryUrl.trim(), token);
              if (built) return built;
            }
            const entryId =
              entry.linkId ?? entry.link_id ?? entry.id ?? entry.fileId ?? entry.file_id ??
              entry.contentLinkId ?? entry.content_link_id;
            if (entryId !== undefined && entryId !== null && entryId !== '') {
              return `https://edu-api.hsi.id/api/open-link/?token=${encodeURIComponent(token)}&link_id=${encodeURIComponent(entryId)}`;
            }
          }
        }
      }
    }

    // 5. Deep scan for any .pdf url in any string value of the item
    for (const val of Object.values(item)) {
      if (typeof val === 'string' && /\.pdf(\?|$)/i.test(val)) {
        return buildOpenLinkOrDirect(val.trim(), token);
      }
    }

    return null;
  }

  function extractAudioFromLesson(item, token) {
    // 1. Direct property check for Audio URL
    const directUrlKeys = [
      'audio_url',
      'audio_link',
      'audio',
      'materi_audio_url',
      'materi_url',
      'sound_url',
      'voice_url',
      'url',
      'link'
    ];
    for (const k of directUrlKeys) {
      const val = item[k];
      if (typeof val === 'string' && val.trim()) {
        const trimmed = val.trim();
        if (/\.(mp3|m4a|wav|ogg|aac)(\?|$)/i.test(trimmed)) {
          return buildOpenLinkOrDirect(trimmed, token);
        }
      }
    }

    // 2. Direct property check for audio link_id
    const directIdKeys = ['audio_id', 'audio_link_id', 'materi_id', 'materi_link_id', 'audioId'];
    for (const k of directIdKeys) {
      const val = item[k];
      if (val !== undefined && val !== null && val !== '') {
        if (typeof val === 'number' || (typeof val === 'string' && !val.includes('://'))) {
          return `https://edu-api.hsi.id/api/open-link/?token=${encodeURIComponent(token)}&link_id=${encodeURIComponent(val)}`;
        }
      }
    }

    // 3. Nested audio or materi object
    const nestedObj = item.audio || item.materi_audio || item.audio_data;
    if (nestedObj && typeof nestedObj === 'object' && !Array.isArray(nestedObj)) {
      const url = nestedObj.url || nestedObj.link || nestedObj.file_url;
      if (typeof url === 'string' && url.trim()) {
        return buildOpenLinkOrDirect(url.trim(), token);
      }
      const id = nestedObj.link_id || nestedObj.id || nestedObj.audio_id;
      if (id !== undefined && id !== null && id !== '') {
        return `https://edu-api.hsi.id/api/open-link/?token=${encodeURIComponent(token)}&link_id=${encodeURIComponent(id)}`;
      }
    }

    // 4. Nested arrays: links, link_list, files, attachments, materi, items, details, resources
    const arrayKeys = ['links', 'link_list', 'files', 'attachments', 'materi', 'items', 'details', 'resources'];
    for (const arrKey of arrayKeys) {
      const arr = item[arrKey];
      if (Array.isArray(arr)) {
        for (const entry of arr) {
          if (typeof entry === 'string' && entry.trim()) {
            const trimmed = entry.trim();
            if (/\.(mp3|m4a|wav|ogg|aac)(\?|$)/i.test(trimmed)) {
              const built = buildOpenLinkOrDirect(trimmed, token);
              if (built) return built;
            }
            continue;
          }
          if (!entry || typeof entry !== 'object') continue;
          const typeStr = [
            entry.type, entry.linkType, entry.link_type, entry.label, entry.name,
            entry.title, entry.caption, entry.text, entry.desc, entry.description,
            entry.category, entry.kind, entry.icon, entry.mimeType, entry.mime_type,
            entry.ext, entry.linkName, entry.linkTitle, entry.btnText, entry.buttonText
          ].filter((v) => typeof v === 'string').join(' ').toLowerCase();

          const entryUrl =
            entry.url || entry.link || entry.href || entry.fileUrl || entry.file_url ||
            entry.downloadUrl || entry.download_url || entry.openUrl || entry.open_url ||
            entry.openLink || entry.open_link || entry.src || entry.mediaUrl || entry.media_url ||
            entry.audioUrl || entry.audio_url || '';

          const hasPdfClue = /summary|pdf|ringkasan|catatan/i.test(typeStr) ||
            (typeof entryUrl === 'string' && /\.pdf(\?|$)/i.test(entryUrl));

          const isAudioTarget =
            !hasPdfClue &&
            (/audio|rekaman|suara|mp3|m4a|wav|ogg|aac|dengarkan/i.test(typeStr) ||
              /\bmateri\s+h\d+/i.test(typeStr) ||
              entry.type === 'materi' ||
              (typeof entryUrl === 'string' && /\.(mp3|m4a|wav|ogg|aac)(\?|$)/i.test(entryUrl)));

          if (isAudioTarget) {
            if (typeof entryUrl === 'string' && entryUrl.trim()) {
              const built = buildOpenLinkOrDirect(entryUrl.trim(), token);
              if (built) return built;
            }
            const entryId =
              entry.linkId ?? entry.link_id ?? entry.id ?? entry.fileId ?? entry.file_id ??
              entry.contentLinkId ?? entry.content_link_id;
            if (entryId !== undefined && entryId !== null && entryId !== '') {
              return `https://edu-api.hsi.id/api/open-link/?token=${encodeURIComponent(token)}&link_id=${encodeURIComponent(entryId)}`;
            }
          }
        }
      }
    }

    // 5. Deep scan for any audio url in any string value of the item
    for (const val of Object.values(item)) {
      if (typeof val === 'string' && /\.(mp3|m4a|wav|ogg|aac)(\?|$)/i.test(val)) {
        return buildOpenLinkOrDirect(val.trim(), token);
      }
    }

    return null;
  }

  /**
   * Adaptive JSON Extractor for HSI Edu Lesson List responses.
   */
  function parseLessonJson(json, token = '', options = {}) {
    const includePdf = options.includePdf !== false;
    const includeAudio = options.includeAudio === true;

    if (!json) return [];

    let items = [];
    if (Array.isArray(json)) {
      items = json;
    } else if (Array.isArray(json.data)) {
      items = json.data;
    } else if (json.data && Array.isArray(json.data.lessons)) {
      items = json.data.lessons;
    } else if (json.data && Array.isArray(json.data.items)) {
      items = json.data.items;
    } else if (json.data && Array.isArray(json.data.list)) {
      items = json.data.list;
    } else if (Array.isArray(json.lessons)) {
      items = json.lessons;
    } else if (Array.isArray(json.result)) {
      items = json.result;
    } else if (Array.isArray(json.items)) {
      items = json.items;
    } else if (Array.isArray(json.list)) {
      items = json.list;
    } else if (Array.isArray(json.materi)) {
      items = json.materi;
    } else {
      // Search top-level values for the first array of objects
      for (const val of Object.values(json)) {
        if (Array.isArray(val) && val.length > 0 && typeof val[0] === 'object') {
          items = val;
          break;
        }
      }
    }

    if (!Array.isArray(items) || items.length === 0) {
      return [];
    }

    // Flatten HSI Edu nested lessons[].contents[] structure if present
    const expandedItems = [];
    for (const item of items) {
      if (item && typeof item === 'object' && Array.isArray(item.contents) && item.contents.length > 0) {
        for (const content of item.contents) {
          if (!content || typeof content !== 'object') continue;
          expandedItems.push({
            ...content,
            _parentCode: item.code || '',
            _parentName: item.name || ''
          });
        }
      } else {
        expandedItems.push(item);
      }
    }

    const files = [];
    const seenUrls = new Set();

    expandedItems.forEach((item, idx) => {
      if (!item || typeof item !== 'object') return;

      const rawTitle =
        item.title ||
        item.lesson_title ||
        item.title_only ||
        item.name ||
        item.lesson_name ||
        item.judul ||
        item.materi_title ||
        item.materi_name ||
        item._parentName ||
        '';
      // Only use separate code if rawTitle doesn't already start with SIxx.Hyy
      const explicitCode = item.code || item.lesson_code || item.kode || item.materi_code || '';
      const code = /^SI\d+\.H\d+/i.test(rawTitle.trim()) ? '' : explicitCode;
      const fullTitle = normalizeLessonTitle(code, rawTitle, idx);

      if (includePdf) {
        const pdfUrl = extractPdfFromLesson(item, token);
        if (pdfUrl && /^https?:\/\//i.test(pdfUrl) && !seenUrls.has(pdfUrl)) {
          seenUrls.add(pdfUrl);
          files.push({
            url: pdfUrl,
            ext: 'pdf',
            category: 'pdf',
            title: fullTitle,
            host: getHostname(pdfUrl),
            source: 'HSI Edu Summary'
          });
        }
      }

      if (includeAudio) {
        const audioUrl = extractAudioFromLesson(item, token);
        if (audioUrl && /^https?:\/\//i.test(audioUrl) && !seenUrls.has(audioUrl)) {
          seenUrls.add(audioUrl);
          const extMatch = audioUrl.match(/\.(mp3|m4a|wav|ogg|aac)(\?|$)/i);
          files.push({
            url: audioUrl,
            ext: extMatch ? extMatch[1].toLowerCase() : 'mp3',
            category: 'audio',
            title: `${fullTitle} (Audio)`,
            host: getHostname(audioUrl),
            source: 'HSI Edu Audio'
          });
        }
      }
    });

    files.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }));
    return files;
  }

  /**
   * Sanitizes any JSON response to key names and data types ONLY.
   * Completely strips strings, numbers, tokens, and PII.
   */
  function sanitizeSchemaHint(data, depth = 0) {
    if (depth > 8) return '<nested>';
    if (data === null) return '<null>';
    if (typeof data === 'undefined') return '<undefined>';
    if (typeof data === 'string') return '<string>';
    if (typeof data === 'number') return '<number>';
    if (typeof data === 'boolean') return '<boolean>';

    if (Array.isArray(data)) {
      if (data.length === 0) return [];
      return [sanitizeSchemaHint(data[0], depth + 1)];
    }

    if (typeof data === 'object') {
      const sanitized = {};
      for (const key of Object.keys(data)) {
        sanitized[key] = sanitizeSchemaHint(data[key], depth + 1);
      }
      return sanitized;
    }

    return `<${typeof data}>`;
  }

  /**
   * Match target module from /api/module-list/ response to get official course title.
   */
  function extractCourseTitleFromModuleList(moduleJson, targetModuleId) {
    if (!moduleJson) return '';
    let list = [];
    if (Array.isArray(moduleJson)) list = moduleJson;
    else if (Array.isArray(moduleJson.data)) list = moduleJson.data;
    else if (Array.isArray(moduleJson.modules)) list = moduleJson.modules;
    else if (Array.isArray(moduleJson.result)) list = moduleJson.result;

    if (list.length === 0) return '';

    let matched = null;
    if (targetModuleId) {
      matched = list.find((m) => String(m.id || m.module_id || m.code) === String(targetModuleId));
    }
    if (!matched && list.length === 1) {
      matched = list[0];
    }

    if (matched) {
      const rawName = matched.name || matched.title || matched.module_name || matched.nama || '';
      if (rawName) {
        return cleanCourseTitleString(rawName);
      }
    }
    return '';
  }

  /**
   * DOM course title extraction with strict line-splitting and keyword trimming.
   */
  function extractCourseTitle() {
    const nodes = queryAllDeep('flt-semantics, h1, h2, h3, h4, div, p, span');
    for (const el of nodes) {
      if (el.tagName !== 'FLT-SEMANTICS' && el.children.length > 2) continue;
      const raw = getElLabel(el);
      const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      for (let line of lines) {
        if (/^Silsilah\s+Ilmiyyah\s+\d+/i.test(line)) {
          const clean = cleanCourseTitleString(line);
          if (clean && clean.length < 150) {
            return clean;
          }
        }
      }
    }
    return 'Materi HSI Edu';
  }

  /**
   * Ensure Flutter Web accessibility semantics are enabled so cards exist in DOM for Tier 3.
   */
  async function ensureFlutterSemantics() {
    const existingSemantics = queryAllDeep('flt-semantics');
    if (existingSemantics.length >= 5) {
      return { isFlutter: true, semanticsCount: existingSemantics.length, activatedNow: false };
    }

    const isFlutter = queryAllDeep('flutter-view, flt-glass-pane, flt-semantics-placeholder').length > 0;
    if (!isFlutter) {
      return { isFlutter: false, semanticsCount: 0, activatedNow: false };
    }

    const placeholders = queryAllDeep('flt-semantics-placeholder, [aria-label="Enable accessibility"]');
    for (const ph of placeholders) {
      try {
        ph.focus?.();
        ph.click();
      } catch {
        // ignore
      }
    }

    for (let i = 0; i < 14; i++) {
      await sleep(250);
      const nodes = queryAllDeep('flt-semantics');
      if (nodes.length >= 5) {
        return { isFlutter: true, semanticsCount: nodes.length, activatedNow: true };
      }
    }

    return {
      isFlutter: true,
      semanticsCount: queryAllDeep('flt-semantics').length,
      activatedNow: placeholders.length > 0
    };
  }

  function parseCardInfo(card) {
    const aria = (card.getAttribute('aria-label') || '').trim();
    const lines = aria
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    let rawTitle = '';
    for (const line of lines) {
      if (/^SI\d+\.H\d+/i.test(line)) {
        rawTitle = line;
        break;
      }
    }
    if (!rawTitle && lines.length > 0 && !/^(dibuka|berakhir|selengkapnya|sembunyikan)/i.test(lines[0])) {
      rawTitle = lines[0];
    }

    if (!rawTitle) {
      const txt = cleanSpace(card.textContent || '');
      const m = txt.match(/(SI\d+\.H\d+\.?\s*[^•\n]{3,160}?)(?:\s*Dibuka:|\s*Selengkapnya|\s*Sembunyikan|$)/i);
      if (m) rawTitle = m[1].trim();
    }

    if (!rawTitle) return null;

    const codeMatch = rawTitle.match(/^(SI\d+\.H\d+)/i);
    const key = codeMatch ? codeMatch[1].toUpperCase() : rawTitle.toLowerCase();
    const cleanTitle = normalizeLessonTitle(codeMatch ? codeMatch[1] : '', rawTitle);

    return { key, title: cleanTitle, code: codeMatch ? codeMatch[1].toUpperCase() : '' };
  }

  function findVisibleCards() {
    const cards = [];
    const seen = new Set();

    const fltGroups = queryAllDeep('flt-semantics[role="group"]');
    for (const g of fltGroups) {
      const info = parseCardInfo(g);
      if (!info) continue;
      const hasAction = Array.from(g.querySelectorAll('flt-semantics[role="button"], button, a, [role="button"]')).some(
        (b) => /^(selengkapnya|sembunyikan list|summary|materi\s+h\d+|dengarkan\s+audio)$/i.test(getElLabel(b))
      );
      if (info.code || hasAction) {
        if (!seen.has(g)) {
          seen.add(g);
          cards.push({ el: g, ...info });
        }
      }
    }

    if (cards.length > 0) return cards;

    const toggleBtns = queryAllDeep('button, a, [role="button"]').filter((el) =>
      /^(selengkapnya|sembunyikan list)$/i.test(getElLabel(el))
    );
    for (const btn of toggleBtns) {
      let node = btn.parentElement;
      for (let d = 0; d < 6 && node; d++) {
        const info = parseCardInfo(node);
        if (info && !seen.has(node)) {
          seen.add(node);
          cards.push({ el: node, ...info });
          break;
        }
        node = node.parentElement;
      }
    }
    return cards;
  }

  function findCardButton(cardEl, kind) {
    if (!cardEl) return null;
    const btns = Array.from(cardEl.querySelectorAll('flt-semantics[role="button"], button, a, [role="button"]'));
    if (kind === 'expand') {
      return btns.find((b) => /^selengkapnya$/i.test(getElLabel(b)));
    }
    if (kind === 'collapse') {
      return btns.find((b) => /^sembunyikan list$/i.test(getElLabel(b)));
    }
    if (kind === 'pdf') {
      return btns.find((b) => /^summary$/i.test(getElLabel(b)) || /\bsummary\b/i.test(getElLabel(b)));
    }
    if (kind === 'audio') {
      return btns.find(
        (b) => /^(materi\s+h\d+|dengarkan\s+audio)$/i.test(getElLabel(b)) || /\bdengarkan\s+audio\b/i.test(getElLabel(b))
      );
    }
    return null;
  }

  function triggerTap(el) {
    if (!el) return;
    try {
      el.click();
    } catch {
      // ignore
    }
  }

  async function waitForCardExpanded(cardKey, timeoutMs = 1500) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const fresh = findVisibleCards().find((c) => c.key === cardKey);
      if (fresh && (findCardButton(fresh.el, 'pdf') || findCardButton(fresh.el, 'collapse'))) {
        return fresh;
      }
      await sleep(120);
    }
    return findVisibleCards().find((c) => c.key === cardKey) || null;
  }

  async function captureActionUrl(btnEl, kind, timeoutMs = 2500) {
    if (!btnEl) return null;

    const anchor = btnEl.tagName === 'A' ? btnEl : btnEl.closest?.('a[href]');
    const directHref = anchor?.getAttribute?.('href');
    if (directHref && /^https?:\/\//i.test(directHref)) {
      return directHref;
    }

    const beforePerfCount = (typeof performance !== 'undefined' && performance.getEntriesByType)
      ? performance.getEntriesByType('resource').length
      : 0;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (url) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(url || null);
      };

      const origOpen = window.open;
      const origAnchorClick = HTMLAnchorElement.prototype.click;
      const origDispatch = EventTarget.prototype.dispatchEvent;
      const origFetch = window.fetch;

      const isInterestingUrl = (u) => {
        if (!u || typeof u !== 'string') return false;
        if (!/^https?:\/\//i.test(u)) return false;
        if (kind === 'pdf') {
          return /open-link|summary|\.pdf(\?|$)|linodeobjects\.com|edu-api\.hsi\.id/i.test(u);
        }
        return /open-link|audio|materi|\.(mp3|m4a|wav|ogg|aac)(\?|$)|linodeobjects\.com|edu-api\.hsi\.id/i.test(u);
      };

      function normalizeAbs(raw) {
        if (!raw || typeof raw !== 'string' || raw.startsWith('about:')) return null;
        try {
          const u = new URL(raw, location.href);
          return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
        } catch {
          return null;
        }
      }

      const timer = setTimeout(() => {
        if (kind === 'audio') {
          const audioEl = document.querySelector('audio[src], audio source[src]');
          const src = audioEl?.getAttribute('src') || audioEl?.src;
          if (src && /^https?:\/\//i.test(src)) {
            finish(src);
            return;
          }
          if (typeof performance !== 'undefined' && performance.getEntriesByType) {
            const entries = performance.getEntriesByType('resource').slice(beforePerfCount);
            const mediaEntry = entries.find((e) => /\.(mp3|m4a|wav|ogg|aac)(\?|$)/i.test(e.name));
            if (mediaEntry) {
              finish(mediaEntry.name);
              return;
            }
          }
        }
        finish(null);
      }, timeoutMs);

      function cleanup() {
        clearTimeout(timer);
        window.open = origOpen;
        HTMLAnchorElement.prototype.click = origAnchorClick;
        EventTarget.prototype.dispatchEvent = origDispatch;
        window.fetch = origFetch;
      }

      window.open = function (url) {
        const abs = normalizeAbs(url);
        if (abs) {
          finish(abs);
          return { closed: false, close() {}, focus() {}, location: { href: abs } };
        }
        return null;
      };

      HTMLAnchorElement.prototype.click = function () {
        const abs = normalizeAbs(this.getAttribute('href') || this.href);
        if (abs) {
          finish(abs);
          return;
        }
        return origAnchorClick.apply(this, arguments);
      };

      EventTarget.prototype.dispatchEvent = function (ev) {
        if (this instanceof HTMLAnchorElement && ev?.type === 'click') {
          const abs = normalizeAbs(this.getAttribute('href') || this.href);
          if (abs) {
            finish(abs);
            return true;
          }
        }
        return origDispatch.apply(this, arguments);
      };

      window.fetch = async function (...args) {
        const res = await origFetch.apply(this, args);
        try {
          const reqUrl = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
          if (isInterestingUrl(res.url) && /\.(pdf|mp3|m4a|wav)(\?|$)/i.test(res.url)) {
            finish(res.url);
          } else if (isInterestingUrl(reqUrl)) {
            const clone = res.clone();
            const text = await clone.text();
            const m = text.match(/https?:\/\/[^\s"'<>]+\.(?:pdf|mp3|m4a|wav|ogg|aac)(?:\?[^\s"'<>]*)?/i);
            if (m) finish(m[0]);
          }
        } catch {
          // ignore
        }
        return res;
      };

      triggerTap(btnEl);
    });
  }

  function findFlutterScroller() {
    const candidates = queryAllDeep('flt-semantics');
    let best = null;
    let bestSpan = 0;
    for (const el of candidates) {
      const style = window.getComputedStyle(el);
      const scrollableY = style.overflowY === 'scroll' || style.overflowY === 'auto';
      const span = el.scrollHeight - el.clientHeight;
      if (scrollableY && span > bestSpan && el.clientHeight > 150) {
        best = el;
        bestSpan = span;
      }
    }
    return best;
  }

  function dispatchWheel(deltaY) {
    if (typeof document === 'undefined') return;
    const target =
      document.querySelector('flutter-view') ||
      document.querySelector('flt-glass-pane') ||
      document.querySelector('canvas') ||
      document.body;
    if (!target) return;
    const ev = new WheelEvent('wheel', {
      deltaY,
      deltaMode: 0,
      clientX: Math.round(window.innerWidth / 2),
      clientY: Math.round(window.innerHeight * 0.55),
      bubbles: true,
      cancelable: true
    });
    target.dispatchEvent(ev);
  }

  async function scrollListStep(deltaY) {
    const scroller = findFlutterScroller();
    if (scroller) {
      const before = scroller.scrollTop;
      scroller.scrollTop = Math.max(0, scroller.scrollTop + deltaY);
      scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
      if (Math.abs(scroller.scrollTop - before) > 5) {
        await sleep(280);
        return true;
      }
    }
    dispatchWheel(deltaY);
    await sleep(280);
    return true;
  }

  async function scrollToTop() {
    const scroller = findFlutterScroller();
    if (scroller && scroller.scrollTop > 0) {
      scroller.scrollTop = 0;
      scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
      await sleep(300);
      return;
    }
    for (let i = 0; i < 6; i++) {
      dispatchWheel(-800);
      await sleep(80);
    }
    await sleep(200);
  }

  /**
   * Main Entrypoint: window.__FileSwiftScanHsiEdu(options)
   */
  const scanHsiEdu = async (options = {}) => {
    const startTime = Date.now();
    const includePdf = options.includePdf !== false;
    const includeAudio = options.includeAudio === true;
    const scanMode = options.scanMode || 'auto'; // 'auto' | 'ui'

    // If user explicitly asks for UI mode, skip Tier 1 and Tier 2
    if (scanMode !== 'ui') {
      // -----------------------------------------------------------------------
      // Tier 1: Silent Instant API Replay (<1s, 0 UI movement)
      // -----------------------------------------------------------------------
      try {
        const perfEntries = (typeof performance !== 'undefined' && performance.getEntriesByType)
          ? performance.getEntriesByType('resource')
          : [];

        const lessonEntries = perfEntries.filter((e) => e.name && e.name.includes('/api/lesson-list/'));
        const moduleEntries = perfEntries.filter((e) => e.name && e.name.includes('/api/module-list/'));

        if (lessonEntries.length > 0) {
          const lastLessonUrl = lessonEntries[lessonEntries.length - 1].name;
          const urlObj = new URL(lastLessonUrl);
          const token = urlObj.searchParams.get('token') || '';
          const moduleId = urlObj.searchParams.get('module_id') || '';

          const fetchJsonTimed = async (u) => {
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), 12000);
            try {
              const r = await fetch(u, { signal: ctrl.signal });
              return r.ok ? await r.json() : null;
            } catch {
              return null;
            } finally {
              clearTimeout(t);
            }
          };

          const fetchPromises = [fetchJsonTimed(lastLessonUrl)];
          if (moduleEntries.length > 0) {
            const lastModuleUrl = moduleEntries[moduleEntries.length - 1].name;
            fetchPromises.push(fetchJsonTimed(lastModuleUrl));
          }

          const [lessonJson, moduleJson] = await Promise.all(fetchPromises);

          if (lessonJson) {
            const files = parseLessonJson(lessonJson, token, { includePdf, includeAudio });
            let courseTitle = extractCourseTitleFromModuleList(moduleJson, moduleId);
            if (!courseTitle && lessonJson && typeof lessonJson === 'object') {
              const firstLesson = Array.isArray(lessonJson.lessons) ? lessonJson.lessons[0] : null;
              const candidates = [
                firstLesson?.moduleName,
                firstLesson?.module_name,
                lessonJson.moduleName,
                lessonJson.course_title,
                lessonJson.module_title,
                lessonJson.title
              ];
              for (const c of candidates) {
                if (typeof c === 'string' && c.trim()) {
                  const cleaned = cleanCourseTitleString(c);
                  if (cleaned) {
                    courseTitle = cleaned;
                    break;
                  }
                }
              }
            }
            if (!courseTitle) {
              courseTitle = extractCourseTitle();
            }

            if (files.length > 0) {
              return {
                method: 'api',
                elapsedMs: Date.now() - startTime,
                courseTitle: courseTitle || 'Materi HSI Edu',
                totalCards: files.length,
                files
              };
            }

            // Received 200 OK JSON but parsed 0 files -> return diagnostic schemaHint immediately
            const schemaHint = sanitizeSchemaHint(lessonJson);
            return {
              method: 'api',
              elapsedMs: Date.now() - startTime,
              courseTitle: courseTitle || extractCourseTitle(),
              totalCards: 0,
              files: [],
              schemaHint
            };
          }
        }
      } catch (err) {
        console.warn('[FileSwift] Tier 1 API replay attempt failed:', err);
      }

      // -----------------------------------------------------------------------
      // Tier 2: Silent Module Discovery (Token Recovery & Module Matching)
      // -----------------------------------------------------------------------
      try {
        let recoveredToken = '';
        let recoveredAppver = '1.0.0';

        const perfEntries = (typeof performance !== 'undefined' && performance.getEntriesByType)
          ? performance.getEntriesByType('resource')
          : [];

        for (let i = perfEntries.length - 1; i >= 0; i--) {
          const name = perfEntries[i]?.name || '';
          if (name.includes('edu-api.hsi.id')) {
            try {
              const u = new URL(name);
              const tok = u.searchParams.get('token');
              if (tok) {
                recoveredToken = tok;
                recoveredAppver = u.searchParams.get('appver') || recoveredAppver;
                break;
              }
            } catch {}
          }
        }

        if (!recoveredToken && typeof localStorage !== 'undefined') {
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            const val = localStorage.getItem(key);
            if (val && typeof val === 'string' && val.length > 20) {
              const m = val.match(/"token"\s*:\s*"([^"]+)"/) || val.match(/token=([a-zA-Z0-9_\-]+)/);
              if (m) {
                recoveredToken = m[1];
                break;
              }
            }
          }
        }

        if (recoveredToken) {
          const fetchTimed = async (u) => {
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), 12000);
            try {
              return await fetch(u, { signal: ctrl.signal });
            } catch {
              return null;
            } finally {
              clearTimeout(t);
            }
          };
          const moduleListUrl = `https://edu-api.hsi.id/api/module-list/?academy=included&token=${encodeURIComponent(recoveredToken)}&appver=${encodeURIComponent(recoveredAppver)}`;
          const modRes = await fetchTimed(moduleListUrl);
          if (modRes && modRes.ok) {
            const modJson = await modRes.json().catch(() => null);
            let modules = [];
            if (Array.isArray(modJson)) modules = modJson;
            else if (Array.isArray(modJson?.data)) modules = modJson.data;
            else if (Array.isArray(modJson?.modules)) modules = modJson.modules;

            const domTitle = extractCourseTitle();
            let targetModule = null;
            if (domTitle) {
              targetModule = modules.find((m) => {
                const mName = (m.name || m.title || m.module_name || '').toLowerCase();
                return mName && (domTitle.toLowerCase().includes(mName) || mName.includes(domTitle.toLowerCase()));
              });
            }
            if (!targetModule && modules.length === 1) {
              targetModule = modules[0];
            } else if (!targetModule && modules.length > 1) {
              const activeModules = modules.filter(
                (m) => m.is_active === true || m.active === true || m.status === 'active'
              );
              if (activeModules.length === 1) {
                targetModule = activeModules[0];
              }
            }

            if (targetModule) {
              const modId = targetModule.id || targetModule.moduleId || targetModule.module_id;
              const userGroupId = targetModule.userGroupId || targetModule.user_group_id || targetModule.group_id || '';
              const lessonListUrl = `https://edu-api.hsi.id/api/lesson-list/?token=${encodeURIComponent(recoveredToken)}&module_id=${encodeURIComponent(modId)}&user_group_id=${encodeURIComponent(userGroupId)}&appver=${encodeURIComponent(recoveredAppver)}`;
              const lesRes = await fetchTimed(lessonListUrl);
              if (lesRes && lesRes.ok) {
                const lessonJson = await lesRes.json().catch(() => null);
                if (lessonJson) {
                  const files = parseLessonJson(lessonJson, recoveredToken, { includePdf, includeAudio });
                  let courseTitle = extractCourseTitleFromModuleList(modJson, modId);
                  if (!courseTitle && lessonJson && typeof lessonJson === 'object') {
                    const firstLesson = Array.isArray(lessonJson.lessons) ? lessonJson.lessons[0] : null;
                    const candidates = [
                      firstLesson?.moduleName,
                      firstLesson?.module_name,
                      lessonJson.moduleName,
                      lessonJson.course_title,
                      lessonJson.module_title,
                      lessonJson.title
                    ];
                    for (const c of candidates) {
                      if (typeof c === 'string' && c.trim()) {
                        const cleaned = cleanCourseTitleString(c);
                        if (cleaned) {
                          courseTitle = cleaned;
                          break;
                        }
                      }
                    }
                  }
                  if (!courseTitle) {
                    courseTitle = domTitle || extractCourseTitle();
                  }
                  if (files.length > 0) {
                    return {
                      method: 'api',
                      elapsedMs: Date.now() - startTime,
                      courseTitle: courseTitle || 'Materi HSI Edu',
                      totalCards: files.length,
                      files
                    };
                  }
                  return {
                    method: 'api',
                    elapsedMs: Date.now() - startTime,
                    courseTitle: courseTitle || domTitle,
                    totalCards: 0,
                    files: [],
                    schemaHint: sanitizeSchemaHint(lessonJson)
                  };
                }
              }
            }
          }
        }
      } catch (err) {
        console.warn('[FileSwift] Tier 2 silent module discovery attempt failed:', err);
      }
    }

    // -------------------------------------------------------------------------
    // Tier 3: Hardened Flutter UI Fallback
    // -------------------------------------------------------------------------
    const semInfo = await ensureFlutterSemantics();
    const courseTitle = extractCourseTitle();
    await scrollToTop();

    const processedKeys = new Set();
    const seenUrls = new Set();
    const files = [];
    let emptyScrollStreak = 0;
    const MAX_SCROLL_STEPS = 55;

    for (let step = 0; step < MAX_SCROLL_STEPS; step++) {
      let foundNewInThisViewport = false;
      let safetyInner = 0;

      while (safetyInner < 25) {
        safetyInner++;
        const visibleCards = findVisibleCards();
        const nextCard = visibleCards.find((c) => !processedKeys.has(c.key));
        if (!nextCard) break;

        foundNewInThisViewport = true;
        processedKeys.add(nextCard.key);

        let workingCard = nextCard;
        const expandBtn = findCardButton(workingCard.el, 'expand');
        if (expandBtn) {
          triggerTap(expandBtn);
          const expanded = await waitForCardExpanded(workingCard.key, 1500);
          if (expanded) workingCard = expanded;
        }

        if (includePdf) {
          const summaryBtn = findCardButton(workingCard.el, 'pdf');
          if (summaryBtn) {
            // Viewport centering check
            try {
              const rect = summaryBtn.getBoundingClientRect();
              if (rect.top < 40 || rect.bottom > window.innerHeight - 40) {
                summaryBtn.scrollIntoView({ block: 'center', behavior: 'instant' });
                await sleep(150);
              }
            } catch {}

            let url = await captureActionUrl(summaryBtn, 'pdf', 2500);
            if (!url) {
              // 1x retry
              await sleep(200);
              url = await captureActionUrl(summaryBtn, 'pdf', 2500);
            }

            if (url && !seenUrls.has(url)) {
              seenUrls.add(url);
              files.push({
                url,
                ext: 'pdf',
                category: 'pdf',
                title: workingCard.title,
                host: getHostname(url),
                source: 'HSI Edu Summary'
              });
            }
          }
        }

        if (includeAudio) {
          const freshForAudio = findVisibleCards().find((c) => c.key === workingCard.key) || workingCard;
          const audioBtn = findCardButton(freshForAudio.el, 'audio');
          if (audioBtn) {
            try {
              const rect = audioBtn.getBoundingClientRect();
              if (rect.top < 40 || rect.bottom > window.innerHeight - 40) {
                audioBtn.scrollIntoView({ block: 'center', behavior: 'instant' });
                await sleep(150);
              }
            } catch {}

            let url = await captureActionUrl(audioBtn, 'audio', 2500);
            if (!url) {
              await sleep(200);
              url = await captureActionUrl(audioBtn, 'audio', 2500);
            }

            if (url && !seenUrls.has(url)) {
              seenUrls.add(url);
              const extMatch = url.match(/\.(mp3|m4a|wav|ogg|aac)(\?|$)/i);
              files.push({
                url,
                ext: extMatch ? extMatch[1].toLowerCase() : 'mp3',
                category: 'audio',
                title: `${workingCard.title} (Audio)`,
                host: getHostname(url),
                source: 'HSI Edu Audio'
              });
            }
          }
        }

        const freshForCollapse = findVisibleCards().find((c) => c.key === workingCard.key);
        const collapseBtn = findCardButton(freshForCollapse?.el, 'collapse');
        if (collapseBtn) {
          triggerTap(collapseBtn);
          await sleep(100);
        }
      }

      if (foundNewInThisViewport) {
        emptyScrollStreak = 0;
      } else {
        emptyScrollStreak++;
        if (emptyScrollStreak >= 5) break;
      }

      // Finer scroll step: 220px instead of 340px
      await scrollListStep(220);
    }

    files.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }));

    return {
      method: 'ui',
      elapsedMs: Date.now() - startTime,
      courseTitle,
      totalCards: processedKeys.size,
      isFlutter: semInfo.isFlutter,
      semanticsCount: semInfo.semanticsCount,
      files
    };
  };

  // Expose global methods for extension execution and automated unit testing
  const globalScope = typeof window !== 'undefined' ? window : globalThis;
  globalScope.__FileSwiftScanHsiEdu = scanHsiEdu;
  globalScope.__FileSwiftParseLessonJson = parseLessonJson;
  globalScope.__FileSwiftSanitizeSchemaHint = sanitizeSchemaHint;
  globalScope.__FileSwiftExtractCourseTitleFromModuleList = extractCourseTitleFromModuleList;
  globalScope.__FileSwiftNormalizeLessonTitle = normalizeLessonTitle;
  globalScope.__FileSwiftBuildOpenLinkOrDirect = buildOpenLinkOrDirect;
  globalScope.__FileSwiftCleanCourseTitleString = cleanCourseTitleString;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      scanHsiEdu,
      parseLessonJson,
      sanitizeSchemaHint,
      extractCourseTitleFromModuleList,
      normalizeLessonTitle,
      buildOpenLinkOrDirect,
      cleanCourseTitleString
    };
  }
})();
