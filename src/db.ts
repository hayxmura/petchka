// IndexedDBへの薄い接続。ロジックは持たない（キューの組み立てとflushはsrc/queue.tsにある）。
// IndexedDBはテスト環境（jsdom）で動かないので、ここはテストしない。

import type { Outbox, QueueItem } from './queue';

const DB_NAME = 'petchka';
const DB_VERSION = 1;
const STORE = 'outbox';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDBを開けませんでした'));
  });
}

export function indexedDbOutbox(): Outbox {
  async function withStore<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await openDb();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('IndexedDBの操作に失敗しました'));
      tx.oncomplete = () => db.close();
    });
  }

  return {
    async all(): Promise<QueueItem[]> {
      return withStore('readonly', (store) => store.getAll());
    },
    async put(item: QueueItem): Promise<void> {
      await withStore('readwrite', (store) => store.put(item));
    },
    async remove(key: string): Promise<void> {
      await withStore('readwrite', (store) => store.delete(key));
    },
  };
}
