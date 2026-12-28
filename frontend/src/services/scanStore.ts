import Dexie, { type Table } from "dexie";
import type { BookKind } from "../types";

/**
 * The pictures of a batch scan, kept on this device in IndexedDB: the photos picked, and the picture of each spine.
 * localStorage holds about 5 MB, too little for them (the books themselves stay there, see batchDraft.ts).
 * Nothing here ever throws or rejects: without IndexedDB (private window, full disk) the answer is "not kept".
 */

/** Where an entry of the batch comes from: shown as "Lot 2 · Photo 5". */
export interface PhotoRef {
  id: string;
  /** Photos picked while nothing was busy start a new lot, from 1. */
  lot: number;
  /** Number of the photo in its lot, from 1. */
  n: number;
}

/** "pending": not read to its end yet (waiting, being read, or cut short by a reload). */
export type PhotoStatus = "pending" | "done" | "stopped" | "failed";

/** What is known of a photo, without its file: a list of them is light. */
export interface ScanPhoto extends PhotoRef {
  name: string;
  /** The kind picked when the photo was taken. */
  kind: BookKind;
  status: PhotoStatus;
  /** When it was picked, in ms since the epoch. */
  addedAt: number;
  /** Small JPEG data URL, once the photo was read. */
  thumb?: string;
}

/** Older photos and spine pictures are deleted when the page opens: the same age as the draft. */
export const STORE_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;

/** Whether this browser has IndexedDB. Checked at each call: when false, nothing is kept. */
export const storeAvailable = (): boolean => typeof indexedDB !== "undefined";

/** A photo as stored: owner is "" for no account, because null is not a valid IndexedDB key. */
interface StoredPhoto extends ScanPhoto {
  owner: string;
}

/** The bytes of a photo, in their own table so that listing the photos never loads them. */
interface StoredFile {
  id: string;
  name: string;
  type: string;
  /** An ArrayBuffer, not a Blob: Blobs in IndexedDB had bugs on older WebKit. */
  bytes: ArrayBuffer;
}

interface StoredSpine {
  id: string;
  owner: string;
  image: string;
  savedAt: number;
}

class ScanDb extends Dexie {
  declare photos: Table<StoredPhoto, string>;
  declare files: Table<StoredFile, string>;
  declare spines: Table<StoredSpine, string>;

  constructor() {
    super("library.scan");
    this.version(1).stores({
      photos: "id, owner, addedAt",
      files: "id",
      spines: "id, owner, savedAt",
    });
  }
}

const ownerKey = (owner: string | null): string => owner ?? "";

/** One connection, opened on first use and shared. */
let opening: Promise<ScanDb | null> | null = null;

function openDb(): Promise<ScanDb | null> {
  if (!storeAvailable()) return Promise.resolve(null);
  if (!opening) opening = connect();
  return opening;
}

async function connect(): Promise<ScanDb | null> {
  const db = new ScanDb();
  try {
    await db.open();
    return db;
  } catch {
    db.close();
    // Forget the failure so that the next call tries again.
    opening = null;
    return null;
  }
}

/**
 * Every write, and the cleanup of the reads, runs one after the other in this chain.
 * So a page that saves 35 photos holds only one file in memory at a time, and an update
 * asked after a save is never applied before that save is written. A failed task does not break the chain.
 */
let chain: Promise<unknown> = Promise.resolve();

