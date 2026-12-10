const {
  getPortalDataByAccountGroupId,
  getPortalBillDocuments,
  updatePortalProfile,
  exportInvoicesByAccountGroupId,
  askPortalAssistant
} = require("../services/portalService");
const { prepareQuestion } = require("../services/assistantPrivacy");

 

async function chatWithPortalAssistant(req, res, next) {
  res.set("Cache-Control", "no-store");
  try {
    const accountGroupId = req.user?.accountGroupId;

    if (!accountGroupId) {
      return res.status(401).json({ message: "Sessione non valida." });
    }

    if (req.user.temporaryPassword === true) return res.status(403).json({
      code: "PASSWORD_CHANGE_REQUIRED", message: "Cambia la password temporanea per continuare.",
    });
    const question = prepareQuestion(req.body);
    if (question.error) return res.status(question.status).json({ code: question.code, message: question.error });

    const answer = await askPortalAssistant(accountGroupId, question.message);

    return res.json({ answer });
  } catch (error) {
    return next(error);
  }
}

async function getCurrentPortalUser(req, res, next) {
  try {
    const accountGroupId = req.user?.accountGroupId;

    if (!accountGroupId) {
      return res.status(401).json({ message: "Sessione non valida." });
    }

    const data = await getPortalDataByAccountGroupId(accountGroupId, {
      includeDocuments: req.query.documents !== "none",
    });

    if (!data) {
      return res.status(404).json({ message: "Profilo non trovato." });
    }

    return res.json(data);
  } catch (error) {
    return next(error);
  }
}

async function listCurrentPortalBillDocuments(req, res, next) {
  res.setHeader("Cache-Control", "no-store");
  const accountGroupId = req.user?.accountGroupId;
  if (!accountGroupId) return res.status(401).json({ message: "Sessione non valida." });
  if (req.user.temporaryPassword === true) return res.status(403).json({
    code: "PASSWORD_CHANGE_REQUIRED", message: "Cambia la password temporanea per continuare.",
  });
  const { supplyId } = req.query;
  if (typeof supplyId !== "string" || !supplyId || supplyId.length > 100) {
    return res.status(400).json({ message: "Seleziona un’utenza." });
  }
  try {
    const bills = await getPortalBillDocuments(accountGroupId, supplyId);
    if (!bills) return res.status(404).json({ message: "L’utenza non è disponibile per questo account." });
    return res.json({ bills });
  } catch (error) {
    return next(error);
  }
}

async function exportCurrentPortalInvoices(req, res, next) {
  try {
    const accountGroupId = req.user?.accountGroupId;

    if (!accountGroupId) {
      return res.status(401).json({ message: "Sessione non valida." });
    }

    const buffer = await exportInvoicesByAccountGroupId(accountGroupId);

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );

    res.setHeader(
      "Content-Disposition",
      'attachment; filename="fatture-idromardi.xlsx"'
    );

    return res.send(buffer);
  } catch (error) {
    return next(error);
  }
}

async function updateCurrentPortalProfile(req, res, next) {
  try {
    const accountGroupId = req.user?.accountGroupId;

    if (!accountGroupId) {
      return res.status(401).json({ message: "Sessione non valida." });
    }

    const phone = String(req.body.phone || "").trim();
    const mobile = String(req.body.mobile || "").trim();
    const fiscalCode = String(req.body.fiscalCode || "").trim().toUpperCase();

    const data = await updatePortalProfile(accountGroupId, {
      phone,
      mobile,
      fiscalCode,
    });

    if (!data) {
      return res.status(404).json({ message: "Profilo non trovato." });
    }

    return res.json(data);
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getCurrentPortalUser,
  listCurrentPortalBillDocuments,
  updateCurrentPortalProfile,
  exportCurrentPortalInvoices,
  chatWithPortalAssistant,
};
