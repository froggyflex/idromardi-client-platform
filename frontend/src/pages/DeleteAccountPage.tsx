import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { deletePortalAccount } from '../services/api';

export function DeleteAccountPage({ onDeleted }: { onDeleted: () => void }) {
  const [password, setPassword] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submitting = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirmed || !password || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      await deletePortalAccount(localStorage.getItem('portalToken') || '', password);
      onDeleted();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Eliminazione non riuscita. Riprova.');
      setPassword('');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <main className="dashboard">
    <section className="panel portal-deletion">
      <Link to="/portal/profilo">Torna al profilo</Link>
      <h1>Elimina account</h1>
      <p>L’eliminazione è definitiva. Rimuove l’accesso all’app e al portale, le richieste di assistenza e i dati di recupero. Le bollette e le letture già trasmesse restano associate all’utenza. Le letture in verifica vengono ritirate.</p>
      <form className="profile-form" onSubmit={submit}>
        <label>Password attuale<input type="password" autoComplete="current-password" maxLength={256}
          value={password} onChange={event => setPassword(event.target.value)} disabled={busy} required /></label>
        <label className="portal-deletion-check"><input type="checkbox" checked={confirmed} disabled={busy}
          onChange={event => setConfirmed(event.target.checked)} required /> Confermo di voler eliminare il mio account.</label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="primary-button portal-delete-button" type="submit" disabled={busy || !confirmed || !password}>
          {busy ? 'Eliminazione in corso…' : 'Elimina account'}
        </button>
      </form>
    </section>
  </main>;
}
