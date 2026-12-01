import assert from "node:assert/strict";
import test from "node:test";
import { downloadBill, listBills, listHistory, listSupplies, sendReading } from "../src/api.ts";
import { billTitle, billYear, filterBills } from "../src/bills.ts";

test("waits for the readings service to start while preserving real authorization errors", { timeout: 5000 }, async (context) => {
  const original = process.env.EXPO_PUBLIC_PORTAL_API_URL;
  process.env.EXPO_PUBLIC_PORTAL_API_URL = "https://portal-test.example.invalid";
  context.after(() => {
    if (original === undefined) delete process.env.EXPO_PUBLIC_PORTAL_API_URL;
    else process.env.EXPO_PUBLIC_PORTAL_API_URL = original;
  });
  const calls = [];
  const supplies = { accountId: "fixture-account", supplies: [] };
  const warming = () => Response.json({ code: "RETRY_READINGS" }, { status: 503 });
  context.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push(url);
    if (url.includes("/history")) {
      return Response.json({ code: "ACCOUNT_UNAVAILABLE" }, { status: 401 });
    }
    if (url.endsWith("/submissions")) return warming();
    assert.ok(url.endsWith("/supplies?period=platform"));
    assert.equal(options.method, "GET");
    return calls.length === 2 ? Response.json(supplies) : warming();
  });

  assert.deepEqual(await listSupplies("fixture-token", () => true), supplies);
  await assert.rejects(listSupplies("fixture-token", () => false), { status: 503, code: "RETRY_READINGS" });
  await assert.rejects(listHistory("fixture-token", "fixture-supply", 0, () => true), { status: 401, code: "ACCOUNT_UNAVAILABLE" });
  await assert.rejects(sendReading("fixture-token", { supplyId: "fixture-supply", submissionId: "fixture-id", context: "fixture", value: 321 }),
    { status: 503, code: "RETRY_READINGS" });
  assert.equal(calls.length, 5);
});

test("retries the same payload after connectivity loss and requires a matching server receipt", async (context) => {
  const original = process.env.EXPO_PUBLIC_PORTAL_API_URL;
  process.env.EXPO_PUBLIC_PORTAL_API_URL = "https://portal-test.example.invalid";
  context.after(() => {
    if (original === undefined) delete process.env.EXPO_PUBLIC_PORTAL_API_URL;
    else process.env.EXPO_PUBLIC_PORTAL_API_URL = original;
  });
  const payload = { supplyId: "fixture-supply", submissionId: "fixture-id", context: "fixture-context", value: 321 };
  const reading = { id: payload.submissionId, supplyId: payload.supplyId, value: payload.value, status: "TO_BE_ACCEPTED" };
  const calls = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, body: JSON.parse(options.body) });
    if (calls.length === 1) throw new TypeError("Network error");
    return Response.json(calls.length === 2 ? { id: "other-submission" } : reading);
  });
  await assert.rejects(sendReading("fixture-token", payload), /Connessione interrotta/);
  await assert.rejects(sendReading("fixture-token", payload), /Conferma di ricezione non disponibile/);
  assert.deepEqual(await sendReading("fixture-token", payload), reading);
  assert.ok(calls.every(call => call.url.endsWith("/api/portal/self-readings/submissions")));
  for (const call of calls) assert.deepEqual(call.body, payload);
});

test("sends a photo without local file metadata and waits for attachment confirmation", async (context) => {
  const original = process.env.EXPO_PUBLIC_PORTAL_API_URL;
  process.env.EXPO_PUBLIC_PORTAL_API_URL = "https://portal-test.example.invalid";
  context.after(() => {
    if (original === undefined) delete process.env.EXPO_PUBLIC_PORTAL_API_URL;
    else process.env.EXPO_PUBLIC_PORTAL_API_URL = original;
  });
  const reading = { supplyId: "fixture-supply", submissionId: "fixture-id", context: "fixture-context", value: 321 };
  const photo = { jpeg: "fixture-jpeg", capturedAt: "2026-03-01T10:00:00.000Z" };
  const record = { id: reading.submissionId, supplyId: reading.supplyId, value: reading.value, status: "TO_BE_ACCEPTED" };
  const payload = { ...reading, period: "03/2026", photo: { reference: "local-file.jpg", width: 2048, height: 1536, capturedAt: photo.capturedAt } };
  let attempts = 0;
  context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.ok(url.endsWith("/api/portal/self-readings/submissions/with-photo"));
    assert.deepEqual(JSON.parse(options.body), { ...reading, photo });
    return Response.json({ ...record, hasPhoto: ++attempts > 1 });
  });
  await assert.rejects(sendReading("fixture-token", payload), /Foto da inviare non disponibile/);
  await assert.rejects(sendReading("fixture-token", payload, photo), /Conferma di ricezione non disponibile/);
  assert.deepEqual(await sendReading("fixture-token", payload, photo), { ...record, hasPhoto: true });
});

test("fetches issued bills for the selected supply and searches by words, period and year", async (context) => {
  const original = process.env.EXPO_PUBLIC_PORTAL_API_URL;
  process.env.EXPO_PUBLIC_PORTAL_API_URL = "https://portal-test.example.invalid";
  context.after(() => {
    if (original === undefined) delete process.env.EXPO_PUBLIC_PORTAL_API_URL;
    else process.env.EXPO_PUBLIC_PORTAL_API_URL = original;
  });
  const bills = [
    { id: "123", source: "legacy", periodKey: "2026_03", period: "1° trimestre 2026", filename: "Bolletètta Roma.pdf", date: "2026-03-15" },
    { id: "456", source: "generated", periodKey: "2025_12", period: "", filename: "a47621a9-e07d-4c65-a5f5-057bb99f4794.pdf", date: "2026-01-08" },
  ];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.ok(url.endsWith("/api/portal/self-readings/bills?supplyId=fixture%20supply"));
    assert.equal(options.headers.Authorization, "Bearer fixture-token");
    return Response.json({ bills });
  });
  assert.deepEqual((await listBills("fixture-token", "fixture supply", () => true)).bills, bills);
  assert.deepEqual(filterBills(bills, "bolletetta 2026-03", ""), [bills[0]]);
  assert.deepEqual(filterBills(bills, "dicembre", "2025"), [bills[1]]);
  assert.deepEqual(filterBills(bills, "456", ""), [bills[1]]);
  assert.equal(billYear(bills[1]), "2025");
  assert.equal(billTitle(bills[0]), "Bolletta · 1° trimestre 2026");
  assert.equal(billTitle(bills[1]), "Bolletta · dicembre 2025");

  const pdf = new TextEncoder().encode("%PDF-fixture");
  let downloadCount = 0;
  context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.ok(url.endsWith("/api/portal/self-readings/bill-pdf?supplyId=fixture+supply&source=generated&documentId=456"));
    assert.equal(options.headers.Authorization, "Bearer fixture-token");
    assert.equal(options.redirect, "error");
    return new Response(++downloadCount === 1 ? pdf : "<html>Not a PDF</html>", { headers: { "Content-Type": "application/pdf" } });
  });
  const { signal } = new AbortController();
  assert.deepEqual(await downloadBill("fixture-token", "fixture supply", bills[1], signal), pdf);
  await assert.rejects(downloadBill("fixture-token", "fixture supply", bills[1], signal), /non è un PDF/);
});
