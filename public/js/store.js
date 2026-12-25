// Everything about a person lives in this browser: which words you know, and
// the short clips of their voice. None of it is kept on the server.
let opening;
function db() {
  opening ??= new Promise((ok, no) => {
    const r = indexedDB.open('maata', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('people', { keyPath: 'id' }); r.result.createObjectStore('clips'); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  return opening;
}
async function run(store, mode, fn) {
  const d = await db();
  return new Promise((ok, no) => {
    const t = d.transaction(store, mode);
    const r = fn(t.objectStore(store));
    t.oncomplete = () => ok(r?.result);
    t.onerror = () => no(t.error);
  });
}
export const people = () => run('people', 'readonly', (s) => s.getAll());
export const person = (id) => run('people', 'readonly', (s) => s.get(id));
export const save = (p) => run('people', 'readwrite', (s) => s.put(p));
export const clip = (id, word) => run('clips', 'readonly', (s) => s.get(`${id}/${word}`));
export const saveClip = (id, word, c) => run('clips', 'readwrite', (s) => s.put(c, `${id}/${word}`));
export async function forget(id) {
  await run('people', 'readwrite', (s) => s.delete(id));
  await run('clips', 'readwrite', (s) => s.delete(IDBKeyRange.bound(`${id}/`, `${id}/\uffff`)));
}
