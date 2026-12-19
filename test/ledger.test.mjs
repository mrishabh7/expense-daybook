import assert from "node:assert/strict"
import test from "node:test"
import { diffRows, markNew, mergeByMonth, parseAmount, parseDate, parseLedger, textFromLaunchHash, withoutMonths } from "../js/csv.js"
import { formatDay, formatINR } from "../js/format.js"
import { sampleCsv } from "../js/sample.js"
import { investmentPlan, bucketFor, categoriesOf, daySpan, monthsIn, ruleSplit, summarize } from "../js/stats.js"

test("dates are day, then month", () => {
  assert.equal(parseDate("01-12-2026"), "2026-12-01")
  assert.equal(parseDate("03/12/26"), "2026-12-03")
  assert.equal(parseDate("06/12/2026"), "2026-12-06")
  assert.equal(parseDate("2026-12-06"), "2026-12-06")
  assert.equal(parseDate("2026/12/06"), "2026-12-06")
  assert.equal(parseDate("06-12-2026 09:15"), "2026-12-06")
  assert.equal(parseDate("2026-12-06T14:30:00.000Z"), "2026-12-06")
  assert.equal(parseDate("06 Dec 2026"), "2026-12-06")
  assert.equal(parseDate("06-Dec-2026"), "2026-12-06")
  assert.equal(parseDate("Dec 6, 2026"), "2026-12-06")
  assert.equal(parseDate("31-02-2026"), null)
  assert.equal(parseDate("03/13/26"), null)
})

test("amounts keep paise and Indian grouping", () => {
  assert.equal(parseAmount("18.75"), 1875)
  assert.equal(parseAmount("9999.50"), 999950)
  assert.equal(parseAmount("1,23,456"), 12345600)
  assert.equal(parseAmount("₹1,200.50"), 120050)
  assert.equal(parseAmount("(40)"), -4000)
  assert.equal(parseAmount(""), null)
  assert.equal(formatINR(10050), "₹100.50")
  assert.equal(formatINR(1234567), "₹12,345.67")
  assert.equal(formatINR(4262000), "₹42,620")
  assert.equal(formatINR(-4000), "−₹40")
})

test("statement shape: emoji categories, card numbers, bank aliases", () => {
  const csv = [
    "Notes from a download",
    "Bank,Card/Account,Amount,Date,Time,Merchant,Ref",
    "North,Manual,250,01-12-2026,,Weekly Market,Groceries 🛒",
    "Harbor,7788,18.75,03/12/26,,City Metro,Transportation 🚖",
    "Scapia Federal,Manual,10,02-12-2026,,Cafe North,Dining Out 🌮",
    "Scapia Fed,Scapia,20,02-12-2026,,Index Fund,Investments_MF 📈",
    "North,Manual,30,02-12-2026,,Northwind School,Child's Education 🧑‍🏫",
    "North,Manual,5,02-12-2026,,Pension,Investments_NPS 📈",
    "Harbor,\"4242\",\"1,250.00\",04-12-2026,,\"Market, Weekly\",Shopping 🛍️",
    "North,Manual,nope,05-12-2026,,Broken,Rent 🏡",
    "North,Manual,12,not-a-date,,Broken,Rent 🏡",
  ].join("\n")
  const parsed = parseLedger(`\uFEFF${csv}`)
  assert.equal(parsed.ok, true)
  assert.equal(parsed.rows.length, 7)
  const pension = parsed.rows.find((row) => row.merchant === "Pension")
  assert.equal(pension.invested, true)
  assert.equal(pension.category, "Investments NPS")
  assert.equal(parsed.skipped.length, 2)
  const edu = parsed.rows.find((row) => row.categoryKey === "child's education")
  assert.equal(edu.category, "Child's Education")
  assert.equal(edu.emoji, "🧑‍🏫")
  const fund = parsed.rows.find((row) => row.merchant === "Index Fund")
  assert.equal(fund.invested, true)
  assert.equal(fund.category, "Investments MF")
  assert.equal(fund.bank, "Scapia")
  assert.equal(fund.bankRaw, "Scapia Fed")
  assert.equal(parsed.rows.find((row) => row.merchant === "Cafe North").bankRaw, "Scapia Federal")
  const shop = parsed.rows.find((row) => row.category === "Shopping")
  assert.equal(shop.merchant, "Market, Weekly")
  assert.equal(shop.paise, 125000)
  assert.equal(shop.emoji, "🛍️")
  const metro = parsed.rows.find((row) => row.merchant === "City Metro")
  assert.equal(metro.paise, 1875)
  assert.equal(metro.date, "2026-12-03")
})

