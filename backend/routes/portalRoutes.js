const express = require('express');
const {
  getCurrentPortalUser,
  listCurrentPortalBillDocuments,
  updateCurrentPortalProfile,
   exportCurrentPortalInvoices,
   chatWithPortalAssistant,
} = require('../controllers/portalController');
const authMiddleware = require("../middleware/authMiddleware");
const { protectAuth } = require("../middleware/authCapacity");

 


const router = express.Router();
router.use('/support', require('./supportRoutes'));

router.get("/me", authMiddleware, getCurrentPortalUser);
router.put("/profile", authMiddleware, updateCurrentPortalProfile);
router.get("/invoices/export", authMiddleware, exportCurrentPortalInvoices);
router.get("/invoices/documents", authMiddleware, listCurrentPortalBillDocuments);
router.post("/chat", authMiddleware, protectAuth("assistant"), chatWithPortalAssistant);


module.exports = router;
