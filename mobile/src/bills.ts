import type { BillDocument } from "./api";

const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const monthFormat = new Intl.DateTimeFormat("it-IT", { month: "long", year: "numeric", timeZone: "UTC" });

export function billTitle(bill: BillDocument) {
  const label = bill.period.trim();
  const period = [label, bill.periodKey].map(value => value?.match(/^(\d{4})[-_](0[1-9]|1[0-2])(?:-\d{2})?$/))
    .find(Boolean);
  const readableLabel = /\b(?:19|20)\d{2}\b/.test(label) && !/^\d{4}-\d{2}/.test(label) && !/[a-z\d]{16,}/i.test(label);
  if (readableLabel) return `Bolletta · ${label}`;
  return period ? `Bolletta · ${monthFormat.format(new Date(Date.UTC(Number(period[1]), Number(period[2]) - 1)))}` : "Bolletta";
}

export function billPdfFilename(bill: BillDocument) {
  const name = billTitle(bill).replace(" · ", " ").normalize("NFC")
    .replace(/[^\p{L}\p{N} .-]+/gu, "-").slice(0, 100).replace(/[ .-]+$/, "");
  return `${name}.pdf`;
}

export function billYear(bill: BillDocument) {
  const year = [bill.periodKey, bill.period, bill.date].join(" ").match(/(?:^|\D)((?:19|20)\d{2})(?=\D|$)/);
  return year?.[1] ?? "";
}

export function filterBills<Bill extends BillDocument>(bills: Bill[], search: string, year: string) {
  const terms = normalize(search.trim()).split(/\s+/).filter(Boolean);
  return bills.filter(bill => {
    if (year && year !== billYear(bill)) return false;
    const text = normalize([billTitle(bill), bill.period, bill.periodKey, bill.filename, bill.date, bill.id].join(" "));
    return terms.every(term => text.includes(term));
  });
}