test("re-importing a longer file reports the appended rows", () => {
  const base = parseLedger("Amount,Date,Merchant,Category\n10,01-12-2026,Cafe,Dining\n20,02-12-2026,Metro,Transport\n").rows
  const next = parseLedger("Amount,Date,Merchant,Category\n10,01-12-2026,Cafe,Dining\n20,02-12-2026,Metro,Transport\n30,03-12-2026,Rent,Rent\n").rows
  const diff = diffRows(base, next)
  assert.equal(diff.appended, 1)
  assert.equal(diff.removed, 0)
  const fresh = markNew(base, next)
  assert.deepEqual([...fresh], ["r2"])
  assert.equal(diffRows(base, base).added, 0)
  const shorter = diffRows(next, base)
  assert.equal(shorter.removed, 1)
  assert.equal(shorter.appended, null)
})

test("duplicate rows stay distinct", () => {
  const parsed = parseLedger("Amount,Date,Merchant\n40,01-12-2026,Metro\n40,01-12-2026,Metro\n")
  assert.equal(parsed.rows.length, 2)
  assert.equal(parsed.rows[0].id, "r0")
  assert.equal(parsed.rows[1].id, "r1")
  assert.equal(parsed.rows[0].sig, parsed.rows[1].sig)
})

test("sample ledger separates spending and investments", () => {
  const parsed = parseLedger(sampleCsv(new Date(2026, 11, 6)))
  assert.equal(parsed.ok, true)
  assert.equal(parsed.rows.length, 18)
  const sum = summarize(parsed.rows, "2026-12", "spending")
  assert.equal(sum.spentPaise, 4262000)
  assert.equal(sum.investedPaise, 1500000)
  assert.equal(sum.totalPaise, 4262000)
  assert.equal(sum.dayCount, 6)
  const all = summarize(parsed.rows, "2026-12", "all")
  assert.equal(all.totalPaise, 5762000)
  assert.equal(daySpan("2026-12-01", "2026-12-06"), 6)
})

test("importing one month keeps the other months", () => {
  const october = parseLedger("Amount,Date,Merchant\n10,01-10-2026,Market,Groceries\n20,02-10-2026,Cafe,Dining\n").rows
  const december = parseLedger("Amount,Date,Merchant\n30,06-12-2026,Rent,Rent\n").rows
  const merged = mergeByMonth(october, december)
  assert.deepEqual(monthsIn(merged), ["2026-10", "2026-12"])
  assert.equal(merged.filter((row) => row.date.startsWith("2026-10")).length, 2)
  assert.equal(merged.find((row) => row.merchant === "Rent").date, "2026-12-06")
  const full = parseLedger("Amount,Date,Merchant\n10,01-10-2026,Market,Groceries\n30,06-12-2026,Rent,Rent\n").rows
  const replaced = mergeByMonth(merged, full)
  assert.equal(replaced.length, 2)
  assert.equal(replaced.some((row) => row.merchant === "Cafe"), false)
})

test("needs, investing, and wants follow 50 30 20 of salary", () => {
  const row = (category, rupees, invested = false) => ({
    category,
    categoryKey: category.toLowerCase(),
    invested,
    paise: rupees * 100,
  })
  assert.equal(bucketFor(row("Groceries", 1)), "needs")
  assert.equal(bucketFor(row("Rent", 1)), "needs")
  assert.equal(bucketFor(row("Child's Education", 1)), "needs")
  assert.equal(bucketFor(row("Dining Out", 1)), "wants")
  assert.equal(bucketFor(row("Transportation", 1)), "wants")
  assert.equal(bucketFor(row("Entertainment/Movies", 1)), "wants")
  assert.equal(bucketFor(row("Investments MF", 1, true)), "investing")
  assert.equal(bucketFor(row("Gifts", 1)), "other")
  const rule = ruleSplit(
    [row("Rent", 50000), row("Investments MF", 30000, true), row("Dining Out", 20000), row("Gifts", 5000)],
    10000000,
  )
  assert.equal(rule.parts.find((part) => part.key === "needs").pct, 50)
  assert.equal(rule.parts.find((part) => part.key === "investing").pct, 30)
  assert.equal(rule.parts.find((part) => part.key === "wants").pct, 20)
  assert.equal(rule.otherPaise, 500000)
})

test("a refresh link carries the csv and then can be discarded", () => {
  const csv = "Amount,Date,Merchant\n10,01-12-2026,Cafe\n"
  const b64 = Buffer.from(csv, "utf8").toString("base64")
  const linked = textFromLaunchHash(`#b64=${encodeURIComponent(b64)}`)
  assert.equal(linked.ok, true)
  assert.equal(linked.text, csv)
  const plain = textFromLaunchHash(`#import=${encodeURIComponent(csv)}`)
  assert.equal(plain.text, csv)
  assert.equal(textFromLaunchHash("#home"), null)
  assert.equal(textFromLaunchHash("#b64=").ok, false)
})

