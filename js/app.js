import { parseAmount, parseLedger, diffRows, markNew, mergeByMonth, textFromLaunchHash, withoutMonths } from "./csv.js"
import { loadLedger, saveLedger, clearLedger, loadFileHandle, saveFileHandle, clearFileHandle } from "./store.js"
import { summarize, categoriesOf, monthsIn, sortedDesc, groupByDay, ruleSplit, investmentPlan } from "./stats.js"
import {
  formatINR,
  inrParts,
  formatDay,
  formatLong,
  formatMonth,
  formatMonthName,
  formatWhen,
  accountLabel,
} from "./format.js"
import { sampleCsv } from "./sample.js"

const COLORS = {
  groceries: "#2f9e64",
  transportation: "#3b82c4",
  "dining out": "#e08a2c",
  healthcare: "#d4536a",
  "child's education": "#6d74d8",
  "investments mf": "#6f8f4e",
  "investments nps": "#6f8f4e",
  rent: "#c46a45",
  "house maintenance": "#8a8178",
  shopping: "#a06ad4",
  "entertainment/movies": "#d45d8c",
  electricity: "#d4a017",
}
const PALETTE = ["#2f9e64", "#3b82c4", "#e08a2c", "#d4536a", "#6d74d8", "#c46a45", "#8a8178", "#a06ad4", "#d45d8c", "#d4a017", "#6f8f4e"]

const state = {
  tab: "home",
  month: "all",
  mode: "spending",
  kind: "all",
  q: "",
  category: null,
  // Each open budget group tracks its expanded subcategories and their row limits.
  budgetLimits: new Map(),
  sheet: null,
  detailId: null,
  confirm: null,
  ledger: null,
  pending: null,
  newIds: new Set(),
  limit: 200,
  installHidden: false,
  drag: false,
  busy: false,
  fileHandle: null,
  canRefreshFile: false,
  dropMonth: null,
  salaries: {},
  salaryMonth: null,
  salaryEdit: [],
  editingSalary: false,
}

let refreshing = false
let refreshEpoch = 0
let writeTail = Promise.resolve()

function exclusive(fn) {
  const run = writeTail.then(() => fn())
  writeTail = run.then(
    () => {},
    () => {},
  )
  return run
}

const fileInput = document.getElementById("file")

init()

async function init() {
  const launch = textFromLaunchHash(location.hash)
  if (launch) history.replaceState(null, "", `${location.pathname}${location.search}`)
  const [saved, handle] = await Promise.all([loadLedger(), loadFileHandle()])
  state.fileHandle = handle && typeof handle.getFile === "function" ? handle : null
  if (ledgerUsable(saved)) {
    state.ledger = { ...saved, source: "file", skipped: saved.skipped || [], skippedCount: saved.skippedCount || 0 }
  } else if (prefGet("daybook-cleared") === "1") {
    state.ledger = blankLedger()
  } else {
    state.ledger = sampleLedger()
  }
  const mode = prefGet("daybook-mode")
  if (mode === "all" || mode === "spending") state.mode = mode
  state.installHidden = prefGet("daybook-install-hide") === "1"
  state.salaries = readSalaries()
  const months = monthsIn(state.ledger.rows)
  state.month = months.at(-1) || "all"
  bind()
  render()
  if (launch?.ok) {
    const fileName = state.ledger?.source === "file" && state.ledger.fileName ? state.ledger.fileName : "statement.csv"
    await ingest(launch.text, fileName)
  } else {
    if (launch && !launch.ok) toast(launch.error)
    void refreshSavedFile()
  }
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register(new URL("../sw.js", import.meta.url)).catch(() => {})
  }
}

function ledgerUsable(saved) {
  return Boolean(
    saved &&
      Array.isArray(saved.rows) &&
      saved.rows.length &&
      saved.rows.every((row) => typeof row.paise === "number" && typeof row.date === "string" && row.sig),
  )
}

function sampleLedger() {
  const parsed = parseLedger(sampleCsv(new Date()))
  if (!parsed.ok) return blankLedger()
  return { source: "sample", fileName: "", importedAt: 0, rows: parsed.rows, skipped: [], skippedCount: 0 }
}

function blankLedger() {
  return { source: "empty", fileName: "", importedAt: 0, rows: [], skipped: [], skippedCount: 0 }
}

function bind() {
  document.body.addEventListener("click", onClick)
  document.body.addEventListener("input", onInput)
  document.body.addEventListener("keydown", onKey)
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0]
    if (file) void readFile(file, { forgetHandle: true })
  })
  let dragDepth = 0
  document.addEventListener("dragenter", (event) => {
    if (!hasFiles(event)) return
    dragDepth += 1
    event.preventDefault()
    setDrag(true)
  })
  document.addEventListener("dragover", (event) => {
    if (!hasFiles(event)) return
    event.preventDefault()
  })
  document.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1)
    if (dragDepth === 0) setDrag(false)
  })
  document.addEventListener("drop", (event) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    dragDepth = 0
    setDrag(false)
    const file = event.dataTransfer.files?.[0]
    if (file) void takeDrop(event, file)
  })
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void refreshSavedFile()
  })
}

function hasFiles(event) {
  return [...(event.dataTransfer?.types || [])].includes("Files")
}

function setDrag(on) {
  if (state.drag === on) return
  state.drag = on
  render({ keepScroll: true, keepFocus: true })
}

function onKey(event) {
  if (event.key !== "Escape") return
  if (state.confirm || state.sheet || state.pending) closeSheet()
}

function onInput(event) {
  const field = event.target.dataset.field
  const id = event.target.dataset.salary
  if (field && id) {
    const person = state.salaryEdit.find((item) => item.id === id)
    if (!person) return
    state.editingSalary = true
    if (field === "name") person.name = event.target.value
    if (field === "amount") person.text = event.target.value
    rememberSalaries()
    render({ keepScroll: true, keepFocus: true })
    return
  }
  if (event.target.id !== "q") return
  state.q = event.target.value
  state.limit = 200
  render({ keepScroll: true, keepFocus: true })
}

