const {
  authenticatePortalUser,
  resetPasswordWithToken,
  updateTemporaryPassword,
  verifyPasswordResetIdentity,
} = require('../services/authService');
const { registerWithActivationCode } = require('../services/registrationService');
const { allowRedemption, recoveryBridge } = require('../services/portalRecoveryBridge');
const { clientAddress } = require('../middleware/authCapacity');
const {
  normalizePortalCode,
  normalizeRegistrationPayload,
  validateIdentityPayload,
  validatePortalRecoveryPayload,
} = require('../utils/registrationValidation');

async function login(req, res, next) {
  try {
    const { numeroUtenza, accessIdentifier, password } = req.body ?? {};
    const identifier = numeroUtenza || accessIdentifier;
    if (typeof identifier !== 'string' || !identifier.trim() || typeof password !== 'string' || !password) {
      return res.status(400).json({ message: 'Codice di accesso e password sono obbligatori.' });
    }

    const session = await authenticatePortalUser(identifier, password);

    if (!session) {
      return res.status(401).json({ message: 'Credenziali non valide.' });
    }

    return res.json(session);
  } catch (error) {
    return next(error);
  }
}

async function changeTemporaryPassword(req, res, next) {
  try {
    const { numeroUtenza, accessIdentifier, currentPassword, newPassword } = req.body ?? {};
    const identifier = numeroUtenza || accessIdentifier;

    if (typeof identifier !== 'string' || !identifier.trim() ||
      typeof currentPassword !== 'string' || !currentPassword || typeof newPassword !== 'string' || !newPassword) {
      return res.status(400).json({ message: 'Compila tutti i campi.' });
    }

    if (newPassword.length < 8) {
      return res.status(400).json({ message: 'La nuova password deve avere almeno 8 caratteri.' });
    }

    const result = await updateTemporaryPassword(identifier, currentPassword, newPassword);

    if (!result) {
      return res.status(401).json({ message: 'Password temporanea non valida.' });
    }

    return res.json(result);
  } catch (error) {
    return next(error);
  }
}

async function forgotPassword(req, res, next) {
  try {
    res.set('Cache-Control', 'no-store');
    const body = req.body ?? {};
    const suppliedIdm = body.activationCode || normalizePortalCode(body.accessIdentifier || body.numeroUtenza);
    if (suppliedIdm || body.recoveryCode !== undefined) {
      const payload = normalizeRegistrationPayload({ ...body, activationCode: suppliedIdm, password: body.password || body.newPassword });
      const validationError = validatePortalRecoveryPayload(payload);
      if (validationError) return res.status(400).json({ message: validationError });
      if (!(await allowRedemption(clientAddress(req)))) return res.status(429).json({ message: 'Troppi tentativi. Riprova tra qualche minuto.' });
      const { accessIdentifier } = await registerWithActivationCode(payload);
      void recoveryBridge('portalRecoveryChanged', null, { identifier: accessIdentifier })
        .catch(error => console.warn('[Password change notification]', error.statusCode || error.name));
      return res.json({ accessIdentifier, message: 'Password aggiornata. Accedi con il tuo codice IDM e la nuova password.' });
    }
    const resetToken = String(body.resetToken || '');
    const newPassword = String(body.password || body.newPassword || '');

    if (!resetToken) {
      const payload = normalizeRegistrationPayload(body);
      const validationError = validateIdentityPayload(payload);

      if (validationError) {
        return res.status(400).json({ message: validationError });
      }

      const result = await verifyPasswordResetIdentity(payload);

      if (!result.ok && result.reason === 'PORTAL_CODE_REQUIRED') {
        return res.status(409).json({ message: 'Per questo account usa il codice IDM e il codice di recupero fornito da Idromardi.' });
      }

      if (!result.ok && result.reason === 'ACCOUNT_NOT_ACTIVE') {
        return res.status(404).json({
          message: 'Utenza verificata, ma non esiste ancora un account portale attivo. Usa Registrati per creare l account.',
        });
      }

      if (!result.ok) {
        return res.status(404).json({
          message: 'Non abbiamo trovato una corrispondenza con questi dati. Se il codice fiscale non e presente in archivio, inserisci anche interno, matricola contatore o cellulare.',
        });
      }

      return res.json({
        message: 'Identita verificata. Ora puoi impostare una nuova password.',
        resetToken: result.resetToken,
        accessIdentifier: result.accessIdentifier,
      });
    }

    if (newPassword.length < 8) {
      return res.status(400).json({ message: 'La nuova password deve avere almeno 8 caratteri.' });
    }

    const result = await resetPasswordWithToken(resetToken, newPassword);

    if (!result) {
      return res.status(401).json({ message: 'Verifica scaduta o non valida. Ripeti il controllo dei dati.' });
    }

    return res.json({
      ...result,
      message: 'Password aggiornata correttamente.',
    });
  } catch (error) {
    return next(error);
  }
}

function authVersion(_req, res) {
  return res.json({
    authFlow: 'idm-account-recovery',
    resetEndpoint: '/api/auth/forgot-password',
    requiresEmail: false,
    twoStepPasswordReset: true,
  });
}

module.exports = {
  authVersion,
  login,
  forgotPassword,
  changeTemporaryPassword,
};
