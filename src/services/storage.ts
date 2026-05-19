import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(__dirname, '../../data/uploads/chat');

const SUBDIRS: Record<string, string> = {
  image: 'images',
  video: 'videos',
  audio: 'audios',
  document: 'documents',
  file: 'documents',
};

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'audio/webm': '.webm',
  'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.ms-excel': '.xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
};

function ensureDir(dir: string) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function getUploadDir(): string {
  return UPLOAD_DIR;
}

export function getSubdirForType(type: string): string {
  const sub = SUBDIRS[type] || 'documents';
  const dir = path.join(UPLOAD_DIR, sub);
  ensureDir(dir);
  return dir;
}

export function getExtensionFromMime(mimeType: string): string {
  const normalized = mimeType.split(';')[0].trim().toLowerCase();
  return EXT_BY_MIME[normalized] || '';
}

export function sanitizeFileName(originalName: string): string {
  return originalName
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9_.\-]/g, '_');
}

export function generateFileName(mimeType: string, originalName?: string): string {
  const id = `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const ext = getExtensionFromMime(mimeType) || path.extname(originalName || '').toLowerCase() || '.bin';
  return `${id}${ext}`;
}

export function saveChatFile(tempPath: string, mimeType: string, type: string, originalName?: string): { fileName: string; filePath: string } {
  const dir = getSubdirForType(type);
  const fileName = generateFileName(mimeType, originalName);
  const filePath = path.join(dir, fileName);
  fs.renameSync(tempPath, filePath);
  return { fileName, filePath };
}

export function getChatFilePath(fileName: string): string | null {
  // Search in all subdirs because fileName is unique with timestamp+random
  for (const sub of Object.values(SUBDIRS)) {
    const p = path.join(UPLOAD_DIR, sub, fileName);
    if (fs.existsSync(p)) return p;
  }
  // Fallback to old flat structure
  const flat = path.join(UPLOAD_DIR, fileName);
  if (fs.existsSync(flat)) return flat;
  return null;
}

export function fileExists(filePath: string): boolean {
  return fs.existsSync(filePath);
}

export function deleteChatFile(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore
  }
}

export function createReadStream(filePath: string, range?: { start: number; end: number }): fs.ReadStream {
  if (range) {
    return fs.createReadStream(filePath, { start: range.start, end: range.end });
  }
  return fs.createReadStream(filePath);
}

export function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.ogg': 'audio/ogg',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.m4a': 'audio/mp4',
    '.pdf': 'application/pdf',
    '.txt': 'text/plain',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  };
  return map[ext] || 'application/octet-stream';
}

export function getFileSize(filePath: string): number {
  try {
    return fs.statSync(filePath).size;
  } catch {
    return 0;
  }
}
