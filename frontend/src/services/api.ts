import type { BillSupply, CustomerBill, PortalData, PortalProfileUpdate } from '../types/portal';

//const API_BASE_URL = '/api'; //import.meta.env.VITE_API_BASE_URL || 
const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:4000/api";
  
 export async function askPortalAssistant(
  token: string,
  message: string,
  signal?: AbortSignal
): Promise<string> {
  const response = await fetch(`${API_BASE_URL}/portal/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ message, consentVersion: '2026-12-10' }),
    signal,
  });

  const data = (await response.json()) as { answer?: string; message?: string };

  if (!response.ok || !data.answer) {
    throw new Error(data.message || "Risposta assistente non disponibile.");
  }

  return data.answer;
}

export async function deletePortalAccount(token: string, password: string) {
  const response = await fetch(`${API_BASE_URL}/auth/account/delete`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ password, confirm: true }),
  });
  const data = await response.json().catch(() => null) as { deleted?: boolean; message?: string } | null;
  if (!response.ok || data?.deleted !== true) throw new Error(data?.message || 'Impossibile confermare l’eliminazione. Riprova.');
}

export type LoginResponse = {
  token: string;
  accessIdentifier: string;
  phone: string;
  email?: string;
  mustChangePassword: boolean;
};

export async function login(numeroUtenza: string, password: string): Promise<LoginResponse> {
  const response = await fetch(`${API_BASE_URL}/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ numeroUtenza, password }),
  });

  const data = (await response.json()) as Partial<LoginResponse> & { message?: string };

  if (!response.ok || !data.token || !data.accessIdentifier) {
    throw new Error(data.message || 'Accesso non riuscito.');
  }

  return {
    token: data.token,
    accessIdentifier: data.accessIdentifier,
    phone: data.phone || '',
    email: data.email,
    mustChangePassword: Boolean(data.mustChangePassword),
  };
}

export type PasswordResetRequest = {
  numeroUtenza: string;
  cognome: string;
  fiscalCode: string;
  interno?: string;
  meterSerial?: string;
  mobile?: string;
};

export type PasswordResetVerification = {
  message: string;
  resetToken: string;
  accessIdentifier: string;
};

export async function verifyPasswordResetIdentity(payload: PasswordResetRequest): Promise<PasswordResetVerification> {
  const response = await fetch(`${API_BASE_URL}/auth/forgot-password`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = (await response.json().catch(() => ({}))) as Partial<PasswordResetVerification> & { message?: string };

  if (!response.ok || !data.resetToken || !data.accessIdentifier) {
    throw new Error(data.message || 'Verifica dati non riuscita.');
  }

  return {
    message: data.message || 'Identita verificata.',
    resetToken: data.resetToken,
    accessIdentifier: data.accessIdentifier,
  };
}

export async function completePasswordReset(resetToken: string, password: string): Promise<LoginResponse & { message: string }> {
  const response = await fetch(`${API_BASE_URL}/auth/forgot-password`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ resetToken, password }),
  });

  const data = (await response.json().catch(() => ({}))) as Partial<LoginResponse> & { message?: string };

  if (!response.ok || !data.token || !data.accessIdentifier) {
    throw new Error(data.message || 'Salvataggio password non riuscito.');
  }

  return {
    token: data.token,
    accessIdentifier: data.accessIdentifier,
    phone: data.phone || '',
    email: data.email,
    mustChangePassword: Boolean(data.mustChangePassword),
    message: data.message || 'Password aggiornata correttamente.',
  };
}

export async function exportInvoices(token: string) {
  const response = await fetch(`${API_BASE_URL}/portal/invoices/export`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    throw new Error("Errore esportazione.");
  }

  const blob = await response.blob();
  const url = window.URL.createObjectURL(blob);

  const a = document.createElement("a");
  a.href = url;
  a.download = "fatture.xlsx";
  a.click();

  window.URL.revokeObjectURL(url);
}

export async function changeTemporaryPassword(
  numeroUtenza: string,
  currentPassword: string,
  newPassword: string,
): Promise<LoginResponse> {
  const response = await fetch(`${API_BASE_URL}/auth/change-temporary-password`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ numeroUtenza, currentPassword, newPassword }),
  });

  const data = (await response.json()) as Partial<LoginResponse> & { message?: string };

  if (!response.ok || !data.token || !data.accessIdentifier) {
    throw new Error(data.message || 'Cambio password non riuscito.');
  }

  return {
    token: data.token,
    accessIdentifier: data.accessIdentifier,
    phone: data.phone || '',
    email: data.email,
    mustChangePassword: Boolean(data.mustChangePassword),
  };
}

 

