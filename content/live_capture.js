/**
 * FileSwift — Enhanced Optional Live Capture (MAIN World, Active Tab Only, v1.4.0)
 * Activated ONLY when the user toggles "Tangkap Live" in the popup.
 * Uses closure-captured originals so SPA wrappers (Zone.js/Axios/etc.) never break on toggle-off.
 */

(() => {
  if (window.__FileSwiftLiveInitialized) return;
  window.__FileSwiftLiveInitialized = true;

  const MAX_CAPTURED = 500;
  const EXT_REGEX = /\.(pdf|ppt|pptx|pps|ppsx|odp|xlsx?|xlsm|xlsb|xltx|xltm|ods|csv|tsv|mp3|m4a|wav|ogg|flac|aac|mp4|webm|mkv|mov|m3u8|docx?|epub|zip|rar|7z|png|jpe?g|webp)(\?|$)/i;
  const REDIRECT_HINT_REGEX = /\/open-link\/|\/download\b|\/unduh\b|\/mod\/resource\/view\.php|\/pluginfile\.php\/|linodeobjects\.com|export[-_/]?(?:excel|xlsx?|csv)|[?&](?:export|format|output)=(?:excel|xlsx?|csv)\b/i;

  const CAT_MAP = {
    pdf: 'pdf',
    ppt: 'ppt', pptx: 'ppt', pps: 'ppt', ppsx: 'ppt', odp: 'ppt',
    xls: 'excel', xlsx: 'excel', xlsm: 'excel', xlsb: 'excel', xltx: 'excel', xltm: 'excel', ods: 'excel', csv: 'excel', tsv: 'excel',
    mp3: 'audio', m4a: 'audio', wav: 'audio', ogg: 'audio', flac: 'audio', aac: 'audio',
    mp4: 'video', webm: 'video', mkv: 'video', mov: 'video', m3u8: 'video',
    doc: 'document', docx: 'document', epub: 'document',
    zip: 'archive', rar: 'archive', '7z': 'archive',
    png: 'image', jpg: 'image', jpeg: 'image', webp: 'image'
  };

  const MIME_TO_EXT = {
    'application/pdf': 'pdf',
    'application/x-pdf': 'pdf',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/wav': 'wav',
    'audio/ogg': 'ogg',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'application/msword': 'doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.ms-excel': 'xls',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'application/vnd.ms-excel.sheet.macroenabled.12': 'xlsm',
    'application/vnd.ms-excel.sheet.binary.macroenabled.12': 'xlsb',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.template': 'xltx',
    'application/vnd.ms-excel.template.macroenabled.12': 'xltm',
    'application/vnd.oasis.opendocument.spreadsheet': 'ods',
    'application/excel': 'xls',
    'application/x-excel': 'xls',
    'application/x-msexcel': 'xls',
    'application/csv': 'csv',
    'text/csv': 'csv',
    'text/tab-separated-values': 'tsv',
    'application/vnd.ms-powerpoint': 'ppt',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
    'application/zip': 'zip',
    'application/x-zip-compressed': 'zip',
    'application/epub+zip': 'epub'
  };

  if (!Array.isArray(window.__FileSwiftLiveCaptured)) {
    window.__FileSwiftLiveCaptured = [];
  }
  const capturedSet = new Set(window.__FileSwiftLiveCaptured.map((x) => x.url));

  // Closure-captured originals (safe even if third-party SPA libs wrap after us)
  const origOpen = window.open;
  const origFetch = window.fetch;
  const origXhrOpen = XMLHttpRequest.prototype.open;
  const origXhrSend = XMLHttpRequest.prototype.send;
  const origAnchorClick = HTMLAnchorElement.prototype.click;

  let liveActive = false;

  function extFromDisposition(disp) {
    if (!disp || typeof disp !== 'string') return { ext: '', filename: '' };
    const mStar = disp.match(/filename\*\s*=\s*(?:UTF-8''|utf-8''|[^']*'')([^;]+)/i);
    const mPlain = disp.match(/filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;]+)/i);
    let raw = mStar?.[1] || mPlain?.[1] || mPlain?.[2] || '';
    raw = raw.trim().replace(/^"|"$/g, '');
    try { raw = decodeURIComponent(raw); } catch {}
    const em = raw.match(/\.([a-z0-9]{2,5})$/i);
    const ext = em && CAT_MAP[em[1].toLowerCase()] ? em[1].toLowerCase() : '';
    return { ext, filename: raw };
  }

  function extFromMime(mime) {
    if (!mime || typeof mime !== 'string') return '';
    const base = mime.split(';')[0].trim().toLowerCase();
    if (MIME_TO_EXT[base]) return MIME_TO_EXT[base];
    if (base.includes('pdf')) return 'pdf';
    if (base.includes('sheet.macroenabled')) return 'xlsm';
    if (base.includes('sheet.binary.macroenabled')) return 'xlsb';
    if (base.includes('spreadsheetml')) return 'xlsx';
    if (base.includes('opendocument.spreadsheet')) return 'ods';
    if (base.includes('tab-separated-values')) return 'tsv';
    if (base.includes('csv')) return 'csv';
    if (base.includes('excel')) return 'xls';
    if (base.startsWith('audio/')) return 'mp3';
    if (base.startsWith('video/')) return 'mp4';
    return '';
  }

  function recordUrl(rawUrl, sourceLabel, hints = {}) {
    if (!liveActive || !rawUrl || typeof rawUrl !== 'string') return;
    if (window.__FileSwiftLiveCaptured.length >= MAX_CAPTURED) return;

    let absUrl = '';
    try {
      const u = new URL(rawUrl, location.href);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return;
      absUrl = u.href;
    } catch {
      return;
    }

    if (capturedSet.has(absUrl)) return;

    const match = absUrl.match(EXT_REGEX);
    const dispInfo = extFromDisposition(hints.contentDisposition || '');
    const mimeExt = extFromMime(hints.contentType || '');

    let ext = '';
    let category = '';

    if (match) {
      ext = match[1].toLowerCase();
      category = CAT_MAP[ext] || '';
    } else if (dispInfo.ext) {
      ext = dispInfo.ext;
      category = CAT_MAP[ext] || '';
    } else if (mimeExt) {
      ext = mimeExt;
      category = CAT_MAP[ext] || '';
    } else if (hints.downloadAttr) {
      const dm = hints.downloadAttr.match(/\.([a-z0-9]{2,5})$/i);
      if (dm && CAT_MAP[dm[1].toLowerCase()]) {
        ext = dm[1].toLowerCase();
        category = CAT_MAP[ext];
      }
    } else if ((sourceLabel === 'Live Popup' || sourceLabel === 'Live Click') && REDIRECT_HINT_REGEX.test(absUrl)) {
      const hintStr = `${absUrl} ${hints.titleHint || ''}`;
      if (/\b(?:excel|xlsx?|xlsm|spreadsheet)\b/i.test(hintStr)) {
        ext = 'xlsx';
        category = 'excel';
      } else if (/\bcsv\b/i.test(hintStr)) {
        ext = 'csv';
        category = 'excel';
      } else {
        ext = 'pdf';
        category = 'pdf';
      }
    }

    if (!category) return;

    let title = hints.titleHint || '';
    if (!title && dispInfo.filename) {
      title = dispInfo.filename.replace(/\.[a-z0-9]{2,5}$/i, '').trim();
    }
    let host = '';
    try {
      const u = new URL(absUrl);
      host = u.hostname;
      if (!title) {
        const parts = u.pathname.split('/').filter(Boolean);
        if (parts.length) {
          title = decodeURIComponent(parts[parts.length - 1]).replace(/\.[a-z0-9]{2,5}$/i, '') || 'File';
        }
        if (title === 'open-link' && u.searchParams.get('link_id')) {
          title = `File_${u.searchParams.get('link_id')}`;
        }
      }
    } catch {
      // ignore
    }

    capturedSet.add(absUrl);
    window.__FileSwiftLiveCaptured.push({
      url: absUrl,
      ext,
      category,
      title: title || 'File',
      host,
      source: sourceLabel
    });
  }

  function onDocumentClick(ev) {
    if (!liveActive) return;
    try {
      const anchor = ev.target?.closest?.('a[href]');
      if (!anchor) return;
      const href = anchor.getAttribute('href') || anchor.href;
      if (!href) return;
      const dlAttr = anchor.getAttribute('download') || '';
      const text = (anchor.textContent || '').replace(/\s+/g, ' ').trim();
      const titleHint = text.length >= 2 && text.length <= 140 ? text : '';
      recordUrl(href, 'Live Click', { downloadAttr: dlAttr, titleHint });
    } catch {
      // ignore
    }
  }

  function wrappedOpen(url, ...rest) {
    if (liveActive) recordUrl(url, 'Live Popup');
    return origOpen.call(this, url, ...rest);
  }

  function wrappedAnchorClick(...rest) {
    if (liveActive) {
      recordUrl(this.getAttribute('href') || this.href, 'Live Popup', {
        downloadAttr: this.getAttribute('download') || ''
      });
    }
    return origAnchorClick.apply(this, rest);
  }

  async function wrappedFetch(...args) {
    const reqUrl = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
    if (liveActive) recordUrl(reqUrl, 'Live Fetch');
    const res = await origFetch.apply(this, args);
    if (liveActive) {
      try {
        const ct = res?.headers?.get?.('content-type') || '';
        const cd = res?.headers?.get?.('content-disposition') || '';
        recordUrl(res?.url || reqUrl, 'Live Fetch', { contentType: ct, contentDisposition: cd });
      } catch {
        // ignore opaque response header errors
      }
    }
    return res;
  }

  function wrappedXhrOpen(method, url, ...rest) {
    this.__fsUrl = url;
    if (liveActive) recordUrl(url, 'Live XHR');
    return origXhrOpen.call(this, method, url, ...rest);
  }

  function wrappedXhrSend(...rest) {
    if (liveActive) {
      this.addEventListener('load', () => {
        if (!liveActive) return;
        try {
          const ct = this.getResponseHeader('content-type') || '';
          const cd = this.getResponseHeader('content-disposition') || '';
          recordUrl(this.responseURL || this.__fsUrl, 'Live XHR', {
            contentType: ct,
            contentDisposition: cd
          });
        } catch {
          // ignore
        }
      });
    }
    return origXhrSend.apply(this, rest);
  }

  window.__FileSwiftSetLiveCapture = (enable) => {
    if (enable) {
      if (liveActive) {
        return { active: true, count: window.__FileSwiftLiveCaptured.length };
      }
      liveActive = true;
      window.__FileSwiftLiveActive = true;
      document.addEventListener('click', onDocumentClick, true);
      window.open = wrappedOpen;
      window.fetch = wrappedFetch;
      XMLHttpRequest.prototype.open = wrappedXhrOpen;
      XMLHttpRequest.prototype.send = wrappedXhrSend;
      HTMLAnchorElement.prototype.click = wrappedAnchorClick;
      return { active: true, count: window.__FileSwiftLiveCaptured.length };
    } else {
      liveActive = false;
      window.__FileSwiftLiveActive = false;
      document.removeEventListener('click', onDocumentClick, true);
      // Only restore directly if no other library wrapped on top of us; otherwise wrappers become pure passthroughs
      if (window.open === wrappedOpen) window.open = origOpen;
      if (window.fetch === wrappedFetch) window.fetch = origFetch;
      if (XMLHttpRequest.prototype.open === wrappedXhrOpen) XMLHttpRequest.prototype.open = origXhrOpen;
      if (XMLHttpRequest.prototype.send === wrappedXhrSend) XMLHttpRequest.prototype.send = origXhrSend;
      if (HTMLAnchorElement.prototype.click === wrappedAnchorClick) HTMLAnchorElement.prototype.click = origAnchorClick;
      return { active: false, count: window.__FileSwiftLiveCaptured.length };
    }
  };

  window.__FileSwiftGetLiveStatus = () => ({
    active: liveActive,
    items: window.__FileSwiftLiveCaptured || []
  });
})();
