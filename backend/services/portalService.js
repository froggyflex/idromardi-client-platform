const pool = require("../config/db");
const ExcelJS = require("exceljs");
const OpenAI = require("openai");
const crypto = require("crypto");
const { readFile, realpath, stat } = require("node:fs/promises");
const path = require("node:path");
const { billingSummary } = require("./assistantPrivacy");

const BASE_URL = process.env.BASE_URL || "";
const DOCUMENTS_BASE_URL =
  process.env.PUBLIC_DOCUMENTS_BASE_URL ||
  process.env.CLOUDFLARE_PUBLIC_BASE_URL ||
  "";
const DOCUMENTS_OBJECT_PREFIX =
  process.env.PUBLIC_DOCUMENTS_OBJECT_PREFIX ||
  process.env.CLOUDFLARE_DOCUMENTS_PREFIX ||
  "";
const DOCUMENTS_USER_FOLDER =
  process.env.PUBLIC_DOCUMENTS_USER_FOLDER ||
  process.env.CLOUDFLARE_USER_DOCUMENTS_FOLDER ||
  "bolletta_utente";
const R2_BUCKET = process.env.R2_BUCKET || process.env.CLOUDFLARE_R2_BUCKET || "";
const R2_ENDPOINT = process.env.R2_ENDPOINT || process.env.CLOUDFLARE_R2_ENDPOINT || "";
const R2_ACCESS_KEY_ID =
  process.env.R2_ACCESS_KEY_ID || process.env.CLOUDFLARE_R2_ACCESS_KEY_ID || "";
const R2_SECRET_ACCESS_KEY =
  process.env.R2_SECRET_ACCESS_KEY || process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY || "";
const R2_REGION = process.env.R2_REGION || "auto";
const MAX_BILL_BYTES = 10 * 1024 * 1024;

const r2ListCache = new Map();

let openAiClient = null;

function getOpenAiClient() {
  if (!process.env.OPENAI_API_KEY) {
    throw Object.assign(new Error("Assistente non configurato."), {
      statusCode: 503,
    });
  }

  if (!openAiClient) {
    openAiClient = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }

  return openAiClient;
}

async function askPortalAssistant(accountGroupId, message) {
  const rows = await getRowsByAccountGroupId(accountGroupId);
  if (!rows.length) {
    throw Object.assign(new Error("Profilo non trovato."), { statusCode: 404, publicMessage: "Profilo non trovato." });
  }
  const ids = rows.map(row => row.utenza_id).filter(Boolean);
  const invoices = await getInvoiceRowsByUtenzeIds(ids, { recentOnly: true });
  const summary = billingSummary(invoices.map(mapInvoiceRow));
  try {
    const response = await getOpenAiClient().responses.create({
      model: "gpt-5.1",
      store: false,
      max_output_tokens: 750,
      instructions: "Sei l’assistente del portale Idromardi. Rispondi brevemente in italiano e senza Markdown. " +
        "Usa solo il riepilogo fornito per rispondere su importi, consumi, periodi e stati. " +
        "Per i PDF indirizza a Bollette nel portale o a Dettagli nell’app, senza garantire la disponibilità del file. " +
        "Per altre verifiche indirizza a Richieste. Non chiedere credenziali o dati personali e non ripetere dati personali ricevuti.",
      input: JSON.stringify({ riepilogo_bollette: summary, domanda: message }),
    }, { timeout: 35_000, maxRetries: 0 });
    return response.output_text?.trim() || "Non sono riuscito a generare una risposta.";
  } catch (error) {
    console.warn("[Portal assistant]", error.code || error.name);
    const message = "Assistente momentaneamente non disponibile. Riprova tra poco.";
    throw Object.assign(new Error(message), { statusCode: 503, publicMessage: message });
  }
}

function formatDate(value) {
  if (!value) return "Data non disponibile";

  return new Intl.DateTimeFormat("it-IT", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(value));
}

function formatBillingPeriod(month, year) {
  if (!month || !year) return "Periodo non disponibile";

  const date = new Date(Number(year), Number(month) - 1, 1);

  return new Intl.DateTimeFormat("it-IT", {
    month: "long",
    year: "numeric",
  }).format(date);
}

function mapSessionStatus(status) {
  const value = String(status || "").trim().toUpperCase();

  switch (value) {
    case "BOZZA":
      return "Bozza";

    case "CALCOLATA":
      return "Calcolata";

    case "EMESSA":
      return "Emessa";

    case "PAGATA":
      return "Pagata";

    case "ANNULLATA":
    case "ANNULLATO":
      return "Annullata";

    default:
      return status || "Non disponibile";
  }
}

