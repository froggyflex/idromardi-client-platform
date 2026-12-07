import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Download, ReceiptText, Search } from 'lucide-react';
import type { CustomerBill } from '../types/portal';

type InvoiceTableProps = {
  invoices?: CustomerBill[];
  loading: boolean;
  incomplete: boolean;
  onRetry: () => void;
  onDownload: (bill: CustomerBill, signal: AbortSignal) => Promise<void>;
};

const PAGE_SIZE = 6;
const EMPTY_BILLS: CustomerBill[] = [];
const normalize = (value: unknown) => String(value ?? '').toLocaleLowerCase('it-IT').trim();
const documentKey = (bill: CustomerBill) => `${bill.source}:${bill.supply.id}:${bill.id}`;

function periodOrder(bill: CustomerBill) {
  const [year, month] = (bill.periodKey || '').slice(0, 7).split('-').map(Number);
  if (year && month) return year * 100 + month;
  const numeric = [...bill.period.matchAll(/\b(0?[1-9]|1[0-2])\/(20\d{2})\b/g)].at(-1);
  if (numeric) return Number(numeric[2]) * 100 + Number(numeric[1]);
  const months = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
  return Number(bill.period.match(/\b(20\d{2}|19\d{2})\b/)?.[1] || 0) * 100
    + months.findIndex(name => normalize(bill.period).includes(name)) + 1;
}

function publicationDate(date: string | null) {
  return date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.split('-').reverse().join('/') : date;
}

export function InvoiceTable({ invoices = EMPTY_BILLS, loading, incomplete, onRetry, onDownload }: InvoiceTableProps) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [openPeriods, setOpenPeriods] = useState<Record<string, boolean>>({});
  const [downloading, setDownloading] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState('');
  const activeDownload = useRef<AbortController | null>(null);
  const prefix = useId();

  useEffect(() => {
    if (window.location.hash === '#invoices') document.getElementById('invoices')?.scrollIntoView({ block: 'start' });
    return () => activeDownload.current?.abort();
  }, []);

  async function download(bill: CustomerBill) {
    if (activeDownload.current) return;
    const request = new AbortController();
    activeDownload.current = request;
    setDownloading(documentKey(bill));
    setDownloadError('');
    try {
      await onDownload(bill, request.signal);
    } catch (error) {
      if (!request.signal.aborted) {
        setDownloadError(error instanceof Error ? error.message : 'Impossibile scaricare il PDF. Riprova.');
      }
    } finally {
      activeDownload.current = null;
      if (!request.signal.aborted) setDownloading(null);
    }
  }

  const filtered = useMemo(() => {
    const query = normalize(search);
    return invoices.filter(bill => !query || [bill.period, bill.periodKey, bill.filename, publicationDate(bill.date), bill.supply.interno]
      .some(value => normalize(value).includes(query)));
  }, [invoices, search]);
  const groups = useMemo(() => {
    const byPeriod = new Map<string, CustomerBill[]>();
    for (const bill of filtered) {
      const period = bill.period || bill.periodKey || 'Periodo non disponibile';
      const group = byPeriod.get(period);
      if (group) group.push(bill);
      else byPeriod.set(period, [bill]);
    }
    return [...byPeriod.entries()].map(([period, items]) => ({ period, items }))
      .sort((a, b) => periodOrder(b.items[0]) - periodOrder(a.items[0]));
  }, [filtered]);

  const totalPages = Math.max(1, Math.ceil(groups.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);

  return (
    <section className="panel invoice-panel" id="invoices" aria-labelledby={`${prefix}-title`} aria-busy={loading}>
      <div className="panel-heading">
        <div><p className="eyebrow">I tuoi documenti</p><h2 id={`${prefix}-title`}>Bollette</h2></div>
        {!loading && (!incomplete || filtered.length > 0) &&
          <span className="invoice-count-pill">{filtered.length} bollett{filtered.length === 1 ? 'a' : 'e'}</span>}
      </div>
      <div className="invoice-table-toolbar">
        <label className="invoice-search-box">
          <Search size={18} />
          <span className="visually-hidden">Cerca una bolletta</span>
          <input value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} placeholder="Cerca periodo o interno" />
        </label>
      </div>
      {incomplete && (
        <div className="empty-state" role="alert">
          <span>{invoices.length ? 'Alcune bollette non sono state caricate. ' : 'Impossibile caricare le bollette. '}</span>
          <button type="button" className="invoice-download-modern" onClick={onRetry}>Riprova</button>
        </div>
      )}
      {downloadError && <p className="form-error" role="alert">{downloadError}</p>}
      <div className="invoice-list-modern">
        {loading && <div className="empty-state" role="status">Caricamento bollette…</div>}
        {!loading && !incomplete && groups.length === 0 && (
          <div className="empty-state">{search.trim() ? 'Nessuna bolletta corrisponde alla ricerca.' : 'Le tue bollette saranno disponibili qui.'}</div>
        )}
        {groups.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE).map((group, index) => {
          const isOpen = openPeriods[group.period] ?? true;
          const id = `${prefix}-period-${index}`;
          return (
            <section className="invoice-period-group" key={group.period}>
              <button className="invoice-period-header" type="button" aria-expanded={isOpen} aria-controls={id}
                onClick={() => setOpenPeriods(previous => ({ ...previous, [group.period]: !isOpen }))}>
                <div><strong>{group.period}</strong><span>{group.items.length} document{group.items.length === 1 ? 'o' : 'i'}</span></div>
                <ChevronDown size={19} className={isOpen ? 'is-open' : ''} />
              </button>
              {isOpen && <div className="invoice-period-items" id={id}>{group.items.map(bill => {
                const key = documentKey(bill);
                const interno = bill.supply.interno || 'non indicato';
                return (
                  <article className="invoice-card-row" key={key}>
                    <div className="invoice-card-icon"><ReceiptText size={22} /></div>
                    <div className="invoice-card-main">
                      <div className="invoice-card-title-row">
                        <div><strong>Interno {interno}</strong><span>{bill.filename || 'Bolletta Idromardi'}</span></div>
                      </div>
                      <div className="invoice-created-date">{bill.date ? `Pubblicata il ${publicationDate(bill.date)}` : 'Documento del periodo'}</div>
                    </div>
                    <button className="invoice-download-modern" type="button" disabled={downloading !== null}
                      aria-busy={downloading === key} aria-label={`Scarica PDF, ${group.period}, interno ${interno}`}
                      onClick={() => void download(bill)}>
                      <Download size={17} />{downloading === key ? (bill.source === 'booklet' ? 'Preparazione PDF…' : 'Scaricamento…') : 'Scarica PDF'}
                    </button>
                  </article>
                );
              })}</div>}
            </section>
          );
        })}
      </div>
      {totalPages > 1 && (
        <nav className="invoice-pagination" aria-label="Pagine delle bollette">
          <button type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}><ChevronLeft size={16} />Precedente</button>
          <span aria-live="polite">{currentPage} di {totalPages}</span>
          <button type="button" disabled={currentPage >= totalPages} onClick={() => setPage(currentPage + 1)}>Successiva<ChevronRight size={16} /></button>
        </nav>
      )}
    </section>
  );
}
