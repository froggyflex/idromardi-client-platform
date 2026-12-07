import { useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, Droplets, Eye, EyeOff, LoaderCircle, ShieldCheck, UserRoundPlus } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo';
import { requestRegistration } from '../services/api';

type RegisterForm = {
  numeroUtenza: string;
  nome: string;
  cognome: string;
  fiscalCode: string;
  interno: string;
  meterSerial: string;
  mobile: string;
  password: string;
  confirmPassword: string;
};

const initialForm: RegisterForm = {
  numeroUtenza: '',
  nome: '',
  cognome: '',
  fiscalCode: '',
  interno: '',
  meterSerial: '',
  mobile: '',
  password: '',
  confirmPassword: '',
};

export function RegisterPage() {
  const { hash } = useLocation();
  return <RegistrationForm key={hash} registrationFragment={hash} />;
}

function RegistrationForm({ registrationFragment }: { registrationFragment: string }) {
  const [form, setForm] = useState(() => {
    const params = new URLSearchParams(registrationFragment.slice(1));
    const code = params.get('codice')?.trim().toUpperCase() ?? '';
    if (!/^IDM(?:-[0-9A-HJKMNP-TV-Z]{4}){4}$/.test(code)) return initialForm;
    const name = (key: 'nome' | 'cognome') => {
      const value = params.get(key)?.normalize('NFC').trim() ?? '';
      return value.length <= 120 && !/\p{Cc}/u.test(value) ? value : '';
    };
    return { ...initialForm, numeroUtenza: code, nome: name('nome'), cognome: name('cognome') };
  });
  const [status, setStatus] = useState<'idle' | 'submitting' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const usesLegacyNumber = /^[0-9][0-9/]*$/.test(form.numeroUtenza);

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

    if (form.password !== form.confirmPassword) {
      setStatus('error');
      setMessage('Le password non coincidono.');
      return;
    }

    try {
      const result = await requestRegistration({
        numeroUtenza: usesLegacyNumber ? form.numeroUtenza : '',
        activationCode: usesLegacyNumber ? undefined : form.numeroUtenza,
        nome: form.nome,
        cognome: form.cognome,
        fiscalCode: form.fiscalCode,
        interno: form.interno,
        meterSerial: form.meterSerial,
        mobile: form.mobile,
        password: form.password,
      });
      setAccountNumber(usesLegacyNumber ? '' : result.accessIdentifier);
      setStatus('success');
      setMessage(result.message);
    } catch (caughtError) {
      setStatus('error');
      setMessage(
        caughtError instanceof Error
          ? caughtError.message
          : 'Non e stato possibile creare l account.',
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
            <p className="eyebrow">Nuovo accesso</p>
            <h2>Crea il tuo account</h2>
            <p>
              Usa il codice utenza Idromardi riportato sulla bolletta.
              Inserisci i dati dell’intestatario per verificare la fornitura.
            </p>
          </div>
          <form onSubmit={handleSubmit}>
            <h3 className="registration-step"><span>1</span>I dati della tua utenza</h3>
            <label>
              Codice utenza Idromardi
              <input
                inputMode="text"
                autoComplete={usesLegacyNumber ? 'username' : 'off'}
                autoCapitalize="characters"
                spellCheck={false}
                value={form.numeroUtenza}
                onChange={(event) =>
                  updateField('numeroUtenza', event.target.value.replace(/\s+/g, '').toUpperCase())
                }
                placeholder="IDM-XXXX-XXXX-XXXX-XXXX"
                maxLength={80}
                required
              />
            </label>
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
                {usesLegacyNumber ? 'Codice fiscale' : 'Codice fiscale (se presente in archivio)'}
                <input
                  value={form.fiscalCode}
                  autoCapitalize="characters"
                  onChange={(event) => updateField('fiscalCode', event.target.value.toUpperCase())}
                  placeholder="Il tuo codice fiscale"
                  required={usesLegacyNumber}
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
            {usesLegacyNumber && (
              <div className="form-grid">
                <label>
                  Interno (opzionale)
                  <input
                    value={form.interno}
                    onChange={(event) => updateField('interno', event.target.value)}
                    placeholder="Es. 4B"
                  />
                </label>
                <label>
                  Matricola contatore (opzionale)
                  <input
                    value={form.meterSerial}
                    onChange={(event) => updateField('meterSerial', event.target.value)}
                    placeholder="Se disponibile"
                  />
                </label>
              </div>
            )}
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
                  ? 'Account creato'
                  : 'Registrati'}
            </button>
            {status === 'success' && (
              <>
                {accountNumber && <p>Numero utenza per accedere <strong>{accountNumber}</strong></p>}
                <Link className="register-button" to="/" state={accountNumber ? { numeroUtenza: accountNumber } : undefined}>
                  Vai al login
                </Link>
              </>
            )}
          </form>
        </div>
      </section>
    </main>
  );
}
