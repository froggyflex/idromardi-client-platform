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
export type BillDocument = { id: string; source: "booklet" | "generated" | "legacy"; period: string; periodKey: string | null; date: string | null; filename: string };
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

async function request<T>(path: string, token?: string, body?: object, timeout = 15_000, signal?: AbortSignal): Promise<T> {
  const base = apiBase();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener("abort", abort);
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
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

async function requestReadingData<T>(path: string, token: string, isCurrent: () => boolean): Promise<T> {
  const deadline = Date.now() + 75_000;
  let delay = 1_500;
  while (true) {
    try {
      return await request<T>(path, token, undefined, Math.max(1, Math.min(15_000, deadline - Date.now())));
    } catch (error) {
      // The portal can respond before the downstream service finishes starting.
      const retryable = error instanceof ApiError && (error.status === 502 || error.status === 504 ||
        (error.status === 503 && (!error.code || error.code === "RETRY_READINGS")));
      if (!retryable || !isCurrent() || Date.now() + delay >= deadline) throw error;
      await new Promise(resolve => setTimeout(resolve, delay));
      if (!isCurrent() || Date.now() >= deadline) throw error;
      delay = Math.min(delay * 2, 12_000);
    }
  }
}

const root = "/api/portal/self-readings";
export const logIn = (numeroUtenza: string, password: string) => request<Session>("/api/auth/login", undefined, { numeroUtenza, password });
export const changePassword = (numeroUtenza: string, currentPassword: string, newPassword: string) =>
  request<Session>("/api/auth/change-temporary-password", undefined, { numeroUtenza, currentPassword, newPassword });
export async function deletePortalAccount(token: string, password: string) {
  const result = await request<{ deleted?: boolean; accountId?: string }>("/api/auth/account/delete", token, { password, confirm: true });
  if (result.deleted !== true || !result.accountId) throw new Error("Conferma di eliminazione non disponibile. Riprova.");
  return result.accountId;
}
export const listSupplies = (token: string, isCurrent: () => boolean) =>
  requestReadingData<{ accountId: string; supplies: Supply[] }>(root + "/supplies?period=platform", token, isCurrent);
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
export const listHistory = (token: string, supplyId: string, offset: number, isCurrent: () => boolean) =>
  requestReadingData<{ readings: Receipt[]; nextOffset: number | null; summary?: ReadingSummary }>(
    root + "/history?supplyId=" + encodeURIComponent(supplyId) + "&offset=" + offset, token, isCurrent);
export const listBills = (token: string, supplyId: string, isCurrent: () => boolean) =>
  requestReadingData<{ bills: BillDocument[] }>(root + "/bills?supplyId=" + encodeURIComponent(supplyId), token, isCurrent);

export type SupportCategory = "BILLING" | "READING" | "PROFILE" | "OTHER";
export type SupportStatus = "NEW" | "IN_PROGRESS" | "WAITING_CUSTOMER" | "RESOLVED";
export type SupportRequest = {
  id: string; subject: string; category: SupportCategory; status: SupportStatus;
  version: number; updated_at: string; unread?: number;
};
export type SupportMessage = { id: string; sender: "CUSTOMER" | "OPERATOR"; body: string; created_at: string };
export type SupportThread = { request: SupportRequest; messages: SupportMessage[]; hasMore: boolean };
export type SupportLink = { id: string; number: number | string; interno: string | null; scala: string | null; building: string | null };
export type NewSupportRequest = { subject: string; category: SupportCategory; utenzaId: string | null; body: string };

const supportRoot = "/api/portal/support";
const supportRequestPath = (id: string) => supportRoot + "/requests/" + encodeURIComponent(id);

export const support = {
  list: (token: string, page: number, signal: AbortSignal) =>
    request<{ items: SupportRequest[]; total: number; pageSize: number }>(supportRoot + "/requests?page=" + page, token, undefined, 15_000, signal),
  identity: (token: string, signal: AbortSignal) =>
    request<{ links: SupportLink[] }>(supportRoot + "/identity", token, undefined, 15_000, signal),
  thread: (token: string, id: string, signal: AbortSignal, before?: string) =>
    request<SupportThread>(supportRequestPath(id) + (before ? "?before=" + encodeURIComponent(before) : ""), token, undefined, 15_000, signal),
  markRead: (token: string, id: string, messageId: string, signal: AbortSignal) =>
    request<{ success: boolean }>(supportRequestPath(id) + "/read", token, { messageId }, 15_000, signal),
  create: (token: string, draft: NewSupportRequest & { id: string }, signal: AbortSignal) =>
    request<SupportThread>(supportRoot + "/requests", token, draft, 15_000, signal),
  reply: (token: string, id: string, message: { id: string; body: string }, signal: AbortSignal) =>
    request<SupportThread>(supportRequestPath(id) + "/messages", token, message, 15_000, signal),
};

export async function askPortalAssistant(token: string, message: string, signal: AbortSignal) {
  const result = await request<{ answer?: string }>("/api/portal/chat", token, { message, consentVersion: "2026-12-10" }, 45_000, signal);
  if (typeof result.answer !== "string" || !result.answer.trim()) throw new Error("Risposta dell’assistente non disponibile. Riprova.");
  return result.answer;
}

export async function downloadBill(token: string, supplyId: string, bill: BillDocument, signal: AbortSignal) {
  const query = new URLSearchParams({ supplyId, source: bill.source, documentId: bill.id });
  const url = `${apiBase()}${root}/bill-pdf?${query}`;
  const response = await fetch(url, { signal, redirect: "error", headers: { Accept: "application/pdf", Authorization: `Bearer ${token}` } })
    .catch(() => { throw new Error("Impossibile scaricare il PDF. Controlla la connessione e riprova."); });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new ApiError(data?.message || "Impossibile caricare il PDF. Riprova.", response.status, data?.code);
  }
  if (!response.headers.get("content-type")?.startsWith("application/pdf")) throw new Error("Il file ricevuto non è un PDF leggibile.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > 10 * 1024 * 1024 || String.fromCharCode(...bytes.slice(0, 5)) !== "%PDF-") {
    throw new Error("Il file ricevuto non è un PDF leggibile.");
  }
  return bytes;
}