function trimTrailingSlash(value) {
  return String(value || "").replace(/\/+$/, "");
}

function trimLeadingSlash(value) {
  return String(value || "").replace(/^\/+/, "");
}

function getPathFileName(value) {
  return trimLeadingSlash(value).split("/").filter(Boolean).pop() || "";
}

function encodeObjectPath(value) {
  return trimLeadingSlash(value)
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function getDocumentStem(row) {
  const source = row.filename || getPathFileName(row.filepath);

  return String(source || "")
    .replace(/\.[^.]+$/, "")
    .trim();
}

function buildDocumentObjectPath(row) {
  const value = trimLeadingSlash(row.filepath);
  const prefix = trimLeadingSlash(DOCUMENTS_OBJECT_PREFIX).replace(/\/+$/, "");
  const filename = trimLeadingSlash(row.filename) || getPathFileName(value);

  if (!prefix) {
    return value;
  }

  if (value === prefix || value.startsWith(`${prefix}/`)) {
    return value;
  }

  if (value.startsWith("storage/") && row.condominio_id && row.period_key && filename) {
    return [
      prefix,
      trimLeadingSlash(row.condominio_id),
      trimLeadingSlash(row.period_key),
      trimLeadingSlash(DOCUMENTS_USER_FOLDER),
      filename,
    ].join("/");
  }

  if (value.startsWith("storage/")) {
    return `${prefix}/${filename}`;
  }

  return `${prefix}/${value}`;
}

function buildPublicDocumentUrl(objectPath) {
  if (!DOCUMENTS_BASE_URL || !objectPath) return null;

  return `${trimTrailingSlash(DOCUMENTS_BASE_URL)}/${encodeObjectPath(objectPath)}`;
}

function buildDocumentUrl(row) {
  const filepath = row?.filepath;
  const value = String(filepath || "").trim();

  if (!value) return null;

  if (/^https?:\/\//i.test(value)) {
    return value;
  }

  if (DOCUMENTS_BASE_URL) {
    return buildPublicDocumentUrl(buildDocumentObjectPath(row));
  }

  if (BASE_URL) {
    return `${trimTrailingSlash(BASE_URL)}/${trimLeadingSlash(value)}`;
  }

  return value.startsWith("/") ? value : `/${value}`;
}

function getR2BaseEndpoint() {
  if (!R2_ENDPOINT) return null;

  const endpointUrl = new URL(R2_ENDPOINT);
  endpointUrl.pathname = "";
  endpointUrl.search = "";
  endpointUrl.hash = "";

  return trimTrailingSlash(endpointUrl.toString());
}

function hmac(key, value, encoding) {
  return crypto.createHmac("sha256", key).update(value).digest(encoding);
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function getSigningKey(dateStamp) {
  const dateKey = hmac(`AWS4${R2_SECRET_ACCESS_KEY}`, dateStamp);
  const regionKey = hmac(dateKey, R2_REGION);
  const serviceKey = hmac(regionKey, "s3");

  return hmac(serviceKey, "aws4_request");
}

function getSignedR2Headers(url) {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/${R2_REGION}/s3/aws4_request`;
  const canonicalUri = url.pathname
    .split("/")
    .map((segment) => encodeURIComponent(decodeURIComponent(segment)))
    .join("/");
  const canonicalQueryString = Array.from(url.searchParams.entries())
    .sort(([keyA, valueA], [keyB, valueB]) =>
      keyA === keyB ? valueA.localeCompare(valueB) : keyA.localeCompare(keyB)
    )
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join("&");
  const canonicalHeaders = `host:${url.host}\nx-amz-content-sha256:UNSIGNED-PAYLOAD\nx-amz-date:${amzDate}\n`;
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";
  const canonicalRequest = [
    "GET",
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256(canonicalRequest),
  ].join("\n");
  const signature = hmac(getSigningKey(dateStamp), stringToSign, "hex");

  return {
    Authorization: `AWS4-HMAC-SHA256 Credential=${R2_ACCESS_KEY_ID}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    "x-amz-content-sha256": "UNSIGNED-PAYLOAD",
    "x-amz-date": amzDate,
  };
}

async function listR2ObjectKeys(prefix) {
  if (!R2_BUCKET || !R2_ENDPOINT || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY) {
    return [];
  }

  if (r2ListCache.has(prefix)) {
    return r2ListCache.get(prefix);
  }

  const endpoint = getR2BaseEndpoint();
  if (!endpoint) return [];

  const url = new URL(`${endpoint}/${R2_BUCKET}`);
  url.searchParams.set("list-type", "2");
  url.searchParams.set("prefix", prefix);

  const response = await fetch(url, {
    headers: getSignedR2Headers(url),
  });

  if (!response.ok) {
    r2ListCache.set(prefix, []);
    return [];
  }

  const xml = await response.text();
  const keys = Array.from(xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g)).map((match) =>
    match[1]
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
  );

  r2ListCache.set(prefix, keys);
  return keys;
}

