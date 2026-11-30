/* ---------------------------------------------------------------
   PIXEL PRESS — store.js
   本地存储：工程（可继续拍）与作品相册
--------------------------------------------------------------- */

const DB_NAME = 'pixel-press';
const VERSION = 1;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('works')) db.createObjectStore('works', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(db, store, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const req = fn(s);
    if (req) {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } else {
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    }
  });
}

export class Store {
  constructor() { this.dbp = null; }

  _db() {
    if (!this.dbp) this.dbp = openDB();
    return this.dbp;
  }

  async saveProject(project) {
    const db = await this._db();
    return tx(db, 'projects', 'readwrite', (s) => s.put(project));
  }

  async listProjects() {
    const db = await this._db();
    return tx(db, 'projects', 'readonly', (s) => s.getAll());
  }

  async getProject(id) {
    const db = await this._db();
    return tx(db, 'projects', 'readonly', (s) => s.get(id));
  }

  async deleteProject(id) {
    const db = await this._db();
    return tx(db, 'projects', 'readwrite', (s) => s.delete(id));
  }

  async saveWork(work) {
    const db = await this._db();
    return tx(db, 'works', 'readwrite', (s) => s.put(work));
  }

  async listWorks() {
    const db = await this._db();
    return tx(db, 'works', 'readonly', (s) => s.getAll());
  }

  async deleteWork(id) {
    const db = await this._db();
    return tx(db, 'works', 'readwrite', (s) => s.delete(id));
  }
}
