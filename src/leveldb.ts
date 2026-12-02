/**
 * Pure-JavaScript LevelDB reader for browser environments.
 *
 * This is a READ-ONLY parser that extracts key/value pairs from LevelDB
 * SSTable (.ldb) files and write-ahead log (.log) files. It does NOT parse
 * the MANIFEST; sequence numbers decide which version of a key wins.
 * Packs that were never compacted (common in world exports and freshly
 * edited modules) keep their newest documents only in the .log file.
 *
 * LevelDB SSTable format (simplified):
 *   [data block 1] [data block 2] ... [data block N]
 *   [meta block 1] ... [meta block K]
 *   [metaindex block]
 *   [index block]
 *   [Footer]  (48 bytes at end of file)
 *
 * Each block is optionally Snappy-compressed. We read the footer to locate
 * the index block, then iterate data blocks to extract entries.
 */

// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore — snappyjs has no type declarations
import SnappyJS from "snappyjs";

// LevelDB magic number (little-endian): 0xdb4775248b80fb57
const FOOTER_SIZE = 48;
const MAGIC_LO = 0x8b80fb57;
const MAGIC_HI = 0xdb477524;

// Block compression types
const NO_COMPRESSION = 0;
const SNAPPY_COMPRESSION = 1;

/** Decode a varint from a DataView at the given offset. Returns [value, bytesRead]. */
function readVarint(view: DataView, offset: number): [number, number] {
  let result = 0;
  let shift = 0;
  let bytesRead = 0;
  while (offset + bytesRead < view.byteLength) {
    const byte = view.getUint8(offset + bytesRead);
    result |= (byte & 0x7f) << shift;
    bytesRead++;
    if ((byte & 0x80) === 0) break;
    shift += 7;
    if (shift > 35) throw new Error("Varint too long");
  }
  return [result >>> 0, bytesRead]; // unsigned
}

/** Read a varint64 (we only support up to 53-bit safe integer). */
function readVarint64(view: DataView, offset: number): [number, number] {
  let result = 0;
  let shift = 0;
  let bytesRead = 0;
  while (offset + bytesRead < view.byteLength) {
    const byte = view.getUint8(offset + bytesRead);
    result += (byte & 0x7f) * Math.pow(2, shift);
    bytesRead++;
    if ((byte & 0x80) === 0) break;
    shift += 7;
    if (shift > 63) throw new Error("Varint64 too long");
  }
  return [result, bytesRead];
}

interface BlockHandle {
  offset: number;
  size: number;
}

/** Parse a BlockHandle (two varints: offset and size) from a DataView. */
function readBlockHandle(view: DataView, offset: number): [BlockHandle, number] {
  const [blockOffset, n1] = readVarint64(view, offset);
  const [blockSize, n2] = readVarint64(view, offset + n1);
  return [{ offset: blockOffset, size: blockSize }, n1 + n2];
}

/**
 * Read the 48-byte footer at the end of the SSTable.
 * Layout:
 *   metaindex_handle: varint-encoded BlockHandle
 *   index_handle:     varint-encoded BlockHandle
 *   padding:          zeroed bytes to fill 40 bytes total
 *   magic:            8 bytes (little-endian 0xdb4775248b80fb57)
 */
function readFooter(data: ArrayBuffer): { metaindexHandle: BlockHandle; indexHandle: BlockHandle } {
  if (data.byteLength < FOOTER_SIZE) {
    throw new Error(`File too small to be an SSTable (${data.byteLength} bytes)`);
  }

  const footerOffset = data.byteLength - FOOTER_SIZE;
  const view = new DataView(data, footerOffset, FOOTER_SIZE);

  // Verify magic number at bytes 40..47
  const magicLo = view.getUint32(40, true);
  const magicHi = view.getUint32(44, true);
  if (magicLo !== MAGIC_LO || magicHi !== MAGIC_HI) {
    throw new Error("Invalid SSTable: magic number mismatch");
  }

  // Read the two BlockHandles from the beginning of the footer
  const [metaindexHandle, n1] = readBlockHandle(view, 0);
  const [indexHandle] = readBlockHandle(view, n1);

  return { metaindexHandle, indexHandle };
}