function onClick(event) {
  const button = event.target.closest("[data-act]")
  if (!button || state.busy) return
  const act = button.dataset.act
  if (act === "noop") return
  switch (act) {
    case "close":
      closeSheet()
      break
    case "tab":
      state.tab = button.dataset.tab
      state.sheet = null
      render()
      break
    case "update":
      state.sheet = "import"
      state.confirm = null
      render({ keepScroll: true })
      break
    case "ledger":
      state.sheet = "ledger"
      state.confirm = null
      render({ keepScroll: true })
      break
    case "pick":
      void pick()
      break
    case "refresh-file":
      void refreshFile()
      break
    case "paste": {
      const text = document.getElementById("paste-box")?.value || ""
      void withBusy(async () => {
        await forgetHandle()
        await ingest(text, "Pasted CSV")
      })
      break
    }
    case "mode":
      state.mode = button.dataset.mode
      prefSet("daybook-mode", state.mode)
      render({ keepScroll: true })
      break
    case "kind":
      state.kind = button.dataset.kind
      state.limit = 200
      render({ keepScroll: true })
      break
    case "month-prev":
      shiftMonth(-1)
      break
    case "month-next":
      shiftMonth(1)
      break
    case "month-all":
      toggleAllMonths()
      break
    case "pick-month":
      if (!state.ledger.rows.length) break
      state.sheet = "months"
      state.confirm = null
      render({ keepScroll: true })
      break
    case "month-set":
      state.month = button.dataset.month || monthsIn(state.ledger.rows).at(-1) || "all"
      clearFilters()
      state.sheet = null
      state.confirm = null
      state.dropMonth = null
      render()
      break
    case "ask-drop-month":
      if (state.ledger.source !== "file") break
      state.dropMonth = button.dataset.month || null
      state.confirm = state.dropMonth ? "month" : null
      render({ keepScroll: true })
      break
    case "do-drop-month":
      void dropSavedMonth()
      break
    case "category":
      state.category = button.dataset.key
      state.kind = "all"
      state.tab = "activity"
      state.q = ""
      state.limit = 200
      render()
      break
    case "toggle-budget": {
      const key = button.dataset.key
      if (!state.budgetLimits.delete(key)) state.budgetLimits.set(key, new Map())
      render({ keepScroll: true, keepFocus: true })
      break
    }
    case "toggle-subcategory":
    case "more-budget": {
      const { group, key } = button.dataset
      const limits = state.budgetLimits.get(group)
      if (act === "more-budget") limits.set(key, limits.get(key) + 50)
      else if (!limits.delete(key)) limits.set(key, 10)
      render({ keepScroll: true, keepFocus: true })
      break
    }
    case "clear-filters":
      clearFilters()
      state.q = ""
      state.kind = "all"
      render()
      break
    case "txn":
      state.detailId = button.dataset.id
      state.sheet = "detail"
      render({ keepScroll: true })
      break
    case "more":
      state.limit += 200
      render({ keepScroll: true })
      break
    case "see-all":
      state.tab = "activity"
      render()
      break
    case "confirm-replace":
      if (state.pending) {
        const pending = state.pending
        state.pending = null
        void commit(pending.rows, pending.fileName, pending.diff, pending.skipped, {
          fileCount: pending.fileRows?.length,
          omittedMonths: pending.omittedMonths,
        })
      }
      break
    case "cancel-pending":
      state.pending = null
      render({ keepScroll: true })
      break
    case "ask-clear":
      state.confirm = "clear"
      render({ keepScroll: true })
      break
    case "do-clear":
      doClear()
      break
    case "cancel-clear":
      state.confirm = null
      state.dropMonth = null
      render({ keepScroll: true })
      break
    case "show-sample":
      state.ledger = sampleLedger()
      state.month = monthsIn(state.ledger.rows).at(-1) || "all"
      clearFilters()
      state.sheet = null
      state.tab = "home"
      render()
      break
    case "edit-salary":
      state.editingSalary = !state.editingSalary
      render({ keepScroll: true })
      break
    case "add-salary":
      state.salaryEdit.push(blankPerson())
      render({ keepScroll: true })
      break
    case "remove-salary":
      state.salaryEdit = state.salaryEdit.filter((person) => person.id !== button.dataset.id)
      if (!state.salaryEdit.length) state.salaryEdit.push(blankPerson())
      rememberSalaries()
      render({ keepScroll: true })
      break
    case "hide-install":
      state.installHidden = true
      prefSet("daybook-install-hide", "1")
      render({ keepScroll: true })
      break
    default:
      break
  }
}

function closeSheet() {
  state.sheet = null
  state.confirm = null
  state.pending = null
  state.dropMonth = null
  render({ keepScroll: true })
}

function shiftMonth(dir) {
  const months = monthsIn(state.ledger.rows)
  if (months.length < 2) {
    toast(dir < 0 ? "No earlier month in this ledger." : "No later month in this ledger.")
    return
  }
  if (state.month === "all") {
    if (dir > 0) {
      toast("No later month in this ledger.")
      return
    }
    state.month = months.at(-1)
    clearFilters()
    render()
    return
  }
  let index = months.indexOf(state.month)
  if (index < 0) index = months.length - 1
  const next = index + dir
  if (next < 0 || next >= months.length) {
    toast(dir < 0 ? "No earlier month in this ledger." : "No later month in this ledger.")
    return
  }
  state.month = months[next]
  clearFilters()
  render()
}

function toggleAllMonths() {
  const months = monthsIn(state.ledger.rows)
  if (months.length < 2) return
  state.month = state.month === "all" ? months.at(-1) : "all"
  clearFilters()
  render()
}

function clearFilters() {
  state.category = null
  state.budgetLimits.clear()
  state.limit = 200
}

async function readFile(file, opts = {}) {
  await withBusy(async () => {
    try {
      if (opts.forgetHandle) await forgetHandle()
      const text = await file.text()
      await ingest(text, file.name)
    } catch {
      toast("Couldn't read that file.")
    }
  })
}

async function takeDrop(event, file) {
  const item = [...(event.dataTransfer?.items || [])].find((entry) => entry.kind === "file")
  let handle = null
  if (item && typeof item.getAsFileSystemHandle === "function") {
    try {
      const picked = await item.getAsFileSystemHandle()
      if (picked?.kind === "file") handle = picked
    } catch {
      handle = null
    }
  }
  await withBusy(async () => {
    if (handle) await rememberHandle(handle)
    else await forgetHandle()
    try {
      const text = await file.text()
      await ingest(text, file.name)
    } catch {
      toast("Couldn't read that file.")
    }
  })
}

async function pick() {
  if (state.busy) return
  if (typeof window.showOpenFilePicker === "function") {
    try {
      const [handle] = await window.showOpenFilePicker({
        multiple: false,
        excludeAcceptAllOption: false,
        types: [
          {
            description: "CSV",
            accept: {
              "text/csv": [".csv"],
              "text/plain": [".csv", ".txt"],
            },
          },
        ],
      })
      await withBusy(async () => {
        await rememberHandle(handle)
        const file = await handle.getFile()
        await ingest(await file.text(), file.name)
      })
      return
    } catch (error) {
      if (error && error.name === "AbortError") return
    }
  }
  fileInput.click()
}

async function refreshFile() {
  const handle = state.fileHandle
  if (!handle || typeof handle.getFile !== "function" || typeof handle.requestPermission !== "function") {
    void pick()
    return
  }
  let perm
  try {
    perm = await handle.requestPermission({ mode: "read" })
  } catch {
    void pick()
    return
  }
  if (perm !== "granted") {
    toast("Allow access to refresh this file, or choose it again.")
    return
  }
  state.canRefreshFile = false
  await withBusy(async () => {
    try {
      const file = await handle.getFile()
      await ingest(await file.text(), file.name)
    } catch {
      toast("Couldn't refresh that file. Choose it again.")
      await forgetHandle()
    }
  })
}

async function refreshSavedFile() {
  const handle = state.fileHandle
  if (!handle || typeof handle.getFile !== "function" || typeof handle.queryPermission !== "function") return
  if (refreshing || state.busy || state.pending || state.sheet) return
  const epoch = refreshEpoch
  refreshing = true
  try {
    let perm
    try {
      perm = await handle.queryPermission({ mode: "read" })
    } catch {
      return
    }
    if (epoch !== refreshEpoch) return
    if (perm !== "granted") {
      if (!state.canRefreshFile) {
        state.canRefreshFile = true
        render({ keepScroll: true })
      }
      return
    }
    if (state.canRefreshFile) state.canRefreshFile = false
    if (state.busy || state.pending || state.sheet) return
    try {
      const file = await handle.getFile()
      const text = await file.text()
      if (epoch !== refreshEpoch || state.busy || state.pending || state.sheet) return
      await ingest(text, file.name, { auto: true, epoch })
    } catch {
      if (epoch === refreshEpoch && !state.canRefreshFile) {
        state.canRefreshFile = true
        render({ keepScroll: true })
      }
    }
  } finally {
    refreshing = false
  }
}

async function rememberHandle(handle) {
  state.fileHandle = handle
  state.canRefreshFile = false
  try {
    await saveFileHandle(handle)
  } catch {
    /* this browser cannot store a file handle; the saved ledger still remains */
  }
}

async function forgetHandle() {
  state.fileHandle = null
  state.canRefreshFile = false
  await clearFileHandle()
}

async function withBusy(fn) {
  if (state.busy) return
  state.busy = true
  render({ keepScroll: true })
  try {
    await fn()
  } finally {
    state.busy = false
    fileInput.value = ""
    render({ keepScroll: true })
  }
}

