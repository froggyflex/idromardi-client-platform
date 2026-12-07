const express = require("express");
const { createHmac } = require("node:crypto");
const authenticate = require("../middleware/authMiddleware");

const router = express.Router();
const sendPdf = (res, bytes) => res.type("application/pdf").set("X-Content-Type-Options", "nosniff").send(bytes);

function relay(operation, selectInput) {
  return async (req, res) => {
    const secret = process.env.CUSTOMER_SELF_READINGS_BRIDGE_SECRET;
    const base = process.env.CUSTOMER_SELF_READINGS_MAIN_API_URL;
    res.set("Cache-Control", "no-store");
    if (req.user.temporaryPassword) {
      return res.status(403).json({ code: "PASSWORD_CHANGE_REQUIRED", message: "Cambia la password temporanea per continuare." });
    }
    if (req.user.temporaryPassword !== false) {
      return res.status(401).json({ code: "INVALID_PORTAL_SESSION", message: "Accedi di nuovo al portale per continuare." });
    }
    if (!base || !secret || secret.length < 32) {
      return res.status(503).json({ code: "UNAVAILABLE", message: "Il servizio di autolettura non è disponibile." });
    }
    const { accountGroupId, portalUserId } = req.user;
    const input = selectInput(req);
    const body = JSON.stringify({ actor: { accountGroupId, portalUserId: String(portalUserId) }, input });
    try {
      const endpoint = new URL("/api/internal/customer-readings/" + operation, base);
      if (endpoint.protocol !== "https:" && (endpoint.protocol !== "http:" ||
          !["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname))) throw new Error("Invalid endpoint");
      const timestamp = String(Date.now());
      const signature = createHmac("sha256", secret).update(`customer-readings.v1:${operation}:${timestamp}:`).update(body).digest("hex");
      const withPhoto = operation === "submitPhoto";
      const withPdf = operation === "billPdf";
      const timeout = withPhoto ? 20_000 : withPdf ? (input.source === "booklet" ? 24_000 : 14_000) : 8000;
      if (withPhoto || withPdf) res.setTimeout(30_000);
      const result = await fetch(endpoint, {
        method: "POST", body, redirect: "error", signal: AbortSignal.timeout(timeout),
        headers: { "Content-Type": "application/json", "X-Idromardi-Timestamp": timestamp, "X-Idromardi-Signature": signature },
      });
      if (withPdf && result.ok && result.headers.get("content-type")?.startsWith("application/pdf")) {
        const bytes = Buffer.from(await result.arrayBuffer());
        return sendPdf(res, bytes);
      }
      const data = await result.json();
      if (result.ok && !withPdf) return res.json(data);
      if (withPdf && result.status === 410 && data.code === "PDF_FILE_MISSING" && input.source === "legacy") {
        const { getStoredLegacyBillPdf } = require("../services/portalService");
        const bytes = await getStoredLegacyBillPdf(accountGroupId, input.supplyId, input.documentId);
        if (bytes) return sendPdf(res, bytes);
      }
      if ((result.status >= 400 && result.status < 500 && data.code !== "BRIDGE_UNAUTHORIZED") ||
          data.code === "PHOTO_STORAGE_FAILED") {
        return res.status(result.status).json({ code: data.code, message: data.error ?? "Richiesta non riuscita." });
      }
    } catch {
      // A retry after an interrupted submission uses the same submission ID.
    }
    return res.status(503).json({ code: "RETRY_READINGS", message: "Servizio di autolettura temporaneamente non disponibile. Riprova tra poco." });
  };
}

router.use(authenticate);
const readingInput = ({ body }) => ({
  supplyId: body?.supplyId, value: body?.value, submissionId: body?.submissionId, context: body?.context,
});
router.post("/submissions/with-photo", express.json({ limit: "3mb", inflate: false }), relay("submitPhoto", req => ({
  ...readingInput(req), photo: { jpeg: req.body?.photo?.jpeg, capturedAt: req.body?.photo?.capturedAt },
})));
router.use(express.json({ limit: "4kb" }));
router.get("/supplies", relay("eligible", ({ query }) => ({ followPlatform: query.period === "platform" })));
// A legacy photo-less request may only recover an existing receipt.
router.post("/submissions", relay("submit", req => ({ ...readingInput(req), requirePhoto: true })));
router.get("/history", relay("history", ({ query }) => ({ supplyId: query.supplyId, offset: query.offset })));
router.get("/bills", relay("bills", ({ query }) => ({ supplyId: query.supplyId })));
router.get("/bill-pdf", relay("billPdf", ({ query }) => ({ supplyId: query.supplyId, source: query.source, documentId: query.documentId })));

// Do not return or log a JSON parser error's body, which can contain the photo.
router.use((error, _req, res, next) => {
  if (error.type === "entity.too.large") return res.status(413).json({
    code: "PHOTO_TOO_LARGE", message: "La foto deve essere un JPEG di massimo 2 MB.",
  });
  if (error.status >= 400 && error.status < 500) return res.status(error.status).json({
    code: "INVALID_BODY", message: "Dati dell’invio non leggibili.",
  });
  next(error);
});

module.exports = router;