/**
 * Read and decompress a block from the SSTable.
 *
 * Physical block layout on disk:
 *   [block_data: N bytes] [compression_type: 1 byte] [crc32: 4 bytes]
 *
 * The BlockHandle.size refers to the raw block_data size (before compression type + crc).
 */
function readBlock(data: ArrayBuffer, handle: BlockHandle): Uint8Array {
  const blockStart = handle.offset;
  const blockDataSize = handle.size;

  // The compression type byte is right after the block data
  const typeOffset = blockStart + blockDataSize;
  if (typeOffset >= data.byteLength) {
    throw new Error(
      `Block extends past end of file: offset=${blockStart}, size=${blockDataSize}, fileSize=${data.byteLength}`,
    );
  }

  const typeView = new DataView(data, typeOffset, 1);
  const compressionType = typeView.getUint8(0);

  const rawBlock = new Uint8Array(data, blockStart, blockDataSize);

  if (compressionType === NO_COMPRESSION) {
    return rawBlock;
  } else if (compressionType === SNAPPY_COMPRESSION) {
    try {
      const decompressed = SnappyJS.uncompress(rawBlock);
      return new Uint8Array(decompressed);
    } catch (e) {
      console.warn("Snappy decompression failed for block, trying raw:", e);
      return rawBlock;
    }
  } else {
    console.warn(`Unknown compression type ${compressionType}, attempting raw read`);
    return rawBlock;
  }
}

/**
 * Parse key/value entries from a decompressed data block.
 *
 * Block format (from block_builder.cc):
 *   Each entry is:
 *     shared_bytes:     varint32  (bytes shared with previous key)
 *     unshared_bytes:   varint32  (bytes in this key that differ)
 *     value_length:     varint32
 *     key_delta:        char[unshared_bytes]
 *     value:            char[value_length]
 *
 *   At the end:
 *     restarts:         uint32[num_restarts]  (offsets of restart points)
 *     num_restarts:     uint32
 */
function parseBlockEntries(block: Uint8Array): Array<{ key: Uint8Array; value: Uint8Array }> {
  const entries: Array<{ key: Uint8Array; value: Uint8Array }> = [];
  const view = new DataView(block.buffer, block.byteOffset, block.byteLength);

  if (block.byteLength < 4) return entries;

  // Read num_restarts from the last 4 bytes
  const numRestarts = view.getUint32(block.byteLength - 4, true);

  // The restart array starts at: block.length - 4 - (numRestarts * 4)
  const restartsEnd = block.byteLength - 4;
  const restartsStart = restartsEnd - numRestarts * 4;

  if (restartsStart < 0 || numRestarts > 100000) {
    // Corrupt or unexpected block structure
    return entries;
  }

  // Parse entries from offset 0 up to restartsStart
  let offset = 0;
  let prevKey = new Uint8Array(0);

  while (offset < restartsStart) {
    const [shared, n1] = readVarint(view, offset);
    offset += n1;
    if (offset >= restartsStart) break;

    const [unshared, n2] = readVarint(view, offset);
    offset += n2;
    if (offset >= restartsStart) break;

    const [valueLen, n3] = readVarint(view, offset);
    offset += n3;
    if (offset + unshared + valueLen > restartsStart) break;

    // Reconstruct the full key using prefix compression
    const key = new Uint8Array(shared + unshared);
    if (shared > 0) {
      key.set(prevKey.subarray(0, shared), 0);
    }
    key.set(block.subarray(offset, offset + unshared), shared);
    offset += unshared;

    const value = block.slice(offset, offset + valueLen);
    offset += valueLen;

    entries.push({ key, value });
    prevKey = key;
  }

  return entries;
}

/** Decode a Uint8Array to a UTF-8 string. */
function decodeString(bytes: Uint8Array): string {
  return new TextDecoder("utf-8").decode(bytes);
}

/**
 * Internal key format in LevelDB:
 *   [user_key] [sequence_number: 7 bytes] [type: 1 byte]
 *
 * The last 8 bytes are the internal trailer. Type 1 = value, type 0 = deletion.
 * We also decode the sequence number so we can reliably pick the newest version
 * of each key across multiple records/files.
 */