test("one month can be removed without the others", () => {
  const rows = parseLedger("Amount,Date,Merchant\n10,01-10-2026,October\n20,06-12-2026,December\n30,07-12-2026,December 2\n").rows
  const left = withoutMonths(rows, ["2026-12"])
  assert.equal(left.length, 1)
  assert.equal(left[0].merchant, "October")
  assert.equal(left[0].id, "r0")
  assert.deepEqual(monthsIn(left), ["2026-10"])
})

test("a long ledger can show every month without a bad date", () => {
  const csv = [
    "Amount,Date,Merchant",
    "10,04-10-2026,October",
    "20,12-11-2026,November",
    "30,06-12-2026,December",
    "40,02-01-2027,January",
  ].join("\n")
  const rows = parseLedger(csv).rows
  const sum = summarize(rows, "all", "all")
  assert.ok(sum.series.length >= 2)
  assert.match(formatDay(sum.series[0].date), /2026/)
  assert.equal(sum.totalPaise, 10000)
})

test("semicolon files and a missing header", () => {
  const parsed = parseLedger("Amount;Date;Merchant\n15;01-01-2026;Cafe\n")
  assert.equal(parsed.rows.length, 1)
  assert.equal(parsed.rows[0].paise, 1500)
  const bad = parseLedger("hello,world\nno,columns\n")
  assert.equal(bad.ok, false)
})


test("other essentials and non-essentials map to the correct budget buckets", () => {
  assert.equal(bucketFor({ category: "Other Essentials" }), "needs")
  assert.equal(bucketFor({ category: "Other Non-Essentials" }), "wants")
  assert.equal(bucketFor({ category: "Other Non Essentials" }), "wants")
  assert.equal(bucketFor({ category: "Other" }), "other")
})

test("tracker references for house help, shopping and AI subscriptions use the right buckets", () => {
  const { rows } = parseLedger([
    "Amount,Date,Merchant,Ref",
    "100,01-01-2026,Home,House help 🧑‍🍳",
    "200,01-01-2026,Store,Shopping 🛍️",
    "300,01-01-2026,Service,AI Subscriptions 🤖",
  ].join("\n"))
  assert.deepEqual(rows.map(bucketFor), ["needs", "wants", "wants"])
  assert.equal(ruleSplit(rows, 100000).otherPaise, 0)
})

test("categories combine banks, keep transactions and net out refunds", () => {
  const { rows } = parseLedger([
    "Bank,Amount,Date,Merchant,Ref",
    "A,200,01-12-2026,Market,Groceries",
    "B,65.50,02-12-2026,Cafe,Dining Out",
    "B,-50,03-12-2026,Refund,groceries",
    "A,100,04-12-2026,Fund,Investments MF",
    "B,25,30-11-2026,Market,Groceries",
  ].join("\n"))
  const december = rows.filter((row) => row.date.startsWith("2026-12"))
  const groups = categoriesOf(december)
  assert.deepEqual(groups.map((g) => [g.name, g.paise, g.count]), [
    ["Groceries", 15000, 2],
    ["Investments MF", 10000, 1],
    ["Dining Out", 6550, 1],
  ])
  assert.deepEqual(groups[0].rows.map((r) => r.merchant), ["Market", "Refund"])
  assert.equal(categoriesOf(rows)[0].paise, 17500)
  assert.deepEqual(categoriesOf([]), [])
})

test("budget groups contain the exact payments behind the Home totals", () => {
  const { rows } = parseLedger([
    "Bank,Amount,Date,Merchant,Ref",
    "A,500,01-12-2026,Flat,Rent",
    "B,110,02-12-2026,Market,Groceries",
    "A,-10,03-12-2026,Refund,Shopping",
    "B,150,04-12-2026,Store,Shopping",
    "A,300,05-12-2026,Fund,Investments MF",
    "B,80,06-12-2026,Metal,Gold",
    "B,25,07-12-2026,Gift,Gifts",
  ].join("\n"))
  const split = ruleSplit(rows, 100000)
  assert.deepEqual(split.parts.map((p) => [p.key, p.paise, p.pct, p.rows.map((r) => r.merchant)]), [
    ["needs", 61000, 61, ["Flat", "Market"]],
    ["investing", 38000, 38, ["Fund", "Metal"]],
    ["wants", 14000, 14, ["Refund", "Store"]],
  ])
  assert.deepEqual(split.otherRows, [rows[6]])
  assert.equal(split.otherPaise, 2500)
  assert.deepEqual(ruleSplit([], 0).parts.map((p) => p.rows), [[], [], []])
})

