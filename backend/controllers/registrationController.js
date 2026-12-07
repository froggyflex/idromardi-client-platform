const { registerWithActivationCode } = require('../services/registrationService');
const { normalizeRegistrationPayload, validateRegistrationPayload } = require('../utils/registrationValidation');

async function requestRegistration(req, res, next) {
  try {
    res.set('Cache-Control', 'no-store');
    const payload = normalizeRegistrationPayload(req.body ?? {});
    const validationError = validateRegistrationPayload(payload);

    if (validationError) {
      return res.status(400).json({ message: validationError });
    }

    const { accessIdentifier, recovered } = await registerWithActivationCode(payload);
    return res.status(200).json({
      message: recovered ? 'Password aggiornata. Accedi con il tuo codice IDM e la nuova password.'
        : 'Account creato. Usa il tuo codice IDM per accedere.',
      accessIdentifier,
    });
  } catch (error) {
    return next(error);
  }
}

async function resendCode(_req, res) {
  return res.status(410).json({
    message: 'Il codice di conferma non e piu necessario. Registrati impostando direttamente la password.',
  });
}

module.exports = {
  requestRegistration,
  resendCode,
};
