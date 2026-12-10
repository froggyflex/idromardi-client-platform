import { Link } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo';
import './privacy.css';

export function PrivacyPage() {
  return <main className="portal-privacy">
    <header>
      <Link to="/" aria-label="Idromardi, area clienti"><BrandLogo /></Link>
      <Link to="/">Area clienti</Link>
    </header>
    <article>
      <h1>Informativa sulla privacy</h1>
      <p>Portale clienti Idromardi e app Idromardi Autolettura</p>

      <section>
        <h2>Chi tratta i dati</h2>
        <p>Per l’account e i servizi digitali, il contatto è Idromardi l.t.d., con sede legale in Shipchenski Prohod, 65B blocco 11, 1574 Sofia (BG), e sede operativa in Via Posillipo, 299, 80123 Napoli (IT). Per le richieste sulla privacy scrivi a <a href="mailto:info@idromardi.it">info@idromardi.it</a>.</p>
        <p>Per i dati relativi alla fornitura e alla ripartizione condominiale, consulta anche l’informativa del soggetto che gestisce il servizio per il tuo condominio.</p>
      </section>
      <section>
        <h2>Dati e finalità</h2>
        <ul>
          <li><strong>Account e sicurezza.</strong> Usiamo il codice di accesso, i dati di verifica dell’intestatario, la password in forma protetta e i recapiti forniti per creare l’account, autenticarti e permettere il recupero dell’accesso. Conserviamo le registrazioni tecniche necessarie a proteggere il servizio.</li>
          <li><strong>Utenze, letture e bollette.</strong> Usiamo i dati dell’utenza, del contatore, delle letture e dei consumi per rendere disponibili le bollette e gestire le autoletture. La fotocamera serve ad acquisire la foto del contatore che invii con l’autolettura per la verifica.</li>
          <li><strong>Assistenza.</strong> Usiamo l’oggetto, i messaggi e l’eventuale utenza collegata per gestire le tue richieste e mostrarti le risposte degli operatori autorizzati.</li>
        </ul>
        <p>Il trattamento serve a erogare le funzioni richieste e soddisfare gli obblighi applicabili. Per la sicurezza e la prevenzione degli abusi trattiamo i dati tecnici necessari sulla base del legittimo interesse. L’assistente AI richiede un consenso separato.</p>
      </section>
      <section>
        <h2>Assistente AI e fornitori</h2>
        <p>Se acconsenti, OpenAI riceve la tua domanda e un riepilogo delle bollette recenti con periodo, consumo, importo e stato. Idromardi esclude dal riepilogo nome, recapiti, codice fiscale, identificativi e PDF. Evita di inserire dati personali, password o codici nella domanda. Puoi revocare il consenso dall’assistente e usare <strong>Richieste</strong> per parlare con un operatore.</p>
        <p>Operatori autorizzati e fornitori di infrastruttura, archiviazione e invio delle email di servizio accedono ai dati per le rispettive funzioni. Alcuni fornitori possono trattare dati fuori dallo Spazio economico europeo. Per informazioni sui destinatari e sulle garanzie contatta Idromardi.</p>
      </section>
      <section id="cancellazione">
        <h2>Conservazione ed eliminazione dell’account</h2>
        <p>Puoi eliminare l’account dall’app in <strong>Profilo → Elimina account</strong> o dalla pagina dedicata del portale. Ti verrà chiesto di confermare con la password attuale.</p>
        <p>L’eliminazione rimuove l’accesso all’app e al portale, i dati di recupero e le richieste di assistenza. Le letture in verifica vengono ritirate. Le bollette, le letture e le foto già trasmesse restano associate al servizio condominiale e seguono i relativi criteri di conservazione. Il contatto privacy può chiarire quali dati restano e per quanto tempo.</p>
        <Link to="/portal/profilo/elimina-account">Vai all’eliminazione dell’account</Link>
      </section>
      <section>
        <h2>I tuoi diritti</h2>
        <p>Puoi chiedere accesso, rettifica, cancellazione, limitazione, portabilità e opposizione nei casi previsti dal GDPR scrivendo a <a href="mailto:info@idromardi.it">info@idromardi.it</a>. Puoi revocare i consensi prestati e presentare un reclamo all’autorità di controllo competente.</p>
      </section>
    </article>
  </main>;
}
