import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

export interface ZipEntryInput {
  archivePath: string;
  content: Buffer;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Pure Node.js deterministic ZIP archive builder (RFC 1951 Deflate + IEEE CRC-32)
 * without invoking shell `zip` commands.
 */
export function buildZipBuffer(entries: ZipEntryInput[]): Buffer {
  const sorted = [...entries].sort((a, b) => a.archivePath.localeCompare(b.archivePath));
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  // Deterministic DOS timestamp (2026-01-01 00:00:00)
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const entry of sorted) {
    const cleanName = entry.archivePath.replace(/^\/+/, '').replace(/\\/g, '/');
    if (cleanName.includes('..') || cleanName.includes('\0')) {
      throw new Error(`Unsafe archive path rejected: ${entry.archivePath}`);
    }
    const nameBuf = Buffer.from(cleanName, 'utf8');
    const uncompressed = entry.content;
    const compressed = zlib.deflateRawSync(uncompressed);
    const useDeflate = compressed.length < uncompressed.length;
    const method = useDeflate ? 8 : 0;
    const dataBuf = useDeflate ? compressed : uncompressed;
    const crc = crc32(uncompressed);

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, dataBuf);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(sorted.length, 8);
  eocd.writeUInt16LE(sorted.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

export async function collectDirectoryZipEntries(
  absDir: string,
  archivePrefix: string,
  maxBytes = 25 * 1024 * 1024,
): Promise<ZipEntryInput[]> {
  const entries: ZipEntryInput[] = [];
  let totalBytes = 0;

  const walk = async (dir: string): Promise<void> => {
    const items = await fsp.readdir(dir, { withFileTypes: true });
    items.sort((a, b) => a.name.localeCompare(b.name));
    for (const item of items) {
      if (item.isSymbolicLink()) continue;
      const full = path.join(dir, item.name);
      if (item.isDirectory()) {
        await walk(full);
      } else if (item.isFile()) {
        const buf = await fsp.readFile(full);
        totalBytes += buf.length;
        if (totalBytes > maxBytes) {
          throw new Error(`ZIP archive exceeded safety size limit (${maxBytes} bytes).`);
        }
        const rel = path.relative(absDir, full).split(path.sep).join('/');
        entries.push({
          archivePath: `${archivePrefix}/${rel}`,
          content: buf,
        });
      }
    }
  };

  if (fs.existsSync(absDir)) {
    await walk(absDir);
  }
  return entries;
}

export interface ParsedZipEntry {
  archivePath: string;
  content: Buffer;
}

export interface ParseZipOptions {
  maxEntries?: number;
  maxTotalUncompressedBytes?: number;
}

/**
 * Pure Node.js safe ZIP archive parser (Stored=0 and Deflate=8, verifies CRC-32,
 * rejects path traversal, absolute paths, symlinks, and zip bombs).
 */
export function parseZipBuffer(buffer: Buffer, options: ParseZipOptions = {}): ParsedZipEntry[] {
  const maxEntries = options.maxEntries ?? 1000;
  const maxTotalBytes = options.maxTotalUncompressedBytes ?? 40 * 1024 * 1024;

  // Find End of Central Directory (0x06054b50) scanning backward up to 64 KiB + 22 bytes
  const minOffset = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let pos = buffer.length - 22; pos >= minOffset; pos--) {
    if (buffer.readUInt32LE(pos) === 0x06054b50) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP archive: End of Central Directory signature not found.');
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const centralSize = buffer.readUInt32LE(eocdOffset + 12);
  const centralOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (totalEntries > maxEntries) {
    throw new Error(`ZIP archive exceeds maximum allowed entry count (${maxEntries}).`);
  }
  if (centralOffset + centralSize > eocdOffset) {
    throw new Error('Invalid ZIP archive: Central Directory extends past EOCD.');
  }

  const results: ParsedZipEntry[] = [];
  let cursor = centralOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error(`Invalid ZIP Central Directory header at entry ${i}.`);
    }
    const versionMadeBy = buffer.readUInt16LE(cursor + 4);
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const expectedCrc = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const externalAttrs = buffer.readUInt32LE(cursor + 38);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    if (cursor + 46 + nameLen + extraLen + commentLen > buffer.length) {
      throw new Error(`Truncated ZIP Central Directory entry ${i}.`);
    }

    const rawName = buffer.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    // Reject encrypted entries
    if ((flags & 0x0001) !== 0) {
      throw new Error(`Encrypted ZIP entries are not supported: ${rawName}`);
    }

    // Reject symlinks on Unix/macOS (POSIX mode 0o120000 in upper 16 bits)
    const creatorHost = (versionMadeBy >> 8) & 0xff;
    if (creatorHost === 3 || creatorHost === 19) {
      const unixMode = (externalAttrs >>> 16) & 0o170000;
      if (unixMode === 0o120000) {
        throw new Error(`ZIP archive contains disallowed symlink entry: ${rawName}`);
      }
    }

    const cleanName = rawName.replace(/\\/g, '/');
    if (
      !cleanName ||
      cleanName.startsWith('/') ||
      /^[A-Za-z]:/.test(cleanName) ||
      cleanName.includes('\0') ||
      cleanName.split('/').includes('..')
    ) {
      throw new Error(`Unsafe ZIP entry path rejected: ${rawName}`);
    }

    // Skip directory entries
    if (cleanName.endsWith('/')) {
      continue;
    }

    if (totalUncompressed + uncompressedSize > maxTotalBytes) {
      throw new Error(`ZIP archive exceeds maximum uncompressed limit (${maxTotalBytes} bytes).`);
    }

    if (localHeaderOffset + 30 > buffer.length || buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Invalid ZIP local header for entry: ${cleanName}`);
    }
    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) {
      throw new Error(`Truncated compressed payload for ZIP entry: ${cleanName}`);
    }

    const compressedSlice = buffer.subarray(dataStart, dataEnd);
    let uncompressed: Buffer;
    if (method === 0) {
      uncompressed = Buffer.from(compressedSlice);
    } else if (method === 8) {
      uncompressed = zlib.inflateRawSync(compressedSlice, { maxOutputLength: maxTotalBytes - totalUncompressed });
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for entry: ${cleanName}`);
    }

    if (uncompressed.length !== uncompressedSize) {
      throw new Error(`ZIP size mismatch for ${cleanName}: expected ${uncompressedSize}, got ${uncompressed.length}`);
    }
    if (crc32(uncompressed) !== expectedCrc) {
      throw new Error(`ZIP CRC-32 checksum mismatch for ${cleanName}.`);
    }

    totalUncompressed += uncompressed.length;
    results.push({
      archivePath: cleanName,
      content: uncompressed,
    });
  }

  return results;
}
