const TRAIL = (() => {
  try {
    return new RegExp(
      "^(.*?)(?:\\s+)(\\p{Extended_Pictographic}(?:\\uFE0F|\\u200D\\p{Extended_Pictographic}|\\p{Emoji_Modifier})*)$",
      "u",
    )
  } catch {
    return null
  }
})()

const BANK_ALIASES = new Map([
  ["scapia fed", "Scapia"],
  ["scapia federal", "Scapia"],
  ["scapia", "Scapia"],
])

const EMOJI_HINTS = [
  [/groc|kirana|vegetable/, "🛒"],
  [/transport|uber|ola|cab|fuel|petrol|metro/, "🚖"],
  [/health|medic|pharma|hospital|doctor/, "🩺"],
  [/educat|school|tuition/, "🧑‍🏫"],
  [/dining|restaurant|cafe|food/, "🌮"],
  [/invest|mutual|\bnps\b|\bsip\b/, "📈"],
  [/maint|repair/, "🚧"],
  [/rent/, "🏡"],
  [/shop/, "🛍️"],
  [/movie|entertain/, "💻"],
  [/electric|power|utility/, "💡"],
]

export function parseAmount(raw) {
  let s = String(raw ?? "").trim()
  if (!s || s === "-" || s === "—") return null
  let neg = false
  if (s.startsWith("(") && s.endsWith(")")) {
    neg = true
    s = s.slice(1, -1).trim()
  }
  s = s.replace(/₹|\u20b9|rs\.?|inr/gi, "").trim()
  if (s.startsWith("+")) s = s.slice(1).trim()
  if (s.startsWith("-")) {
    neg = !neg
    s = s.slice(1).trim()
  }
  s = s.replace(/\s/g, "")
  if (!s) return null
  const hasDot = s.includes(".")
  const hasComma = s.includes(",")
  if (hasDot && hasComma) s = s.replace(/,/g, "")
  else if (hasComma && !hasDot) {
    if (/,\d{1,2}$/.test(s) && s.split(",").length === 2) s = s.replace(",", ".")
    else s = s.replace(/,/g, "")
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null
  const n = Number(s)
  if (!Number.isFinite(n)) return null
  const paise = Math.round(n * 100)
  return neg ? -paise : paise
}

const MONTH_INDEX = new Map([
  ["jan", 1],
  ["feb", 2],
  ["mar", 3],
  ["apr", 4],
  ["may", 5],
  ["jun", 6],
  ["jul", 7],
  ["aug", 8],
  ["sep", 9],
  ["oct", 10],
  ["nov", 11],
  ["dec", 12],
])

function monthNumber(name) {
  return MONTH_INDEX.get(String(name || "").slice(0, 3).toLowerCase()) || 0
}

function yearNumber(raw) {
  let year = +raw
  if (year < 100) year += 2000
  return year
}

export function parseDate(raw) {
  let s = String(raw ?? "").trim()
  if (!s) return null
  s = s.replace(/[T ]\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:\s*[AP]M)?(?:Z|[+-]\d{2}:?\d{2})?$/i, "").trim()
  s = s.replace(/,/g, " ").replace(/\s+/g, " ")
  let m
  if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s))) return validDate(+m[1], +m[2], +m[3])
  if ((m = /^(\d{4})[\/.](\d{1,2})[\/.](\d{1,2})$/.exec(s))) return validDate(+m[1], +m[2], +m[3])
  if ((m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2}|\d{4})$/.exec(s))) return validDate(yearNumber(m[3]), +m[2], +m[1])
  if ((m = /^(\d{1,2}) (\d{1,2}) (\d{2}|\d{4})$/.exec(s))) return validDate(yearNumber(m[3]), +m[2], +m[1])
  if ((m = /^(\d{1,2})[ \-]([A-Za-z]{3,9})[ \-](\d{2}|\d{4})$/.exec(s))) {
    const month = monthNumber(m[2])
    if (!month) return null
    return validDate(yearNumber(m[3]), month, +m[1])
  }
  if ((m = /^([A-Za-z]{3,9}) (\d{1,2}) (\d{2}|\d{4})$/.exec(s))) {
    const month = monthNumber(m[1])
    if (!month) return null
    return validDate(yearNumber(m[3]), month, +m[2])
  }
  return null
}