function extractUserKey(internalKey: Uint8Array): {
  userKey: string;
  sequence: number;
  isValue: boolean;
} {
  if (internalKey.length < 8) {
    // No internal trailer, treat as raw user key
    return { userKey: decodeString(internalKey), sequence: 0, isValue: true };
  }
  const userKeyBytes = internalKey.subarray(0, internalKey.length - 8);
  const typeAndSeq = new DataView(
    internalKey.buffer,
    internalKey.byteOffset + internalKey.length - 8,
    8,
  );
  const trailer = typeAndSeq.getBigUint64(0, true);
  const typeByte = Number(trailer & 0xffn) & 0xff;
  const sequence = Number(trailer >> 8n);
  // type 0 = deletion, type 1 = value
  return {
    userKey: decodeString(userKeyBytes),
    sequence,
    isValue: (typeByte & 0x01) === 1,
  };
}

/**
 * Parse all key/value pairs from a LevelDB SSTable (.ldb) file.
 *
 * @param data The raw ArrayBuffer contents of the .ldb file.
 * @param keyPrefix Optional prefix filter — only return entries whose key starts with this string.
 * @returns Array of { key, value } string pairs.
 */
export function parseSSTTable(
  data: ArrayBuffer,
  keyPrefix?: string,
): Array<{ key: string; value: string; sequence: number }> {
  const entries = parseSSTTableEntries(data, keyPrefix);

  const results: Array<{ key: string; value: string; sequence: number }> = [];
  for (const entry of entries) {
    if (!entry.deleted && entry.value !== null) {
      results.push({ key: entry.key, value: entry.value, sequence: entry.sequence });
    }
  }

  return results;
}

function parseSSTTableEntries(
  data: ArrayBuffer,
  keyPrefix?: string,
): Array<{ key: string; value: string | null; sequence: number; deleted: boolean }> {
  const latestByKey = new Map<
    string,
    { sequence: number; value: string | null; deleted: boolean }
  >();

  try {
    const footer = readFooter(data);

    // Read the index block to find all data blocks
    const indexBlock = readBlock(data, footer.indexHandle);
    const indexEntries = parseBlockEntries(indexBlock);

    // Each index entry points to a data block
    for (const indexEntry of indexEntries) {
      // The value of each index entry is a BlockHandle for a data block
      const handleView = new DataView(
        indexEntry.value.buffer,
        indexEntry.value.byteOffset,
        indexEntry.value.byteLength,
      );
      const [dataHandle] = readBlockHandle(handleView, 0);

      try {
        const dataBlock = readBlock(data, dataHandle);
        const entries = parseBlockEntries(dataBlock);

        for (const entry of entries) {
          const { userKey, sequence, isValue } = extractUserKey(entry.key);
          if (keyPrefix && !userKey.startsWith(keyPrefix)) continue;

          const current = latestByKey.get(userKey);
          if (current && current.sequence >= sequence) {
            continue;
          }

          if (!isValue) {
            latestByKey.set(userKey, {
              sequence,
              value: null,
              deleted: true,
            });
            continue;
          }

          try {
            latestByKey.set(userKey, {
              sequence,
              value: decodeString(entry.value),
              deleted: false,
            });
          } catch {
            // Skip entries with non-UTF8 values
          }
        }
      } catch (e) {
        console.warn("Failed to parse data block, skipping:", e);
      }
    }
  } catch (e) {
    console.error("SSTable parse error:", e);
  }

  const results: Array<{ key: string; value: string | null; sequence: number; deleted: boolean }> =
    [];
  for (const [key, entry] of latestByKey) {
    results.push({ key, value: entry.value, sequence: entry.sequence, deleted: entry.deleted });
  }

  return results;
}

// Write-ahead log format (log_format.h): the file is split into 32 KiB
// blocks of records, each with a 7-byte header [crc32: 4][length: 2][type: 1].
// Records of type FIRST/MIDDLE/LAST are fragments of one logical record.
const LOG_BLOCK_SIZE = 32768;
const LOG_HEADER_SIZE = 7;
const LOG_FULL = 1;
const LOG_FIRST = 2;
const LOG_MIDDLE = 3;
const LOG_LAST = 4;

