function pad(n) {
  return String(n).padStart(2, "0")
}

export function sampleCsv(now = new Date()) {
  const year = now.getFullYear()
  const month = now.getMonth()
  const dim = new Date(year, month + 1, 0).getDate()
  const cap = Math.min(dim, now.getDate())
  const day = (n) => ((n - 1) % cap) + 1
  const dmy = (n) => `${pad(day(n))}-${pad(month + 1)}-${year}`
  const slash = (n) => `${pad(day(n))}/${pad(month + 1)}/${String(year).slice(2)}`
  const earlier = (offset, dayOfMonth) => {
    const dt = new Date(year, month - offset, 1)
    return `${pad(dayOfMonth)}-${pad(dt.getMonth() + 1)}-${dt.getFullYear()}`
  }
  const lines = [
    "Bank,Card/Account,Amount,Date,Time,Merchant,Ref",
    `North Bank,Manual,28000,${dmy(1)},,Harbor Rent,Rent 🏡`,
    `North Bank,Manual,8500,${dmy(2)},,Northwind School,Child's Education 🧑‍🏫`,
    `North Bank,Manual,15000,${dmy(2)},,Index Fund,Investments_MF 📈`,
    `Harbor Card,4242,640,${dmy(2)},,Corner Pharmacy,Healthcare 🩺`,
    `Harbor Card,4242,1860,${dmy(3)},,Weekly Market,Groceries 🛒`,
    `Harbor Card,4242,55,${dmy(3)},,City Metro,Transportation 🚖`,
    `Harbor Card,4242,280,${dmy(3)},,Blue Kettle,Dining Out 🌮`,
    `North Bank,Manual,890,${slash(4)},,Grid Power,Electricity 💡`,
    `North Bank,Manual,1200,${dmy(4)},,Hardware Lane,House Maintenance 🚧`,
    `Harbor Card,4242,420,${dmy(4)},,Night Grocer,Groceries 🛒`,
    `Harbor Card,4242,40,${dmy(5)},,City Metro,Transportation 🚖`,
    `Harbor Card,4242,35,${dmy(5)},,City Metro,Transportation 🚖`,
    `Harbor Card,4242,450,${dmy(5)},,Projector Cinema,Entertainment/Movies 💻`,
    `Harbor Card,4242,190,${dmy(6)},,Blue Kettle,Dining Out 🌮`,
    `Harbor Card,4242,60,${dmy(6)},,City Metro,Transportation 🚖`,
    `North Bank,Manual,500,${earlier(1, 12)},,Old Market,Groceries 🛒`,
    `Harbor Card,4242,900,${earlier(1, 18)},,Old Cinema,Entertainment/Movies 💻`,
    `North Bank,Manual,400,${earlier(2, 4)},,Older Market,Groceries 🛒`,
  ]
  return lines.join("\n")
}
