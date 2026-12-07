import { ChatAttachment } from '../types';
import { createTinyImageThumbnail, saveTempMediaBlob } from './mediaCache';

const MAX_TEXT_CHARS = 45000;
const MAX_IMAGE_DIM = 1536;
const MAX_RAW_FILE_BYTES = 18 * 1024 * 1024; // 18 MB safety cap

const IMAGE_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'heic', 'heif',
]);

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'xml', 'yaml', 'yml',
  'html', 'htm', 'css', 'scss', 'less', 'js', 'jsx', 'mjs', 'cjs',
  'ts', 'tsx', 'py', 'java', 'c', 'cpp', 'cc', 'h', 'hpp', 'cs',
  'go', 'rs', 'php', 'rb', 'swift', 'kt', 'kts', 'sql', 'sh', 'bash',
  'zsh', 'ps1', 'bat', 'cmd', 'log', 'ini', 'conf', 'cfg', 'env',
  'toml', 'svg', 'srt', 'vtt', 'tex', 'r', 'lua', 'pl', 'dockerfile',
]);

const TEXT_MIME_PREFIXES = ['text/'];
const TEXT_MIME_EXACT = new Set([
  'application/json',
  'application/ld+json',
  'application/xml',
  'text/xml',
  'application/javascript',
  'application/typescript',
  'application/x-javascript',
  'application/x-sh',
  'application/x-yaml',
  'application/yaml',
  'application/csv',
  'image/svg+xml',
]);

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 Б';
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1).replace(/\.0$/, '')} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} МБ`;
}

function getFileExtension(name: string): string {
  const clean = (name || '').trim().toLowerCase();
  const base = clean.split('/').pop() || clean;
  if (base === 'dockerfile' || base === 'makefile' || base === 'readme') return base;
  const dotIdx = base.lastIndexOf('.');
  return dotIdx > 0 ? base.slice(dotIdx + 1) : '';
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error || new Error('Помилка читання файлу'));
    reader.readAsDataURL(blob);
  });
}

async function compressImageFile(file: File): Promise<{ dataUrl: string; mimeType: string }> {
  const fallbackMime = file.type || 'image/jpeg';

  // Preserve small animated GIFs directly
  if (fallbackMime === 'image/gif' && file.size <= 1.5 * 1024 * 1024) {
    return {
      dataUrl: await readBlobAsDataUrl(file),
      mimeType: 'image/gif',
    };
  }

  let objectUrl: string | null = null;
  try {
    objectUrl = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode error'));
      el.src = objectUrl!;
    });

    const srcW = img.naturalWidth || img.width || 1;
    const srcH = img.naturalHeight || img.height || 1;
    const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(srcW, srcH));

    // If already compact PNG/WEBP/JPEG, return directly
    if (scale === 1 && file.size <= 380 * 1024) {
      const rawUrl = await readBlobAsDataUrl(file);
      return { dataUrl: rawUrl, mimeType: fallbackMime };
    }

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(srcW * scale));
    canvas.height = Math.max(1, Math.round(srcH * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      const rawUrl = await readBlobAsDataUrl(file);
      return { dataUrl: rawUrl, mimeType: fallbackMime };
    }

    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    // Try JPEG compression down to ~600 KB target for reliable API transmission
    for (const quality of [0.84, 0.72, 0.58]) {
      const jpegUrl = canvas.toDataURL('image/jpeg', quality);
      if (jpegUrl.length <= 850000 || quality === 0.58) {
        return { dataUrl: jpegUrl, mimeType: 'image/jpeg' };
      }
    }

    return { dataUrl: canvas.toDataURL('image/jpeg', 0.72), mimeType: 'image/jpeg' };
  } catch {
    const rawUrl = await readBlobAsDataUrl(file);
    return { dataUrl: rawUrl, mimeType: fallbackMime };
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

function capText(raw: string): string {
  const cleaned = raw.replace(/\u0000/g, '').trim();
  if (cleaned.length <= MAX_TEXT_CHARS) return cleaned;
  return `${cleaned.slice(0, MAX_TEXT_CHARS)}\n\n[...файл обрізано: показано перші ${MAX_TEXT_CHARS.toLocaleString('uk-UA')} символів із ${cleaned.length.toLocaleString('uk-UA')}]`;
}

function looksLikeReadableText(sampleBytes: Uint8Array): boolean {
  if (sampleBytes.length === 0) return true;
  let weirdControlCount = 0;
  const checkLen = Math.min(sampleBytes.length, 4096);
  for (let i = 0; i < checkLen; i++) {
    const b = sampleBytes[i];
    if (b === 0) return false;
    if (b < 32 && b !== 9 && b !== 10 && b !== 13) {
      weirdControlCount++;
    }
  }
  return weirdControlCount / checkLen < 0.04;
}

async function decompressBytes(bytes: Uint8Array, format: 'deflate' | 'deflate-raw'): Promise<Uint8Array | null> {
  const DecompressionStreamCtor = (globalThis as any).DecompressionStream;
  if (typeof DecompressionStreamCtor !== 'function') return null;

  try {
    const ds = new DecompressionStreamCtor(format);
    const writer = ds.writable.getWriter();
    writer.write(bytes).catch(() => {});
    writer.close().catch(() => {});
    const reader = ds.readable.getReader();
    const chunks: Uint8Array[] = [];
    let totalLen = 0;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        totalLen += value.length;
        if (totalLen > 2 * 1024 * 1024) break;
      }
    }

    const out = new Uint8Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  } catch {
    return null;
  }
}

function decodePdfLiteralStrings(content: string): string {
  const out: string[] = [];
  // Extract text from (...) Tj and [...] TJ PDF content operators
  const operatorRegex = /\(((?:\\.|[^\\()])*)\)\s*Tj|\[((?:[^\[\]]|\((?:\\.|[^\\()])*\))*)\]\s*TJ/g;
  let match: RegExpExecArray | null;

  const unescapePdf = (str: string) =>
    str
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\r')
      .replace(/\\t/g, '\t')
      .replace(/\\\(/g, '(')
      .replace(/\\\)/g, ')')
      .replace(/\\\\/g, '\\');

  while ((match = operatorRegex.exec(content)) !== null) {
    if (match[1] !== undefined) {
      const txt = unescapePdf(match[1]).trim();
      if (txt) out.push(txt);
    } else if (match[2] !== undefined) {
      const innerRegex = /\(((?:\\.|[^\\()])*)\)/g;
      let inner: RegExpExecArray | null;
      const parts: string[] = [];
      while ((inner = innerRegex.exec(match[2])) !== null) {
        parts.push(unescapePdf(inner[1]));
      }
      const joined = parts.join('').trim();
      if (joined) out.push(joined);
    }
  }

  return out.join(' ');
}

async function extractPdfTextBestEffort(buffer: ArrayBuffer): Promise<string> {
  try {
    const bytes = new Uint8Array(buffer);
    const latinDecoder = new TextDecoder('latin1');
    const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
    const rawLatin = latinDecoder.decode(bytes);
    const chunks: string[] = [];

    // 1. Scan uncompressed PDF text operators first
    const directText = decodePdfLiteralStrings(rawLatin);
    if (directText.length > 20) {
      chunks.push(directText);
    }

    // 2. Scan FlateDecode / compressed streams using browser DecompressionStream
    let searchFrom = 0;
    let streamCount = 0;
    while (streamCount < 60) {
      const streamIdx = rawLatin.indexOf('stream', searchFrom);
      if (streamIdx === -1) break;

      let dataStart = streamIdx + 6;
      if (rawLatin[dataStart] === '\r' && rawLatin[dataStart + 1] === '\n') {
        dataStart += 2;
      } else if (rawLatin[dataStart] === '\n' || rawLatin[dataStart] === '\r') {
        dataStart += 1;
      } else {
        searchFrom = streamIdx + 6;
        continue;
      }

      const endIdx = rawLatin.indexOf('endstream', dataStart);
      if (endIdx === -1) break;

      let dataEnd = endIdx;
      while (dataEnd > dataStart && (rawLatin[dataEnd - 1] === '\n' || rawLatin[dataEnd - 1] === '\r')) {
        dataEnd--;
      }

      const slice = bytes.slice(dataStart, dataEnd);
      if (slice.length > 8 && slice.length < 2 * 1024 * 1024) {
        // Zlib header usually starts with 0x78
        const decompressed =
          (await decompressBytes(slice, 'deflate')) ||
          (await decompressBytes(slice, 'deflate-raw'));
        if (decompressed && decompressed.length > 0) {
          const decoded = utf8Decoder.decode(decompressed);
          const extracted = decodePdfLiteralStrings(decoded);
          if (extracted.trim().length > 2) {
            chunks.push(extracted.trim());
          }
        }
      }

      streamCount++;
      searchFrom = endIdx + 9;
    }

    const combined = chunks.join('\n').replace(/[ \t]{2,}/g, ' ').trim();
    // Require at least a handful of readable letters/digits
    const readableChars = combined.replace(/[^a-zA-Zа-яА-ЯіїєґІЇЄҐ0-9]/g, '').length;
    return readableChars >= 12 ? combined : '';
  } catch {
    return '';
  }
}

async function extractDocxTextBestEffort(buffer: ArrayBuffer): Promise<string> {
  try {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    const utf8 = new TextDecoder('utf-8', { fatal: false });
    let offset = 0;

    while (offset + 30 < bytes.length) {
      // Local file header signature: 0x04034b50
      if (view.getUint32(offset, true) !== 0x04034b50) {
        break;
      }
      const compression = view.getUint16(offset + 8, true);
      const compressedSize = view.getUint32(offset + 18, true);
      const fileNameLen = view.getUint16(offset + 26, true);
      const extraLen = view.getUint16(offset + 28, true);
      const nameStart = offset + 30;
      const fileName = utf8.decode(bytes.slice(nameStart, nameStart + fileNameLen));
      const dataStart = nameStart + fileNameLen + extraLen;

      if (compressedSize === 0xffffffff || dataStart + compressedSize > bytes.length) {
        break;
      }

      if (fileName === 'word/document.xml') {
        const entryBytes = bytes.slice(dataStart, dataStart + compressedSize);
        let xmlBytes: Uint8Array | null = null;
        if (compression === 0) {
          xmlBytes = entryBytes;
        } else if (compression === 8) {
          xmlBytes = await decompressBytes(entryBytes, 'deflate-raw');
        }
        if (!xmlBytes) return '';

        const xml = utf8.decode(xmlBytes);
        const withBreaks = xml
          .replace(/<\/w:p>/g, '\n')
          .replace(/<w:tab\/>/g, '\t')
          .replace(/<w:br[^>]*\/>/g, '\n');
        const parser = new DOMParser();
        const doc = parser.parseFromString(withBreaks, 'application/xml');
        const plain = (doc.documentElement?.textContent || withBreaks.replace(/<[^>]+>/g, ''))
          .replace(/\n{3,}/g, '\n\n')
          .trim();
        return plain;
      }

      offset = dataStart + compressedSize;
    }
    return '';
  } catch {
    return '';
  }
}

export async function processUploadedFile(file: File): Promise<ChatAttachment> {
  if (file.size > MAX_RAW_FILE_BYTES) {
    throw new Error(`Файл «${file.name}» завеликий (максимум 18 МБ).`);
  }

  const ext = getFileExtension(file.name);
  const mime = (file.type || '').toLowerCase();
  const id = `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const isImage =
    mime.startsWith('image/') ||
    (ext !== '' && IMAGE_EXTENSIONS.has(ext) && mime !== 'image/svg+xml');

  if (isImage) {
    const { dataUrl, mimeType } = await compressImageFile(file);
    const localRef = await saveTempMediaBlob(id, dataUrl, mimeType);
    // Generate compact preview if needed by Firestore (db sanitizer also safeguards size)
    await createTinyImageThumbnail(dataUrl, 400, 35000).catch(() => null);
    return {
      id,
      kind: 'image',
      name: file.name || `photo-${Date.now()}.jpg`,
      mimeType,
      size: file.size,
      dataUrl,
      ...(localRef ? { localRef } : {}),
    };
  }

  const isExplicitText =
    TEXT_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix)) ||
    TEXT_MIME_EXACT.has(mime) ||
    TEXT_EXTENSIONS.has(ext);

  if (isExplicitText) {
    const rawText = await file.text();
    const extractedText = capText(rawText);
    return {
      id,
      kind: 'text',
      name: file.name,
      mimeType: mime || 'text/plain',
      size: file.size,
      extractedText: extractedText || '[Порожній текстовий файл]',
    };
  }

  if (ext === 'pdf' || mime === 'application/pdf') {
    const buf = await file.arrayBuffer();
    const extracted = await extractPdfTextBestEffort(buf);
    if (extracted) {
      return {
        id,
        kind: 'text',
        name: file.name,
        mimeType: 'application/pdf',
        size: file.size,
        extractedText: capText(extracted),
      };
    }
    return {
      id,
      kind: 'file',
      name: file.name,
      mimeType: 'application/pdf',
      size: file.size,
      note: 'Текстовий шар у PDF не виявлено (можливо, це скан або стиснутий шрифт). Можете надіслати скріншот сторінок через Photos.',
    };
  }

  if (
    ext === 'docx' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const buf = await file.arrayBuffer();
    const extracted = await extractDocxTextBestEffort(buf);
    if (extracted) {
      return {
        id,
        kind: 'text',
        name: file.name,
        mimeType: mime || 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        size: file.size,
        extractedText: capText(extracted),
      };
    }
    return {
      id,
      kind: 'file',
      name: file.name,
      mimeType: mime || 'application/octet-stream',
      size: file.size,
      note: 'Не вдалося прочитати вміст DOCX-файлу.',
    };
  }

  // Try sniffing small unknown files (e.g. README, Makefile, custom text files) as UTF-8 text
  if (file.size <= 2 * 1024 * 1024) {
    const sliceBuf = await file.slice(0, 4096).arrayBuffer();
    if (looksLikeReadableText(new Uint8Array(sliceBuf))) {
      const fullText = capText(await file.text());
      return {
        id,
        kind: 'text',
        name: file.name,
        mimeType: mime || 'text/plain',
        size: file.size,
        extractedText: fullText || '[Порожній файл]',
      };
    }
  }

  return {
    id,
    kind: 'file',
    name: file.name,
    mimeType: mime || 'application/octet-stream',
    size: file.size,
    note: 'Бінарний формат: підтримуються фото, PDF, DOCX, TXT, MD, CSV, JSON та код.',
  };
}