function readLogRecords(data: ArrayBuffer): Uint8Array[] {
  const bytes = new Uint8Array(data);
  const view = new DataView(data);
  const records: Uint8Array[] = [];
  let fragments: Uint8Array[] | null = null;
  let offset = 0;

  while (offset + LOG_HEADER_SIZE <= bytes.byteLength) {
    const blockRemaining = LOG_BLOCK_SIZE - (offset % LOG_BLOCK_SIZE);
    if (blockRemaining < LOG_HEADER_SIZE) {
      // Block trailer padding
      offset += blockRemaining;
      continue;
    }

    const length = view.getUint16(offset + 4, true);
    const type = view.getUint8(offset + 6);
    const start = offset + LOG_HEADER_SIZE;
    const end = start + length;
    if (end > bytes.byteLength || length > blockRemaining - LOG_HEADER_SIZE) break;
    offset = end;

    const fragment = bytes.subarray(start, end);
    if (type === LOG_FULL) {
      fragments = null;
      records.push(fragment);
    } else if (type === LOG_FIRST) {
      fragments = [fragment];
    } else if (type === LOG_MIDDLE) {
      fragments?.push(fragment);
    } else if (type === LOG_LAST) {
      if (fragments) {
        fragments.push(fragment);
        const total = fragments.reduce((sum, part) => sum + part.byteLength, 0);
        const record = new Uint8Array(total);
        let cursor = 0;
        for (const part of fragments) {
          record.set(part, cursor);
          cursor += part.byteLength;
        }
        records.push(record);
      }
      fragments = null;
    } else if (type === 0 && length === 0) {
      // Zero-filled preallocated space; skip to the next block.
      offset += blockRemaining - LOG_HEADER_SIZE;
    } else {
      break;
    }
  }

  return records;
}

/**
 * Parse entries from a LevelDB write-ahead log (.log) file.
 *
 * Each logical record is a WriteBatch (write_batch.cc):
 *   sequence: fixed64, count: fixed32,
 *   then `count` ops of [tag: 1 = put, 0 = delete][key: varint-prefixed][value: varint-prefixed, put only]
 * Op i in a batch has sequence number `sequence + i`.
 */
function parseLogEntries(
  data: ArrayBuffer,
  keyPrefix?: string,
): Array<{ key: string; value: string | null; sequence: number; deleted: boolean }> {
  const latestByKey = new Map<
    string,
    { sequence: number; value: string | null; deleted: boolean }
  >();

  for (const record of readLogRecords(data)) {
    if (record.byteLength < 12) continue;
    const view = new DataView(record.buffer, record.byteOffset, record.byteLength);
    const baseSequence = Number(view.getBigUint64(0, true));
    const count = view.getUint32(8, true);
    let offset = 12;

    try {
      for (let i = 0; i < count && offset < record.byteLength; i++) {
        const tag = view.getUint8(offset++);
        const [keyLength, n1] = readVarint(view, offset);
        offset += n1;
        const userKey = decodeString(record.subarray(offset, offset + keyLength));
        offset += keyLength;
        let value: string | null = null;
        if (tag === 1) {
          const [valueLength, n2] = readVarint(view, offset);
          offset += n2;
          value = decodeString(record.subarray(offset, offset + valueLength));
          offset += valueLength;
        } else if (tag !== 0) {
          break;
        }

        if (keyPrefix && !userKey.startsWith(keyPrefix)) continue;
        const sequence = baseSequence + i;
        const current = latestByKey.get(userKey);
        if (current && current.sequence >= sequence) continue;
        latestByKey.set(userKey, { sequence, value, deleted: tag === 0 });
      }
    } catch (e) {
      console.warn("Failed to parse log record, skipping:", e);
    }
  }

  return Array.from(latestByKey, ([key, entry]) => ({ key, ...entry }));
}

