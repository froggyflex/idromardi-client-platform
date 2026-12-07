import { useEffect, useState, type FormEvent } from "react";
import { MailCheck } from "lucide-react";
import { confirmRecoveryEmail, getRecoveryEmail, startRecoveryEmail } from "../services/api";

export function RecoveryEmailSettings({ token }: { token: string }) {
  const [email, setEmail] = useState("");
  const [verified, setVerified] = useState("");
  const [pendingEmail, setPendingEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getRecoveryEmail(token).then(data => {
      if (!active) return;
      setEmail(data.email);
      setVerified(data.verified ? data.email : "");
      setPendingEmail(data.pendingEmail);
    }).catch(() => { if (active) setError("Impossibile caricare l’email di recupero."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setNotice("");
    setError("");
    try {
      if (pendingEmail) {
        await confirmRecoveryEmail(token, code);
        setEmail(pendingEmail);
        setVerified(pendingEmail);
        setPendingEmail("");
        setCode("");
        setNotice("Email di recupero confermata.");
      } else {
        const result = await startRecoveryEmail(token, email.trim(), password);
        setPendingEmail(result.email);
        setPassword("");
        setNotice("Abbiamo inviato il codice di verifica al tuo indirizzo email.");
      }
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Impossibile verificare l’email.");
    } finally { setSaving(false); }
  }

  return (
    <section className="panel editable-profile-panel">
      <div className="panel-heading">
        <div><h2>Email di recupero</h2><p>Verifica il recapito per recuperare la password in autonomia.</p></div>
        <MailCheck size={20} aria-hidden />
      </div>
      {verified && <p>Indirizzo verificato <strong>{verified}</strong></p>}
      {loading ? <p role="status">Caricamento…</p> : <form className="profile-form" onSubmit={submit}>
        {pendingEmail ? <>
          <label>Codice inviato a {pendingEmail}
            <input autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false}
              maxLength={24} required value={code} onChange={event => setCode(event.target.value)} />
          </label>
          <button type="button" className="back-link" disabled={saving}
            onClick={() => { setPendingEmail(""); setCode(""); setNotice(""); setError(""); }}>
            Richiedi un nuovo codice o cambia indirizzo
          </button>
        </> : <>
          <label>Indirizzo email
            <input type="email" autoComplete="email" maxLength={254} required
              value={email} onChange={event => setEmail(event.target.value)} />
          </label>
          <label>Password attuale
            <input type="password" autoComplete="current-password" maxLength={256} required
              value={password} onChange={event => setPassword(event.target.value)} />
          </label>
        </>}
        {notice && <p role="status" className="form-success">{notice}</p>}
        {error && <p role="alert" className="form-error">{error}</p>}
        <button type="submit" className="primary-button" disabled={saving || (!pendingEmail && email.trim() === verified)}>
          {pendingEmail ? "Conferma email" : "Invia codice di verifica"}
        </button>
      </form>}
    </section>
  );
}
