/**
 * FileSwift — Zero-Dependency Pure-JS ZIP Archive Builder (PKZIP APPNOTE 6.3.x, v1.9.0)
 * Uses Method 0 (STORE) + IEEE 802.3 CRC-32 + UTF-8 flag (0x0800) with zero-copy Blob parts
 * to avoid multi-copy RAM spikes on large bundles, plus strict 32-bit PKZIP size/count guards.
 * 100% local, no external dependencies, compatible with Windows Explorer, 7-Zip, WinRAR, macOS, Linux.
 */

(() => {
  const MAX_ZIP_BYTES = Math.floor(1.5 * 1024 * 1024 * 1024); // 1.5 GB safe limit below 32-bit ZIP ceiling
  const MAX_ZIP_ENTRIES = 65530;

  // Precompute standard IEEE 802.3 CRC-32 table
  const CRC_TABLE = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    CRC_TABLE[n] = c >>> 0;
  }

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function getDosDateTime(date = new Date()) {
    const year = Math.max(1980, Math.min(2107, date.getFullYear()));
    const month = date.getMonth() + 1;
    const day = date.getDate();
    const hours = date.getHours();
    const minutes = date.getMinutes();
    const seconds = Math.floor(date.getSeconds() / 2);

    const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
    const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
    return { dosTime, dosDate };
  }

  function sanitizeSegment(seg, maxLen = 130) {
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

  /**
   * Sanitize a relative path inside a ZIP archive (prevents Zip Slip / path traversal).
   */
  function sanitizeZipEntryPath(rawPath) {
    if (!rawPath || typeof rawPath !== 'string') return 'file';
    const parts = rawPath
      .replace(/\\/g, '/')
      .split('/')
      .map((s) => s.trim())
      .filter((s) => s && s !== '.' && s !== '..')
      .map((s, idx, arr) => sanitizeSegment(s, idx === arr.length - 1 ? 135 : 64))
      .filter(Boolean);

    return parts.length > 0 ? parts.join('/') : 'file';
  }

  function deduplicatePath(entryPath, usedPaths) {
    let candidate = entryPath;
    let counter = 2;
    const slashIdx = entryPath.lastIndexOf('/');
    const dir = slashIdx >= 0 ? entryPath.slice(0, slashIdx + 1) : '';
    const file = slashIdx >= 0 ? entryPath.slice(slashIdx + 1) : entryPath;
    const dotIdx = file.lastIndexOf('.');
    const stem = dotIdx > 0 ? file.slice(0, dotIdx) : file;
    const ext = dotIdx > 0 ? file.slice(dotIdx) : '';

    while (usedPaths.has(candidate.toLowerCase())) {
      candidate = `${dir}${stem} (${counter})${ext}`;
      counter++;
    }
    usedPaths.add(candidate.toLowerCase());
    return candidate;
  }

  /**
   * Build PKZIP parts array without copying file payload bytes into a giant combined ArrayBuffer.
   * @param {Array<{ name: string, data: Uint8Array | ArrayBuffer }>} entries
   * @param {Date} [date]
   * @returns {{ parts: Uint8Array[], totalSize: number }}
   */
  function buildZipParts(entries, date = new Date()) {
    const encoder = new TextEncoder();
    const { dosTime, dosDate } = getDosDateTime(date);
    const usedPaths = new Set();

    const parts = [];
    const centralRecords = [];
    let localSectionSize = 0;
    let centralDirSize = 0;

    for (const raw of entries || []) {
      if (!raw || !raw.data) continue;
      if (centralRecords.length >= MAX_ZIP_ENTRIES) {
        throw new Error('ZIP_ENTRY_LIMIT_EXCEEDED');
      }
      const dataBytes = raw.data instanceof Uint8Array ? raw.data : new Uint8Array(raw.data);
      const safePath = deduplicatePath(sanitizeZipEntryPath(raw.name), usedPaths);
      const nameBytes = encoder.encode(safePath);
      const fileCrc = crc32(dataBytes);

      const offset = localSectionSize;
      const entryTotal = 30 + nameBytes.length + dataBytes.length;
      const nextTotal = localSectionSize + entryTotal + centralDirSize + 46 + nameBytes.length + 22;
      if (nextTotal > MAX_ZIP_BYTES) {
        throw new Error('ZIP_SIZE_LIMIT_EXCEEDED');
      }

      // 1. Local File Header (30 bytes)
      const localHdr = new Uint8Array(30);
      const lv = new DataView(localHdr.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
      lv.setUint16(8, 0, true); // STORE
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, fileCrc, true);
      lv.setUint32(18, dataBytes.length, true);
      lv.setUint32(22, dataBytes.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);

      parts.push(localHdr, nameBytes, dataBytes);

      centralRecords.push({
        nameBytes,
        size: dataBytes.length,
        crc: fileCrc,
        offset
      });

      localSectionSize += entryTotal;
      centralDirSize += 46 + nameBytes.length;
    }

    const centralDirOffset = localSectionSize;
    const footerBuf = new Uint8Array(centralDirSize + 22);
    const fv = new DataView(footerBuf.buffer);
    let pos = 0;

    // 2. Central Directory Headers
    for (const rec of centralRecords) {
      fv.setUint32(pos, 0x02014b50, true);
      fv.setUint16(pos + 4, 20, true);
      fv.setUint16(pos + 6, 20, true);
      fv.setUint16(pos + 8, 0x0800, true);
      fv.setUint16(pos + 10, 0, true);
      fv.setUint16(pos + 12, dosTime, true);
      fv.setUint16(pos + 14, dosDate, true);
      fv.setUint32(pos + 16, rec.crc, true);
      fv.setUint32(pos + 20, rec.size, true);
      fv.setUint32(pos + 24, rec.size, true);
      fv.setUint16(pos + 28, rec.nameBytes.length, true);
      fv.setUint16(pos + 30, 0, true);
      fv.setUint16(pos + 32, 0, true);
      fv.setUint16(pos + 34, 0, true);
      fv.setUint16(pos + 36, 0, true);
      fv.setUint32(pos + 38, 0, true);
      fv.setUint32(pos + 42, rec.offset, true);
      pos += 46;

      footerBuf.set(rec.nameBytes, pos);
      pos += rec.nameBytes.length;
    }

    // 3. End of Central Directory Record (EOCD)
    fv.setUint32(pos, 0x06054b50, true);
    fv.setUint16(pos + 4, 0, true);
    fv.setUint16(pos + 6, 0, true);
    fv.setUint16(pos + 8, centralRecords.length, true);
    fv.setUint16(pos + 10, centralRecords.length, true);
    fv.setUint32(pos + 12, centralDirSize, true);
    fv.setUint32(pos + 16, centralDirOffset, true);
    fv.setUint16(pos + 20, 0, true);

    parts.push(footerBuf);
    return { parts, totalSize: localSectionSize + centralDirSize + 22 };
  }

  /**
   * Build a valid PKZIP archive as a single Uint8Array (for unit tests or binary consumers).
   */
  function buildZipBytes(entries, date = new Date()) {
    const { parts, totalSize } = buildZipParts(entries, date);
    const out = new Uint8Array(totalSize);
    let offset = 0;
    for (const part of parts) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }

  /**
   * Build a valid PKZIP archive directly as a Blob from zero-copy parts (low peak RAM).
   */
  function buildZipBlob(entries, date = new Date()) {
    const { parts } = buildZipParts(entries, date);
    return new Blob(parts, { type: 'application/zip' });
  }

  globalThis.FileSwiftZip = {
    MAX_ZIP_BYTES,
    MAX_ZIP_ENTRIES,
    crc32,
    sanitizeZipEntryPath,
    buildZipParts,
    buildZipBytes,
    buildZipBlob
  };
})();