async function ingest(text, fileName, opts = {}) {
  const parsed = parseLedger(text)
  if (!parsed.ok) {
    if (!opts.auto) toast(parsed.error)
    return
  }
  if (!parsed.rows.length) {
    if (!opts.auto) toast("No transactions in that file. The ledger was left as-is.")
    return
  }
  const prev = state.ledger?.source === "file" ? state.ledger.rows : []
  const fileMonths = new Set(parsed.rows.map((row) => row.date.slice(0, 7)))
  let omittedMonths = [...(state.ledger?.source === "file" ? state.ledger.omittedMonths || [] : [])]
  let merged = mergeByMonth(prev, parsed.rows)
  if (opts.auto) merged = withoutMonths(merged, omittedMonths)
  else omittedMonths = omittedMonths.filter((month) => !fileMonths.has(month))
  const diff = diffRows(prev, merged)
  if (opts.auto && (opts.epoch !== refreshEpoch || (diff.added === 0 && diff.removed === 0))) return
  if (!opts.auto && prev.length && merged.length < prev.length && diff.removed > 0) {
    state.pending = {
      rows: merged,
      fileRows: parsed.rows,
      fileName,
      diff,
      skipped: parsed.skipped,
      omittedMonths,
    }
    state.sheet = "import"
    render({ keepScroll: true })
    return
  }
  await commit(merged, fileName, diff, parsed.skipped, {
    keepPlace: Boolean(opts.auto),
    fileCount: parsed.rows.length,
    epoch: opts.epoch,
    omittedMonths,
  })
}

async function commit(rows, fileName, diff, skipped, opts = {}) {
  await exclusive(() => applyCommit(rows, fileName, diff, skipped, opts))
}

async function applyCommit(rows, fileName, diff, skipped, opts) {
  if (opts.epoch != null && opts.epoch !== refreshEpoch) return
  const prev = state.ledger?.source === "file" ? state.ledger.rows : []
  const ledger = {
    version: 1,
    fileName: fileName || "statement.csv",
    importedAt: Date.now(),
    rows,
    skipped: (skipped || []).slice(0, 8),
    skippedCount: (skipped || []).length,
    omittedMonths: opts.omittedMonths ?? state.ledger?.omittedMonths ?? [],
  }
  let stored = true
  try {
    await saveLedger(ledger)
    try {
      if (navigator.storage?.persist) await navigator.storage.persist()
    } catch {
      /* persistence is a hint, not required */
    }
  } catch {
    stored = false
  }
  prefSet("daybook-cleared", "0")
  state.ledger = { ...ledger, source: "file" }
  state.newIds = prev.length ? markNew(prev, rows) : new Set()
  if (opts.keepPlace) {
    const months = monthsIn(rows)
    if (state.month !== "all" && !months.includes(state.month)) state.month = months.at(-1) || "all"
  } else {
    state.pending = null
    state.sheet = null
    state.confirm = null
    state.month = monthsIn(rows).at(-1) || "all"
    state.tab = "home"
    state.q = ""
    state.kind = "all"
    clearFilters()
  }
  render(opts.keepPlace ? { keepScroll: true } : undefined)
  const kept = Math.max(0, rows.length - (opts.fileCount ?? rows.length))
  const message = messageFor(diff, rows.length, skipped?.length || 0, kept)
  toast(stored ? message : `${message}. It may not be here next time.`)
}

async function doClear() {
  refreshEpoch += 1
  const epoch = refreshEpoch
  state.fileHandle = null
  state.canRefreshFile = false
  await exclusive(async () => {
    if (epoch !== refreshEpoch) return
    await finishClear()
  })
}

async function finishClear() {
  let stored = true
  try {
    await clearLedger()
  } catch {
    stored = false
  }
  prefSet("daybook-cleared", "1")
  state.ledger = blankLedger()
  state.month = "all"
  state.sheet = null
  state.confirm = null
  state.pending = null
  state.dropMonth = null
  state.newIds = new Set()
  state.q = ""
  state.kind = "all"
  clearFilters()
  render()
  toast(stored ? "Removed from this phone." : "Couldn't remove the saved copy.")
}

async function dropSavedMonth() {
  const month = state.dropMonth
  const ledger = state.ledger
  if (!month || ledger?.source !== "file") return
  const rows = withoutMonths(ledger.rows, [month])
  const label = formatMonth(month)
  if (!rows.length) {
    state.dropMonth = null
    state.confirm = null
    await doClear()
    return
  }
  const omittedMonths = [...new Set([...(ledger.omittedMonths || []), month])]
  await exclusive(async () => {
    const next = {
      version: 1,
      fileName: ledger.fileName,
      importedAt: Date.now(),
      rows,
      skipped: ledger.skipped || [],
      skippedCount: ledger.skippedCount || 0,
      omittedMonths,
    }
    let stored = true
    try {
      await saveLedger(next)
    } catch {
      stored = false
    }
    state.ledger = { ...next, source: "file" }
    state.newIds = new Set()
    if (state.month === month) state.month = monthsIn(rows).at(-1) || "all"
    state.confirm = null
    state.dropMonth = null
    render({ keepScroll: true })
    const removed = ledger.rows.length - rows.length
    const noun = removed === 1 ? "transaction" : "transactions"
    const message = `${label} removed · ${removed} ${noun}`
    toast(stored ? message : `${message}. It may come back next time.`)
  })
}

function messageFor(diff, count, skippedCount, kept) {
  const noun = count === 1 ? "transaction" : "transactions"
  const skip = skippedCount ? ` · ${skippedCount} skipped` : ""
  const hold = kept ? " · earlier months kept" : ""
  if (!diff || diff.prevCount === 0) return `Imported ${count} ${noun}${skip}`
  if (diff.added === 0 && diff.removed === 0) return `Already up to date · ${count} ${noun}${skip}`
  if (diff.appended != null && diff.removed === 0) return `Added ${diff.appended} new · ${count} ${noun}${skip}${hold}`
  const parts = []
  if (diff.added) parts.push(`${diff.added} added`)
  if (diff.removed) parts.push(`${diff.removed} removed`)
  return `Updated · ${parts.join(", ")} · ${count} ${noun}${skip}${hold}`
}

function render(opts = {}) {
  ensureSalaryEdit()
  const main = document.getElementById("main")
  const scroll = opts.keepScroll ? main?.scrollTop ?? 0 : 0
  const focusId = opts.keepFocus ? document.activeElement?.id : null
  const caret = focusId ? document.activeElement.selectionStart : null
  try {
    document.getElementById("app").replaceChildren(shell())
  } catch (error) {
    console.error(error)
    document.getElementById("app").textContent = "Daybook hit a problem showing this ledger."
    return
  }
  const nextMain = document.getElementById("main")
  if (nextMain && opts.keepScroll) nextMain.scrollTop = scroll
  if (focusId) {
    const el = document.getElementById(focusId)
    if (el) {
      el.focus()
      if (typeof caret === "number" && el.setSelectionRange) {
        try {
          el.setSelectionRange(caret, caret)
        } catch {
          /* search inputs can refuse a range */
        }
      }
    }
  } else if (state.sheet) {
    document.querySelector("[data-autofocus]")?.focus()
  }
  document.title = state.ledger.rows.length ? `${formatMonth(state.month)} · Daybook` : "Daybook"
}

function shell() {
  const rows = state.ledger.rows
  return el(
    "div",
    { class: `app${state.sheet ? " sheet-open" : ""}` },
    header(rows),
    el("main", { id: "main" }, body()),
    installCard(),
    tabbar(),
    sheet(),
    state.drag ? el("div", { class: "drop" }, "Drop the CSV to update") : null,
  )
}

function header(rows) {
  const months = monthsIn(rows)
  const canRefresh = Boolean(state.canRefreshFile && state.fileHandle && typeof state.fileHandle.getFile === "function")
  return el(
    "header",
    { class: "top" },
    el(
      "div",
      { class: "top-row" },
      el("h1", { class: "brand" }, el("button", { class: "brand-btn", "data-act": "ledger" }, "Daybook")),
      el("button", { class: "update", "data-act": canRefresh ? "refresh-file" : "update" }, canRefresh ? "Refresh" : "Update"),
    ),
    months.length ? monthBar(months) : null,
    statusLine(),
  )
}