function hasSSTableMagic(data: ArrayBuffer): boolean {
  if (data.byteLength < FOOTER_SIZE) return false;
  const view = new DataView(data, data.byteLength - 8, 8);
  return view.getUint32(0, true) === MAGIC_LO && view.getUint32(4, true) === MAGIC_HI;
}

/** Parse entries from either an SSTable (.ldb) or a write-ahead log (.log) buffer. */
function parseLevelDbFileEntries(
  data: ArrayBuffer,
  keyPrefix?: string,
): Array<{ key: string; value: string | null; sequence: number; deleted: boolean }> {
  return hasSSTableMagic(data)
    ? parseSSTTableEntries(data, keyPrefix)
    : parseLogEntries(data, keyPrefix);
}

function collectLatestEntriesByPrefix(
  ldbBuffers: ArrayBuffer[],
  keyPrefix: string,
): Map<
  string,
  {
    sequence: number;
    value: string | null;
    deleted: boolean;
  }
> {
  const docsByKey = new Map<
    string,
    {
      sequence: number;
      value: string | null;
      deleted: boolean;
    }
  >();

  for (const buffer of ldbBuffers) {
    const entries = parseLevelDbFileEntries(buffer, keyPrefix);

    for (const entry of entries) {
      const current = docsByKey.get(entry.key);
      if (!current || entry.sequence > current.sequence) {
        docsByKey.set(entry.key, {
          sequence: entry.sequence,
          value: entry.value,
          deleted: entry.deleted,
        });
      }
    }
  }

  return docsByKey;
}

/**
 * Extract Foundry VTT scene documents from LevelDB SSTable files.
 *
 * Foundry stores scenes with keys like `!scenes!<documentId>`.
 * Values are JSON scene objects.
 *
 * @param ldbBuffers Array of ArrayBuffer contents from .ldb files in the pack directory.
 * @returns Array of parsed scene objects, deduplicated by _id (latest wins).
 */
