export function fromISO(iso) {
  const [y, m, d] = String(iso || "").split("-").map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}

function asDate(iso) {
  const text = String(iso || "")
  const dt = fromISO(text.length === 7 ? `${text}-01` : text)
  return Number.isNaN(dt.getTime()) ? null : dt
}

export function toISO(dt) {
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`
}

export function addDays(iso, n) {
  const dt = fromISO(iso)
  dt.setDate(dt.getDate() + n)
  return toISO(dt)
}

export function inrParts(paise) {
  const neg = paise < 0
  const abs = Math.abs(paise)
  const rupees = Math.trunc(abs / 100)
  const frac = abs % 100
  const body = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(rupees)
  return { neg, body, frac: frac ? String(frac).padStart(2, "0") : "" }
}

export function formatINR(paise) {
  const p = inrParts(paise)
  const core = `₹${p.body}${p.frac ? `.${p.frac}` : ""}`
  return p.neg ? `−${core}` : core
}

export function formatDay(iso) {
  const dt = asDate(iso)
  if (!dt) return String(iso || "")
  if (String(iso).length === 7) {
    return new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric" }).format(dt)
  }
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(dt)
}

export function formatLong(iso) {
  const dt = asDate(iso)
  if (!dt) return String(iso || "")
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(dt)
}

export function formatMonth(ym) {
  if (ym === "all") return "All months"
  const [y, m] = ym.split("-").map(Number)
  return new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric" }).format(new Date(y, m - 1, 1))
}

export function formatMonthName(ym) {
  const [y, m] = ym.split("-").map(Number)
  return new Intl.DateTimeFormat("en-IN", { month: "long" }).format(new Date(y, m - 1, 1))
}

export function formatWhen(ts) {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(ts))
}

export function accountLabel(account) {
  const a = String(account ?? "").trim()
  if (!a) return ""
  if (/^\d{3,6}$/.test(a)) return `Card ••${a.slice(-4)}`
  return a
}