function monthBar(months) {
  const index = months.indexOf(state.month)
  const prevOff = state.month !== "all" && (index <= 0 || months.length < 2)
  const nextOff = state.month === "all" || index < 0 || index >= months.length - 1
  const label = state.month === "all" ? "All months" : formatMonth(state.month)
  return el(
    "div",
    { class: "monthbar" },
    el(
      "button",
      {
        class: "iconbtn",
        "data-act": "month-prev",
        "aria-label": "Previous month",
        "aria-disabled": prevOff ? "true" : "false",
      },
      chevron("left"),
    ),
    el(
      "div",
      { class: "month-copy" },
      el(
        "button",
        {
          class: "month-label",
          id: "month-label",
          "data-act": "pick-month",
          "aria-haspopup": "dialog",
          "aria-label": `Choose month, ${label}`,
        },
        label,
      ),
      months.length > 1
        ? el(
            "button",
            { class: "textbtn", "data-act": "month-all" },
            state.month === "all" ? "Latest month" : "All months",
          )
        : null,
    ),
    el(
      "button",
      {
        class: "iconbtn",
        "data-act": "month-next",
        "aria-label": "Next month",
        "aria-disabled": nextOff ? "true" : "false",
      },
      chevron("right"),
    ),
  )
}

function statusLine() {
  const ledger = state.ledger
  let text = "No statement yet"
  if (ledger.source === "sample") text = "Preview · not saved on this phone"
  else if (ledger.source === "file") {
    const when = ledger.importedAt ? formatWhen(ledger.importedAt) : ""
    text = when ? `${ledger.fileName} · ${when}` : ledger.fileName
  }
  return el("button", { class: "status", id: "status", "data-act": "ledger" }, text)
}

function body() {
  if (!state.ledger.rows.length) return emptyState()
  if (state.tab === "activity") return activity()
  if (state.tab === "budget") return budgetView()
  return home()
}

const SALARY_KEY = "daybook-salaries"
let salarySeq = 1

function readSalaries() {
  try {
    const parsed = JSON.parse(localStorage.getItem(SALARY_KEY) || "{}")
    return parsed && typeof parsed === "object" ? parsed : {}
  } catch {
    return {}
  }
}

function writeSalaries() {
  try {
    localStorage.setItem(SALARY_KEY, JSON.stringify(state.salaries))
  } catch {
    /* private mode can refuse storage */
  }
}

function blankPerson() {
  salarySeq += 1
  return { id: `s${salarySeq}`, name: "", text: "" }
}

function personPaise(person) {
  return parseAmount(person?.text) || 0
}

function peoplePaise(people) {
  return (people || []).reduce((total, person) => total + personPaise(person), 0)
}

function carriedPeople(month) {
  const keys = Object.keys(state.salaries)
    .filter((key) => /^\d{4}-\d{2}$/.test(key) && state.salaries[key]?.length)
    .sort()
  const prior = [...keys].reverse().find((key) => key < month)
  if (!prior) return []
  return state.salaries[prior].map((person) => ({ id: blankPerson().id, name: person.name, text: person.text }))
}

function ensureSalaryEdit() {
  if (state.salaryMonth === state.month) return
  state.salaryMonth = state.month
  state.editingSalary = false
  if (state.month === "all") {
    state.salaryEdit = []
    return
  }
  const saved = state.salaries[state.month]
  if (saved?.length) {
    state.salaryEdit = saved.map((person) => ({ ...person }))
    return
  }
  const carried = carriedPeople(state.month)
  state.salaryEdit = carried.length ? carried : [blankPerson()]
}

function rememberSalaries() {
  if (!state.month || state.month === "all") return
  const kept = state.salaryEdit.filter((person) => person.name.trim() || personPaise(person) > 0)
  if (kept.length) state.salaries[state.month] = kept.map((person) => ({ id: person.id, name: person.name, text: person.text }))
  else delete state.salaries[state.month]
  writeSalaries()
}

function monthSalaryPaise(month) {
  const saved = state.salaries[month]
  if (saved?.length) return peoplePaise(saved)
  return peoplePaise(carriedPeople(month))
}

function home() {
  const sum = summarize(state.ledger.rows, state.month, state.mode)
  const anyInvested = state.ledger.rows.some((row) => row.invested)
  const recent = sortedDesc(sum.period).slice(0, 6)
  return el(
    "div",
    { class: "stack" },
    sampleBanner(),
    ruleBlock(),
    el(
      "section",
      { class: "hero" },
      el("p", { class: "kicker", id: "kicker" }, state.mode === "all" ? "Money out" : "Spent"),
      heroAmount(sum.totalPaise),
      heroNote(sum, anyInvested),
      anyInvested ? modeSwitch() : null,
      sparkline(sum),
      sum.count ? statsRow(sum) : el("p", { class: "quiet" }, "Nothing in this view."),
    ),
    sum.categories.length ? categoryBlock("Where it went", sum.categories, sum.totalPaise) : null,
    state.mode === "spending" && sum.investedPaise
      ? categoryBlock("Invested", sum.investedCategories, sum.investedPaise, "Kept out of Spent.")
      : null,
    recent.length ? recentBlock(recent, sum.period.length > recent.length) : null,
  )
}

function currentBudget() {
  const rows = state.ledger.rows.filter((row) => inPeriod(row, "all"))
  const salaries = state.month === "all"
    ? new Map(monthsIn(rows).map((month) => [month, monthSalaryPaise(month)]))
    : new Map([[state.month, peoplePaise(state.salaryEdit)]])
  const amounts = [...salaries.values()]
  const salary = amounts.every((amount) => amount > 0) ? amounts.reduce((sum, amount) => sum + amount, 0) : 0
  const rule = ruleSplit(rows, salary)
  const investing = rule.parts.find((part) => part.key === "investing")
  return { ...rule, investing, plan: investmentPlan(investing, salaries) }
}

function ruleBlock() {
  const rule = currentBudget()
  const salary = rule.salaryPaise
  const allMonths = state.month === "all"
  const editing = !allMonths && (state.editingSalary || !salary)
  const groups = [rule.investing, ...rule.groups.filter((group) => group.key !== "investing")]
  const scale = Math.max(100, ...groups.map((group) => group.pct ?? 0))
  return el(
    "section",
    { class: "section rule rule-chart" },
    el("div", { class: "salary-heading" },
      el("h2", {}, allMonths ? "Total salary · All months" : "Monthly salary"),
      !allMonths && salary > 0
        ? el("button", { class: "textbtn", "data-act": "edit-salary" }, editing ? "Done" : "Edit salary")
        : null,
    ),
    editing ? salaryEditor() : null,
    salary
      ? el("p", { class: "salary-total num", id: "salary-total" }, formatINR(salary))
      : el("p", { class: "hint" }, allMonths
          ? "Add salary for each month to compare the full period."
          : "Enter your take-home salary to set aside at least 30% for investing."),
    salary ? healthSummary(rule, allMonths) : null,
    el("div", { class: "allocation" },
      el("h2", {}, salary ? "Share of salary" : "Budget targets"),
      ...groups.map((group) => ruleLine(group, scale)),
    ),
  )
}

function salaryEditor() {
  return el(
    "div",
    { class: "salary" },
    el("div", { class: "salary-list" }, ...state.salaryEdit.map(salaryRow)),
    el("button", { class: "textbtn", "data-act": "add-salary" }, "Add person"),
  )
}

function salaryRow(person) {
  return el(
    "div",
    { class: "salary-row" },
    el("input", {
      id: `earn-name-${person.id}`,
      type: "text",
      value: person.name,
      placeholder: "Name",
      "data-salary": person.id,
      "data-field": "name",
      "aria-label": "Earner",
      autocomplete: "off",
    }),
    el("input", {
      id: `earn-amt-${person.id}`,
      type: "text",
      inputmode: "decimal",
      value: person.text,
      placeholder: "Salary",
      "data-salary": person.id,
      "data-field": "amount",
      "aria-label": "Salary",
      autocomplete: "off",
    }),
    state.salaryEdit.length > 1
      ? el("button", { class: "textbtn salary-remove", "data-act": "remove-salary", "data-id": person.id, "aria-label": "Remove earner" }, "Remove")
      : null,
  )
}

function percent(value) {
  return `${value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}%`
}

