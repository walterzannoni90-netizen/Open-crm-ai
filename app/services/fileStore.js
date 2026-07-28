const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const root = path.resolve(process.env.AGENT_WORKSPACE_ROOT || path.join(__dirname, '../../data/workspaces'));
const maxFileBytes = Number(process.env.AGENT_MAX_FILE_BYTES || 10 * 1024 * 1024);
const allowedMimeTypes = new Set([
  'text/plain', 'text/markdown', 'text/csv', 'application/csv',
  'application/json', 'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'image/png', 'image/jpeg', 'image/webp',
  'application/zip', 'application/x-zip-compressed', 'application/x-zip',
  'image/tiff', 'image/bmp',
  'application/vnd.oasis.opendocument.spreadsheet',
  'application/vnd.oasis.opendocument.text'
]);

const extensionsByMime = new Map([
  ['text/plain', new Set(['.txt'])],
  ['text/markdown', new Set(['.md'])],
  ['text/csv', new Set(['.csv', '.tsv'])],
  ['application/csv', new Set(['.csv'])],
  ['application/json', new Set(['.json'])],
  ['application/pdf', new Set(['.pdf'])],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', new Set(['.docx'])],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', new Set(['.xlsx'])],
  ['application/vnd.openxmlformats-officedocument.presentationml.presentation', new Set(['.pptx'])],
  ['image/png', new Set(['.png'])],
  ['image/jpeg', new Set(['.jpg', '.jpeg'])],
  ['image/webp', new Set(['.webp'])],
  ['image/tiff', new Set(['.tiff', '.tif'])],
  ['image/bmp', new Set(['.bmp'])],
  ['application/vnd.oasis.opendocument.spreadsheet', new Set(['.ods'])],
  ['application/vnd.oasis.opendocument.text', new Set(['.odt'])]
]);

function ensureInsideRoot(target) {
  const resolved = path.resolve(target);
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    throw new Error('Percorso workspace non valido');
  }
  return resolved;
}

function safeSegment(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 24);
}

function extensionFor(name) {
  const extension = path.extname(String(name || '')).toLowerCase();
  return /^\.[a-z0-9]{1,8}$/.test(extension) ? extension : '';
}

function taskDirectory(userId, taskId) {
  const target = ensureInsideRoot(path.join(root, safeSegment(userId), safeSegment(taskId)));
  fs.mkdirSync(target, { recursive: true, mode: 0o700 });
  return target;
}