function validDate(y, mo, d) {
  if (y < 1970 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null
  const dt = new Date(y, mo - 1, d)
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`
}

export function splitCategory(raw) {
  let s = String(raw ?? "").trim().replace(/_/g, " ").replace(/\s+/g, " ")
  if (!s) return { category: "Other", emoji: "•" }
  if (TRAIL) {
    const m = s.match(TRAIL)
    if (m) {
      return { category: m[1].trim() || "Other", emoji: m[2] }
    }
  }
  return { category: s, emoji: fallbackEmoji(s) }
}

function fallbackEmoji(category) {
  const c = category.toLowerCase()
  for (const [re, emoji] of EMOJI_HINTS) {
    if (re.test(c)) return emoji
  }
  return "•"
}

function investedCategory(category) {
  return /\binvest|\bmutual|\bnps\b|\bsip\b/i.test(category)
}

function normalizeBank(raw) {
  const bankRaw = String(raw ?? "").trim().replace(/\s+/g, " ")
  if (!bankRaw) return { bank: "Unknown", bankKey: "unknown", bankRaw: "" }
  const bank = BANK_ALIASES.get(bankRaw.toLowerCase()) || bankRaw
  return { bank, bankKey: bank.toLowerCase(), bankRaw }
}

function tidy(s) {
  return String(s ?? "").trim().replace(/\s+/g, " ")
}

export function parseCsv(text) {
  const src = String(text ?? "").replace(/^\uFEFF/, "")
  const delim = detectDelimiter(src)
  const rows = []
  let row = []
  let cell = ""
  let i = 0
  let quoted = false
  while (i < src.length) {
    const c = src[i]
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i += 2
          continue
        }
        quoted = false
        i += 1
        continue
      }
      cell += c
      i += 1
      continue
    }
    if (c === '"') {
      quoted = true
      i += 1
      continue
    }
    if (c === delim) {
      row.push(cell)
      cell = ""
      i += 1
      continue
    }
    if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i += 1
      row.push(cell)
      rows.push(row)
      row = []
      cell = ""
      i += 1
      continue
    }
    cell += c
    i += 1
  }
  if (cell.length || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

function detectDelimiter(text) {
  let line = ""
  let quoted = false
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i]
    if (c === '"') {
      quoted = !quoted
      line += c
      continue
    }
    if (!quoted && (c === "\n" || c === "\r")) break
    line += c
  }
  const score = (d) => {
    let n = 0
    let q = false
    for (const c of line) {
      if (c === '"') q = !q
      else if (!q && c === d) n += 1
    }
    return n
  }
  const comma = score(",")
  const semi = score(";")
  const tab = score("\t")
  if (tab > comma && tab >= semi) return "\t"
  if (semi > comma) return ";"
  return ","
}

function normHeader(value) {
  return value.trim().toLowerCase().replace(/\s+/g, " ").replace(/\s*\/\s*/g, "/")
}

function findCol(headers, names) {
  for (const name of names) {
    const i = headers.indexOf(name)
    if (i >= 0) return i
  }
  return -1
}

function cell(row, index) {
  if (index < 0) return ""
  return tidy(row[index] ?? "")
}

export function parseLedger(text) {
  if (typeof text !== "string" || !text.trim()) {
    return { ok: false, error: "That file is empty." }
  }
  if (text.length > 5_000_000) {
    return { ok: false, error: "That file is too large to read on this phone." }
  }
  const table = parseCsv(text)
  let headerAt = -1
  let cols = null
  const limit = Math.min(table.length, 25)
  for (let i = 0; i < limit; i += 1) {
    const headers = table[i].map(normHeader)
    const amount = findCol(headers, ["amount", "amt", "debit", "withdrawal", "value"])
    const date = findCol(headers, ["date", "txn date", "transaction date", "posted date"])
    if (amount >= 0 && date >= 0) {
      headerAt = i
      cols = {
        amount,
        date,
        merchant: findCol(headers, ["merchant", "description", "payee", "narration", "particulars"]),
        category: findCol(headers, ["category", "ref", "tag", "head"]),
        bank: findCol(headers, ["bank"]),
        account: findCol(headers, ["card/account", "account", "card", "card account"]),
        time: findCol(headers, ["time"]),
      }
      break
    }
  }
  if (!cols) return { ok: false, error: "Couldn't find Amount and Date columns." }

  const skipped = []
  const draft = []
  for (let i = headerAt + 1; i < table.length; i += 1) {
    const row = table[i]
    const amountRaw = cell(row, cols.amount)
    const dateRaw = cell(row, cols.date)
    const merchantRaw = cell(row, cols.merchant)
    const categoryRaw = cell(row, cols.category)
    const bankRaw = cell(row, cols.bank)
    const accountRaw = cell(row, cols.account)
    const timeRaw = cell(row, cols.time)
    if (!amountRaw && !dateRaw && !merchantRaw && !categoryRaw && !bankRaw) continue
    const paise = parseAmount(amountRaw)
    if (paise == null) {
      skipped.push({ line: i + 1, reason: "Unreadable amount" })
      continue
    }
    const date = parseDate(dateRaw)
    if (!date) {
      skipped.push({ line: i + 1, reason: "Unreadable date" })
      continue
    }
    const { category, emoji } = splitCategory(categoryRaw)
    const merchant = merchantRaw || "Unknown"
    const bank = normalizeBank(bankRaw)
    const account = accountRaw
    const item = {
      index: draft.length,
      date,
      time: /^\d{1,2}:\d{2}/.test(timeRaw) ? timeRaw : "",
      paise,
      merchant,
      category,
      categoryKey: category.toLowerCase(),
      emoji,
      invested: investedCategory(category),
      account,
      ...bank,
    }
    item.sig = [item.date, item.paise, item.bankKey, item.account.toLowerCase(), item.merchant, item.categoryKey].join("\u001f")
    draft.push(item)
  }
  if (draft.length > 10000) {
    return { ok: false, error: "That file has more than 10,000 transactions." }
  }
  const rows = draft.map((item, index) => ({ ...item, index, id: `r${index}` }))
  return { ok: true, rows, skipped }
}

function reindex(rows) {
  return [...rows]
    .sort((a, b) => a.date.localeCompare(b.date) || a.index - b.index)
    .map((row, index) => ({ ...row, index, id: `r${index}` }))
}

export function textFromLaunchHash(hash) {
  const raw = String(hash || "")
  let mode = ""
  let body = ""
  if (raw.startsWith("#b64=")) {
    mode = "b64"
    body = raw.slice(5)
  } else if (raw.startsWith("#import=")) {
    mode = "text"
    body = raw.slice(8)
  } else return null
  if (!body) return { ok: false, error: "That refresh link was empty." }
  if (body.length > 6_000_000) return { ok: false, error: "That file is too large to open from a link." }
  try {
    const decoded = decodeURIComponent(body)
    const text = mode === "b64" ? decodeBase64Utf8(decoded) : decoded
    if (!text.trim()) return { ok: false, error: "That refresh link was empty." }
    return { ok: true, text }
  } catch {
    return { ok: false, error: "Couldn't read that refresh link." }
  }
}

function decodeBase64Utf8(value) {
  const clean = String(value || "").replace(/\s/g, "")
  const bin = atob(clean)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)
  return new TextDecoder().decode(bytes)
}

export function withoutMonths(rows, months) {
  const skip = new Set(months || [])
  return reindex((rows || []).filter((row) => !skip.has(String(row.date || "").slice(0, 7))))
}

export function mergeByMonth(prev, next) {
  if (!prev?.length) return reindex(next)
  const monthOf = (row) => row.date.slice(0, 7)
  const nextMonths = new Set(next.map(monthOf))
  const covers = prev.every((row) => nextMonths.has(monthOf(row)))
  if (covers) return reindex(next)
  const kept = prev.filter((row) => !nextMonths.has(monthOf(row)))
  return reindex([...kept, ...next])
}

export function diffRows(prev, next) {
  const count = (list) => {
    const map = new Map()
    for (const row of list) map.set(row.sig, (map.get(row.sig) || 0) + 1)
    return map
  }
  const before = count(prev)
  const after = count(next)
  let added = 0
  let removed = 0
  for (const [key, n] of after) {
    const d = n - (before.get(key) || 0)
    if (d > 0) added += d
  }
  for (const [key, n] of before) {
    const d = n - (after.get(key) || 0)
    if (d > 0) removed += d
  }
  let appended = null
  if (removed === 0 && next.length >= prev.length) {
    let samePrefix = true
    for (let i = 0; i < prev.length; i += 1) {
      if (prev[i].sig !== next[i].sig) {
        samePrefix = false
        break
      }
    }
    if (samePrefix) appended = next.length - prev.length
  }
  return { added, removed, appended, prevCount: prev.length }
}

export function markNew(prev, next) {
  const counts = new Map()
  for (const row of prev) counts.set(row.sig, (counts.get(row.sig) || 0) + 1)
  const running = new Map()
  const ids = new Set()
  for (const row of next) {
    const n = (running.get(row.sig) || 0) + 1
    running.set(row.sig, n)
    if (n > (counts.get(row.sig) || 0)) ids.add(row.id)
  }
  return ids
}
