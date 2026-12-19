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
        rows: [],
      }
      map.set(row.categoryKey, group)
    }
    group.paise += row.paise
    group.count += 1
    group.rows.push(row)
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
  const buckets = { needs: [], investing: [], wants: [], other: [] }
  for (const row of rows || []) buckets[bucketFor(row)].push(row)
  const salary = salaryPaise > 0 ? salaryPaise : 0
  const parts = [
    { key: "needs", label: "Needs", target: 50 },
    { key: "investing", label: "Investing", target: 30 },
    { key: "wants", label: "Wants", target: 20 },
  ].map((part) => {
    const paise = sumPaise(buckets[part.key])
    const pct = salary ? paise * 100 / salary : null
    return { ...part, paise, pct, rows: buckets[part.key] }
  })
  const otherPaise = sumPaise(buckets.other)
  const groups = [...parts]
  if (buckets.other.length) {
    groups.push({ key: "other", label: "Other", paise: otherPaise, pct: salary ? otherPaise * 100 / salary : null, rows: buckets.other })
  }
  const spent = sumPaise(groups)
  const expenses = spent - sumPaise(buckets.investing)
  return {
    parts, groups, otherPaise, otherRows: buckets.other, salaryPaise: salary, spent, expenses,
    balance: salary ? salary - spent : null,
  }
}

// Reserve the unpaid part of each month's minimum before budgeting expenses.
// Investing more in one month cannot cover another month's commitment.
export function investmentPlan(investing, salaries) {
  const investedByMonth = new Map()
  for (const row of investing.rows) {
    const month = row.date.slice(0, 7)
    investedByMonth.set(month, (investedByMonth.get(month) || 0) + row.paise)
  }
  let minimum = 0
  let reserved = 0
  let met = 0
  let salary = 0
  for (const [month, amount] of salaries) {
    if (amount <= 0) return null
    const target = Math.ceil(amount * investing.target / 100)
    const paid = investedByMonth.get(month) || 0
    salary += amount
    minimum += target
    reserved += Math.max(0, target - paid)
    if (paid >= target) met++
  }
  if (!salary) return null
  return { minimum, reserved, met, months: salaries.size, spendingBudget: salary - investing.paise - reserved }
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
