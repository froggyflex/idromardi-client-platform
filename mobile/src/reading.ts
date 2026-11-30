import type { Period } from "./api";

export const number = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 2 });
export const dateTime = new Intl.DateTimeFormat("it-IT", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Rome" });
export const formatDate = (value: string) => value.split("-").reverse().join("/");
export const periodName = (period: Period) => `${String(period.month).padStart(2, "0")}/${period.year}`;

export function parseReading(input: string): number | null {
  if (!/^\d+$/.test(input.trim())) return null;
  const value = Number(input);
  return Number.isInteger(value) && value >= 0 && value <= 4294967295 ? value : null;
}