export function extractScenesFromLevelDB(
  ldbBuffers: ArrayBuffer[],
  deletedSceneIds?: Set<string>,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): any[] {
  const sceneDocsByKey = collectLatestEntriesByPrefix(ldbBuffers, "!scenes!");
  const sceneScopedEntriesByBuffer = ldbBuffers.map((buffer) =>
    parseLevelDbFileEntries(buffer, "!scenes"),
  );

  type EmbeddedSceneCollectionKind = "tiles" | "walls" | "lights" | "drawings" | "levels";

  const parseEmbeddedSceneCollectionKey = (
    key: string,
    collection: EmbeddedSceneCollectionKind,
  ): { sceneId: string; docId: string } | null => {
    const escapedCollection = collection.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const patterns = [
      new RegExp(`^!scenes\\.${escapedCollection}!(?<sceneId>[^.]+)\\.(?<docId>.+)$`),
      new RegExp(`^!scenes\\.${escapedCollection}\\.(?<sceneId>[^.]+)\\.(?<docId>.+)$`),
      new RegExp(`^!scenes!(?<sceneId>[^.]+)\\.${escapedCollection}\\.(?<docId>.+)$`),
      new RegExp(`^!scenes!(?<sceneId>[^!]+)!${escapedCollection}!(?<docId>.+)$`),
    ];
    for (const pattern of patterns) {
      const match = key.match(pattern);
      const sceneId = match?.groups?.sceneId?.trim();
      const docId = match?.groups?.docId?.trim();
      if (sceneId && docId) {
        return { sceneId, docId };
      }
    }
    return null;
  };

  const extractEmbeddedSceneCollection = (
    collection: EmbeddedSceneCollectionKind,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): Map<string, any[]> => {
    const docsByKey = new Map<
      string,
      {
        sequence: number;
        value: string | null;
        deleted: boolean;
      }
    >();

    for (const entries of sceneScopedEntriesByBuffer) {
      for (const entry of entries) {
        const current = docsByKey.get(entry.key);
        if (!current || entry.sequence > current.sequence) {
          docsByKey.set(entry.key, {
            sequence: entry.sequence,
            value: entry.value,
            deleted: entry.deleted,
          });
        }
      }
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const grouped = new Map<string, Map<string, any>>();
    for (const [key, entry] of docsByKey) {
      if (entry.deleted || entry.value === null) continue;
      const keyParts = parseEmbeddedSceneCollectionKey(key, collection);
      if (!keyParts) continue;
      const { sceneId, docId } = keyParts;

      try {
        const parsed = JSON.parse(entry.value);
        const sceneDocs = grouped.get(sceneId) ?? new Map<string, unknown>();
        sceneDocs.set(docId, parsed);
        grouped.set(sceneId, sceneDocs);
      } catch {
        // Skip entries that aren't valid JSON
      }
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = new Map<string, any[]>();
    for (const [sceneId, sceneDocs] of grouped) {
      result.set(sceneId, Array.from(sceneDocs.values()));
    }
    return result;
  };

  const doesDocumentBelongToScene = (doc: unknown, sceneId: string): boolean => {
    if (!doc || typeof doc !== "object") return false;
    const candidate = doc as {
      scene?: unknown;
      sceneId?: unknown;
      _scene?: unknown;
      parent?: unknown;
      _parent?: unknown;
      parentId?: unknown;
      flags?: { core?: { sourceId?: unknown } };
    };

    const parentCandidates = [
      candidate.scene,
      candidate.sceneId,
      candidate._scene,
      candidate.parent,
      candidate._parent,
      candidate.parentId,
    ];

    for (const parentCandidate of parentCandidates) {
      if (typeof parentCandidate === "string" && parentCandidate.trim() === sceneId) {
        return true;
      }
      if (
        parentCandidate &&
        typeof parentCandidate === "object" &&
        typeof (parentCandidate as { _id?: unknown })._id === "string" &&
        ((parentCandidate as { _id?: string })._id ?? "").trim() === sceneId
      ) {
        return true;
      }
    }

    const sourceId = candidate.flags?.core?.sourceId;
    if (typeof sourceId === "string" && sourceId.includes(`Scene.${sceneId}`)) {
      return true;
    }

    return false;
  };

  const isLikelyEmbeddedDocKind = (doc: unknown, kind: EmbeddedSceneCollectionKind): boolean => {
    if (!doc || typeof doc !== "object") return false;
    const candidate = doc as {
      c?: unknown;
      door?: unknown;
      ds?: unknown;
      x?: unknown;
      y?: unknown;
      config?: unknown;
      bright?: unknown;
      dim?: unknown;
      angle?: unknown;
      img?: unknown;
      texture?: { src?: unknown };
      shape?: unknown;
      text?: unknown;
      points?: unknown;
      strokeWidth?: unknown;
      fillColor?: unknown;
      strokeColor?: unknown;
    };

    if (kind === "walls") {
      if (Array.isArray(candidate.c) && candidate.c.length >= 4) return true;
      if (typeof candidate.door === "number" || typeof candidate.ds === "number") return true;
      return false;
    }
    if (kind === "lights") {
      if (typeof candidate.x !== "number" || typeof candidate.y !== "number") return false;
      return (
        typeof candidate.config === "object" ||
        typeof candidate.bright === "number" ||
        typeof candidate.dim === "number" ||
        typeof candidate.angle === "number"
      );
    }
    if (kind === "levels") {
      const level = candidate as { background?: unknown; elevation?: unknown };
      return typeof level.background === "object" || typeof level.elevation === "object";
    }
    if (kind === "tiles") {
      return (
        (typeof candidate.img === "string" && candidate.img.trim().length > 0) ||
        (typeof candidate.texture?.src === "string" && candidate.texture.src.trim().length > 0)
      );
    }
    // drawings
    return (
      typeof candidate.shape === "object" ||
      typeof candidate.text === "string" ||
      Array.isArray(candidate.points) ||
      typeof candidate.strokeWidth === "number" ||
      typeof candidate.fillColor !== "undefined" ||
      typeof candidate.strokeColor !== "undefined"
    );
  };

  let allDocsById: Map<string, unknown[]> | null = null;
  const ensureAllDocsById = (): Map<string, unknown[]> => {
    if (allDocsById) {
      return allDocsById;
    }

    const indexedDocsById = new Map<string, unknown[]>();
    const allDocsByKey = collectLatestEntriesByPrefix(ldbBuffers, "!");
    for (const entry of allDocsByKey.values()) {
      if (entry.deleted || entry.value === null) continue;
      try {
        const parsed = JSON.parse(entry.value) as { _id?: unknown };
        if (!parsed || typeof parsed !== "object") continue;
        const docId = typeof parsed._id === "string" ? parsed._id.trim() : "";
        if (!docId) continue;
        const docs = indexedDocsById.get(docId) ?? [];
        docs.push(parsed);
        indexedDocsById.set(docId, docs);
      } catch {
        // Ignore non-JSON documents.
      }
    }

    allDocsById = indexedDocsById;
    return indexedDocsById;
  };

  const hydrateReferenceCollection = (
    rawCollection: unknown,
    embedded: unknown[] | undefined,
    sceneId: string,
    kind: EmbeddedSceneCollectionKind,
  ): unknown[] | undefined => {
    if (!Array.isArray(rawCollection) && (!embedded || embedded.length === 0)) {
      return undefined;
    }

    const refs = Array.isArray(rawCollection) ? rawCollection : [];
    const docs = Array.isArray(embedded) ? embedded : [];
    if (refs.length === 0) {
      return docs;
    }

    const docsById = new Map<string, unknown>();
    for (const doc of docs) {
      if (!doc || typeof doc !== "object") continue;
      const id = (doc as { _id?: unknown })._id;
      if (typeof id === "string" && id.trim().length > 0) {
        docsById.set(id, doc);
      }
    }

    const hydrated: unknown[] = [];
    const seenDocIds = new Set<string>();

    for (const ref of refs) {
      if (typeof ref === "string") {
        const embeddedDoc = docsById.get(ref);
        if (embeddedDoc) {
          hydrated.push(embeddedDoc);
          seenDocIds.add(ref);
        } else {
          const globalDocsById = ensureAllDocsById();
          const globalCandidates = globalDocsById.get(ref) ?? [];
          const fallback = globalCandidates.find(
            (doc) => isLikelyEmbeddedDocKind(doc, kind) && doesDocumentBelongToScene(doc, sceneId),
          );
          if (fallback) {
            hydrated.push(fallback);
            seenDocIds.add(ref);
          } else {
            hydrated.push(ref);
          }
        }
        continue;
      }
      hydrated.push(ref);
      if (ref && typeof ref === "object") {
        const refId = (ref as { _id?: unknown })._id;
        if (typeof refId === "string" && refId.trim().length > 0) {
          seenDocIds.add(refId);
        }
      }
    }

    for (const [docId, embeddedDoc] of docsById) {
      if (!seenDocIds.has(docId)) {
        hydrated.push(embeddedDoc);
      }
    }

    return hydrated;
  };

  const sceneTilesBySceneId = extractEmbeddedSceneCollection("tiles");
  const sceneWallsBySceneId = extractEmbeddedSceneCollection("walls");
  const sceneLightsBySceneId = extractEmbeddedSceneCollection("lights");
  const sceneDrawingsBySceneId = extractEmbeddedSceneCollection("drawings");
  // Foundry v14 keeps scene backgrounds in embedded levels.
  const sceneLevelsBySceneId = extractEmbeddedSceneCollection("levels");

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sceneMap = new Map<string, any>();

  for (const [key, entry] of sceneDocsByKey) {
    if (entry.deleted || entry.value === null) {
      if (entry.deleted) deletedSceneIds?.add(key.slice("!scenes!".length));
      continue;
    }

    try {
      const scene = JSON.parse(entry.value);
      // Use _id or the key suffix as the unique identifier
      const id = scene._id || key.replace("!scenes!", "");
      if (typeof id === "string" && id.trim().length > 0) {
        scene.tiles =
          hydrateReferenceCollection(scene.tiles, sceneTilesBySceneId.get(id), id, "tiles") ??
          scene.tiles;
        scene.walls =
          hydrateReferenceCollection(scene.walls, sceneWallsBySceneId.get(id), id, "walls") ??
          scene.walls;
        scene.lights =
          hydrateReferenceCollection(scene.lights, sceneLightsBySceneId.get(id), id, "lights") ??
          scene.lights;
        scene.drawings =
          hydrateReferenceCollection(
            scene.drawings,
            sceneDrawingsBySceneId.get(id),
            id,
            "drawings",
          ) ?? scene.drawings;
        scene.levels =
          hydrateReferenceCollection(scene.levels, sceneLevelsBySceneId.get(id), id, "levels") ??
          scene.levels;
      }
      sceneMap.set(id, scene);
    } catch {
      // Skip entries that aren't valid JSON
    }
  }

  return Array.from(sceneMap.values());
}

/**
 * Extract Foundry folder documents from LevelDB SSTable files.
 *
 * Foundry stores folders with keys like `!folders!<documentId>`.
 * Values are JSON folder objects.
 *
 * @param ldbBuffers Array of ArrayBuffer contents from .ldb files in the pack directory.
 * @returns Array of parsed folder objects, deduplicated by _id (latest wins).
 */
export function extractFoldersFromLevelDB(
  ldbBuffers: ArrayBuffer[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): any[] {
  const folderDocsByKey = collectLatestEntriesByPrefix(ldbBuffers, "!folders!");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const folderMap = new Map<string, any>();

  for (const [key, entry] of folderDocsByKey) {
    if (entry.deleted || entry.value === null) {
      continue;
    }

    try {
      const parsed = JSON.parse(entry.value);
      if (!parsed || typeof parsed !== "object") continue;
      const folderDoc = parsed as { _id?: unknown };
      const fallbackId = key.replace("!folders!", "").trim();
      const docId =
        typeof folderDoc._id === "string" && folderDoc._id.trim().length > 0
          ? folderDoc._id.trim()
          : fallbackId;
      if (!docId) continue;

      folderMap.set(docId, {
        ...parsed,
        _id: docId,
      });
    } catch {
      // Skip entries that aren't valid JSON
    }
  }

  return Array.from(folderMap.values());
}

/**
 * Extract scene documents embedded inside Adventure compendium documents.
 *
 * Foundry Adventure packs store documents under keys like `!adventures!<documentId>`.
 * Each adventure document may include a `scenes` array containing full scene data.
 *
 * @param ldbBuffers Array of ArrayBuffer contents from .ldb files in the pack directory.
 * @returns Array of parsed scene objects, deduplicated by _id (latest wins).
 */
export function extractScenesFromAdventureLevelDB(
  ldbBuffers: ArrayBuffer[],
  deletedAdventureIds?: Set<string>,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): any[] {
  const adventureDocsByKey = collectLatestEntriesByPrefix(ldbBuffers, "!adventures!");

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sceneMap = new Map<string, any>();

  for (const [key, entry] of adventureDocsByKey) {
    if (entry.deleted || entry.value === null) {
      if (entry.deleted) deletedAdventureIds?.add(key.slice("!adventures!".length));
      continue;
    }

    try {
      const adventure = JSON.parse(entry.value) as { scenes?: unknown[] };
      if (!Array.isArray(adventure.scenes)) continue;

      for (const sceneCandidate of adventure.scenes) {
        if (!sceneCandidate || typeof sceneCandidate !== "object") continue;
        const scene = sceneCandidate as { _id?: string; _key?: string };
        const id = scene._id || scene._key;
        if (!id) continue;
        sceneMap.set(id, scene);
      }
    } catch {
      // Skip entries that aren't valid JSON
    }
  }

  return Array.from(sceneMap.values());
}

/**
 * Extract the folders embedded inside Adventure documents, which group the
 * adventure's scenes the way they were organised when it was built.
 */
export function extractFoldersFromAdventureLevelDB(ldbBuffers: ArrayBuffer[]): unknown[] {
  const folders: unknown[] = [];
  for (const entry of collectLatestEntriesByPrefix(ldbBuffers, "!adventures!").values()) {
    if (entry.deleted || entry.value === null) continue;
    try {
      const adventure = JSON.parse(entry.value) as { folders?: unknown[] };
      if (Array.isArray(adventure.folders)) folders.push(...adventure.folders);
    } catch {
      // Skip entries that aren't valid JSON
    }
  }
  return folders;
}