function healthSummary({ investing, plan, expenses, balance }, allMonths) {
  const { minimum, reserved, met, months, spendingBudget } = plan
  const remaining = spendingBudget - expenses
  const status = reserved ? "rule-short" : "rule-ok"
  const result = allMonths ? `Goal met in ${met} of ${months} months`
    : reserved ? "Still to invest" : "Investment goal met"
  const progress = reserved ? `${formatINR(reserved)} short in months below goal`
    : investing.paise > minimum ? `${formatINR(investing.paise - minimum)} above minimum` : "Minimum reached"
  return el(
    "div",
    { class: "health panel num" },
    el("div", { class: "health-row" },
      el("strong", {}, result),
      el("strong", { class: ruleTone(investing) }, reserved && !allMonths ? formatINR(reserved) : percent(investing.pct)),
    ),
    el("p", { class: "hint" }, `${formatINR(investing.paise)} invested · ${investing.target}% minimum ${formatINR(minimum)}`),
    !reserved || allMonths ? el("p", { class: `hint ${status}` }, progress) : null,
    el("div", { class: "health-row" },
      el("strong", {}, "Spending budget"),
      el("strong", {}, formatINR(spendingBudget)),
    ),
    el("p", { class: "hint" }, reserved
      ? `After reserving ${formatINR(reserved)} for investing`
      : "After investments"),
    el("div", { class: "spending-row" }, el("span", {}, "Expenses"), el("span", {}, formatINR(expenses))),
    el("div", { class: "spending-row" },
      el("strong", {}, remaining < 0 ? "Over budget" : "Left to spend"),
      el("strong", { class: remaining < 0 ? "rule-over" : "rule-ok" }, formatINR(Math.abs(remaining))),
    ),
    reserved ? el("p", { class: "hint" }, `Actual balance ${formatINR(balance)}`) : null,
  )
}

function ruleDetail(part) {
  const pct = part.pct == null ? "" : `${percent(part.pct)} of salary`
  const goal = part.key === "investing" ? "minimum" : "limit"
  return [pct, part.target ? `${part.target}% ${goal}` : ""].filter(Boolean).join(" · ")
}

function ruleLine(part, scale) {
  const investing = part.key === "investing"
  const tone = ruleTone(part)
  const hasShare = part.pct != null
  const benchmark = investing ? "minimum" : "limit"
  return el(
    "div",
    { class: "rule-line num", style: `--slice:var(--${part.key})` },
    el("div", { class: "health-row" },
      el("strong", {}, part.label),
      el("strong", { class: tone }, hasShare ? percent(part.pct) : formatINR(part.paise)),
    ),
    hasShare ? el("div", { class: "allocation-track", "aria-hidden": "true" },
      el("span", { style: `width:${Math.max(0, part.pct) / scale * 100}%` }),
      part.target ? el("i", { style: `left:${part.target / scale * 100}%` }) : null,
    ) : null,
    el("div", { class: "rule-meta" },
      el("span", {}, hasShare ? formatINR(part.paise) : ""),
      part.target ? el("span", {}, `${part.target}% ${benchmark}`) : null,
    ),
  )
}

function ruleTone(part) {
  if (part.pct == null || !part.target) return ""
  if (part.key === "investing") return part.pct >= part.target ? "rule-ok" : "rule-short"
  return part.pct <= part.target ? "rule-ok" : "rule-over"
}

function sampleBanner() {
  if (state.ledger.source !== "sample") return null
  return el(
    "section",
    { class: "banner", id: "sample-banner" },
    el("div", {}, el("p", { class: "banner-title" }, "Sample ledger"), el("p", {}, "These numbers are made up. Import your CSV and they are replaced. Nothing is uploaded.")),
    el("button", { class: "update", "data-act": "update" }, "Import CSV"),
  )
}

function heroAmount(paise) {
  const parts = inrParts(paise)
  return el(
    "p",
    { class: "hero-amount", id: "hero-amount" },
    parts.neg ? el("span", { class: "sign" }, "−") : null,
    el("span", { class: "rs" }, "₹"),
    el("span", {}, parts.body),
    parts.frac ? el("span", { class: "frac" }, `.${parts.frac}`) : null,
  )
}

function heroNote(sum, anyInvested) {
  if (!anyInvested) return null
  if (state.mode === "spending") {
    if (!sum.investedPaise) return el("p", { class: "quiet", id: "invested-note" }, "No investments this month.")
    return el(
      "p",
      { class: "note", id: "invested-note" },
      el("button", { class: "textbtn", "data-act": "mode", "data-mode": "all" }, `${formatINR(sum.investedPaise)} invested, kept separate`),
    )
  }
  return el(
    "p",
    { class: "note", id: "invested-note" },
    `${formatINR(sum.spentPaise)} spending · ${formatINR(sum.investedPaise)} invested`,
  )
}

function modeSwitch() {
  return el(
    "div",
    { class: "segment", role: "group", "aria-label": "What the total includes" },
    el("button", { "data-act": "mode", "data-mode": "spending", "aria-pressed": state.mode === "spending" ? "true" : "false" }, "Spending"),
    el("button", { "data-act": "mode", "data-mode": "all", "aria-pressed": state.mode === "all" ? "true" : "false" }, "Everything"),
  )
}

function statsRow(sum) {
  const cols = []
  if (sum.perDayPaise != null) {
    cols.push(stat("Per day", formatINR(sum.perDayPaise), `over ${sum.dayCount} ${sum.dayCount === 1 ? "day" : "days"}`))
  }
  cols.push(stat("Transactions", String(sum.count), state.mode === "all" ? "money out" : "spending"))
  if (sum.largest) cols.push(stat("Largest", formatINR(sum.largest.paise), sum.largest.merchant))
  const compare = compareLine(sum)
  return el("div", {}, el("div", { class: "stats" }, ...cols), compare)
}

function stat(k, v, s) {
  return el("div", {}, el("div", { class: "k" }, k), el("div", { class: "v num" }, v), el("div", { class: "s" }, s))
}

function compareLine(sum) {
  if (sum.prevPaise == null || !sum.prevKey) return null
  const delta = sum.totalPaise - sum.prevPaise
  const name = formatMonthName(sum.prevKey)
  const text = delta === 0 ? `Same as ${name}` : delta > 0 ? `${formatINR(delta)} more than ${name}` : `${formatINR(Math.abs(delta))} less than ${name}`
  return el("p", { class: "compare", id: "compare" }, text)
}

function sparkline(sum) {
  const series = sum.series
  if (series.length < 2) return null
  const w = 320
  const h = 78
  const pad = 8
  const max = Math.max(...series.map((point) => point.paise), 1)
  const x = (i) => pad + (i * (w - pad * 2)) / (series.length - 1)
  const y = (paise) => h - pad - (paise / max) * (h - pad * 2)
  const pts = series.map((point, i) => [x(i), y(point.paise)])
  const line = pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ")
  const area = `${line} L${pts[pts.length - 1][0].toFixed(1)},${(h - pad).toFixed(1)} L${pts[0][0].toFixed(1)},${(h - pad).toFixed(1)} Z`
  const peak = series.reduce((best, point) => (point.paise > best.paise ? point : best), series[0])
  const dots = series.length <= 16
  return svg(
    "svg",
    {
      class: "spark",
      viewBox: `0 0 ${w} ${h}`,
      role: "img",
      "aria-label": `Highest ${formatINR(peak.paise)} on ${formatDay(peak.date)}`,
    },
    svg("path", { class: "spark-area", d: area }),
    svg("path", { class: "spark-line", d: line }),
    ...(dots ? pts.map((p) => svg("circle", { class: "spark-dot", cx: p[0].toFixed(1), cy: p[1].toFixed(1), r: "2.6" })) : []),
  )
}

function categoryBlock(title, categories, total, hint) {
  return el(
    "section",
    { class: "section" },
    el("h2", {}, title),
    hint ? el("p", { class: "hint" }, hint) : null,
    el(
      "div",
      { class: "panel" },
      ...categories.map((category) => categoryRow(category, total)),
    ),
  )
}

