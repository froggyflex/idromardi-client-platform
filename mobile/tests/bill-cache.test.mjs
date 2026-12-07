import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const source = new URL("../src/bill-cache.ts", import.meta.url).href;
const fx = "data:text/javascript," + encodeURIComponent(`
  const dirs = new Set(['/cache']);
  const files = new Map();
  export const Paths = {cache:'/cache'};
  export class Directory {
    constructor(base, name) { this.path = (base.path || base) + '/' + name; this.name = name; }
    get exists() { return dirs.has(this.path); }
    create() {
      const parts = this.path.split('/').filter(Boolean);
      parts.forEach((_, i) => dirs.add('/' + parts.slice(0, i+1).join('/')));
    }
    delete() {
      for (const dir of dirs) if (dir === this.path || dir.startsWith(this.path+'/')) dirs.delete(dir);
      for (const file of files.keys()) if (file.startsWith(this.path+'/')) files.delete(file);
    }
    list() {
      return [...dirs].filter(key => key.startsWith(this.path+'/') && !key.slice(this.path.length+1).includes('/'))
        .map(key => new Directory(this,key.slice(this.path.length+1)));
    }
  }
  export class File {
    constructor(directory, name) { this.path = directory.path + '/' + name; }
    get exists() { return files.has(this.path); }
    get size() { return files.get(this.path)?.length; }
    write(content) { files.set(this.path, content); }
    textSync() { return files.get(this.path); }
  }
`);
const crypto = "data:text/javascript," + encodeURIComponent(`
  import { createHash } from 'node:crypto';
  export const CryptoDigestAlgorithm = { SHA256:'sha256' };
  export const digestStringAsync = async (algorithm, value) => createHash(algorithm).update(value).digest('hex');
`);
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === source) {
      if (specifier === "expo-file-system") return { url: fx, shortCircuit: true };
      if (specifier === "expo-crypto") return { url: crypto, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
const { clearBillCache, openBillCache } = await import(source);
hooks.deregister();

const token = (sub, duration = 300) => `e30.${Buffer.from(JSON.stringify({ sub, exp: Math.floor(Date.now()/1000) + duration })).toString("base64url")}.fixture`;
const bytes = Uint8Array.from([37, 80, 68, 70, 45, 49]);
const bill = { source: "booklet", id: "v-one", supplyId: "meter-a", supplyLabel: "Interno A",
  period: "Luglio 2026", periodKey: "2026-07", date: null, filename: "bolletta.pdf" };

test("saved bills reopen in the same private session without crossing into another session", async () => {
  clearBillCache();
  const firstLogin = token("first");
  const scope = await openBillCache(firstLogin);
  assert.ok(scope.save(bill, bytes));
  assert.ok((await openBillCache(firstLogin)).get(bill));
  assert.deepEqual(scope.list("meter-a"), [bill]);
  assert.deepEqual(scope.list("meter-b"), []);
  assert.deepEqual((await openBillCache(token("second"))).list(), []);
  assert.deepEqual((await openBillCache(token("expired", -1))).list(), []);
  clearBillCache();
  assert.equal(scope.get(bill), null);
  assert.equal(scope.save(bill, bytes), null);
  assert.deepEqual((await openBillCache(firstLogin)).list(), []);
});

test("an online list removes obsolete versions for the selected supply only", async () => {
  clearBillCache();
  const scope = await openBillCache(token("test"));
  const replacement = { ...bill, id: "v-two" };
  const other = { ...bill, supplyId: "meter-b" };
  scope.save(bill, bytes);
  scope.save(other, bytes);
  scope.retain(bill.supplyId, [replacement]);
  assert.equal(scope.get(bill), null);
  assert.ok(scope.get(other));
  assert.ok(scope.save(replacement, bytes));
  assert.deepEqual(scope.list("meter-a"), [replacement]);
});
