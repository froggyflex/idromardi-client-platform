const { performance } = require("node:perf_hooks");

function integerSetting(value, fallback, min, max) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

function createMetrics(resource) {
  let buckets = new Map(), timer;
  return (event, elapsed) => {
    const bucket = buckets.get(event) || { count: 0 };
    bucket.count++;
    if (Number.isFinite(elapsed)) {
      bucket.sumMs = Math.round(((bucket.sumMs || 0) + elapsed) * 10) / 10;
      bucket.maxMs = Math.max(bucket.maxMs || 0, Math.round(elapsed));
    }
    buckets.set(event, bucket);
    if (timer) return;
    timer = setTimeout(() => {
      console.info("[capacity]", JSON.stringify({ resource, windowSeconds: 60, events: Object.fromEntries(buckets) }));
      buckets = new Map();
      timer = undefined;
    }, 60_000);
    timer.unref();
  };
}

function createCapacityGate({ slots, queueLimit, waitMs, resource, metric = createMetrics(resource) }) {
  const waiting = new Set();
  let active = 0;
  const busy = code => Object.assign(new Error("Servizio temporaneamente occupato. Riprova tra poco."), {
    code, statusCode: 503, retryAfter: 2, publicMessage: "Servizio temporaneamente occupato. Riprova tra poco.",
  });

  function admit(resolve, queuedAt) {
    active++;
    metric("admitted", performance.now() - queuedAt);
    const started = performance.now();
    let released = false;
    resolve(() => {
      if (released) return;
      released = true;
      active--;
      metric("released", performance.now() - started);
      for (const next of waiting) {
        waiting.delete(next);
        clearTimeout(next.timer);
        if (performance.now() - next.queuedAt < waitMs) {
          admit(next.resolve, next.queuedAt);
          return;
        }
        next.expire();
      }
    });
  }

  return () => new Promise((resolve, reject) => {
    const queuedAt = performance.now();
    if (active < slots) return admit(resolve, queuedAt);
    if (waiting.size >= queueLimit) {
      metric("queue_full");
      return reject(busy(`${resource}_BUSY`));
    }
    metric("queued");
    const item = { resolve, queuedAt, expire() {
      waiting.delete(item);
      metric("wait_timeout", performance.now() - queuedAt);
      reject(busy(`${resource}_WAIT_TIMEOUT`));
    } };
    item.timer = setTimeout(item.expire, waitMs);
    waiting.add(item);
  });
}

module.exports = { createCapacityGate, createMetrics, integerSetting };