function categoryRow(category, total) {
  const pct = total > 0 ? Math.round((category.paise / total) * 100) : 0
  const width = total > 0 ? Math.max(3, Math.round((category.paise / total) * 100)) : 0
  const color = colorFor(category.key)
  return el(
    "button",
    {
      class: "cat",
      "data-act": "category",
      "data-key": category.key,
      style: `--c:${color};--w:${width}%`,
    },
    bubble(category.emoji, color),
    el("span", { class: "cat-name" }, category.name),
    el("span", { class: "cat-amt num" }, formatINR(category.paise)),
    el("span", { class: "bar", "aria-hidden": "true" }, el("span", {})),
    el("span", { class: "pct" }, pct < 1 ? "<1%" : `${pct}%`),
  )
}

function recentBlock(rows, more) {
  return el(
    "section",
    { class: "section" },
    el(
      "div",
      { class: "section-head" },
      el("h2", {}, "Latest"),
      more ? el("button", { class: "textbtn", "data-act": "see-all" }, "See all") : null,
    ),
    el("div", { class: "panel" }, ...groupByDay(rows).flatMap(dayGroup)),
  )
}

function activity() {
  const rows = filteredRows()
  const groups = groupByDay(rows)
  const shown = []
  let used = 0
  for (const group of groups) {
    if (used >= state.limit && shown.length) break
    shown.push(group)
    used += group.rows.length
  }
  const filters = activeFilters()
  return el(
    "div",
    { class: "stack activity" },
    el("div", { class: "searchwrap" }, el("input", {
      id: "q",
      type: "search",
      placeholder: "Search merchants, banks, amounts",
      value: state.q,
      autocomplete: "off",
      autocapitalize: "off",
      enterkeyhint: "search",
      "aria-label": "Search transactions",
    })),
    kindSwitch(state.kind, "kind"),
    filters.length
      ? el(
          "div",
          { class: "chips" },
          ...filters,
          el("button", { class: "textbtn", "data-act": "clear-filters" }, "Clear"),
        )
      : null,
    shown.length
      ? el("div", { class: "feed" }, ...shown.flatMap(dayGroup))
      : el(
          "div",
          { class: "empty" },
          el("h2", {}, activityNarrowed() ? "Nothing matches" : "Nothing in this month"),
          el("p", {}, activityNarrowed() ? "Try another search, or clear the filters." : "Use the arrows, or tap the month name to choose another."),
        ),
    rows.length > used
      ? el("button", { class: "more", "data-act": "more" }, `Show more · ${rows.length - used} left`)
      : null,
  )
}

function activityNarrowed() {
  return Boolean(state.q || state.category || state.kind !== "all")
}

function kindSwitch(selected, action) {
  return el(
    "div",
    { class: "segment kind", role: "group", "aria-label": "Which transactions" },
    ...["All", "Spending", "Invested"].map((label) => {
      const kind = label.toLowerCase()
      return el("button", {
        id: `${action}-${kind}`,
        "data-act": action,
        "data-kind": kind,
        "aria-pressed": String(selected === kind),
      }, label)
    }),
  )
}

function inPeriod(row, kind) {
  if (state.month !== "all" && !row.date.startsWith(state.month)) return false
  if (kind === "spending") return !row.invested
  if (kind === "invested") return row.invested
  return true
}

function activeFilters() {
  const chips = []
  if (state.category) {
    const row = state.ledger.rows.find((item) => item.categoryKey === state.category)
    chips.push(el("span", { class: "chip" }, row?.category || state.category))
  }
  return chips
}

function filteredRows() {
  const q = state.q.trim().toLowerCase()
  return sortedDesc(
    state.ledger.rows.filter((row) => {
      if (!inPeriod(row, state.kind)) return false
      if (state.category && row.categoryKey !== state.category) return false
      if (!q) return true
      const digits = String(Math.abs(row.paise) / 100)
      const hay = `${row.merchant} ${row.category} ${row.bank} ${row.bankRaw} ${row.account} ${digits} ${formatINR(row.paise)}`.toLowerCase()
      return hay.includes(q)
    }),
  )
}

function dayGroup(group) {
  return [
    el(
      "div",
      { class: "dayhead" },
      el("span", {}, formatDay(group.date)),
      el("span", { class: "num" }, formatINR(group.paise)),
    ),
    ...group.rows.map(txnRow),
  ]
}

function txnRow(row) {
  const fresh = state.newIds.has(row.id)
  return el(
    "button",
    { class: `txn${fresh ? " is-new" : ""}`, "data-act": "txn", "data-id": row.id },
    bubble(row.emoji || "•", colorFor(row.categoryKey)),
    el("span", { class: "txn-copy" }, el("span", { class: "txn-name" }, row.merchant), el("span", { class: "txn-meta" }, meta(row))),
    el("span", { class: amountClass(row) }, money(row.paise)),
  )
}

function meta(row) {
  const bits = []
  if (state.tab === "budget") bits.push(state.month === "all" ? formatLong(row.date) : formatDay(row.date))
  else if (row.invested) bits.push("Invested")
  if (row.category && state.tab !== "budget") bits.push(row.category)
  if (row.bank && row.bank !== "Unknown") bits.push(row.bank)
  const account = accountLabel(row.account)
  const sameAsBank = account && row.bank && account.toLowerCase() === row.bank.toLowerCase()
  if (account && account.toLowerCase() !== "manual" && !sameAsBank) bits.push(account)
  return bits.join(" · ")
}

function amountClass(row) {
  if (row.paise < 0) return "txn-amt num in"
  if (row.invested) return "txn-amt num invested"
  return "txn-amt num"
}

function money(paise) {
  if (paise < 0) return `+${formatINR(Math.abs(paise))}`
  return formatINR(paise)
}

function budgetView() {
  const { groups, salaryPaise, spent } = currentBudget()
  const count = groups.reduce((n, group) => n + group.rows.length, 0)
  return el(
    "div",
    { class: "stack budget rule-chart" },
    el(
      "section",
      { class: "hero" },
      el("h2", { class: "kicker" }, "Money out"),
      heroAmount(spent),
      el("p", { class: "hint" }, transactionCount(count), salaryPaise ? ` · Salary ${formatINR(salaryPaise)}` : null),
    ),
    ...groups.map((group) => budgetPanel(group)),
  )
}

function transactionCount(count) {
  return `${count} ${count === 1 ? "transaction" : "transactions"}`
}

function budgetPanel(group) {
  const count = group.rows.length
  const categories = categoriesOf(group.rows)
  const limits = state.budgetLimits.get(group.key)
  const expanded = Boolean(limits && count)
  const showShares = group.paise > 0 && categories.every((category) => category.paise >= 0)
  const detail = ruleDetail(group)
  return el(
    "section",
    { class: "panel budget-panel" },
    el(
      "button",
      {
        class: "budget-toggle",
        id: `budget-${group.key}`,
        "data-act": "toggle-budget",
        "data-key": group.key,
        "aria-expanded": String(expanded),
        disabled: !count,
        style: `--slice:var(--${group.key})`,
      },
      el("span", { class: "budget-title" }, group.label),
      el("span", { class: `cat-amt num ${ruleTone(group)}` }, formatINR(group.paise)),
      el("span", { class: "budget-info" },
        `${categories.length} ${categories.length === 1 ? "subcategory" : "subcategories"} · ${transactionCount(count)}`,
      ),
      detail ? el("span", { class: "budget-info" }, detail) : null,
      count ? chevron("right") : null,
    ),
    expanded ? categories.map((category, index) =>
      budgetSubcategory(group, category, index, limits.get(category.key), showShares),
    ) : null,
  )
}

