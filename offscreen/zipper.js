/**
 * FileSwift — MV3 Offscreen ZIP Worker (reason: BLOBS, v1.9.0)
 * Fetches selected files with polite concurrency, per-file timeout, CORS credentials:'omit' retry,
 * universal HTML-login-page rejection for binary files, 1.5 GB safety cap, and zero-copy Blob packing.
 */

const FETCH_TIMEOUT_MS = 45000;
const MAX_BUNDLE_BYTES = Math.floor(1.45 * 1024 * 1024 * 1024); // Stay safely below 1.5 GB ZIP cap
const TEXT_ALLOWED_EXTS = new Set(['html', 'htm', 'txt', 'csv', 'tsv', 'svg', 'xml', 'json']);

let currentAbortController = null;
const activeBlobUrls = new Set();

function looksLikeHtmlError(bytes, expectedExt, contentType = '', contentDisposition = '') {
  if (!bytes || bytes.length === 0) return true;
  const ext = (expectedExt || '').toLowerCase();
  if (TEXT_ALLOWED_EXTS.has(ext)) return false;

  const ct = (contentType || '').toLowerCase();
  if (ext === 'xls' && (/(?:ms-excel|excel|spreadsheet)/i.test(ct) || /attachment/i.test(contentDisposition))) {
    return false;
  }
  if (ct.includes('text/html') || ct.includes('application/xhtml')) {
    return true;
  }

  // Check leading bytes for HTML error/login page (<!DOCTYPE or <html)
  const sampleLen = Math.min(bytes.length, 96);
  let text = '';
  for (let i = 0; i < sampleLen; i++) {
    text += String.fromCharCode(bytes[i]);
  }
  const trimmed = text.trimStart().toLowerCase();
  return trimmed.startsWith('<!doctype html') || trimmed.startsWith('<html') || trimmed.startsWith('<head>');
}

async function fetchWithTimeoutAndCorsRetry(url, parentSignal) {
  const attempt = async (credentialsMode) => {
    const localCtrl = new AbortController();
    const onParentAbort = () => localCtrl.abort();
    if (parentSignal.aborted) {
      localCtrl.abort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }

    const timer = setTimeout(() => localCtrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        credentials: credentialsMode,
        redirect: 'follow',
        signal: localCtrl.signal
      });
      if (!res.ok) {
        throw new Error(`HTTP_${res.status}`);
      }
      const contentType = res.headers?.get?.('content-type') || '';
      const contentDisposition = res.headers?.get?.('content-disposition') || '';
      const buf = await res.arrayBuffer();
      return { bytes: new Uint8Array(buf), contentType, contentDisposition };
    } finally {
      clearTimeout(timer);
      parentSignal.removeEventListener('abort', onParentAbort);
    }
  };

  try {
    return await attempt('include');
  } catch (err) {
    if (parentSignal.aborted) throw err;
    // Retry with credentials:'omit' when S3/Linode/CDN rejects credentials:'include' under ACAO:*
    const isNetworkOrCors = err?.name === 'TypeError' || /failed to fetch|networkerror/i.test(String(err?.message || ''));
    if (isNetworkOrCors) {
      return await attempt('omit');
    }
    throw err;
  }
}

function sendZipProgress(payload) {
  chrome.runtime.sendMessage({
    type: 'OFFSCREEN_ZIP_PROGRESS',
    payload
  }).catch(() => {});
}

