/* Pocket Ledger storage: IndexedDB on this device only. Falls back to memory (with a
   warning shown by the app) if the browser blocks IndexedDB, e.g. some private modes. */
(function (root) {
  'use strict';
  const NAME = 'pocket-ledger', VERSION = 1;

  function promisify(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function memoryStore() {
    const expenses = new Map();
    let settings = null;
    return {
      persistent: false,
      allExpenses: async () => [...expenses.values()],
      putExpense: async (e) => { expenses.set(e.id, e); },
      deleteExpense: async (id) => { expenses.delete(id); },
      clearExpenses: async () => { expenses.clear(); },
      getSettings: async () => settings,
      putSettings: async (s) => { settings = s; },
    };
  }

  async function open() {
    if (!root.indexedDB) return memoryStore();
    let db;
    try {
      const req = root.indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('expenses')) d.createObjectStore('expenses', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('settings')) d.createObjectStore('settings', { keyPath: 'key' });
      };
      db = await promisify(req);
    } catch (err) {
      return memoryStore();
    }
    const tx = (store, mode, fn) => {
      const t = db.transaction(store, mode);
      const result = fn(t.objectStore(store));
      return new Promise((resolve, reject) => {
        t.oncomplete = () => resolve(result && 'result' in result ? result.result : undefined);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error || new Error('Transaction aborted'));
      });
    };
    return {
      persistent: true,
      allExpenses: () => tx('expenses', 'readonly', (s) => s.getAll()),
      putExpense: (e) => tx('expenses', 'readwrite', (s) => { s.put(e); }),
      deleteExpense: (id) => tx('expenses', 'readwrite', (s) => { s.delete(id); }),
      clearExpenses: () => tx('expenses', 'readwrite', (s) => { s.clear(); }),
      getSettings: () => tx('settings', 'readonly', (s) => s.get('settings')),
      putSettings: (v) => tx('settings', 'readwrite', (s) => { s.put({ ...v, key: 'settings' }); }),
    };
  }

  root.DB = { open };
})(typeof globalThis !== 'undefined' ? globalThis : this);
