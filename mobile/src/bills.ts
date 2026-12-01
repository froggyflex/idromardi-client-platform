import type { BillDocument } from "./api";

const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function billYear(bill: BillDocument) {
  const year = [bill.periodKey, bill.period, bill.date].join(" ").match(/(?:^|\D)((?:19|20)\d{2})(?=\D|$)/);
  return year?.[1] ?? "";
}

export function filterBills(bills: BillDocument[], search: string, year: string) {
  const terms = normalize(search.trim()).split(/\s+/).filter(Boolean);
  return bills.filter(bill => {
    if (year && year !== billYear(bill)) return false;
    const text = normalize([bill.period, bill.periodKey, bill.filename, bill.date, bill.id].join(" "));
    return terms.every(term => text.includes(term));
  });
}

export function billPdfUrl(value: string | null) {
  try {
    const url = new URL(value ?? "");
    if (url.protocol === "https:" && !url.username && !url.password) return url.href;
  } catch { /* Missing or malformed document link. */ }
  return null;
}
