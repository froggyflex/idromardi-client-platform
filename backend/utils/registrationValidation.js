function normalizeAccessIdentifier(value) {
  return String(value || '')
    .trim()
    .replace(/\s/g, '')
    .replace(/[^0-9/]/g, '');
}

function normalizeFiscalCode(value) {
  return String(value || '')
    .trim()
    .replace(/\s/g, '')
    .toUpperCase();
}

function normalizeOptionalText(value) {
  return String(value || '').trim();
}

function normalizePhone(value) {
  return String(value || '').replace(/\D/g, '');
}

function normalizeRegistrationPayload(body) {
  const activationCode = String(body.activationCode ?? '').trim().toUpperCase().replace(/\s+/g, '');
  const recoveryCode = typeof body.recoveryCode === 'string'
    ? body.recoveryCode.trim().toUpperCase().replace(/[-\s]/g, '') : undefined;
  const mobile = normalizeOptionalText(body.mobile || body.cellulare || body.phone || body.telefono);
  return {
    numeroUtenza: normalizeAccessIdentifier(body.numeroUtenza),
    activationCode,
    recoveryCode: Object.hasOwn(body, 'recoveryCode') ? recoveryCode ?? '' : undefined,
    nome: String(body.nome || '').trim(),
    cognome: String(body.cognome || '').trim(),
    fiscalCode: normalizeFiscalCode(body.fiscalCode || body.codiceFiscale || body.cf),
    interno: normalizeOptionalText(body.interno),
    meterSerial: normalizeOptionalText(
      body.meterSerial || body.matricolaContatore || body.matricola || body.contatore,
    ),
    mobile: activationCode ? mobile : normalizePhone(mobile),
    password: String(body.password || ''),
  };
}

function validateIdentityPayload(payload) {
  const numeroUtenza = String(payload.numeroUtenza || '').replace(/\s+/g, '');

  if (!/^400\d+000\d+(\/\d+)*$/.test(numeroUtenza)) {
    return 'Il numero utenza deve avere il formato 400[condominio]000[utenza], esempio 40010001 oppure 40010001/2.';
  }

  if (!payload.cognome?.trim()) {
    return 'Il cognome e obbligatorio.';
  }

  if (!/^[A-Z0-9]{11,16}$/.test(String(payload.fiscalCode || ''))) {
    return 'Inserisci un codice fiscale valido.';
  }

  return null;
}

function validateRegistrationPayload(payload) {
  if (payload.recoveryCode != null && (!payload.activationCode || !/^[0-9A-HJKMNP-TV-Z]{16}$/.test(payload.recoveryCode))) {
    return 'Inserisci il codice di recupero fornito da Idromardi e il codice IDM della bolletta.';
  }
  const identityError = payload.activationCode
    ? validateActivationIdentity(payload)
    : validateIdentityPayload(payload);

  if (identityError) return identityError;

  if (String(payload.password || '').length < 8) {
    return 'La password deve avere almeno 8 caratteri.';
  }

  return null;
}

function validateActivationIdentity({ activationCode, nome, cognome, fiscalCode, mobile }) {
  if (!/^IDM(?:-[0-9A-HJKMNP-TV-Z]{4}){4}$/.test(activationCode)) {
    return 'Inserisci il codice utenza Idromardi riportato sulla bolletta.';
  }
  if (!nome || !cognome || nome.length > 120 || cognome.length > 120) {
    return 'Inserisci il nome e il cognome dell’intestatario.';
  }
  if (fiscalCode && !/^[A-Z0-9]{11,16}$/.test(fiscalCode)) {
    return 'Inserisci un codice fiscale valido.';
  }
  if (mobile && (!/^\+?[0-9 .()-]{1,32}$/.test(mobile) || !/^\d{6,15}$/.test(normalizePhone(mobile)))) {
    return 'Inserisci un numero di cellulare valido.';
  }
  return null;
}

module.exports = {
  normalizeAccessIdentifier,
  normalizeFiscalCode,
  normalizeRegistrationPayload,
  normalizePhone,
  validateIdentityPayload,
  validateRegistrationPayload,
};