async function resolveDocumentUrl(row) {
  const fallbackUrl = buildDocumentUrl(row);
  const objectPath = buildDocumentObjectPath(row);
  const folderPrefix = objectPath.split("/").slice(0, -1).join("/");
  const documentStem = getDocumentStem(row);
  const documentsPrefix = trimLeadingSlash(DOCUMENTS_OBJECT_PREFIX).replace(/\/+$/, "");
  const condominioSearchPrefix =
    documentsPrefix && row.condominio_id
      ? `${documentsPrefix}/${trimLeadingSlash(row.condominio_id)}/`
      : "";

  if (/^https?:\/\//i.test(String(row.filepath || ""))) {
    return fallbackUrl;
  }

  if (!folderPrefix || !documentStem || !DOCUMENTS_BASE_URL) {
    return fallbackUrl;
  }

  const keys = await listR2ObjectKeys(`${folderPrefix}/`);
  let matchedKey = keys.find((key) => getPathFileName(key).includes(documentStem));

  if (!matchedKey && condominioSearchPrefix) {
    const condominioKeys = await listR2ObjectKeys(condominioSearchPrefix);
    matchedKey = condominioKeys.find((key) => {
      const normalizedKey = trimLeadingSlash(key);

      return (
        normalizedKey.includes(`/${trimLeadingSlash(DOCUMENTS_USER_FOLDER)}/`) &&
        getPathFileName(normalizedKey).includes(documentStem)
      );
    });
  }

  if (matchedKey) {
    return buildPublicDocumentUrl(matchedKey);
  }

  if (DOCUMENTS_BASE_URL && R2_BUCKET && R2_ENDPOINT) {
    console.warn("R2 document not resolved", {
      documentId: row.id,
      condominioId: row.condominio_id,
      periodKey: row.period_key,
      documentStem,
      folderPrefix,
      condominioSearchPrefix,
      hasAccessKey: Boolean(R2_ACCESS_KEY_ID),
      hasSecretKey: Boolean(R2_SECRET_ACCESS_KEY),
    });

    return null;
  }

  return fallbackUrl;
}

function mapInvoiceRow(row) {
  return {
    id: row.sessione_fattura_id,
    period: formatBillingPeriod(row.period_month, row.period_year),
    issued: formatDate(row.data_fattura),
    due: null,
    consumption: Number(row.consumo_totale || row.consumo_normale || 0),
    amount: Number(row.totale || 0),
    status: mapSessionStatus(row.stato_fattura),
    readingPrevious: row.lettura_precedente,
    readingCurrent: row.lettura_attuale,
    rowsCount: Number(row.righe_count || 0),
    utenzeIds: String(row.utenze_ids || "")
      .split(",")
      .filter(Boolean)
      .map(Number),
    fileUrl: row.file_url || null,
  };
}

function mapBillDocumentRow(row) {
  const fileUrl = row.resolvedFileUrl || buildDocumentUrl(row);

  return {
    id: row.id,
    idUtenza: row.id_utenza,
    utenzaId: row.id_utenza,
    condominioId: row.condominio_id,
    period: row.trimestre_label || row.period_key || "Periodo non disponibile",
    periodKey: row.period_key || null,
    readingDate: formatDate(row.data_lettura),
    issued: row.data_lettura ? formatDate(row.data_lettura) : null,
    createdAt: row.created_at ? formatDate(row.created_at) : null,
    filename: row.filename || "Ripartizione PDF",
    fileName: row.filename || "Ripartizione PDF",
    filepath: row.filepath || null,
    fileUrl,
    status: fileUrl ? "available" : "missing",
    interno: row.interno || "N/D",
  };
}

