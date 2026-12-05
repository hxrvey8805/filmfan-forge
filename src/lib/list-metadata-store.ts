import type { MetadataField, TitleFacts } from "./home-lists";

// Public catalogue facts only. Rules, list membership and account details are
// never stored here. IndexedDB avoids serialising the whole library on the UI thread.
export type StoredListFacts = { key: string; field: MetadataField; facts: TitleFacts; until: number };
let database: Promise<IDBDatabase | null> | undefined;
function openDatabase() {
  return database ??= new Promise<IDBDatabase | null>(resolve => {
    if (typeof indexedDB === "undefined") { resolve(null); return; }
    let finished = false;
    const finish = (db: IDBDatabase | null) => {
      if (finished) { db?.close(); return; }
      finished = true; clearTimeout(timer); resolve(db);
    };
    const timer = setTimeout(() => finish(null), 1500);
    try {
      const request = indexedDB.open("cinegeek-title-facts", 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore("facts", { keyPath: "key" });
        store.createIndex("until", "until");
      };
      request.onsuccess = () => {
        request.result.onversionchange = () => { request.result.close(); database = undefined; };
        finish(request.result);
      };
      request.onerror = request.onblocked = () => finish(null);
    } catch { finish(null); }
  });
}

export async function readStoredListFacts(keys: string[]): Promise<StoredListFacts[]> {
  const db = await openDatabase();
  if (!db || !keys.length) return [];
  return new Promise(resolve => {
    const found: StoredListFacts[] = [];
    const timer = setTimeout(() => resolve([]), 1500);
    const finish = (rows: StoredListFacts[]) => { clearTimeout(timer); resolve(rows); };
    try {
      const transaction = db.transaction("facts", "readonly"), store = transaction.objectStore("facts");
      for (const key of keys) {
        const request = store.get(key);
        request.onsuccess = () => {
          const row = request.result as StoredListFacts | undefined;
          if (row?.key === key && row.until > Date.now() && row.facts
            && Array.isArray(row.facts.directors) && Array.isArray(row.facts.genres) && Array.isArray(row.facts.minutes)) found.push(row);
        };
      }
      transaction.oncomplete = () => finish(found);
      transaction.onerror = transaction.onabort = () => finish([]);
    } catch { finish([]); }
  });
}

let lastPruned = 0;
export async function writeStoredListFacts(rows: StoredListFacts[]): Promise<void> {
  const db = await openDatabase();
  if (!db || !rows.length) return;
  return new Promise(resolve => {
    const timer = setTimeout(resolve, 1500);
    const finish = () => { clearTimeout(timer); resolve(); };
    try {
      const transaction = db.transaction("facts", "readwrite"), store = transaction.objectStore("facts");
      for (const row of rows) store.put(row);
      if (Date.now() - lastPruned > 3_600_000) {
        lastPruned = Date.now();
        const request = store.index("until").openCursor(IDBKeyRange.upperBound(Date.now()));
        request.onsuccess = () => { const cursor = request.result; if (cursor) { cursor.delete(); cursor.continue(); } };
      }
      transaction.oncomplete = transaction.onerror = transaction.onabort = finish;
    } catch { finish(); }
  });
}