test("budget subcategories reconcile to each group across banks and refunds", () => {
  const { rows } = parseLedger([
    "Bank,Amount,Date,Merchant,Ref",
    "A,90,01-12-2026,Market,Groceries",
    "B,50,02-12-2026,Shop,groceries",
    "A,500,03-12-2026,Flat,Rent",
    "B,-10,04-12-2026,Refund,Groceries",
    "B,40,05-12-2026,Cafe,Dining Out",
    "B,150,06-12-2026,Fund,Investments MF",
  ].join("\n"))
  const { parts } = ruleSplit(rows, 100000)
  const groups = parts.map((part) => categoriesOf(part.rows))
  assert.deepEqual(groups.map((cats) => cats.map((c) => [c.name, c.paise, c.count])), [
    [["Rent", 50000, 1], ["Groceries", 13000, 3]],
    [["Investments MF", 15000, 1]],
    [["Dining Out", 4000, 1]],
  ])
  assert.deepEqual(groups[0][1].rows.map((r) => r.merchant), ["Market", "Shop", "Refund"])
  groups.forEach((cats, i) => {
    assert.equal(cats.reduce((sum, c) => sum + c.paise, 0), parts[i].paise)
  })
})

test("salary shares stay comparable when total payments exceed salary", () => {
  const split = ruleSplit([
    { category: "Rent", paise: 5500 },
    { category: "Investments", paise: 4000 },
    { category: "Shopping", paise: 1500 },
  ], 10000)
  assert.equal(split.spent, 11000)
  assert.equal(split.expenses, 7000)
  assert.equal(split.balance, -1000)
  assert.deepEqual(split.groups.map((s) => s.pct), [55, 40, 15])
  assert.deepEqual(split.parts.map((s) => s.target), [50, 30, 20])
})

test("unclassified expenses and refunds affect spending, investments affect final balance", () => {
  const split = ruleSplit([
    { category: "Rent", paise: 5001 },
    { category: "Gold", paise: 2999 },
    { category: "Dining", paise: -200 },
    { category: "Gift", paise: 1000 },
  ], 10000)
  assert.deepEqual(split.groups.map((g) => g.pct), [50.01, 29.99, -2, 10])
  assert.equal(split.expenses, 5801)
  assert.equal(split.balance, 1200)
})

test("salary comparisons require income and handle exact balance and excess expenses", () => {
  const rows = [{ category: "Rent", paise: 12000 }]
  const missing = ruleSplit(rows, 0)
  assert.equal(missing.balance, null)
  assert.ok(missing.groups.every((g) => g.pct === null))
  assert.equal(ruleSplit(rows, 12000).balance, 0)
  assert.equal(ruleSplit(rows, 10000).groups[0].pct, 120)
  assert.equal(ruleSplit([], 10000).balance, 10000)
})

function planFor(salaries, payments) {
  const rows = payments.map(([month, paise]) => ({ date: month + "-01", category: "Investments", paise }))
  const rule = ruleSplit(rows, salaries.reduce((sum, [, amount]) => sum + amount, 0))
  return investmentPlan(rule.parts.find((p) => p.key === "investing"), new Map(salaries))
}

test("30% is a floor and higher investments reduce the spending budget", () => {
  const salaries = [["2026-01", 10000]]
  for (const [paid, reserved, budget] of [[0, 3000, 7000], [2999, 1, 7000], [3000, 0, 7000], [4000, 0, 6000]]) {
    const plan = planFor(salaries, [["2026-01", paid]])
    assert.equal(plan.minimum, 3000)
    assert.equal(plan.reserved, reserved)
    assert.equal(plan.met, Number(paid >= 3000))
    assert.equal(plan.spendingBudget, budget)
  }
})

test("excess investments in one month do not hide a shortfall in another", () => {
  const plan = planFor([["2026-01", 10000], ["2026-02", 20000]], [
    ["2026-01", 4000], ["2026-01", 2000], ["2026-02", 4000],
  ])
  assert.deepEqual(plan, { minimum: 9000, reserved: 2000, met: 1, months: 2, spendingBudget: 18000 })
})

test("the minimum rounds up to a paise and requires salary for every month", () => {
  assert.equal(planFor([["2026-01", 10001]], []).minimum, 3001)
  assert.equal(planFor([["2026-01", 10000], ["2026-02", 0]], []), null)
  assert.equal(planFor([], []), null)
})