function budgetSubcategory(group, category, index, limit, showShares) {
  const id = `budget-${group.key}-${index}`
  const data = { "data-group": group.key, "data-key": category.key }
  const share = showShares ? category.paise / group.paise * 100 : 0
  const pct = share > 0 && share < 1 ? "<1%" : `${Math.round(share)}%`
  return el(
    "div",
    { class: "budget-subcategory" },
    el(
      "button",
      { ...data, id, class: "subcategory-toggle", "data-act": "toggle-subcategory", "aria-expanded": String(Boolean(limit)) },
      bubble(category.emoji, colorFor(category.key)),
      el("span", { class: "subcategory-title" }, category.name),
      el("span", { class: "cat-amt num" }, formatINR(category.paise)),
      el("span", { class: "budget-info" }, transactionCount(category.count), showShares ? ` · ${pct} of ${group.label}` : null),
      chevron("right"),
    ),
    ...(limit ? sortedDesc(category.rows).slice(0, limit).map(txnRow) : []),
    limit && limit < category.count
      ? el("button", { ...data, class: "textbtn budget-more", id: `more-${id}`, "data-act": "more-budget" }, `Show more · ${category.count - limit} left`)
      : null,
  )
}

function emptyState() {
  return el(
    "div",
    { class: "empty hero-empty" },
    el("div", { class: "mark", "aria-hidden": "true" }),
    el("h2", {}, "No statement on this phone yet"),
    el("p", {}, "Choose the CSV you keep adding to. Daybook stores the ledger on this phone and shows that same copy next time you open it. When the file changes, tap Update."),
    isIos() ? el("p", {}, "iPhone cannot reopen a file path by itself. Tap Update for the way to refresh that CSV in one tap.") : null,
    el("button", { class: "update", "data-act": "update" }, "Choose CSV"),
    el("button", { class: "textbtn", "data-act": "show-sample" }, "Preview with sample numbers"),
  )
}

function tabbar() {
  return el(
    "nav",
    { class: "tabbar", "aria-label": "Sections" },
    tab("home", "Home", houseIcon()),
    tab("activity", "Activity", listIcon()),
    tab("budget", "Budget", budgetIcon()),
  )
}

function tab(id, label, icon) {
  const on = state.tab === id
  return el(
    "button",
    { class: "tab", "data-act": "tab", "data-tab": id, role: "tab", "aria-selected": on ? "true" : "false" },
    icon,
    el("span", {}, label),
  )
}

function installCard() {
  if (state.installHidden || !isIos() || isStandalone()) return null
  return el(
    "div",
    { class: "install" },
    el("p", {}, "Add Daybook to your Home Screen. In Safari, tap Share, then Add to Home Screen."),
    el("button", { class: "textbtn", "data-act": "hide-install" }, "Dismiss"),
  )
}

function sheet() {
  if (state.confirm === "month") return overlay(dropMonthSheet())
  if (state.sheet === "import") return overlay(state.pending ? replaceSheet() : importSheet())
  if (state.sheet === "detail") return overlay(detailSheet())
  if (state.sheet === "ledger") return overlay(ledgerSheet())
  if (state.sheet === "months") return overlay(monthSheet())
  return null
}

function overlay(content) {
  return el("div", { class: "backdrop", "data-act": "close" }, el("div", { class: "sheet", "data-act": "noop", role: "dialog", "aria-modal": "true", "aria-labelledby": "sheet-title" }, el("div", { class: "handle", "aria-hidden": "true" }), content))
}

function iphoneRefreshHelp() {
  if (!isIos()) return null
  const page = `${location.origin}${location.pathname}`
  return el(
    "details",
    { class: "paste" },
    el("summary", {}, "Refresh from the file on this iPhone"),
    el("p", { class: "sheet-copy" }, "Daybook cannot open a path in the Files app when this screen starts. What is already saved here comes back on its own. To pull in new rows from that CSV, make a Shortcut and tap the shortcut."),
    el(
      "ol",
      { class: "steps" },
      el("li", {}, "New Shortcut. Add Get File, and choose that CSV."),
      el("li", {}, "Add Base64 Encode."),
      el("li", {}, `Add Text. Put ${page}#b64= first, then the encoded file, with nothing between them.`),
      el("li", {}, "Add Open URLs. Add the shortcut to the Home Screen and tap that when you want a refresh."),
    ),
  )
}

function importSheet() {
  const canRefresh = Boolean(state.fileHandle && typeof state.fileHandle.getFile === "function")
  const fileName = state.ledger.source === "file" ? state.ledger.fileName : "last file"
  return el(
    "div",
    {},
    sheetHead("Update statement"),
    el("p", { class: "sheet-copy" }, "Daybook keeps the ledger on this phone and shows it the next time you open the app. It is not uploaded."),
    el("p", { class: "sheet-copy" }, "Choose the CSV again when it changes. Months in that file are updated. Months the file leaves out stay as they were. Dates are read as day, month, then year."),
    iphoneRefreshHelp(),
    canRefresh
      ? el("button", { class: "update wide", "data-act": "refresh-file", "data-autofocus": "true" }, state.busy ? "Reading…" : `Refresh ${fileName}`)
      : null,
    el(
      "button",
      { class: canRefresh ? "quiet-btn wide" : "update wide", "data-act": "pick", "data-autofocus": canRefresh ? null : "true" },
      state.busy ? "Reading…" : "Choose CSV",
    ),
    el(
      "details",
      { class: "paste" },
      el("summary", {}, "Paste CSV text instead"),
      el("textarea", { id: "paste-box", placeholder: "Bank,Card/Account,Amount,Date,Time,Merchant,Ref", "aria-label": "Pasted CSV" }),
      el("button", { class: "update wide", "data-act": "paste" }, "Use pasted text"),
    ),
    el("p", { class: "sheet-foot" }, "On iPhone, open this page in Safari, tap Share, then Add to Home Screen."),
  )
}

function replaceSheet() {
  const pending = state.pending
  const fileMonths = new Set((pending.fileRows || []).map((row) => row.date.slice(0, 7)))
  const kept = pending.rows.filter((row) => !fileMonths.has(row.date.slice(0, 7))).length
  const dropping = pending.diff.removed
  const noun = dropping === 1 ? "transaction" : "transactions"
  return el(
    "div",
    {},
    sheetHead(kept ? "This file is missing rows" : "This file is smaller"),
    el(
      "p",
      { class: "sheet-copy" },
      kept
        ? `${pending.fileName} drops ${dropping} ${noun} in the months it includes. ${kept} from other months stay on this phone.`
        : `${pending.fileName} has ${pending.fileRows.length} transactions and drops ${dropping} that are on this phone now. Importing replaces the ledger.`,
    ),
    kept ? null : el("p", { class: "sheet-copy" }, "An appended statement is usually longer, not shorter."),
    el(
      "div",
      { class: "sheet-actions" },
      el("button", { class: "update", "data-act": "confirm-replace", "data-autofocus": "true" }, kept ? "Update these months" : "Replace ledger"),
      el("button", { class: "quiet-btn", "data-act": "cancel-pending" }, "Keep current"),
    ),
  )
}

function monthSheet() {
  const months = monthsIn(state.ledger.rows)
  const saved = state.ledger.source === "file"
  return el(
    "div",
    {},
    sheetHead("Months"),
    el(
      "p",
      { class: "sheet-copy" },
      saved
        ? "These months are saved on this phone. Delete takes one month off this phone. The CSV file is left alone."
        : months.length > 1
          ? "The arrows move between months. Tap a month to open it."
          : "This ledger only has one month so far.",
    ),
    loadedMonths({ deletable: saved, jumpAll: months.length > 1 }),
    omittedNote(),
  )
}

function loadedMonths({ deletable, jumpAll }) {
  const months = [...monthsIn(state.ledger.rows)].reverse()
  return el(
    "div",
    { class: "month-list" },
    ...months.map((month) => monthRow(month, deletable)),
    jumpAll ? monthRow("all", false) : null,
  )
}

function monthRow(month, deletable) {
  const label = month === "all" ? "All months" : formatMonth(month)
  const selected = state.month === month
  return el(
    "div",
    { class: "month-row" },
    el(
      "button",
      {
        class: "month-jump",
        "data-act": "month-set",
        "data-month": month,
        "aria-selected": selected ? "true" : "false",
        "data-autofocus": selected ? "true" : null,
      },
      el("span", {}, label),
      el("span", { class: "month-option-count" }, month === "all" ? `${state.ledger.rows.length} transactions` : monthDetail(month)),
    ),
    deletable
      ? el(
          "button",
          { class: "textbtn month-delete", "data-act": "ask-drop-month", "data-month": month, "aria-label": `Delete ${label}` },
          "Delete",
        )
      : null,
  )
}