export async function getCurrentPortalUser(token: string, options?: { skipLegacyBills?: boolean; signal?: AbortSignal }): Promise<PortalData> {
  const response = await fetch(`${API_BASE_URL}/portal/me${options?.skipLegacyBills ? '?documents=none' : ''}`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
    signal: options?.signal,
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || "Sessione non valida.");
  }

  return data;
}

export async function listCustomerBills(token: string, supply: BillSupply, signal: AbortSignal): Promise<CustomerBill[]> {
  const query = new URLSearchParams({ supplyId: supply.id });
  const response = await fetch(`${API_BASE_URL}/portal/self-readings/bills?${query}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(data?.bills)) {
    throw new Error('Impossibile caricare le bollette.');
  }
  return (data.bills as Omit<CustomerBill, 'supply'>[]).map(bill => ({ ...bill, supply }));
}

export async function downloadCustomerBill(token: string, bill: CustomerBill, signal: AbortSignal) {
  const query = new URLSearchParams({ supplyId: bill.supply.id, source: bill.source, documentId: bill.id });
  const response = await fetch(`${API_BASE_URL}/portal/self-readings/bill-pdf?${query}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/pdf' },
    redirect: 'error',
    signal,
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    if (data?.code === 'BILL_PDF_BUSY') throw new Error('Preparazione dei PDF occupata. Riprova tra poco.');
    throw new Error(data?.code === 'PDF_FILE_MISSING' ? 'Il PDF di questa bolletta non è disponibile.' : 'Impossibile scaricare il PDF. Riprova.');
  }
  if (!response.headers.get('content-type')?.startsWith('application/pdf')) {
    throw new Error('Il file ricevuto non è un PDF leggibile.');
  }
  const blob = await response.blob();
  if (blob.size > 10 * 1024 * 1024 || await blob.slice(0, 5).text() !== '%PDF-') {
    throw new Error('Il file ricevuto non è un PDF leggibile.');
  }
  signal.throwIfAborted();
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = bill.filename || 'bolletta-idromardi.pdf';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(url), 30_000);
}

export async function updatePortalProfile(
  token: string,
  profile: PortalProfileUpdate
): Promise<PortalData> {
  const response = await fetch(`${API_BASE_URL}/portal/profile`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(profile),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || "Aggiornamento non riuscito.");
  }

  return data as PortalData;
}

export type RegistrationRequest = {
  activationCode: string;
  nome: string;
  cognome: string;
  fiscalCode: string;
  mobile?: string;
  password: string;
};

export function requestRegistration(payload: RegistrationRequest) {
  return requestAccountAccess('/registration/request', payload);
}

export function recoverPortalPassword(payload: { activationCode: string; recoveryCode: string; password: string }) {
  return requestAccountAccess('/auth/forgot-password', payload);
}

type RecoveryAddress = { email: string; verified: boolean; pendingEmail: string };

async function recoveryApi<T>(path: string, payload?: object, token?: string): Promise<T> {
  const response = await fetch(`${API_BASE_URL}/auth/recovery/${path}`, {
    method: payload ? 'POST' : 'GET',
    headers: {
      ...(payload ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: payload ? JSON.stringify(payload) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || 'Servizio di recupero temporaneamente non disponibile.');
  return data as T;
}

export function requestPortalRecovery(identifier: string, callback: string, assistance = false) {
  return recoveryApi<{ accepted: boolean }>('request', { identifier, callback, assistance });
}

export const getRecoveryEmail = (token: string) => recoveryApi<RecoveryAddress>('email', undefined, token);
export const startRecoveryEmail = (token: string, email: string, password: string) =>
  recoveryApi<{ email: string }>('email', { email, password }, token);
export const confirmRecoveryEmail = (token: string, code: string) =>
  recoveryApi<{ verified: boolean }>('email/confirm', { code }, token);

async function requestAccountAccess(path: string, payload: object): Promise<{ message: string; accessIdentifier: string }> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 15000);

  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const data = (await response.json()) as { message?: string; accessIdentifier?: string };

    if (!response.ok) {
      throw new Error(data.message || 'Operazione non riuscita.');
    }

    return {
      message: data.message || 'Richiesta inviata correttamente.',
      accessIdentifier: data.accessIdentifier || '',
    };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error('Il server non ha risposto in tempo. Controlla che il backend sia avviato.');
    }

    throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
}
