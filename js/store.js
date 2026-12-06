const DB_NAME = "daybook"
const STORE = "kv"
let opening = null

function openDb() {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE)
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    }).catch((error) => {
      opening = null
      throw error
    })
  }
  return opening
}

function request(mode, run) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode)
        const req = run(tx.objectStore(STORE))
        req.onsuccess = () => resolve(req.result ?? null)
        req.onerror = () => reject(req.error)
      }),
  )
}

export function loadLedger() {
  return request("readonly", (store) => store.get("ledger")).catch(() => null)
}

export function saveLedger(ledger) {
  return request("readwrite", (store) => store.put(ledger, "ledger"))
}

export function clearLedger() {
  return request("readwrite", (store) => store.delete("ledger"))
}