function monthDetail(month) {
  const rows = state.ledger.rows.filter((row) => row.date.startsWith(month))
  const noun = rows.length === 1 ? "transaction" : "transactions"
  const paise = rows.reduce((sum, row) => sum + row.paise, 0)
  return `${rows.length} ${noun} · ${formatINR(paise)}`
}

function omittedNote() {
  const months = state.ledger?.omittedMonths || []
  if (!months.length || state.ledger.source !== "file") return null
  const names = months.map((month) => formatMonth(month)).join(", ")
  return el("p", { class: "sheet-copy" }, `${names} ${months.length === 1 ? "is" : "are"} off this phone. Import a file that includes ${months.length === 1 ? "it" : "them"} to bring ${months.length === 1 ? "it" : "them"} back.`)
}

function dropMonthSheet() {
  const month = state.dropMonth
  const rows = state.ledger.rows.filter((row) => row.date.startsWith(month || ""))
  const label = month ? formatMonth(month) : "This month"
  const noun = rows.length === 1 ? "transaction" : "transactions"
  return el(
    "div",
    {},
    sheetHead(`Remove ${label}?`),
    el("p", { class: "sheet-copy" }, `${rows.length} ${noun} leave this phone. Other months stay. The CSV file is left alone.`),
    el(
      "div",
      { class: "sheet-actions" },
      el("button", { class: "danger", "data-act": "do-drop-month", "data-autofocus": "true" }, "Remove"),
      el("button", { class: "quiet-btn", "data-act": "cancel-clear" }, "Cancel"),
    ),
  )
}

function detailSheet() {
  const row = state.ledger.rows.find((item) => item.id === state.detailId)
  if (!row) return el("div", {}, sheetHead("Transaction"), el("p", {}, "That transaction is no longer in the ledger."))
  const facts = [
    ["Date", formatLong(row.date)],
    row.time ? ["Time", row.time] : null,
    ["Category", row.category],
    ["Bank", row.bankRaw && row.bankRaw !== row.bank ? `${row.bank} · filed as ${row.bankRaw}` : row.bank],
    ["Account", accountLabel(row.account) || "—"],
  ].filter(Boolean)
  return el(
    "div",
    {},
    sheetHead("Transaction"),
    el("p", { class: `detail-amount num ${row.paise < 0 ? "in" : row.invested ? "invested" : ""}` }, money(row.paise)),
    el("p", { class: "detail-merchant" }, row.merchant),
    row.invested ? el("p", { class: "tag" }, "Invested · not counted as spending") : null,
    el("dl", { class: "facts" }, ...facts.flatMap(([term, value]) => [el("dt", {}, term), el("dd", {}, value)])),
  )
}

function ledgerSheet() {
  const ledger = state.ledger
  if (state.confirm === "clear") {
    return el(
      "div",
      {},
      sheetHead("Remove the ledger?"),
      el("p", { class: "sheet-copy" }, "This deletes the copy saved on this phone. The CSV file itself is left alone."),
      el("div", { class: "sheet-actions" }, el("button", { class: "danger", "data-act": "do-clear", "data-autofocus": "true" }, "Remove"), el("button", { class: "quiet-btn", "data-act": "cancel-clear" }, "Cancel")),
    )
  }
  const saved = ledger.source === "file"
  return el(
    "div",
    {},
    sheetHead("On this phone"),
    saved
      ? el(
          "div",
          {},
          el("p", { class: "sheet-stat" }, `${ledger.rows.length} ${ledger.rows.length === 1 ? "transaction" : "transactions"}`),
          el("p", { class: "sheet-copy" }, ledger.fileName),
          ledger.importedAt ? el("p", { class: "sheet-copy" }, `Updated ${formatWhen(ledger.importedAt)}`) : null,
          loadedMonths({ deletable: true, jumpAll: false }),
          omittedNote(),
        )
      : el("p", { class: "sheet-copy" }, ledger.source === "sample" ? "No statement is saved yet. The numbers on screen are a sample." : "No statement is saved yet."),
    el("p", { class: "sheet-copy" }, "The ledger is stored in this browser, on this phone, and loads again when you reopen Daybook. It is not uploaded. When the CSV changes, tap Update. Months missing from the new file are kept."),
    ledger.skippedCount
      ? el(
          "div",
          { class: "skips" },
          el("p", {}, `${ledger.skippedCount} ${ledger.skippedCount === 1 ? "row was" : "rows were"} skipped last time.`),
          ...ledger.skipped.map((skip) => el("p", {}, `Line ${skip.line}: ${skip.reason}`)),
        )
      : null,
    el("button", { class: "update wide", "data-act": "update", "data-autofocus": "true" }, saved ? "Import a newer file" : "Import CSV"),
    saved ? el("button", { class: "textbtn danger-text", "data-act": "ask-clear" }, "Remove from this phone") : null,
  )
}

function sheetHead(title) {
  return el("div", { class: "sheet-head" }, el("h2", { id: "sheet-title" }, title), el("button", { class: "textbtn", "data-act": "close" }, "Close"))
}

function bubble(emoji, color) {
  return el("span", { class: "bubble emoji", style: `--c:${color}`, "aria-hidden": "true" }, emoji || "•")
}

function colorFor(key) {
  if (COLORS[key]) return COLORS[key]
  let hash = 0
  const text = key || ""
  for (let i = 0; i < text.length; i += 1) hash = (hash * 33 + text.charCodeAt(i)) >>> 0
  return PALETTE[hash % PALETTE.length]
}

function isIos() {
  const ua = navigator.userAgent
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
}

function isStandalone() {
  return window.navigator.standalone === true || window.matchMedia("(display-mode: standalone)").matches
}

function prefGet(key) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function prefSet(key, value) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* private mode can refuse storage */
  }
}

let toastTimer = 0
function toast(message) {
  const node = document.getElementById("toast")
  node.textContent = message
  node.classList.add("show")
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => node.classList.remove("show"), 3400)
}

function chevron(dir) {
  const d = dir === "left" ? "M14 6 L8 12 L14 18" : "M10 6 L16 12 L10 18"
  return svg("svg", { viewBox: "0 0 24 24", class: "chev", "aria-hidden": "true" }, svg("path", { d, fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round" }))
}

function houseIcon() {
  return svg("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, svg("path", { d: "M4 11.5 L12 5 L20 11.5 V20 H15.2 V14.2 H8.8 V20 H4 Z", fill: "none", stroke: "currentColor", "stroke-width": "1.7", "stroke-linejoin": "round" }))
}

function listIcon() {
  return svg("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, svg("path", { d: "M8 7 H20 M8 12 H20 M8 17 H20 M4.5 7 H5 M4.5 12 H5 M4.5 17 H5", fill: "none", stroke: "currentColor", "stroke-width": "1.7", "stroke-linecap": "round" }))
}

function budgetIcon() {
  return svg("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" }, svg("path", { d: "M4 4 H10 V10 H4 Z M14 4 H20 V10 H14 Z M4 14 H10 V20 H4 Z M14 14 H20 V20 H14 Z", fill: "none", stroke: "currentColor", "stroke-width": "1.7", "stroke-linejoin": "round", "stroke-linecap": "round" }))
}

function el(tag, attrs, ...kids) {
  const node = document.createElement(tag)
  fill(node, tag, attrs, kids)
  return node
}

function svg(tag, attrs, ...kids) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag)
  fill(node, tag, attrs, kids)
  return node
}

function fill(node, tag, attrs, kids) {
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue
    node.setAttribute(key, value === true ? "" : String(value))
  }
  if (tag === "button" && !node.hasAttribute("type")) node.setAttribute("type", "button")
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue
    node.append(kid instanceof Node ? kid : document.createTextNode(String(kid)))
  }
}