function validateUpload(file) {
  if (!file?.buffer || !file.originalname) throw new Error('File mancante');
  const byteLength = file.buffer.length;
  if (!byteLength || byteLength > maxFileBytes) {
    throw new Error(`File vuoto o troppo grande. Limite: ${Math.floor(maxFileBytes / 1024 / 1024)} MB`);
  }
  if (!allowedMimeTypes.has(file.mimetype)) throw new Error('Tipo di file non consentito');
  const extension = extensionFor(file.originalname);
  if (!extensionsByMime.get(file.mimetype)?.has(extension)) throw new Error('Estensione e tipo del file non corrispondono');
  const bytes = file.buffer;
  const starts = (...values) => values.every((value, index) => bytes[index] === value);
  const isOffice = file.mimetype.startsWith('application/vnd.openxmlformats-officedocument.');
  if (file.mimetype === 'application/pdf' && bytes.subarray(0, 5).toString('ascii') !== '%PDF-') throw new Error('Firma PDF non valida');
  if (isOffice && !(starts(0x50, 0x4b, 0x03, 0x04) || starts(0x50, 0x4b, 0x05, 0x06))) throw new Error('Firma documento Office non valida');
  if (file.mimetype === 'image/png' && !starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) throw new Error('Firma PNG non valida');
  if (file.mimetype === 'image/jpeg' && !starts(0xff, 0xd8, 0xff)) throw new Error('Firma JPEG non valida');
  if (file.mimetype === 'image/webp' && !(bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP')) throw new Error('Firma WebP non valida');
  if (file.mimetype.startsWith('application/zip') && !starts(0x50, 0x4b, 0x03, 0x04)) throw new Error('Firma ZIP non valida');
  if ((file.mimetype.startsWith('text/') || file.mimetype === 'application/json') && bytes.subarray(0, 8192).includes(0)) throw new Error('Il file testuale contiene dati binari');
  return true;
}

function ensureInsideTask(userId, taskId, target) {
  const directory = taskDirectory(userId, taskId);
  const resolved = ensureInsideRoot(target);
  if (resolved !== directory && !resolved.startsWith(`${directory}${path.sep}`)) {
    throw new Error('File fuori dal task corrente');
  }
  return resolved;
}

function saveUpload({ userId, taskId, file }) {
  validateUpload(file);

  const directory = taskDirectory(userId, taskId);
  const storedName = `${crypto.randomUUID()}${extensionFor(file.originalname)}`;
  const storagePath = ensureInsideRoot(path.join(directory, storedName));
  fs.writeFileSync(storagePath, file.buffer, { mode: 0o600, flag: 'wx' });
  return {
    storedName,
    storagePath,
    sha256: crypto.createHash('sha256').update(file.buffer).digest('hex')
  };
}

function saveArtifact({ userId, taskId, name, content }) {
  const directory = taskDirectory(userId, taskId);
  const storedName = `${crypto.randomUUID()}${extensionFor(name) || '.md'}`;
  const storagePath = ensureInsideRoot(path.join(directory, storedName));
  const payload = Buffer.isBuffer(content) || content instanceof Uint8Array ? content : Buffer.from(String(content), 'utf8');
  fs.writeFileSync(storagePath, payload, { mode: 0o600, flag: 'wx' });
  return { storedName, storagePath };
}

function readFile(storagePath) {
  return fs.readFileSync(ensureInsideRoot(storagePath));
}

function listZipEntries(storagePath) {
  const target = ensureInsideRoot(storagePath);
  const buffer = fs.readFileSync(target);
  if (!buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
    throw new Error('File ZIP non valido');
  }
  const entries = [];
  let offset = 0;
  while (offset < buffer.length - 4) {
    const signature = buffer.readUInt32LE(offset);
    if (signature === 0x04034b50) {
      const nameLength = buffer.readUInt16LE(offset + 26);
      const extraLength = buffer.readUInt16LE(offset + 28);
      const name = buffer.toString('utf8', offset + 30, offset + 30 + nameLength);
      const dataOffset = offset + 30 + nameLength + extraLength;
      const compressedSize = buffer.readUInt32LE(offset + 18);
      const uncompressedSize = buffer.readUInt32LE(offset + 22);
      entries.push({ name, compressedSize, uncompressedSize, dataOffset });
      offset = dataOffset + compressedSize;
    } else if (signature === 0x02014b50) {
      offset++;
    } else {
      offset++;
    }
    if (offset > buffer.length) break;
  }
  return entries;
}

function extractZipFile(storagePath, entryName) {
  const target = ensureInsideRoot(storagePath);
  const buffer = fs.readFileSync(target);
  const entry = listZipEntries(target).find((e) => e.name === entryName);
  if (!entry) throw new Error(`File ${entryName} non trovato nell'archivio ZIP`);
  return buffer.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
}

function analyzeDocumentContent(storagePath, mimeType) {
  const buffer = fs.readFileSync(ensureInsideRoot(storagePath));
  const result = { text: '', pages: 0, metadata: {} };
  if (mimeType === 'application/pdf') {
    result.metadata.format = 'pdf';
    const textMatch = buffer.toString('utf8').match(/stream\n([\s\S]*?)\nendstream/g);
    if (textMatch) {
      result.text = textMatch.map((m) => m.replace(/stream\n/, '').replace(/\nendstream/, '')).join('\n');
      result.pages = (buffer.toString('utf8').match(/\/Type\s*\/Page[^s]/g) || []).length;
    }
  }
  if (mimeType.startsWith('image/')) {
    result.metadata.format = 'image';
    result.metadata.width = null;
    result.metadata.height = null;
    if (mimeType === 'image/png' && buffer.length > 24) {
      result.metadata.width = buffer.readUInt32BE(16);
      result.metadata.height = buffer.readUInt32BE(20);
    }
    if (mimeType === 'image/jpeg') {
      let pos = 0;
      while (pos < buffer.length - 4) {
        if (buffer[pos] === 0xff && buffer[pos + 1] === 0xd8) { pos = 2; break; }
        pos++;
      }
      while (pos < buffer.length - 4) {
        if (buffer[pos] === 0xff && buffer[pos + 1] === 0xc0) {
          result.metadata.height = buffer.readUInt16BE(pos + 5);
          result.metadata.width = buffer.readUInt16BE(pos + 7);
          break;
        }
        pos++;
      }
    }
    result.metadata.ocrAvailable = typeof require !== 'undefined';
  }
  return result;
}

function removeFile(storagePath) {
  const target = ensureInsideRoot(storagePath);
  if (fs.existsSync(target)) fs.unlinkSync(target);
}

module.exports = {
  root,
  maxFileBytes,
  allowedMimeTypes,
  validateUpload,
  taskDirectory,
  saveUpload,
  saveArtifact,
  readFile,
  readFileEntries: listZipEntries,
  extractZipFile,
  analyzeDocumentContent,
  removeFile,
  ensureInsideRoot,
  ensureInsideTask
};
