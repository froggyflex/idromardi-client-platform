import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import type { BillDocument } from "./api";

type SupplyBill = BillDocument & { supplyId: string; supplyLabel?: string };
type CacheEntry = { bill: SupplyBill; size: number; savedAt: number };
const maxBytes = 32 * 1024 * 1024;
const maxEntries = 24;
const safeId = /^[a-z\d-]{1,64}$/i;
const root = () => new Directory(Paths.cache, "customer-bill-pdfs");
let generation = 0;

export function billKey(bill: SupplyBill) {
  return `${bill.supplyId}_${bill.source}_${bill.id}`;
}

function validBill(bill: SupplyBill) {
  return bill && typeof bill.supplyId === "string" && safeId.test(bill.supplyId) &&
    typeof bill.id === "string" && safeId.test(bill.id) &&
    ["booklet", "generated", "legacy"].includes(bill.source) &&
    typeof bill.period === "string" && typeof bill.filename === "string" &&
    (bill.periodKey === null || typeof bill.periodKey === "string") &&
    (bill.date === null || typeof bill.date === "string") &&
    (bill.supplyLabel === undefined || typeof bill.supplyLabel === "string");
}

function sessionExpiry(token: string) {
  try {
    const body = token.split(".")[1];
    if (!body) return 0;
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let remaining = 0, buffer = 0, json = "";
    for (const char of body) {
      const value = alphabet.indexOf(char);
      if (value < 0) return 0;
      buffer = (buffer << 6) | value;
      remaining += 6;
      if (remaining >= 8) {
        remaining -= 8;
        json += String.fromCharCode((buffer >> remaining) & 255);
      }
    }
    const { exp } = JSON.parse(json) as { exp?: number };
    return typeof exp === "number" && Number.isFinite(exp) ? exp * 1000 : 0;
  } catch { return 0; }
}

function remove(directory: Directory) {
  try { if (directory.exists) directory.delete(); } catch { /* The private cache is best-effort. */ }
}

export function clearBillCache() {
  generation++;
  remove(root());
}

export async function openBillCache(token: string) {
  const opened = generation;
  const expires = sessionExpiry(token);
  const namespace = await digestStringAsync(CryptoDigestAlgorithm.SHA256, token);
  const folder = new Directory(root(), namespace);
  const valid = () => opened === generation && expires > Date.now();
  const directoryFor = (bill: SupplyBill) => new Directory(folder, billKey(bill));
  const pdfFor = (directory: Directory) => new File(directory, "bill.pdf");
  const indexFor = (directory: Directory) => new File(directory, "bill.json");

  function read(directory: Directory): CacheEntry | null {
    try {
      const index = indexFor(directory);
      if (!index.exists || !index.size || index.size > 4096) return null;
      const value = JSON.parse(index.textSync()) as CacheEntry;
      const pdf = pdfFor(directory);
      if (!validBill(value.bill) || billKey(value.bill) !== directory.name ||
          !Number.isFinite(value.savedAt) || value.size < 5 || value.size > maxBytes || value.size !== pdf.size) return null;
      return value;
    } catch { return null; }
  }

  function entries() {
    if (!valid()) return [];
    try {
      if (!folder.exists) return [];
      return folder.list().flatMap(item => {
        if (!(item instanceof Directory)) return [];
        const entry = read(item);
        if (!entry) { remove(item); return []; }
        return [entry];
      }).sort((a, b) => b.savedAt - a.savedAt);
    } catch { return []; }
  }

  return {
    list(supplyId?: string) {
      return entries().filter(({ bill }) => !supplyId || bill.supplyId === supplyId)
        .map(({ bill }) => bill).sort((a, b) => (b.periodKey || b.date || "").localeCompare(a.periodKey || a.date || ""));
    },
    get(bill: SupplyBill) {
      if (!valid() || !validBill(bill)) return null;
      const directory = directoryFor(bill);
      return read(directory) ? pdfFor(directory) : null;
    },
    retain(supplyId: string, bills: BillDocument[]) {
      const keys = new Set(bills.map(bill => billKey({ ...bill, supplyId })));
      for (const { bill } of entries()) {
        if (bill.supplyId === supplyId && !keys.has(billKey(bill))) remove(directoryFor(bill));
      }
    },
    save(bill: SupplyBill, bytes: Uint8Array) {
      if (!valid() || !validBill(bill) || bytes.length < 5 || bytes.length > maxBytes) return null;
      const directory = directoryFor(bill);
      try {
        directory.create({ intermediates: true, idempotent: true });
        const pdf = pdfFor(directory);
        pdf.write(bytes);
        const entry = { bill, size: bytes.length, savedAt: Date.now() };
        indexFor(directory).write(JSON.stringify(entry));
        let total = 0;
        const previous = entries().filter(value => billKey(value.bill) !== billKey(bill));
        [entry, ...previous].forEach((value, index) => {
          total += value.size;
          if (index >= maxEntries || total > maxBytes) remove(directoryFor(value.bill));
        });
        return pdf;
      } catch {
        remove(directory);
        return null;
      }
    },
  };
}

export type { SupplyBill };