function buildPortalData(rows, invoiceRows = [], billDocumentRows = []) {
  if (!rows.length) return null;

  const primary = rows[0];
  const invoices = invoiceRows.map(mapInvoiceRow);
  const latestInvoice = invoices[0] || null;

  return {
    customer: {
      name: `${primary.Nome || ""} ${primary.Cognome || ""}`.trim(),
      firstName: primary.Nome || "",
      lastName: primary.Cognome || "",
      email: primary.email || "",
      phone: primary.Mobile || "",
      mobile: primary.Mobile || "",
      fiscalCode: primary.C_F || "",
      accountNo: /^IDM-/i.test(primary.access_identifier || "") ? primary.access_identifier
        : `IDR-${primary.id_Condominio}-${rows.map((row) => row.id_user).join("/")}`,
      meterNo: rows
        .map((row) => row.interno || row.Interno)
        .filter(Boolean)
        .join(", "),
      address: primary.condominio_indirizzo || "Indirizzo fornitura non disponibile",
      building: primary.condominio_nome || "",
      city: primary.condominio_citta || "",
      tariff: "Utenza domestica con ripartizione consumi",
      status: primary.status === "ACTIVE" ? "Attivo" : "Disabilitato",
    },

    latestInvoice,
    invoices,
    billSupplies: [...new Map(rows.map(row => [String(row.utenza_id), {
      id: String(row.utenza_id),
      interno: row.Interno || row.interno || null,
    }])).values()],
    billDocumentRows: billDocumentRows.map(mapBillDocumentRow),

    readings: invoices
      .filter((invoice) => invoice.readingCurrent !== null && invoice.readingCurrent !== undefined)
      .map((invoice) => ({
        month: invoice.period,
        value: Number(invoice.readingCurrent || 0),
      }))
      .reverse(),

    serviceNotes: [
      "Profilo collegato al portale clienti Idromardi",
      "Identita verificata tramite dati utenza",
      "Puoi aggiornare i dati di contatto dalla sezione Profilo",
    ],
  };
}

async function getRowsByAccountGroupId(accountGroupId) {
  const [rows] = await pool.execute(
    `
      SELECT
        apu.id,
        apu.account_group_id,
        apu.id_Condominio,
        apu.id_user,
        apu.id_auto,
        apu.interno,
        apu.email,
        apu.access_identifier,
        apu.status,

        u.id AS utenza_id,
        u.Nome,
        u.Cognome,
        u.Mobile,
        u.C_F,
        u.Interno,
        u.Isolato,
        u.Scala,
        u.Palazzina,
        u.Matricola_Contatore,
        u.stato AS utenza_stato,

        c.id AS condominio_id,
        c.nome AS condominio_nome,
        c.indirizzo AS condominio_indirizzo,
        c.citta AS condominio_citta

      FROM activated_portal_users apu

      INNER JOIN utenze_v2 u
        ON u.id COLLATE utf8mb4_unicode_ci
         = apu.id_auto COLLATE utf8mb4_unicode_ci

      LEFT JOIN condomini_v2 c
        ON c.id COLLATE utf8mb4_unicode_ci
         = u.condominio_id COLLATE utf8mb4_unicode_ci

      WHERE apu.account_group_id = ?
        AND apu.status = 'ACTIVE'

      ORDER BY apu.id_user ASC
    `,
    [accountGroupId]
  );

  return rows;
}

async function getInvoiceRowsByUtenzeIds(utenzaIds, { recentOnly = false } = {}) {
  if (!utenzaIds.length) return [];

  const placeholders = utenzaIds.map(() => "?").join(", ");

  const [rows] = await pool.execute(
    `
      SELECT
        fs.id AS sessione_fattura_id,
        fs.stato AS stato_fattura,
        fs.data_fattura,

        ls.period_month,
        ls.period_year,

        SUM(COALESCE(fr.consumo_totale, 0)) AS consumo_totale,
        SUM(COALESCE(fr.consumo_normale, 0)) AS consumo_normale,
        SUM(COALESCE(fr.consumo_acconto, 0)) AS consumo_acconto,
        SUM(COALESCE(fr.totale, 0)) AS totale,

        MIN(fr.lettura_precedente) AS lettura_precedente,
        MAX(fr.lettura_attuale) AS lettura_attuale,

        COUNT(*) AS righe_count,
        GROUP_CONCAT(fr.id_utenza ORDER BY fr.id_utenza SEPARATOR ',') AS utenze_ids

      FROM fatture_righe fr

      INNER JOIN fatture_sessioni fs
        ON fs.id COLLATE utf8mb4_unicode_ci
         = fr.id_fattura COLLATE utf8mb4_unicode_ci

      LEFT JOIN letture_sessioni ls
        ON ls.id COLLATE utf8mb4_unicode_ci
         = fs.id_periodo_attuale COLLATE utf8mb4_unicode_ci

      WHERE fr.id_utenza IN (${placeholders})

      GROUP BY
        fs.id,
        fs.stato,
        fs.data_fattura,
        ls.period_month,
        ls.period_year

      ORDER BY
        ls.period_year DESC,
        ls.period_month DESC,
        fs.created_at DESC
      ${recentOnly ? "LIMIT 4" : ""}
    `,
    utenzaIds
  );

  return rows;
}

