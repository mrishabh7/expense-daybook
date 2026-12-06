const DB_NAME = "daybook"
const STORE = "kv"
const LOCAL = "daybook-ledger"
const LEDGER_KEY = "ledger"
const HANDLE_KEY = "file-handle"
let opening = null

function openDb() {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      let settled = false
      const finish = (fn, value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        fn(value)
      }
      const timer = setTimeout(() => finish(reject, new Error("timeout")), 800)
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE)
      }
      req.onsuccess = () => finish(resolve, req.result)
      req.onerror = () => finish(reject, req.error || new Error("open failed"))
      req.onblocked = () => finish(reject, new Error("blocked"))
    }).catch((error) => {
      opening = null
      throw error
    })
  }
  return opening
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

function request(mode, run) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        let settled = false
        const finish = (fn, value) => {
          if (settled) return
          settled = true
          fn(value)
        }
        let tx
        let req
        try {
          tx = db.transaction(STORE, mode)
          req = run(tx.objectStore(STORE))
          req.onerror = () => finish(reject, req.error || new Error("request failed"))
        } catch (error) {
          finish(reject, error)
          return
        }
        tx.oncomplete = () => finish(resolve, req.result ?? null)
        tx.onabort = () => finish(reject, tx.error || new Error("aborted"))
        tx.onerror = () => finish(reject, tx.error || new Error("transaction failed"))
      }),
  )
}

function readLocal() {
  try {
    const raw = localStorage.getItem(LOCAL)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === "object" ? parsed : null
  } catch {
    return null
  }
}

function writeLocal(ledger) {
  try {
    const json = JSON.stringify(ledger)
    if (json.length > 4_000_000) return false
    localStorage.setItem(LOCAL, json)
    return true
  } catch {
    return false
  }
}

function clearLocal() {
  try {
    localStorage.removeItem(LOCAL)
  } catch {
    /* private mode can refuse storage */
  }
}

function usable(saved) {
  return Boolean(
    saved &&
      Array.isArray(saved.rows) &&
      saved.rows.length &&
      saved.rows.every((row) => row && typeof row.paise === "number" && typeof row.date === "string" && row.sig),
  )
}

export async function loadLedger() {
  const local = readLocal()
  const fromDb = await withTimeout(request("readonly", (store) => store.get(LEDGER_KEY)).catch(() => null), 1500).catch(() => null)
  const picks = [fromDb, local].filter(usable).sort((a, b) => (b.importedAt || 0) - (a.importedAt || 0))
  return picks[0] || null
}

export async function saveLedger(ledger) {
  const localOk = writeLocal(ledger)
  try {
    await request("readwrite", (store) => store.put(ledger, LEDGER_KEY))
    return true
  } catch (error) {
    if (localOk) return true
    throw error
  }
}

export async function clearLedger() {
  clearLocal()
  await request("readwrite", (store) => {
    const kv = store
    kv.delete(LEDGER_KEY)
    return kv.delete(HANDLE_KEY)
  })
}

export function loadFileHandle() {
  return withTimeout(request("readonly", (store) => store.get(HANDLE_KEY)).catch(() => null), 1500).catch(() => null)
}

export function saveFileHandle(handle) {
  return request("readwrite", (store) => store.put(handle, HANDLE_KEY))
}

export function clearFileHandle() {
  return request("readwrite", (store) => store.delete(HANDLE_KEY)).catch(() => {})
}
