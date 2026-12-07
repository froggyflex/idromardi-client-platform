import { useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, Droplets, Eye, EyeOff, LoaderCircle, Mail, ShieldCheck, UserRoundPlus } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo';
import { recoverPortalPassword, requestPortalRecovery, requestRegistration } from '../services/api';

type RegisterForm = {
  numeroUtenza: string;
  nome: string;
  cognome: string;
  fiscalCode: string;
  mobile: string;
  password: string;
  confirmPassword: string;
};

const initialForm: RegisterForm = {
  numeroUtenza: '',
  nome: '',
  cognome: '',
  fiscalCode: '',
  mobile: '',
  password: '',
  confirmPassword: '',
};

export function RegisterPage({ recovery = false }: { recovery?: boolean }) {
  const { hash, state } = useLocation();
  const identifier = typeof state?.accessIdentifier === 'string' && /^IDM/i.test(state.accessIdentifier) ? state.accessIdentifier : '';
  return <RegistrationForm key={`${recovery}:${hash}`} registrationFragment={hash} defaultRecovery={recovery} identifier={identifier} />;
}

function RegistrationForm({ registrationFragment, defaultRecovery, identifier }: {
  registrationFragment: string; defaultRecovery: boolean; identifier: string;
}) {
  const [form, setForm] = useState(() => {
    const params = new URLSearchParams(registrationFragment.slice(1));
    const code = params.get('codice')?.trim().toUpperCase() ?? '';
    if (!/^IDM(?:-[0-9A-HJKMNP-TV-Z]{4}){4}$/.test(code)) return { ...initialForm, numeroUtenza: identifier };
    const name = (key: 'nome' | 'cognome') => {
      const value = params.get(key)?.normalize('NFC').trim() ?? '';
      return value.length <= 120 && !/\p{Cc}/u.test(value) ? value : '';
    };
    return { ...initialForm, numeroUtenza: code, nome: name('nome'), cognome: name('cognome') };
  });
  const [status, setStatus] = useState<'idle' | 'submitting' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [accessIdentifier, setAccessIdentifier] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [recoveryMode, setRecoveryMode] = useState(defaultRecovery);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [hasCode, setHasCode] = useState(false);
  const [assistance, setAssistance] = useState(false);
  const [callback, setCallback] = useState('');
  const asking = recoveryMode && !hasCode;

  function switchMode() {
    setRecoveryMode(value => !value);
    setHasCode(false);
    setAssistance(false);
    setRecoveryCode('');
    setForm(current => ({ ...current, password: '', confirmPassword: '' }));
    setStatus('idle');
    setMessage('');
  }

  function updateField(field: keyof RegisterForm, value: string) {
    setForm((currentForm) => ({ ...currentForm, [field]: value }));
    if (status !== 'idle') {
      setStatus('idle');
      setMessage('');
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus('submitting');
    setMessage('');

    if (asking) {
      try {
        await requestPortalRecovery(form.numeroUtenza, callback, assistance);
        setStatus('success');
        setMessage(assistance
          ? 'Se il codice è collegato a un account attivo, Idromardi riceverà la richiesta e potrà ricontattarti.'
          : 'Se il codice è collegato a un account attivo con email verificata, riceverai un codice di recupero. Negli altri casi, Idromardi riceverà la richiesta di assistenza.');
      } catch (error) {
        setStatus('error');
        setMessage(error instanceof Error ? error.message : 'Non è stato possibile inviare la richiesta.');
      }
      return;
    }

    if (form.password !== form.confirmPassword) {
      setStatus('error');
      setMessage('Le password non coincidono.');
      return;
    }

    try {
      const result = recoveryMode ? await recoverPortalPassword({
        activationCode: form.numeroUtenza, recoveryCode, password: form.password,
      }) : await requestRegistration({
        activationCode: form.numeroUtenza,
        nome: form.nome,
        cognome: form.cognome,
        fiscalCode: form.fiscalCode,
        mobile: form.mobile,
        password: form.password,
      });
      setAccessIdentifier(result.accessIdentifier);
      setStatus('success');
      setMessage(result.message);
    } catch (caughtError) {
      setStatus('error');
      setMessage(
        caughtError instanceof Error
          ? caughtError.message
          : recoveryMode ? 'Non è stato possibile aggiornare la password.' : 'Non è stato possibile creare l’account.',
      );
    }
  }

  return (
    <main className="register-page">
      <section className="register-hero" aria-label="Registrazione portale Idromardi">
        <BrandLogo className="login-logo" />
        <div className="portal-badge">
          <Droplets size={15} />
          Registrazione utenza
        </div>
        <div className="login-copy">
          <h1>La tua utenza, sempre a portata di mano.</h1>
          <p>
            Bollette, consumi e assistenza in un unico spazio, ovunque ti trovi.
          </p>
        </div>
      </section>

      <section className="register-panel">
        <div className="register-card">
          <Link className="back-link" to="/">
            <ArrowLeft size={17} />
            Torna al login
          </Link>
          <div>
            <p className="eyebrow">{recoveryMode ? 'Recupero accesso' : 'Nuovo accesso'}</p>
            <h2>{asking ? 'Recupera la password' : recoveryMode ? 'Scegli una nuova password' : 'Crea il tuo account'}</h2>
            {asking ? <p>{assistance ? 'Indica un numero al quale Idromardi può ricontattarti per verificare la tua identità.'
              : 'Inserisci il codice IDM riportato sulla bolletta per richiedere un codice di recupero.'}</p>
              : recoveryMode ? <p>Inserisci il tuo codice IDM e il codice di recupero monouso.</p> : <p>
              Usa il codice utenza Idromardi riportato sulla bolletta.
              Inserisci i dati dell’intestatario per verificare la fornitura.
            </p>}
            {status !== 'success' && !defaultRecovery && (
              <button type="button" className="back-link" disabled={status === 'submitting'} onClick={switchMode}>
                {recoveryMode ? 'Torna alla registrazione' : 'Recupera password'}
              </button>
            )}
            {recoveryMode && status !== 'success' && <Link className="back-link" to="/recupera-password/precedente">Recupero con il vecchio numero utenza</Link>}
          </div>
          <form onSubmit={handleSubmit}>
            {!asking && <h3 className="registration-step"><span>1</span>I dati della tua utenza</h3>}
            <label>
              Codice portale (IDM)
              <input
                inputMode="text"
                autoComplete="username"
                autoCapitalize="characters"
                spellCheck={false}
                value={form.numeroUtenza}
                onChange={(event) =>
                  updateField('numeroUtenza', event.target.value.replace(/\s+/g, '').toUpperCase())
                }
                placeholder="IDM-XXXX-XXXX-XXXX-XXXX"
                maxLength={80}
                required readOnly={status === 'submitting'}
              />
            </label>
            {asking ? <>
              <label>
                Recapito per l’assistenza {assistance ? '' : '(facoltativo)'}
                <input type="tel" autoComplete="tel" value={callback} maxLength={24} required={assistance}
                  onChange={event => setCallback(event.target.value)} />
              </label>
              {message && <p role={status === 'error' ? 'alert' : 'status'}
                className={status === 'error' ? 'form-error' : 'form-success'}>{message}</p>}
              <button type="submit" className="primary-button login-submit" disabled={status === 'submitting' || status === 'success'}>
                {status === 'submitting' ? <LoaderCircle size={19} className="spin" /> : <Mail size={19} />}
                {assistance ? 'Invia richiesta a Idromardi' : 'Richiedi codice di recupero'}
              </button>
              <button type="button" className="back-link" disabled={status === 'submitting'}
                onClick={() => { setHasCode(true); setStatus('idle'); setMessage(''); }}>
                Ho già il codice di recupero
              </button>
              <button type="button" className="back-link" disabled={status === 'submitting'}
                onClick={() => { setAssistance(value => !value); setStatus('idle'); setMessage(''); }}>
                {assistance ? 'Richiedi il codice via email' : 'Non accedi all’email? Richiedi assistenza'}
              </button>
            </> : <>
            {recoveryMode ? <label>
              Codice di recupero
              <input value={recoveryCode} onChange={(event) => {
                setRecoveryCode(event.target.value.toUpperCase());
                setStatus('idle');
                setMessage('');
              }} placeholder="XXXX-XXXX-XXXX-XXXX" autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false}
              maxLength={24} required />
            </label> : <>
            <div className="form-grid">
              <label>
                Nome
                <input
                  value={form.nome}
                  autoComplete="given-name"
                  onChange={(event) => updateField('nome', event.target.value)}
                  placeholder="Mario"
                  required
                />
              </label>
              <label>
                Cognome
                <input
                  value={form.cognome}
                  autoComplete="family-name"
                  onChange={(event) => updateField('cognome', event.target.value)}
                  placeholder="Rossi"
                  required
                />
              </label>
            </div>
            <div className="form-grid">
              <label>
                Codice fiscale (se presente in archivio)
                <input
                  value={form.fiscalCode}
                  autoCapitalize="characters"
                  onChange={(event) => updateField('fiscalCode', event.target.value.toUpperCase())}
                  placeholder="Il tuo codice fiscale"
                />
              </label>
              <label>
                Cellulare (opzionale)
                <input
                  type="tel"
                  autoComplete="tel"
                  value={form.mobile}
                  onChange={(event) => updateField('mobile', event.target.value)}
                  placeholder="Es. 370..."
                  maxLength={32}
                />
              </label>
            </div>
            </>}
            <h3 className="registration-step"><span>2</span>Scegli la tua password</h3>
            <div className="registration-password-field">
              <label htmlFor="registration-password">Password</label>
              <span className="password-input-wrap"><input
                id="registration-password"
                aria-describedby="registration-password-help"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                minLength={8}
                value={form.password}
                onChange={(event) => updateField('password', event.target.value)}
                required
              /><button type="button" aria-label={showPassword ? 'Nascondi password' : 'Mostra password'} aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={19} /> : <Eye size={19} />}</button></span>
              <small className="password-help" id="registration-password-help">Usa almeno 8 caratteri.</small>
            </div>
            <label>
              Conferma password
              <input
                type="password"
                autoComplete="new-password"
                minLength={8}
                value={form.confirmPassword}
                onChange={(event) => updateField('confirmPassword', event.target.value)}
                required
              />
            </label>
            {message && (
              <p role={status === 'success' ? 'status' : 'alert'} className={status === 'success' ? 'form-success' : 'form-error'}>{message}</p>
            )}
            <button
              className="primary-button login-submit"
              type="submit"
              disabled={status === 'submitting' || status === 'success'}
            >
              {status === 'submitting' ? <LoaderCircle size={19} className="spin" /> : status === 'success' ? <ShieldCheck size={19} /> : <UserRoundPlus size={19} />}
              {status === 'submitting'
                ? 'Verifica in corso...'
                : status === 'success'
                  ? recoveryMode ? 'Password aggiornata' : 'Account creato'
                  : recoveryMode ? 'Salva nuova password' : 'Registrati'}
            </button>
            {status === 'success' && (
              <>
                {accessIdentifier && <p>Codice di accesso <strong>{accessIdentifier}</strong></p>}
                <Link className="register-button" to="/" state={accessIdentifier ? { accessIdentifier } : undefined}>
                  Vai al login
                </Link>
              </>
            )}
            {recoveryMode && status !== 'success' && <button type="button" className="back-link" disabled={status === 'submitting'}
              onClick={() => { setHasCode(false); setStatus('idle'); setMessage(''); }}>
              Richiedi un codice di recupero
            </button>}
            </>}
          </form>
        </div>
      </section>
    </main>
  );
}
