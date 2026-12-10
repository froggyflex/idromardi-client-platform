import assert from "node:assert/strict";
import test from "node:test";
import { askPortalAssistant, support } from "../src/api.ts";
import { mergeSupportThread, prependSupportMessages } from "../src/support-thread.ts";

const origin = "https://portal-test.example.invalid";
const supportRoot = "/api/portal/support";
const token = "fixture-account-token";
const requestId = "a0f61517-d428-4cf3-9638-4a2d255278cb";

function configureApi(context) {
  const original = process.env.EXPO_PUBLIC_PORTAL_API_URL;
  process.env.EXPO_PUBLIC_PORTAL_API_URL = origin;
  context.after(() => {
    if (original === undefined) delete process.env.EXPO_PUBLIC_PORTAL_API_URL;
    else process.env.EXPO_PUBLIC_PORTAL_API_URL = original;
  });
}

test("routes app help through the signed-in customer portal", async context => {
  configureApi(context);
  const link = { id: "owned-meter-id", number: 12, interno: "2A", scala: "C", building: "Condominio test" };
  const list = { items: [{ id: requestId, unread: 1 }], page: 2, pageSize: 25, total: 26 };
  const thread = { request: { id: requestId }, messages: [], hasMore: false };
  const draft = { id: requestId, subject: "Consumi", category: "BILLING", utenzaId: link.id, body: "Vorrei un chiarimento." };
  const reply = { id: "68885aa7-db24-45b0-8d85-af574c2c8457", body: "Grazie per la risposta." };
  const read = { messageId: reply.id };
  const path = `${supportRoot}/requests/${requestId}`;
  const question = "Dove trovo la bolletta?";
  const answer = "Apri la sezione Bollette.";
  const checks = [
    ["GET", `${supportRoot}/requests?page=2`, undefined, list],
    ["GET", `${supportRoot}/identity`, undefined, { links: [link] }],
    ["GET", path, undefined, thread],
    ["GET", `${path}?before=${reply.id}`, undefined, thread],
    ["POST", `${path}/read`, read, { success: true }],
    ["POST", `${supportRoot}/requests`, draft, null],
    ["POST", `${supportRoot}/requests`, draft, thread],
    ["POST", `${path}/messages`, reply, null],
    ["POST", `${path}/messages`, reply, thread],
    ["POST", "/api/portal/chat", { message: question, consentVersion: "2026-12-10" }, { answer }],
    ["POST", "/api/portal/chat", { message: question, consentVersion: "2026-12-10" }, {}],
  ];
  const calls = [];
  context.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push([options.method, url, options.body && JSON.parse(options.body), options.headers.Authorization]);
    const data = checks[calls.length - 1]?.[3];
    if (data === null) throw new TypeError("Network error before response");
    return Response.json(data);
  });
  const { signal } = new AbortController();
  assert.deepEqual(await support.list(token, 2, signal), list);
  assert.deepEqual(await support.identity(token, signal), { links: [link] });
  assert.deepEqual(await support.thread(token, requestId, signal), thread);
  assert.deepEqual(await support.thread(token, requestId, signal, reply.id), thread);
  assert.deepEqual(await support.markRead(token, requestId, reply.id, signal), { success: true });
  await assert.rejects(support.create(token, draft, signal), /Connessione interrotta/);
  assert.deepEqual(await support.create(token, draft, signal), thread);
  await assert.rejects(support.reply(token, requestId, reply, signal), /Connessione interrotta/);
  assert.deepEqual(await support.reply(token, requestId, reply, signal), thread);
  assert.equal(await askPortalAssistant(token, question, signal), answer);
  await assert.rejects(askPortalAssistant(token, question, signal), /Risposta dell’assistente non disponibile/);
  assert.deepEqual(calls, checks.map(([method, path, body]) => [method, origin + path, body, `Bearer ${token}`]));
});

test("keeps session errors and cancels support calls when the app leaves the screen", async context => {
  configureApi(context);
  const { signal } = new AbortController();
  const fetchMock = context.mock.method(globalThis, "fetch", async () => Response.json({ message: "Sessione non valida." }, { status: 401 }));
  await assert.rejects(support.list(token, 1, signal), { status: 401, message: "Sessione non valida." });

  fetchMock.mock.mockImplementation(async (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
  }));
  const controller = new AbortController();
  const pending = support.thread(token, requestId, controller.signal);
  controller.abort();
  await assert.rejects(pending, /Connessione interrotta/);
});

test("keeps older messages loaded and does not overwrite a newer thread", () => {
  const at = "2026-03-04T11:00:00.000Z";
  const messages = ["1", "2", "3", "4"].map(id => ({ id, body: `Message ${id}`, sender: "OPERATOR", created_at: at }));
  const [one, two, three, four] = messages;
  const page = (version, records, hasMore, id = requestId) => ({ request: { id, version }, messages: records, hasMore });
  const recent = page(2, [two, three], true);
  const withOlder = prependSupportMessages(recent, page(2, [one, two], false));
  assert.deepEqual(withOlder, page(2, [one, two, three], false));
  assert.deepEqual(mergeSupportThread(withOlder, page(3, [three, four], true)), page(3, messages, false));
  assert.equal(mergeSupportThread(withOlder, page(1, [two], false)), withOlder);
  assert.equal(prependSupportMessages(withOlder, page(2, [four], false, "another-thread")), withOlder);
});
