/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

const APP_IDB_NAME = "kp_app_storage_db";
const APP_IDB_VERSION = 1;
const APP_IDB_STORE = "kv";

const memoryStore = new Map<string, string>();
let dbPromise: Promise<IDBDatabase> | null = null;
let hydratePromise: Promise<void> | null = null;
let writeQueue: Promise<void> = Promise.resolve();

function openAppStorageDb(): Promise<IDBDatabase> {
  if (typeof window === "undefined" || !("indexedDB" in window)) {
    return Promise.reject(new Error("IndexedDB non disponible."));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const req = window.indexedDB.open(APP_IDB_NAME, APP_IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(APP_IDB_STORE)) {
        db.createObjectStore(APP_IDB_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        dbPromise = null;
      };
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error("Impossible d'ouvrir kp_app_storage_db."));
    };
  });

  return dbPromise;
}

function enqueueDbOp(op: (store: IDBObjectStore) => void): Promise<void> {
  writeQueue = writeQueue
    .catch(() => {})
    .then(async () => {
      try {
        const db = await openAppStorageDb();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(APP_IDB_STORE, "readwrite");
          const store = tx.objectStore(APP_IDB_STORE);
          op(store);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
        });
      } catch {
        // Keep in-memory state if IndexedDB is unavailable in restricted contexts
      }
    });
  return writeQueue;
}

/**
 * Loads all persisted key/value entries from IndexedDB into memory and performs
 * a one-time migration of any remaining legacy localStorage keys into IndexedDB,
 * removing them from localStorage so nothing stays stored there.
 */
export function hydrateIdbStorage(): Promise<void> {
  if (hydratePromise) return hydratePromise;
  if (typeof window === "undefined") {
    hydratePromise = Promise.resolve();
    return hydratePromise;
  }

  hydratePromise = (async () => {
    // 1. Bulk-load existing IndexedDB entries into the synchronous memory cache
    try {
      const db = await openAppStorageDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(APP_IDB_STORE, "readonly");
        const store = tx.objectStore(APP_IDB_STORE);
        const keysReq = store.getAllKeys();
        const valsReq = store.getAll();
        tx.oncomplete = () => {
          const keys = keysReq.result || [];
          const vals = valsReq.result || [];
          const len = Math.min(keys.length, vals.length);
          for (let i = 0; i < len; i += 1) {
            const k = keys[i];
            const v = vals[i];
            if (typeof k === "string" && typeof v === "string") {
              memoryStore.set(k, v);
            }
          }
          resolve();
        };
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } catch {
      // Restricted browser context where IndexedDB cannot open
    }

    // 2. One-time migration from legacy window.localStorage -> IndexedDB, then clear localStorage
    try {
      const legacyEntries: Array<[string, string]> = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const key = window.localStorage.key(i);
        if (!key) continue;
        const val = window.localStorage.getItem(key);
        if (val !== null) {
          legacyEntries.push([key, val]);
        }
      }

      if (legacyEntries.length > 0) {
        const toPersist: Array<[string, string]> = [];
        for (const [key, val] of legacyEntries) {
          if (!memoryStore.has(key)) {
            memoryStore.set(key, val);
            toPersist.push([key, val]);
          }
        }

        if (toPersist.length > 0) {
          await enqueueDbOp((store) => {
            for (const [key, val] of toPersist) {
              store.put(val, key);
            }
          });
        }

        for (const [key] of legacyEntries) {
          window.localStorage.removeItem(key);
        }
      }
    } catch {
      // Ignore restricted localStorage access errors
    }
  })();

  return hydratePromise;
}

export function idbGetItem(key: string): string | null {
  return memoryStore.has(key) ? (memoryStore.get(key) ?? null) : null;
}

export function idbSetItem(key: string, value: string): void {
  const str = String(value);
  memoryStore.set(key, str);
  void enqueueDbOp((store) => {
    store.put(str, key);
  });
}

export function idbRemoveItem(key: string): void {
  memoryStore.delete(key);
  void enqueueDbOp((store) => {
    store.delete(key);
  });
}
