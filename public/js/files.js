// File storage: IndexedDB in demo mode, Firebase Storage in production.
// File metadata lives in the `files` collection; files are never hard-deleted (soft delete only).
import { CONFIG } from './config.js';

const IDB = 'cdesk-files';
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(IDB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('blobs');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function idbPut(key, blob) {
  const d = await idb();
  return new Promise((res, rej) => { const tx = d.transaction('blobs', 'readwrite'); tx.objectStore('blobs').put(blob, key); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
}
async function idbGet(key) {
  const d = await idb();
  return new Promise((res, rej) => { const tx = d.transaction('blobs'); const q = tx.objectStore('blobs').get(key); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
}

/** Store a File; returns storage metadata to merge into the files doc. */
export async function storeFile(fileId, taskId, file) {
  if (file.size > CONFIG.maxUploadMB * 1024 * 1024) throw new Error(`File is larger than ${CONFIG.maxUploadMB} MB`);
  if (CONFIG.mode === 'firebase') {
    const { uploadToStorage } = await import('./firebase.js');
    const safe = file.name.replace(/[^\w.\-]+/g, '_');
    const url = await uploadToStorage(`tasks/${taskId}/${fileId}-${safe}`, file);
    return { storage: 'firebase', url };
  }
  await idbPut(fileId, file);
  return { storage: 'idb' };
}

export async function openFile(meta) {
  if (meta.storage === 'link' || meta.storage === 'firebase') { window.open(meta.url, '_blank', 'noopener'); return; }
  if (meta.storage === 'demo') { alert('This is a placeholder file created with the demo data. Upload a real file to try it.'); return; }
  const blob = await idbGet(meta.id);
  if (!blob) { alert('File not found in this browser.'); return; }
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function fileHref(meta) {
  return meta.storage === 'link' || meta.storage === 'firebase' ? meta.url : '';
}
