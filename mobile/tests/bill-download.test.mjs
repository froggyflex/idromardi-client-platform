import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { billPdfFilename } from "../src/bills.ts";

const source = new URL("../src/bill-download.ts", import.meta.url).href;
const mockFileSystem = "data:text/javascript,export class Directory { static pickDirectoryAsync() {} }";
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "expo-file-system" && context.parentURL === source) {
      return { url: mockFileSystem, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const { saveBillPdf } = await import(source);
hooks.deregister();
const { Directory } = await import(mockFileSystem);

const pdf = Uint8Array.from([37, 80, 68, 70, 45]);
const filename = "Bolletta dicembre 2026.pdf";
const codedError = code => Object.assign(new Error(code), { code });

test("downloads use the readable period and a safe PDF extension", () => {
  const bill = { id: "document-id", source: "generated", period: "10/2026 – 12/2026", periodKey: null, date: null, filename: "internal-id.pdf" };
  assert.equal(billPdfFilename(bill), "Bolletta 10-2026 - 12-2026.pdf");
  assert.equal(billPdfFilename({ ...bill, period: "", periodKey: "2026-12" }), filename);
});

test("saving preserves the PDF bytes and gives a new copy its own name", async context => {
  const names = [];
  context.mock.method(Directory, "pickDirectoryAsync", async () => ({
    createFile(name, mime) {
      assert.equal(mime, "application/pdf");
      names.push(name);
      if (name === filename) throw codedError("ERR_FILE_ALREADY_EXISTS");
      return { write: bytes => assert.deepEqual(bytes, pdf) };
    },
  }));
  assert.equal(await saveBillPdf(filename, pdf, () => true), true);
  assert.deepEqual(names, [filename, "Bolletta dicembre 2026 (2).pdf"]);
});

test("closing the folder picker or leaving the current account does not save a copy", async context => {
  const pick = context.mock.method(Directory, "pickDirectoryAsync", async () => {
    throw codedError("ERR_FILE_PICKING_CANCELLED");
  });
  assert.equal(await saveBillPdf(filename, pdf, () => true), false);
  pick.mock.mockImplementation(async () => { throw codedError("ERR_PICKER_CANCELLED"); });
  assert.equal(await saveBillPdf(filename, pdf, () => true), false);
  pick.mock.mockImplementation(async () => ({ createFile: () => assert.fail("stale request wrote a file") }));
  assert.equal(await saveBillPdf(filename, pdf, () => false), false);
});

test("a failed write removes the incomplete copy and reports a useful error", async context => {
  const deletePartial = context.mock.fn();
  context.mock.method(Directory, "pickDirectoryAsync", async () => ({
    createFile: () => ({
      write: () => { throw new Error("Write failed"); },
      delete: deletePartial,
    }),
  }));
  await assert.rejects(saveBillPdf(filename, pdf, () => true), /Scegli una cartella scrivibile/);
  assert.equal(deletePartial.mock.callCount(), 1);
});
