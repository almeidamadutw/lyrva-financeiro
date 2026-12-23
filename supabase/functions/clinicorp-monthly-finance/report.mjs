const months = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const competencies = ["JAN", "FEV", "MAR", "ABR", "MAI", "JUN", "JUL", "AGO", "SET", "OUT", "NOV", "DEZ"];
const methodKeys = ["cash", "bank_slip", "credit_card", "debit_card", "check", "transfer", "health_insurance"];

// Only fixed codes can reach the caller. The source may contain patient data.
function check(ok, code) {
  if (!ok) throw new Error(code);
}

function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function identifier(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function iso(day) {
  check(typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) && !day.startsWith("0000"), "dates");
  const parsed = new Date(day + "T00:00:00Z");
  check(Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day, "dates");
  return day;
}

function atomic(value) {
  check(Number.isInteger(value) && value >= 10000101 && value <= 99991231, "dates");
  const day = String(value);
  return iso(day.slice(0, 4) + "-" + day.slice(4, 6) + "-" + day.slice(6));
}

function competence(row) {
  const label = row.AP_CompetenceMonth;
  if (label != null && label !== "" && String(label).trim() !== "-") {
    check(typeof label === "string", "dates");
    const match = /^([A-Z]{3})\/(\d{4})$/.exec(label.trim().toUpperCase());
    const index = match ? competencies.indexOf(match[1]) : -1;
    check(index >= 0 && match[2] !== "0000", "dates");
    return match[2] + "-" + String(index + 1).padStart(2, "0") + "-01";
  }
  const date = row.CompetenceAtomicDate;
  return date == null || date === "" || date === 0 ? null : atomic(date).slice(0, 7) + "-01";
}

function cents(value) {
  check(Number.isFinite(value) && value >= 0, "amounts");
  // Move the decimal point before rounding so 1.005 BRL rounds to 101 cents.
  const [digits, exponent = "0"] = String(value).split("e");
  const amount = Math.round(Number(digits + "e" + (Number(exponent) + 2)));
  check(Number.isSafeInteger(amount), "amounts");
  return amount;
}

function add(left, right) {
  const total = left + right;
  check(Number.isSafeInteger(total), "amounts");
  return total;
}

