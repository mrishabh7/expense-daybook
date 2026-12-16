import { addDays, fromISO } from "./format.js"

export function monthsIn(rows) {
  return [...new Set(rows.map((row) => row.date.slice(0, 7)).filter((key) => /^\d{4}-\d{2}$/.test(key)))].sort()
}

export function prevMonth(ym) {
  const [y, m] = ym.split("-").map(Number)
  const d = new Date(y, m - 2, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`
}

export function sumPaise(rows) {
  return rows.reduce((total, row) => total + row.paise, 0)
}

export function categoriesOf(rows) {
  const map = new Map()
  for (const row of rows) {
    let group = map.get(row.categoryKey)
    if (!group) {
      group = {
        key: row.categoryKey,
        name: row.category,
        emoji: row.emoji,
        paise: 0,
        count: 0,
      }
      map.set(row.categoryKey, group)
    }
    group.paise += row.paise
    group.count += 1
  }
  return [...map.values()].sort((a, b) => b.paise - a.paise || a.name.localeCompare(b.name))
}

export function daySpan(start, end) {
  const a = fromISO(start)
  const b = fromISO(end)
  const diff = Math.round((b.setHours(0, 0, 0, 0) - a.setHours(0, 0, 0, 0)) / 86400000)
  return diff + 1
}

function makeSeries(rows, month) {
  if (!rows.length) return []
  const dates = rows.map((row) => row.date).sort()
  const span = daySpan(dates[0], dates[dates.length - 1])
  const byMonth = month === "all" && span > 62
  const map = new Map()
  for (const row of rows) {
    const key = byMonth ? row.date.slice(0, 7) : row.date
    map.set(key, (map.get(key) || 0) + row.paise)
  }
  if (byMonth) {
    return [...map.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, paise]) => ({ date, paise }))
  }
  const out = []
  let cursor = dates[0]
  const end = dates[dates.length - 1]
  let guard = 0
  while (cursor <= end && guard < 4000) {
    out.push({ date: cursor, paise: map.get(cursor) || 0 })
    cursor = addDays(cursor, 1)
    guard += 1
  }
  return out
}

export function summarize(rows, month, mode) {
  const period = rows.filter((row) => month === "all" || row.date.startsWith(month))
  const spending = period.filter((row) => !row.invested)
  const invested = period.filter((row) => row.invested)
  const focus = mode === "all" ? period : spending
  const dates = focus.map((row) => row.date).sort()
  const span = dates.length ? daySpan(dates[0], dates[dates.length - 1]) : 0
  const totalPaise = sumPaise(focus)
  let prevKey = null
  let prevPaise = null
  if (month !== "all") {
    const key = prevMonth(month)
    const prevRows = rows.filter((row) => row.date.startsWith(key) && (mode === "all" || !row.invested))
    if (prevRows.length) {
      prevKey = key
      prevPaise = sumPaise(prevRows)
    }
  }
  const largest = focus.reduce((best, row) => (!best || row.paise > best.paise ? row : best), null)
  return {
    period,
    spending,
    invested,
    focus,
    spentPaise: sumPaise(spending),
    investedPaise: sumPaise(invested),
    totalPaise,
    count: focus.length,
    categories: categoriesOf(focus),
    investedCategories: categoriesOf(invested),
    largest,
    series: makeSeries(focus, month),
    dayCount: span,
    perDayPaise: span ? Math.round(totalPaise / span / 100) * 100 : null,
    prevKey,
    prevPaise,
  }
}

export function byBank(rows) {
  const map = new Map()
  for (const row of rows) {
    let bank = map.get(row.bankKey)
    if (!bank) {
      bank = {
        key: row.bankKey,
        name: row.bank,
        spent: 0,
        invested: 0,
        count: 0,
        accounts: new Map(),
      }
      map.set(row.bankKey, bank)
    }
    if (row.invested) bank.invested += row.paise
    else bank.spent += row.paise
    bank.count += 1
    const label = row.account || "—"
    let account = bank.accounts.get(label)
    if (!account) {
      account = { name: label, paise: 0, count: 0 }
      bank.accounts.set(label, account)
    }
    account.paise += row.paise
    account.count += 1
  }
  return [...map.values()]
    .map((bank) => ({
      key: bank.key,
      name: bank.name,
      spent: bank.spent,
      invested: bank.invested,
      total: bank.spent + bank.invested,
      count: bank.count,
      accounts: [...bank.accounts.values()].sort((a, b) => b.paise - a.paise),
    }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name))
}

export function sortedDesc(rows) {
  return [...rows].sort((a, b) => b.date.localeCompare(a.date) || b.index - a.index)
}

const INVESTING = /\binvest|\bmutual|\bnps\b|\bsip\b|\bppf\b|\bstock|\bgold\b|\bsgb\b/
const WANTS = /\btransport|\buber\b|\bola\b|\bcab\b|\bfuel\b|\bpetrol\b|\bmetro\b|\bdining\b|\brestaurant\b|\bcafe\b|\bshop(?:ping)?\b|\bai subscriptions?\b|\bentertain|\bmovie|\bgym\b|\bpersonal care\b|\bott\b/
const NEEDS = /\brent\b|\belectric|\bpower\b|\butilit|\bgrocer|\bkirana\b|\bmainten|\bhouse help\b|\brepair\b|\bhealth|\bmedic|\bpharma|\bhospital|\beducat|\bschool\b|\btuition\b|\binsurance\b|\bwifi\b|\bbroadband\b|\bwater\b|\bgas\b|\bemi\b|\bloan\b/

export function bucketFor(row) {
  const category = `${row?.category || ""} ${row?.categoryKey || ""}`.toLowerCase()
  if (row?.invested || INVESTING.test(category)) return "investing"
  if (/\bother non[\s-]+essentials?\b/.test(category)) return "wants"
  if (/\bother essentials?\b/.test(category)) return "needs"
  if (WANTS.test(category)) return "wants"
  if (NEEDS.test(category)) return "needs"
  return "other"
}

export function ruleSplit(rows, salaryPaise) {
  const totals = { needs: 0, investing: 0, wants: 0, other: 0 }
  for (const row of rows || []) {
    const key = bucketFor(row)
    totals[key] += row.paise
  }
  const salary = salaryPaise > 0 ? salaryPaise : 0
  const parts = [
    { key: "needs", label: "Needs", target: 50 },
    { key: "investing", label: "Investing", target: 30 },
    { key: "wants", label: "Wants", target: 20 },
  ].map((part) => {
    const paise = totals[part.key]
    const pct = salary > 0 ? Math.round((paise / salary) * 100) : null
    return { ...part, paise, pct }
  })
  return { parts, otherPaise: totals.other, salaryPaise: salary }
}

export function groupByDay(rows) {
  const groups = []
  for (const row of sortedDesc(rows)) {
    const last = groups[groups.length - 1]
    if (!last || last.date !== row.date) groups.push({ date: row.date, paise: row.paise, rows: [row] })
    else {
      last.rows.push(row)
      last.paise += row.paise
    }
  }
  return groups
}
