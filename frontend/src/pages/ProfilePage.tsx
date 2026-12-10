import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { MapPin, Phone, Save, User } from "lucide-react";
import { Link } from 'react-router-dom';
import { getCurrentPortalUser, updatePortalProfile } from "../services/api";
import type { PortalData, PortalProfileUpdate } from "../types/portal";
import { RecoveryEmailSettings } from "../components/RecoveryEmailSettings";

export function ProfilePage() {
  const [data, setData] = useState<PortalData | null>(null);
  const [form, setForm] = useState<PortalProfileUpdate>({
    phone: "",
    mobile: "",
    fiscalCode: "",
  });
  const [status, setStatus] = useState<"idle" | "loading" | "submitting" | "success" | "error">("loading");
  const [message, setMessage] = useState("");

  const token = window.localStorage.getItem("portalToken") || "";

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setMessage("Sessione mancante. Effettua di nuovo l'accesso.");
      return;
    }

    void getCurrentPortalUser(token)
      .then((portalData) => {
        setData(portalData);
        setForm({
          phone: portalData.customer.phone || "",
          mobile: portalData.customer.mobile || "",
          fiscalCode: portalData.customer.fiscalCode || "",
        });
        setStatus("idle");
      })
      .catch((caughtError: unknown) => {
        setStatus("error");
        setMessage(
          caughtError instanceof Error
            ? caughtError.message
            : "Caricamento profilo non riuscito."
        );
      });
  }, [token]);

  function updateField(field: keyof PortalProfileUpdate, value: string) {
    setForm((currentForm) => ({ ...currentForm, [field]: value }));
    setStatus("idle");
    setMessage("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!token) {
      setStatus("error");
      setMessage("Sessione mancante. Effettua di nuovo l'accesso.");
      return;
    }

    setStatus("submitting");
    setMessage("");

    try {
      const nextData = await updatePortalProfile(token, form);
      setData(nextData);
      setStatus("success");
      setMessage("Profilo aggiornato correttamente.");
    } catch (caughtError: unknown) {
      setStatus("error");
      setMessage(
        caughtError instanceof Error
          ? caughtError.message
          : "Aggiornamento non riuscito."
      );
    }
  }

  if (!data) {
    return (
      <main className="dashboard loading-state">
        {message || "Caricamento profilo..."}
      </main>
    );
  }

  const { customer } = data;

  return (
    <main className="dashboard profile-page">
      <header className="dashboard-header">
        <div>
          <p className="eyebrow">Profilo</p>
          <h1>Dati personali</h1>
          <span>Gestisci i dati esposti nel portale clienti.</span>
        </div>
      </header>

      <div className="profile-page-grid">
        <section className="panel profile-details-panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Riepilogo</p>
              <h2>Utenza collegata</h2>
            </div>
            <span className="status-pill">{customer.status}</span>
          </div>

          <div className="profile-list">
            <div className="profile-item">
              <span>
                <User size={17} />
              </span>
              <div>
                <small>Intestatario</small>
                <strong>{customer.name}</strong>
              </div>
            </div>

            <div className="profile-item">
              <span>
                <User size={17} />
              </span>
              <div>
                <small>Account portale</small>
                <strong>{customer.accountNo}</strong>
              </div>
            </div>

            <div className="profile-item">
              <span>
                <MapPin size={17} />
              </span>
              <div>
                <small>Fornitura</small>
                <strong>{customer.meterNo}</strong>
              </div>
            </div>
          </div>
        </section>

        <section className="panel editable-profile-panel">
          <div className="panel-heading">
            <div>
              <p className="eyebrow">Modifica</p>
              <h2>Dati di contatto</h2>
            </div>
            <Phone size={20} />
          </div>

          <form className="profile-form" onSubmit={handleSubmit}>
            <label>
              Telefono
              <input
                value={form.phone}
                onChange={(event) => updateField("phone", event.target.value)}
                placeholder="+39 ..."
              />
            </label>

            <label>
              Cellulare
              <input
                value={form.mobile}
                onChange={(event) => updateField("mobile", event.target.value)}
                placeholder="+39 ..."
              />
            </label>

            <label>
              Codice fiscale
              <input
                value={form.fiscalCode}
                onChange={(event) =>
                  updateField("fiscalCode", event.target.value.toUpperCase())
                }
                placeholder="Codice fiscale"
              />
            </label>

            {message && (
              <p className={status === "success" ? "form-success" : "form-error"}>
                {message}
              </p>
            )}

            <button
              className="primary-button"
              type="submit"
              disabled={status === "submitting"}
            >
              <Save size={18} />
              {status === "submitting" ? "Salvataggio..." : "Salva modifiche"}
            </button>
          </form>
        </section>
        {customer.accountNo && /^IDM[-\s]/i.test(customer.accountNo) && <RecoveryEmailSettings token={token} />}
        <section className="panel portal-deletion">
          <h2>Privacy e account</h2>
          <p><Link to="/privacy">Informativa sulla privacy</Link></p>
          <Link to="/portal/profilo/elimina-account">Elimina account</Link>
        </section>
      </div>
    </main>
  );
}
