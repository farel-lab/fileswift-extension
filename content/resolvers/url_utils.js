/**
 * FileSwift — Shared URL, MIME, Cloud-Link, and Safety Utilities
 * 100% local, zero external requests, zero eval.
 */

(() => {
  if (window.__FileSwiftUtils) return;

  const CATEGORY_MAP = {
    pdf: ['pdf'],
    ppt: ['ppt', 'pptx', 'pps', 'ppsx', 'odp'],
    excel: ['xlsx', 'xls', 'xlsm', 'xlsb', 'xltx', 'xltm', 'ods', 'csv', 'tsv'],
    audio: ['mp3', 'm4a', 'wav', 'ogg', 'flac', 'aac', 'opus', 'wma'],
    video: ['mp4', 'webm', 'mkv', 'mov', 'avi', 'm4v', 'm3u8'],
    document: ['doc', 'docx', 'odt', 'txt', 'rtf', 'epub'],
    archive: ['zip', 'rar', '7z', 'tar', 'gz', 'bz2'],
    image: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'bmp', 'avif'],
    link: ['url', 'youtube']
  };

  const EXT_TO_CATEGORY = {};
  for (const [cat, exts] of Object.entries(CATEGORY_MAP)) {
    for (const ext of exts) {
      EXT_TO_CATEGORY[ext] = cat;
    }
  }

  const MIME_TO_EXT = {
    'application/pdf': 'pdf',
    'application/x-pdf': 'pdf',
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/ogg': 'ogg',
    'audio/flac': 'flac',
    'audio/aac': 'aac',
    'audio/opus': 'opus',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'video/x-matroska': 'mkv',
    'video/quicktime': 'mov',
    'video/x-msvideo': 'avi',
    'application/vnd.apple.mpegurl': 'm3u8',
    'application/msword': 'doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.ms-excel': 'xls',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'application/vnd.ms-excel.sheet.macroenabled.12': 'xlsm',
    'application/vnd.ms-excel.sheet.binary.macroenabled.12': 'xlsb',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.template': 'xltx',
    'application/vnd.ms-excel.template.macroenabled.12': 'xltm',
    'application/excel': 'xls',
    'application/x-excel': 'xls',
    'application/x-msexcel': 'xls',
    'application/csv': 'csv',
    'application/x-csv': 'csv',
    'text/x-csv': 'csv',
    'text/tab-separated-values': 'tsv',
    'application/vnd.ms-powerpoint': 'ppt',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
    'application/vnd.oasis.opendocument.text': 'odt',
    'application/vnd.oasis.opendocument.spreadsheet': 'ods',
    'application/vnd.oasis.opendocument.presentation': 'odp',
    'text/csv': 'csv',
    'text/plain': 'txt',
    'application/rtf': 'rtf',
    'application/epub+zip': 'epub',
    'application/zip': 'zip',
    'application/x-zip-compressed': 'zip',
    'application/vnd.rar': 'rar',
    'application/x-rar-compressed': 'rar',
    'application/x-7z-compressed': '7z',
    'application/x-tar': 'tar',
    'application/gzip': 'gz',
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/svg+xml': 'svg',
    'image/bmp': 'bmp',
    'image/avif': 'avif'
  };

  const DANGEROUS_PATH_RE = /(?:^|\/)(?:logout|signout|sign-out|log-out|delete|remove|destroy|purge|submit|enrol|unenrol|enroll|unenroll|edit|update|create|save|approve|reject|grade|confirm|cancel|reset|revoke|unsubscribe|login|signin|oauth|sso|analytics|telemetry|collect|beacon|pixel|gtag|sentry|track|tracking|heartbeat|ping|progress|complete|completion|mark|log|events?)(?:\/|\.php|\.aspx?|$)/i;
  const DANGEROUS_ACTION_PARAM_RE = /(?:delete|remove|logout|signout|edit|update|save|submit|enrol|unenrol|confirm|cancel|reset|grade|complete)/i;
  const GENERIC_LINK_TEXT_RE = /^(?:download|unduh|open|buka|view|lihat|summary|link|file|klik|click|here|di sini|selengkapnya|preview|pratinjau)$/i;

  function resolveUrl(raw, base = location.href) {
    if (!raw || typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (
      !trimmed ||
      trimmed.startsWith('javascript:') ||
      trimmed.startsWith('mailto:') ||
      trimmed.startsWith('tel:') ||
      trimmed.startsWith('data:') ||
      trimmed.startsWith('blob:') ||
      trimmed.startsWith('#')
    ) {
      return null;
    }
    try {
      const u = new URL(trimmed, base);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        return null;
      }
      u.hash = '';
      return u.href;
    } catch {
      return null;
    }
  }

  function canonicalizeDedupeKey(urlStr) {
    try {
      const u = new URL(urlStr);
      u.hash = '';
      if (/\/pluginfile\.php\//i.test(u.pathname) || /\/draftfile\.php\//i.test(u.pathname)) {
        u.searchParams.delete('forcedownload');
        if (u.searchParams.get('download') === '1') u.searchParams.delete('download');
      }
      return u.href;
    } catch {
      return urlStr;
    }
  }

  function isLoginRedirectUrl(urlStr) {
    try {
      const u = new URL(urlStr);
      return /(?:^|\/)(?:login|signin|sign-in|sso|auth\/login)(?:\/|\.php|$)/i.test(u.pathname);
    } catch {
      return false;
    }
  }

  function isSafeReadOnlyUrl(urlStr) {
    try {
      const u = new URL(urlStr);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
      if (DANGEROUS_PATH_RE.test(u.pathname)) return false;
      if (/(?:google-analytics|googletagmanager|doubleclick|facebook\.com|sentry\.io|hotjar|mixpanel|amplitude)/i.test(u.hostname)) {
        return false;
      }
      for (const [k, v] of u.searchParams.entries()) {
        const key = k.toLowerCase();
        if (key === 'logout' || key === 'delete' || key === 'sesskey') {
          // Moodle sesskey on non-view URLs usually indicates state-changing action
          if (key === 'sesskey' && !/\/view\.php$/i.test(u.pathname) && !/\/pluginfile\.php/i.test(u.pathname)) {
            return false;
          }
          if (key === 'logout' || key === 'delete') return false;
        }
        if ((key === 'action' || key === 'do' || key === 'cmd' || key === 'op') && DANGEROUS_ACTION_PARAM_RE.test(v)) {
          return false;
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  function detectExtFromFilename(name) {
    if (!name || typeof name !== 'string') return '';
    const cleaned = name.trim().replace(/[?#].*$/, '');
    const m = cleaned.match(/\.([a-z0-9]{2,5})$/i);
    if (!m) return '';
    const ext = m[1].toLowerCase();
    return EXT_TO_CATEGORY[ext] ? ext : '';
  }

  function detectExtFromMime(mime) {
    if (!mime || typeof mime !== 'string') return '';
    const baseMime = mime.split(';')[0].trim().toLowerCase();
    if (MIME_TO_EXT[baseMime]) return MIME_TO_EXT[baseMime];
    if (baseMime.includes('pdf')) return 'pdf';
    if (baseMime.startsWith('audio/')) return 'mp3';
    if (baseMime.startsWith('video/')) return 'mp4';
    if (baseMime.includes('wordprocessingml') || baseMime.includes('msword')) return 'docx';
    if (baseMime.includes('presentationml') || baseMime.includes('powerpoint')) return 'pptx';
    if (baseMime.includes('sheet.macroenabled')) return 'xlsm';
    if (baseMime.includes('sheet.binary.macroenabled')) return 'xlsb';
    if (baseMime.includes('spreadsheetml.template')) return 'xltx';
    if (baseMime.includes('template.macroenabled')) return 'xltm';
    if (baseMime.includes('spreadsheetml')) return 'xlsx';
    if (baseMime.includes('opendocument.spreadsheet')) return 'ods';
    if (baseMime.includes('tab-separated-values')) return 'tsv';
    if (baseMime.includes('csv')) return 'csv';
    if (baseMime.includes('excel')) return 'xls';
    if (baseMime.includes('zip')) return 'zip';
    return '';
  }

  function parseContentDispositionFilename(headerVal) {
    if (!headerVal || typeof headerVal !== 'string') return '';
    // RFC 5987: filename*=UTF-8''...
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

  /**
   * Recognizes YouTube URLs (watch, youtu.be, embed, shorts, playlist) and normalizes embeds
   * into standard clickable watch URLs. Returns { url, ext: 'youtube', category: 'link', sourceHint: 'YouTube' } or null.
   */
  function normalizeYouTubeUrl(urlStr) {
    try {
      const u = new URL(urlStr);
      const host = u.hostname.toLowerCase().replace(/^www\.|^m\./, '');
      if (host === 'youtu.be') {
        const vid = u.pathname.split('/').filter(Boolean)[0];
        if (vid && /^[a-zA-Z0-9_-]{6,}$/.test(vid)) {
          return { url: `https://www.youtube.com/watch?v=${vid}`, ext: 'youtube', category: 'link', sourceHint: 'YouTube' };
        }
      }
      if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
        if (u.pathname === '/watch' && u.searchParams.get('v')) {
          return { url: `https://www.youtube.com/watch?v=${u.searchParams.get('v')}`, ext: 'youtube', category: 'link', sourceHint: 'YouTube' };
        }
        const embedMatch = u.pathname.match(/^\/(?:embed|shorts|live)\/([a-zA-Z0-9_-]{6,})/);
        if (embedMatch) {
          return { url: `https://www.youtube.com/watch?v=${embedMatch[1]}`, ext: 'youtube', category: 'link', sourceHint: 'YouTube' };
        }
        if (u.pathname === '/playlist' && u.searchParams.get('list')) {
          return { url: `https://www.youtube.com/playlist?list=${u.searchParams.get('list')}`, ext: 'youtube', category: 'link', sourceHint: 'YouTube' };
        }
      }
    } catch {
      // ignore
    }
    return null;
  }

  /**
   * Recognizes external learning/reference URLs (excluding social share buttons, login, trackers, or same-origin nav).
   */
  function isMeaningfulExternalMaterialLink(urlStr, pageOrigin) {
    try {
      const u = new URL(urlStr);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
      if (pageOrigin && u.origin === pageOrigin) return false;
      if (!isSafeReadOnlyUrl(urlStr)) return false;
      const host = u.hostname.toLowerCase();
      // Exclude noisy social/footer/browser/tracking links
      if (/(?:facebook\.com|instagram\.com|twitter\.com|x\.com|tiktok\.com|linkedin\.com|whatsapp\.com|wa\.me|t\.me|play\.google\.com|apps\.apple\.com|moodle\.org|chrome\.google\.com|mozilla\.org|w3\.org)$/i.test(host)) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Normalizes well-known viewer/cloud preview links into direct downloadable URLs.
   * Returns { url, ext, titleHint, sourceHint } or null if not a recognized cloud/viewer link.
   */
  function normalizeCloudOrViewerUrl(urlStr) {
    try {
      const u = new URL(urlStr);
      const host = u.hostname.toLowerCase();

      // 1. PDF.js viewer (viewer.html?file=<url>) or Google Docs Viewer (gview?url=<url>)
      if (/viewer\.html$/i.test(u.pathname) || (host === 'docs.google.com' && /\/gview$/i.test(u.pathname))) {
        const inner = u.searchParams.get('file') || u.searchParams.get('url');
        if (inner) {
          const resolvedInner = resolveUrl(inner, urlStr);
          if (resolvedInner) {
            const innerExt = detectExtFromUrl(resolvedInner) || 'pdf';
            return { url: resolvedInner, ext: innerExt, titleHint: '', sourceHint: 'PDF Viewer' };
          }
        }
      }

      // 1b. Microsoft Office Online Viewer (view.officeapps.live.com/op/view.aspx?src=<url>)
      if (host === 'view.officeapps.live.com' && /^\/op\/(?:view|embed)\.aspx$/i.test(u.pathname)) {
        const src = u.searchParams.get('src');
        if (src) {
          const resolvedInner = resolveUrl(src, urlStr);
          if (resolvedInner) {
            const innerExt = detectExtFromUrl(resolvedInner) || 'xlsx';
            return { url: resolvedInner, ext: innerExt, titleHint: '', sourceHint: 'Office Viewer' };
          }
        }
      }

      // 1c. SharePoint direct file download (?web=1 -> ?download=1)
      if (host.endsWith('.sharepoint.com')) {
        const spExt = detectExtFromFilename(u.pathname);
        if (spExt && u.searchParams.get('web') === '1') {
          const dlUrl = new URL(urlStr);
          dlUrl.searchParams.delete('web');
          dlUrl.searchParams.set('download', '1');
          return { url: dlUrl.href, ext: spExt, titleHint: '', sourceHint: 'SharePoint' };
        }
      }

      // 2. Google Drive file (/file/d/<ID>/view or /open?id=<ID>)
      if (host === 'drive.google.com') {
        const fileMatch = u.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/);
        const id = fileMatch?.[1] || (u.pathname === '/open' ? u.searchParams.get('id') : '');
        if (id) {
          return {
            url: `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`,
            ext: 'pdf',
            titleHint: '',
            sourceHint: 'Google Drive'
          };
        }
      }

      // 3. Google Docs / Slides / Sheets -> official export URL
      if (host === 'docs.google.com') {
        const m = u.pathname.match(/\/(document|presentation|spreadsheets)\/d\/([a-zA-Z0-9_-]{10,})/);
        if (m) {
          const kind = m[1];
          const id = m[2];
          const fmt = kind === 'spreadsheets' ? 'xlsx' : kind === 'presentation' ? 'pptx' : 'pdf';
          return {
            url: `https://docs.google.com/${kind}/d/${encodeURIComponent(id)}/export?format=${fmt}`,
            ext: fmt,
            titleHint: '',
            sourceHint: 'Google Docs'
          };
        }
      }

      // 4. Dropbox share link (?dl=0 -> ?dl=1)
      if (host === 'www.dropbox.com' || host === 'dropbox.com') {
        const ext = detectExtFromFilename(u.pathname);
        if (ext) {
          const dlUrl = new URL(urlStr);
          dlUrl.searchParams.set('dl', '1');
          return { url: dlUrl.href, ext, titleHint: '', sourceHint: 'Dropbox' };
        }
      }

      // 5. GitHub blob -> raw.githubusercontent.com for downloadable files
      if (host === 'github.com') {
        const m = u.pathname.match(/^\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/);
        if (m) {
          const ext = detectExtFromFilename(m[4]);
          if (ext) {
            return {
              url: `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}/${m[4]}`,
              ext,
              titleHint: '',
              sourceHint: 'GitHub Raw'
            };
          }
        }
      }
    } catch {
      // ignore
    }
    return null;
  }

  function detectExtFromUrl(urlStr, hintType = '') {
    try {
      const u = new URL(urlStr);
      const pathExt = detectExtFromFilename(decodeURIComponent(u.pathname));
      if (pathExt) return pathExt;

      for (const [, val] of u.searchParams.entries()) {
        const qExt = detectExtFromFilename(val);
        if (qExt) return qExt;
      }
    } catch {
      // ignore
    }

    if (hintType) {
      const fromName = detectExtFromFilename(hintType);
      if (fromName) return fromName;
      const fromMime = detectExtFromMime(hintType);
      if (fromMime) return fromMime;
    }
    return '';
  }

  function cleanDisplayTitle(raw) {
    if (!raw || typeof raw !== 'string') return '';
    return raw
      .replace(/\s+/g, ' ')
      .replace(/\s*(File|Dokumen|Berkas|URL|Folder)\s*$/i, (m, word) => {
        // Moodle appends hidden ".accesshide" text like " File" inside .instancename
        return raw.length > word.length + 4 ? '' : m;
      })
      .trim();
  }

  function inferTitleFromElement(el, urlStr, fallbackFilename = '') {
    if (fallbackFilename) {
      const stripped = fallbackFilename.replace(/\.[a-z0-9]{2,5}$/i, '').trim();
      if (stripped.length >= 2) return stripped;
    }

    if (el && typeof el.querySelector === 'function') {
      // Moodle specific: .instancename without .accesshide
      const inst = el.querySelector('.instancename');
      if (inst) {
        const clone = inst.cloneNode(true);
        clone.querySelectorAll('.accesshide, .sr-only').forEach((n) => n.remove());
        const t = (clone.textContent || '').replace(/\s+/g, ' ').trim();
        if (t.length >= 2 && t.length <= 160) return t;
      }
    }

    const candidates = [
      el?.getAttribute?.('download'),
      el?.getAttribute?.('title'),
      el?.getAttribute?.('aria-label'),
      el?.getAttribute?.('alt'),
      cleanDisplayTitle(el?.textContent || '')
    ];

    for (const c of candidates) {
      if (!c) continue;
      const trimmed = c.replace(/\s+/g, ' ').trim();
      if (trimmed.length >= 2 && trimmed.length <= 160 && !GENERIC_LINK_TEXT_RE.test(trimmed)) {
        return trimmed.replace(/\.[a-z0-9]{2,5}$/i, '').trim() || trimmed;
      }
    }

    if (el?.closest) {
      const container = el.closest('article, li, tr, section, [class*="activity"], [class*="card"], [class*="item"], [class*="row"]');
      if (container) {
        const heading = container.querySelector('.instancename, h1, h2, h3, h4, h5, strong, [class*="title"], [class*="judul"]');
        if (heading) {
          const text = cleanDisplayTitle(heading.textContent || '');
          if (text.length >= 3 && text.length <= 160 && !GENERIC_LINK_TEXT_RE.test(text)) {
            return text;
          }
        }
      }
    }

    try {
      const u = new URL(urlStr);
      const segs = u.pathname.split('/').filter(Boolean);
      if (segs.length) {
        const last = decodeURIComponent(segs[segs.length - 1]).replace(/\.[a-z0-9]{2,5}$/i, '').trim();
        if (last && !/^(view\.php|download|index|file|open-link)$/i.test(last)) {
          return last;
        }
      }
    } catch {
      // ignore
    }
    return 'File';
  }

  function extractPageCourseTitle(doc) {
    try {
      // Moodle course heading
      const moodleH1 = doc.querySelector('.page-header-headings h1, #page-header h1, .course-title');
      const h1 = moodleH1 || doc.querySelector('main h1, article h1, h1');
      const raw = (h1?.textContent || doc.title || '').replace(/\s+/g, ' ').trim();
      const cleaned = raw
        .replace(/\s*[-|–—:]\s*(elearning|moodle|siakad|lms|kuliah|portal|dashboard|home).*$/i, '')
        .replace(/^(course|kursus|mata kuliah)\s*:\s*/i, '')
        .trim();
      if (cleaned.length >= 3 && cleaned.length <= 100) {
        return cleaned;
      }
    } catch {
      // ignore
    }
    return '';
  }

  function getHostSafe(urlStr) {
    try {
      return new URL(urlStr).hostname;
    } catch {
      return '';
    }
  }

  window.__FileSwiftUtils = {
    CATEGORY_MAP,
    EXT_TO_CATEGORY,
    MIME_TO_EXT,
    resolveUrl,
    canonicalizeDedupeKey,
    isLoginRedirectUrl,
    isSafeReadOnlyUrl,
    detectExtFromFilename,
    detectExtFromMime,
    detectExtFromUrl,
    parseContentDispositionFilename,
    normalizeYouTubeUrl,
    isMeaningfulExternalMaterialLink,
    normalizeCloudOrViewerUrl,
    inferTitleFromElement,
    extractPageCourseTitle,
    getHostSafe
  };
})();