function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Clinicorp's From/To are inclusive calendar dates. AtomicDate is the day
// recorded in the cash book. Expense competence is a separate dimension.
export function parseReport(summary, cashFlow, options) {
  check(record(summary) && Array.isArray(summary.values) && record(options), "shape");
  check(Array.isArray(cashFlow) && cashFlow.length === 1 && record(cashFlow[0]), "shape");
  const { business, start, end } = options;
  const [flow] = cashFlow;
  check((typeof business === "string" || identifier(business)) &&
    identifier(summary.ClinicId) && String(summary.ClinicId) === String(business), "scope");
  for (const scope of [summary.BusinessId, flow.ClinicId, flow.BusinessId]) {
    check(scope === undefined || scope === summary.ClinicId, "scope");
  }
  check(iso(start) <= iso(end) && start.slice(0, 7) === end.slice(0, 7), "dates");
  check(summary.From === start && summary.To === end, "dates");
  check(flow.month === months[Number(start.slice(5, 7)) - 1], "month");

  const salesCents = cents(summary.TotalSales);
  const summaryCents = cents(summary.TotalIncome);
  const summaryExpenses = cents(summary.TotalExpenses);
  const outCents = cents(flow.out);
  const forecastInCents = cents(flow.in_forecast);
  const forecastOutCents = cents(flow.out_forecast);
  const flowCents = cents(flow.in);
  check(flowCents === summaryCents || options.allowIncomeReview === true, "totals");
  const methods = Object.fromEntries(methodKeys.map(key => [key, flow[key] == null ? null : cents(flow[key])]));

  const ids = new Set();
  const days = new Map();
  const expenses = new Map();
  let income = 0;
  let outflow = 0;
  let externalPosts = 0;
  let reversedIncome = 0;
  for (const row of summary.values) {
    check(record(row), "shape");
    // Entries on the patient's counter-account can identify the practice only
    // as RelatedBusinessId. They are not a second receipt by the practice.
    if (row.Type === "DEBIT" && row.BusinessId !== summary.ClinicId && row.RelatedBusinessId === summary.ClinicId
      && ["PATIENT_AP","PATIENT_MANUAL_POST"].includes(row.EntryType)) continue;
    // The summary can also contain a professional's manual posting outside
    // this practice. Never assign its amount or details to the practice.
    if (row.Type==="CREDIT" && row.EntryType==="DENTIST_MANUAL_POST" && row.Open===""
        && row.BusinessId!==summary.ClinicId && row.RelatedBusinessId!==summary.ClinicId
        && typeof row.BusinessId==="number" && Number.isSafeInteger(row.BusinessId)) {
      check(identifier(row.id) && !ids.has(row.id), "duplicate");
      ids.add(row.id);
      const posted = atomic(row.AtomicDate);
      check(start<=posted && posted<=end,"dates");
      externalPosts = add(externalPosts,cents(row.Amount));
      continue;
    }
    check(identifier(row.BusinessId), "scope");
    if (row.BusinessId !== summary.ClinicId || row.Open === "X") continue;
    check(row.Open === "" && (row.Type === "DEBIT" || row.Type === "CREDIT"), "shape");
    check(identifier(row.id), "shape");
    check(!ids.has(row.id), "duplicate");
    ids.add(row.id);
    const day = atomic(row.AtomicDate);
    check(start <= day && day <= end, "dates");
    const reversal = row.Type === "DEBIT" && typeof row.Amount === "number"
      && row.Amount < 0 && flowCents < summaryCents && options.allowIncomeReview === true;
    const amount = reversal ? -cents(-row.Amount) : cents(row.Amount);
    check(amount !== 0, "amounts");
    if (reversal) reversedIncome = add(reversedIncome, -amount);
    const bucket = days.get(day) ?? { day, inCents: 0, outCents: 0 };
    days.set(day, bucket);
    if (row.Type === "DEBIT") {
      income = add(income, amount);
      bucket.inCents = add(bucket.inCents, amount);
    } else {
      outflow = add(outflow, amount);
      bucket.outCents = add(bucket.outCents, amount);
      check(row.Category == null || typeof row.Category === "string", "shape");
      const category = row.Category?.trim().replace(/\s+/g, " ") || "Sem categoria";
      check(!/\p{Cc}/u.test(category) && [...category].length <= 120, "shape");
      const month = competence(row);
      const key = JSON.stringify([day, category, month]);
      const item = expenses.get(key) ?? { day, category, competence: month, cents: 0 };
      item.cents = add(item.cents, amount);
      expenses.set(key, item);
      check(expenses.size <= 10_000, "shape");
    }
  }
  // An income disagreement is useful for review only if the detailed entries
  // independently substantiate one of the two totals. Never invent a residual.
  check((income === summaryCents || income === flowCents) && outflow === outCents, "totals");
  // A negative receipt is defensible only when it exactly bridges the
  // gross summary and the net flow. It still blocks closure pending review.
  if (reversedIncome) {
    check(income === flowCents && add(income, reversedIncome) === summaryCents, "totals");
    check([...days.values()].every(item => item.inCents >= 0), "amounts");
  }
  check(summaryExpenses === outflow || summaryExpenses === add(outflow,externalPosts), "totals");
  return {
    salesCents, inCents: income, outCents, forecastInCents, forecastOutCents, methods,
    ...(summaryCents !== flowCents ? { incomeReview: { summaryCents, flowCents } } : {}),
    ...(summaryExpenses !== outflow ? { excludedAccount: true } : {}),
    days: [...days.values()].sort((a, b) => compare(a.day, b.day)),
    expenses: [...expenses.values()].sort((a, b) =>
      compare(a.day, b.day) || compare(a.category, b.category) || compare(a.competence ?? "", b.competence ?? "")),
  };
}