function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = chain.then(task);
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** The bytes of a file. FileReader is the fallback: jsdom and some old browsers lack Blob.arrayBuffer. */
function readBytes(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") return blob.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

/** The photo as the page knows it: without the owner. */
function toScanPhoto(row: StoredPhoto): ScanPhoto {
  const photo: Partial<StoredPhoto> = { ...row };
  delete photo.owner;
  return photo as ScanPhoto;
}

async function removePhotos(db: ScanDb, ids: string[]): Promise<void> {
  // Photo and file go together, so that no file is left without its photo.
  await db.transaction("rw", db.photos, db.files, async () => {
    await db.photos.bulkDelete(ids);
    await db.files.bulkDelete(ids);
  });
}

/** Keeps a photo and its file. False when it could not be kept. */
export async function savePhoto(owner: string | null, photo: ScanPhoto, file: Blob): Promise<boolean> {
  return serial(async () => {
    try {
      const db = await openDb();
      if (!db) return false;
      // Read the bytes before the transaction: it closes if we wait for anything that is not IndexedDB.
      const bytes = await readBytes(file);
      await db.transaction("rw", db.photos, db.files, async () => {
        await db.photos.put({ ...photo, owner: ownerKey(owner) });
        await db.files.put({ id: photo.id, name: photo.name, type: file.type, bytes });
      });
      return true;
    } catch {
      return false;
    }
  });
}

/** Changes what is known of a photo. Does nothing when the photo is not kept. */
export async function updatePhoto(id: string, changes: Partial<Pick<ScanPhoto, "status" | "thumb">>): Promise<void> {
  return serial(async () => {
    try {
      const db = await openDb();
      if (!db) return;
      await db.photos.update(id, changes);
    } catch {
      // Not kept: there is nothing to update.
    }
  });
}

/** The photos of this account, by lot then number. Deletes the ones of another account, and the ones that are too old. */
export async function listPhotos(owner: string | null, now = Date.now()): Promise<ScanPhoto[]> {
  return serial(async () => {
    try {
      const db = await openDb();
      if (!db) return [];
      const key = ownerKey(owner);
      const cutoff = now - STORE_MAX_AGE_MS;
      const rows = await db.photos.toArray();
      const stale = rows.filter((row) => row.owner !== key || row.addedAt < cutoff).map((row) => row.id);
      await removePhotos(db, stale);
      return rows
        .filter((row) => row.owner === key && row.addedAt >= cutoff)
        .sort((a, b) => a.lot - b.lot || a.n - b.n)
        .map(toScanPhoto);
    } catch {
      return [];
    }
  });
}

/** The file of a photo, or null when it is not kept. */
export async function readPhotoFile(id: string): Promise<File | null> {
  // Not chained: opening a photo should not wait for the saves of a whole batch.
  try {
    const db = await openDb();
    if (!db) return null;
    const row = await db.files.get(id);
    if (!row) return null;
    return new File([row.bytes], row.name, { type: row.type });
  } catch {
    return null;
  }
}

export async function deletePhotos(ids: string[]): Promise<void> {
  return serial(async () => {
    try {
      const db = await openDb();
      if (!db) return;
      await removePhotos(db, ids);
    } catch {
      // Not kept: nothing to delete.
    }
  });
}

/** Which of these spine rows are in the store, as written. The error of a batch does not say which rows were. */
async function keptSpines(db: ScanDb, rows: StoredSpine[]): Promise<string[]> {
  try {
    const stored = await db.spines.bulkGet(rows.map((row) => row.id));
    return rows
      .filter((row, i) => stored[i]?.owner === row.owner && stored[i]?.image === row.image && stored[i]?.savedAt === row.savedAt)
      .map((row) => row.id);
  } catch {
    return [];
  }
}

/** Keeps the pictures of spines, by the id of their entry in the batch. Returns the ids really kept. */
export async function saveSpines(owner: string | null, spines: Array<{ id: string; image: string }>, now = Date.now()): Promise<string[]> {
  return serial(async () => {
    const key = ownerKey(owner);
    const rows = spines.map((spine) => ({ id: spine.id, owner: key, image: spine.image, savedAt: now }));
    let db: ScanDb | null = null;
    try {
      db = await openDb();
      if (!db) return [];
      await db.spines.bulkPut(rows);
      return rows.map((row) => row.id);
    } catch {
      // A failed batch can still have written some of its rows: report the ones really there.
      return db ? keptSpines(db, rows) : [];
    }
  });
}

/** The spine pictures of this account, by entry id. Deletes the ones of another account, and the ones that are too old. */
export async function readSpines(owner: string | null, now = Date.now()): Promise<Map<string, string>> {
  return serial(async () => {
    try {
      const db = await openDb();
      if (!db) return new Map();
      const key = ownerKey(owner);
      const cutoff = now - STORE_MAX_AGE_MS;
      const rows = await db.spines.toArray();
      const stale = rows.filter((row) => row.owner !== key || row.savedAt < cutoff).map((row) => row.id);
      await db.spines.bulkDelete(stale);
      return new Map(rows.filter((row) => row.owner === key && row.savedAt >= cutoff).map((row) => [row.id, row.image]));
    } catch {
      return new Map();
    }
  });
}

export async function deleteSpines(ids: string[]): Promise<void> {
  return serial(async () => {
    try {
      const db = await openDb();
      if (!db) return;
      await db.spines.bulkDelete(ids);
    } catch {
      // Not kept: nothing to delete.
    }
  });
}
