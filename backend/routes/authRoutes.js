const express = require('express');
const authenticate = require('../middleware/authMiddleware');
const { protectAuth, clientAddress } = require('../middleware/authCapacity');
const { recoveryBridge, clientKey } = require('../services/portalRecoveryBridge');
const { erasePortalAccount } = require('../services/accountDeletionService');
const database = require('../config/db');
const {
  authVersion,
  login,
  forgotPassword,
  changeTemporaryPassword,
} = require('../controllers/authController');

const router = express.Router();

router.get('/version', authVersion);
router.post('/login', protectAuth('login'), login);
router.post('/forgot-password', forgotPassword);
function recoveryRoute(operation, input, signedIn = false) {
  return async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
      const actor = signedIn ? { accountGroupId: req.user.accountGroupId, portalUserId: String(req.user.portalUserId) } : null;
      const data = await recoveryBridge(operation, actor, input(req, req.body ?? {}));
      return res.status(signedIn ? 200 : 202).json(data);
    } catch (error) { return next(error); }
  };
}

router.post('/recovery/request', recoveryRoute('portalRecoveryRequest', (req, body) => ({
  identifier: typeof body.identifier === 'string' ? body.identifier.slice(0, 80) : '',
  callback: typeof body.callback === 'string' ? body.callback.slice(0, 25) : '',
  assistance: body.assistance === true, client: clientKey(clientAddress(req)),
})));
router.get('/recovery/email', authenticate, recoveryRoute('portalRecoveryStatus', () => ({}), true));
router.post('/recovery/email', authenticate, recoveryRoute('portalRecoveryVerify', (_req, body) => ({
  email: typeof body.email === 'string' ? body.email.slice(0, 255) : '',
  password: typeof body.password === 'string' ? body.password.slice(0, 257) : '',
}), true));
router.post('/recovery/email/confirm', authenticate, recoveryRoute('portalRecoveryConfirm', (_req, body) => ({
  code: typeof body.code === 'string' ? body.code.slice(0, 25) : '',
}), true));
router.post('/change-temporary-password', protectAuth('login'), changeTemporaryPassword);
router.post('/account/delete', authenticate, protectAuth('accountDeletion'), async (req, res, next) => {
  try {
    if (req.body?.confirm !== true) return res.status(400).json({ message: 'Conferma l’eliminazione dell’account.' });
    await erasePortalAccount(database, req.user, req.body.password);
    return res.json({ deleted: true, accountId: req.user.accountGroupId });
  } catch (error) {
    if (['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(error.code)) {
      return res.status(503).json({ message: 'Eliminazione temporaneamente non disponibile. Riprova.' });
    }
    return next(error);
  }
});

module.exports = router;