async function handleBuildZip({ jobs, concurrency = 4 }) {
  const safeConcurrency = Math.min(Math.max(parseInt(concurrency, 10) || 4, 1), 6);
  currentAbortController = new AbortController();
  const { signal } = currentAbortController;

  const total = jobs.length;
  let completed = 0;
  let failed = 0;
  let inProgress = 0;
  let bytesDownloaded = 0;

  const entries = [];
  const failedItems = [];
  let cursor = 0;

  sendZipProgress({
    phase: 'fetching',
    total,
    completed,
    failed,
    inProgress,
    bytesDownloaded
  });

  async function worker() {
    while (cursor < jobs.length && !signal.aborted) {
      const idx = cursor++;
      const job = jobs[idx];
      inProgress++;
      sendZipProgress({ phase: 'fetching', total, completed, failed, inProgress, bytesDownloaded });

      try {
        // Inline local UTF-8 text/HTML entry (e.g. Daftar_Tautan.html / .txt) — 0 network fetch!
        if (typeof job.inlineText === 'string') {
          const bytes = new TextEncoder().encode(job.inlineText);
          entries.push({
            order: idx,
            name: job.entryPath,
            data: bytes
          });
          bytesDownloaded += bytes.length;
          completed++;
          continue;
        }

        const { bytes, contentType, contentDisposition } = await fetchWithTimeoutAndCorsRetry(job.url, signal);

        if (bytes.length === 0) {
          throw new Error('EMPTY_RESPONSE');
        }
        if (looksLikeHtmlError(bytes, job.ext, contentType, contentDisposition)) {
          throw new Error('HTML_INSTEAD_OF_BINARY');
        }
        if (bytesDownloaded + bytes.length > MAX_BUNDLE_BYTES) {
          throw new Error('ZIP_SIZE_LIMIT_FALLBACK');
        }

        entries.push({
          order: idx,
          name: job.entryPath,
          data: bytes
        });
        bytesDownloaded += bytes.length;
        completed++;
      } catch (err) {
        if (signal.aborted) {
          break;
        }
        failed++;
        failedItems.push({
          item: job.item,
          targetPath: job.fallbackPath,
          error: err?.name === 'AbortError' ? 'FETCH_TIMEOUT' : (err?.message || 'FETCH_FAILED')
        });
      } finally {
        inProgress = Math.max(0, inProgress - 1);
        sendZipProgress({ phase: 'fetching', total, completed, failed, inProgress, bytesDownloaded });
      }
    }
  }

  const workers = [];
  for (let i = 0; i < Math.min(safeConcurrency, jobs.length); i++) {
    workers.push(worker());
  }
  await Promise.all(workers);

  if (signal.aborted) {
    currentAbortController = null;
    return { ok: false, cancelled: true, failedItems: [] };
  }

  currentAbortController = null;

  if (entries.length === 0) {
    return {
      ok: false,
      cancelled: false,
      error: 'ALL_FETCHES_FAILED',
      failedItems
    };
  }

  entries.sort((a, b) => a.order - b.order);

  sendZipProgress({
    phase: 'packing',
    total,
    completed,
    failed,
    inProgress: 0,
    bytesDownloaded
  });

  let blob;
  try {
    blob = globalThis.FileSwiftZip.buildZipBlob(entries);
  } catch (err) {
    // Graceful fallback: return ALL binary jobs as failedItems so background.js downloads them individually
    const allFallback = jobs
      .filter((j) => typeof j.inlineText !== 'string' && j.item?.url)
      .map((j) => ({ item: j.item, targetPath: j.fallbackPath, error: err?.message || 'ZIP_PACK_ERROR' }));
    return {
      ok: false,
      cancelled: false,
      error: err?.message || 'ZIP_PACK_ERROR',
      failedItems: allFallback
    };
  }

  const blobUrl = URL.createObjectURL(blob);
  activeBlobUrls.add(blobUrl);

  sendZipProgress({
    phase: 'saving',
    total,
    completed,
    failed,
    inProgress: 0,
    bytesDownloaded,
    zipSize: blob.size
  });

  return {
    ok: true,
    blobUrl,
    totalPacked: entries.length,
    zipSize: blob.size,
    bytesDownloaded,
    failedItems
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== 'offscreen') return false;

  if (message.type === 'BUILD_ZIP') {
    handleBuildZip(message.payload)
      .then((res) => sendResponse(res))
      .catch((err) => {
        const jobs = Array.isArray(message.payload?.jobs) ? message.payload.jobs : [];
        const allFallback = jobs
          .filter((j) => typeof j.inlineText !== 'string' && j.item?.url)
          .map((j) => ({ item: j.item, targetPath: j.fallbackPath, error: err?.message || 'ZIP_BUILD_ERROR' }));
        sendResponse({ ok: false, error: err?.message || 'ZIP_BUILD_ERROR', failedItems: allFallback });
      });
    return true;
  }

  if (message.type === 'CANCEL_ZIP') {
    if (currentAbortController) {
      currentAbortController.abort();
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === 'REVOKE_BLOB_URL') {
    const url = message.blobUrl;
    if (url && activeBlobUrls.has(url)) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
      activeBlobUrls.delete(url);
    }
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
