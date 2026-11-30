import type { SavedPhoto } from "./reading-photos";

export type Session = { token: string; accessIdentifier: string; mustChangePassword: boolean };
export type Period = { year: number; month: number };
type Availability = "OPEN" | "UPCOMING" | "CLOSED" | "PENDING" | "RECORDED";
type ReadingWindow = Period & { opensAt: string | null; closesAt: string | null };
export type Supply = {
  id: string; condominio: string; address: string; interno: string | null; scala: string | null;
  meterSerial: string | null; previous: { value: number; date: string | null } | null;
  window: ReadingWindow | null; windows?: (ReadingWindow & { availability: Availability })[];
  context: string | null; availability: Availability;
};
export type Receipt = {
  id: string; supplyId: string; value: number; period: Period; submittedAt: string;
  status: "TO_BE_ACCEPTED" | "ACCEPTED" | "REJECTED"; reason: string | null; hasPhoto?: boolean;
};
export type OfficialReading = {
  id: string; value: number; readOn: string | null; state: string; period: Period; consumption: number | null;
};
export type ReadingSummary = { recent: OfficialReading[]; count: number; average: number | null };
export type Submit = { supplyId: string; value: number; context: string; submissionId: string; photo?: SavedPhoto; period?: string };

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  constructor(message: string, status: number, code: string | undefined) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function apiBase() {
  const configured = process.env.EXPO_PUBLIC_PORTAL_API_URL?.replace(/\/+$/, "");
  if (!configured?.startsWith("https://")) throw new Error("Indirizzo del servizio da configurare.");
  return configured;
}

async function request<T>(path: string, token?: string, body?: object, timeout = 15_000): Promise<T> {
  const base = apiBase();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: {
        Accept: "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) throw new ApiError(data?.message || "Il servizio è temporaneamente non disponibile.", response.status, data?.code);
    return data as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new Error("Connessione interrotta. Controlla la rete e riprova.");
  } finally { clearTimeout(timer); }
}

const root = "/api/portal/self-readings";
export const logIn = (numeroUtenza: string, password: string) => request<Session>("/api/auth/login", undefined, { numeroUtenza, password });
export const changePassword = (numeroUtenza: string, currentPassword: string, newPassword: string) =>
  request<Session>("/api/auth/change-temporary-password", undefined, { numeroUtenza, currentPassword, newPassword });
export const listSupplies = (token: string) => request<{ accountId: string; supplies: Supply[] }>(root + "/supplies?period=platform", token);
export async function sendReading(token: string, payload: Submit, photo?: { jpeg: string; capturedAt: string }): Promise<Receipt> {
  if (payload.photo && !photo) throw new Error("Foto da inviare non disponibile.");
  const { supplyId, value, context, submissionId } = payload;
  const reading = { supplyId, value, context, submissionId };
  const receipt = photo
    ? await request<Receipt>(root + "/submissions/with-photo", token, { ...reading, photo }, 35_000)
    : await request<Receipt>(root + "/submissions", token, reading);
  if (receipt.id !== payload.submissionId || receipt.supplyId !== payload.supplyId || receipt.value !== payload.value ||
      Boolean(receipt.hasPhoto) !== Boolean(photo) ||
      !["TO_BE_ACCEPTED", "ACCEPTED", "REJECTED"].includes(receipt.status)) {
    throw new Error("Conferma di ricezione non disponibile. Riprova lo stesso invio.");
  }
  return receipt;
}
export const listHistory = (token: string, supplyId: string, offset = 0) =>
  request<{ readings: Receipt[]; nextOffset: number | null; summary?: ReadingSummary }>(
    root + "/history?supplyId=" + encodeURIComponent(supplyId) + "&offset=" + offset, token);
