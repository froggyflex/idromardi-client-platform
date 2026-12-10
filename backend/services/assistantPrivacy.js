const consentVersion = '2026-12-10';

function prepareQuestion(body) {
  if (body?.consentVersion !== consentVersion) return { error: 'Per usare l’assistente, conferma la condivisione dei dati con OpenAI.', status: 403, code: 'ASSISTANT_CONSENT_REQUIRED' };
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (!message || message.length > 2000) return { error: 'Inserisci una domanda da 1 a 2.000 caratteri.', status: 400 };
  return { message };
}

function billingSummary(invoices) {
  return invoices.slice(0, 4).map(({ period, consumption, amount, status }) => ({ period, consumption, amount, status }));
}

module.exports = { billingSummary, prepareQuestion };