async function getBillDocumentsByUtenzeIds(utenzaIds, documentId = null) {
  if (!utenzaIds.length) return [];

  const placeholders = utenzaIds.map(() => "?").join(", ");

  const [rows] = await pool.execute(
    `
      SELECT
        rp.id,
        rp.id_utenza,
        rp.condominio_id,
        rp.period_key,
        rp.filename,
        rp.filepath,
        rp.trimestre_label,
        rp.data_lettura,
        rp.created_at,

        u.Interno AS interno,
        u.Nome AS nome,
        u.Cognome AS cognome

      FROM ripartizione_pdfs rp

      LEFT JOIN utenze_v2 u
        ON u.id COLLATE utf8mb4_unicode_ci
         = rp.id_utenza COLLATE utf8mb4_unicode_ci

      WHERE rp.id_utenza IN (${placeholders}) ${documentId ? "AND rp.id = ?" : ""}

      ORDER BY rp.created_at DESC
    `,
    documentId ? [...utenzaIds, documentId] : utenzaIds
  );

  return rows;
}

const isPdf = bytes => bytes.length <= MAX_BILL_BYTES && bytes.subarray(0, 5).toString() === "%PDF-";

async function readLocalLegacyBill(objectPath) {
  if (!/^\/?storage\//.test(objectPath)) return null;
  try {
    const root = await realpath(path.resolve(__dirname, "..", "storage"));
    const file = await realpath(path.join(root, objectPath.replace(/^\/?storage\//, "")));
    const relative = path.relative(root, file);
    if (!relative || path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`)) return null;
    const info = await stat(file);
    if (!info.isFile() || info.size > MAX_BILL_BYTES) return null;
    const bytes = await readFile(file);
    return isPdf(bytes) ? bytes : null;
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes(error.code)) return null;
    throw error;
  }
}

async function getStoredLegacyBillPdf(accountGroupId, supplyId, documentId) {
  const supplies = await getRowsByAccountGroupId(accountGroupId);
  const supply = supplies.find(row => String(row.utenza_id) === supplyId);
  if (!supply) return null;
  const [bill] = await getBillDocumentsByUtenzeIds([supplyId], documentId);
  if (!bill || (bill.condominio_id && bill.condominio_id !== supply.condominio_id)) return null;

  const objectPath = String(bill.filepath || "").trim();
  if (!objectPath || /(?:^|[/\\])\.{1,2}(?:$|[/\\])/.test(objectPath)) return null;
  const localPdf = await readLocalLegacyBill(objectPath);
  if (localPdf) return localPdf;
  const configuredOrigins = [BASE_URL, DOCUMENTS_BASE_URL].filter(value => /^https:\/\//i.test(value)).map(value => new URL(value).origin);
  const candidates = [];
  if (!/^https?:\/\//i.test(objectPath) && R2_BUCKET && R2_ENDPOINT && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY) {
    const url = new URL(`${getR2BaseEndpoint()}/${R2_BUCKET}/${encodeObjectPath(buildDocumentObjectPath(bill))}`);
    if (url.protocol === "https:") candidates.push({ url, headers: getSignedR2Headers(url) });
  }
  const publicUrl = buildDocumentUrl(bill);
  if (/^https:\/\//i.test(publicUrl || "")) {
    const url = new URL(publicUrl);
    if (!url.username && !url.password && configuredOrigins.includes(url.origin)) candidates.push({ url });
  }
  for (const { url, headers } of candidates) {
    const response = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(6000) });
    if ([403, 404, 410].includes(response.status)) { await response.body?.cancel(); continue; }
    if (!response.ok) throw new Error("Archivio bollette non raggiungibile.");
    if (Number(response.headers.get("content-length")) > MAX_BILL_BYTES) { await response.body?.cancel(); return null; }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (isPdf(bytes)) return bytes;
  }
  return null;
}

async function resolveBillDocuments(utenzaIds) {
  const rows = await getBillDocumentsByUtenzeIds(utenzaIds);
  return Promise.all(rows.map(async (row) => ({
    ...row,
    resolvedFileUrl: await resolveDocumentUrl(row),
  })));
}

async function getPortalBillDocuments(accountGroupId, supplyId) {
  const rows = await getRowsByAccountGroupId(accountGroupId);
  if (!rows.some((row) => String(row.utenza_id) === supplyId)) return null;
  return (await resolveBillDocuments([supplyId])).map(mapBillDocumentRow).map((document) => ({
    id: String(document.id),
    period: document.period,
    periodKey: document.periodKey,
    date: document.createdAt,
    filename: document.filename,
    fileUrl: document.fileUrl,
  }));
}

async function getPortalDataByAccountGroupId(accountGroupId, { includeDocuments = true } = {}) {
  const rows = await getRowsByAccountGroupId(accountGroupId);

  if (!rows.length) return null;

  const utenzaIds = rows.map((row) => row.utenza_id).filter(Boolean);
  const invoiceRows = await getInvoiceRowsByUtenzeIds(utenzaIds);
  const resolvedBillDocumentRows = includeDocuments ? await resolveBillDocuments(utenzaIds) : [];

  return buildPortalData(rows, invoiceRows, resolvedBillDocumentRows);
}

async function exportInvoicesByAccountGroupId(accountGroupId) {
  const rows = await getRowsByAccountGroupId(accountGroupId);

  if (!rows.length) {
    throw Object.assign(new Error("Profilo non trovato."), { statusCode: 404 });
  }

  const utenzaIds = rows.map((row) => row.utenza_id).filter(Boolean);
  const invoiceRows = await getInvoiceRowsByUtenzeIds(utenzaIds);
  const visibleInvoices = invoiceRows
    .map(mapInvoiceRow)
    .filter(
      (invoice) =>
        Number(invoice.amount || 0) > 0 ||
        Number(invoice.consumption || 0) > 0
    );

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Idromardi";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet("Fatture");

  sheet.columns = [
    { header: "ID", key: "id", width: 38 },
    { header: "Periodo", key: "period", width: 22 },
    { header: "Data emissione", key: "issued", width: 20 },
    { header: "Scadenza", key: "due", width: 20 },
    { header: "Consumo mc", key: "consumption", width: 15 },
    { header: "Lettura precedente", key: "readingPrevious", width: 20 },
    { header: "Lettura attuale", key: "readingCurrent", width: 20 },
    { header: "Importo EUR", key: "amount", width: 15 },
    { header: "Stato", key: "status", width: 18 },
  ];

  for (const invoice of visibleInvoices) {
    sheet.addRow({
      id: invoice.id,
      period: invoice.period,
      issued: invoice.issued,
      due: invoice.due || "Non disponibile",
      consumption: Number(invoice.consumption || 0),
      readingPrevious: invoice.readingPrevious ?? "",
      readingCurrent: invoice.readingCurrent ?? "",
      amount: Number(invoice.amount || 0),
      status: invoice.status,
    });
  }

  sheet.getRow(1).font = { bold: true };
  sheet.getRow(1).height = 22;

  sheet.eachRow((row) => {
    row.eachCell((cell) => {
      cell.alignment = { vertical: "middle" };
    });
  });

  sheet.getColumn("amount").numFmt = "#,##0.00";
  sheet.getColumn("consumption").numFmt = "#,##0.00";

  return workbook.xlsx.writeBuffer();
}

async function updatePortalProfile(accountGroupId, profile) {
  const [linkedUsers] = await pool.execute(
    `
      SELECT id_auto
      FROM activated_portal_users
      WHERE account_group_id = ?
        AND status = 'ACTIVE'
    `,
    [accountGroupId]
  );

  if (!linkedUsers.length) return null;

  const idAutoValues = linkedUsers.map((user) => user.id_auto);
  const placeholders = idAutoValues.map(() => "?").join(", ");

  await pool.execute(
    `
      UPDATE utenze_v2
      SET
        Mobile = ?,
        C_F = ?,
        updated_at = NOW()
      WHERE id IN (${placeholders})
    `,
    [profile.mobile || profile.phone || "", profile.fiscalCode || "", ...idAutoValues]
  );

  return getPortalDataByAccountGroupId(accountGroupId);
}

module.exports = {
  getRowsByAccountGroupId,
  updatePortalProfile,
  getPortalDataByAccountGroupId,
  getPortalBillDocuments,
  getStoredLegacyBillPdf,
  exportInvoicesByAccountGroupId,
  askPortalAssistant,
};
