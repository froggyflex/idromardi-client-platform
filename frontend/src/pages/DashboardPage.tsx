import { useEffect, useMemo, useState } from 'react';
import { Droplets, FileText, Gauge } from 'lucide-react';
import { InvoiceTable } from '../components/InvoiceTable';
import { MetricCard } from '../components/MetricCard';
import { ProfilePanel } from '../components/ProfilePanel';
import { downloadCustomerBill, getCurrentPortalUser, listCustomerBills } from '../services/api';
import type { CustomerBill, PortalData } from '../types/portal';

function formatCurrency(value: number) {
  return new Intl.NumberFormat('it-IT', {
    style: 'currency',
    currency: 'EUR',
  }).format(value);
}

export function DashboardPage() {
  const [data, setData] = useState<PortalData | null>(null);
 
  
  const [error, setError] = useState('');
  const [billList, setBillList] = useState<{ items: CustomerBill[]; incomplete: boolean } | null>(null);
  const [billAttempt, setBillAttempt] = useState(0);
  const token = window.localStorage.getItem('portalToken') || '';

  useEffect(() => {
    const request = new AbortController();
    void getCurrentPortalUser(token, { signal: request.signal, skipLegacyBills: true })
      .then(result => { if (!request.signal.aborted) setData(result); })
      .catch((caughtError) => {
        if (!request.signal.aborted) {
          setError(caughtError instanceof Error ? caughtError.message : 'Dati portale non disponibili.');
        }
      });
    return () => request.abort();
  }, [token]);

  useEffect(() => {
    if (!data) return;
    const request = new AbortController();
    const pending = Array.isArray(data.billSupplies)
      ? Promise.allSettled(data.billSupplies.map(supply => listCustomerBills(token, supply, request.signal)))
      : Promise.reject(new Error('Utenze non disponibili.'));
    void pending
      .then(results => {
        if (request.signal.aborted) return;
        const items = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
        setBillList({ items, incomplete: results.some(result => result.status === 'rejected') });
      })
      .catch(() => { if (!request.signal.aborted) setBillList({ items: [], incomplete: true }); });
    return () => request.abort();
  }, [data, token, billAttempt]);

  const currentInvoice = data?.latestInvoice;

  const summarizedInvoices = useMemo(() => {
  if (!data?.invoices?.length) return [];

  const groups = new Map<string, typeof data.invoices>();

  for (const invoice of data.invoices) {
    const key = `${invoice.id}-${invoice.period}`;

    if (!groups.has(key)) {
      groups.set(key, []);
    }

    groups.get(key)!.push(invoice);
  }

  return Array.from(groups.values()).map((group) => {
    const mainInvoice =
      group.find(
        (invoice) =>
          Number(invoice.amount || 0) > 0 ||
          Number(invoice.consumption || 0) > 0
      ) || group[0];

    return {
      ...mainInvoice,
      amount: group.reduce((sum, invoice) => sum + Number(invoice.amount || 0), 0),
      consumption: group.reduce(
        (sum, invoice) => sum + Number(invoice.consumption || 0),
        0
      ),
    };
  });
}, [data]);

const averageUsage = useMemo(() => {
  if (!summarizedInvoices.length) return "0.0";

  const validInvoices = summarizedInvoices.filter(
    (invoice) => Number(invoice.consumption || 0) > 0
  );

  if (!validInvoices.length) return "0.0";

  const total = validInvoices.reduce(
    (sum, invoice) => sum + Number(invoice.consumption || 0),
    0
  );

  return (total / validInvoices.length).toFixed(1);
}, [summarizedInvoices]);
                                    
 

  if (!data) {
    return (
      <main className="dashboard loading-state">
        {error || 'Caricamento portale...'}
      </main>
    );
  }
  
 const latestInvoicedPeriod = data.latestInvoice || summarizedInvoices[0] || null;

  
  return (
    <main className="dashboard">
      <header className="dashboard-header" id="overview">
        <div>
          <p className="eyebrow">Portale clienti Idromardi</p>
          <h1>Ciao, {data.customer.name.split(' ')[0]}</h1>
          <span>Le tue bollette, i consumi e i servizi, in un unico posto.</span>
          <div className="portal-account-context"><span>Utenza <strong>{data.customer.accountNo}</strong></span>{data.customer.meterNo !== '0000' && <span>Contatore <strong>{data.customer.meterNo}</strong></span>}</div>
        </div>
      </header>

      <section className="metrics-grid" aria-label="Riepilogo utenza">
        <MetricCard
          icon={<FileText size={22} />}
          label="Ultima bolletta"
          value={formatCurrency(latestInvoicedPeriod?.amount ?? 0)}
          detail={currentInvoice?.period ?? 'Nessuna bolletta disponibile'}
        />
        <MetricCard
          icon={<Droplets size={22} />}
          label="Ultimo consumo"
          value={`${latestInvoicedPeriod?.consumption ?? 0} mc`}
          detail={latestInvoicedPeriod?.period ?? 'Nessun consumo disponibile'}
        />
        <MetricCard
          icon={<Gauge size={22} />}
          label="Consumo medio"
          value={`${Number(averageUsage).toLocaleString('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} mc`}
          detail="Sui periodi fatturati"
        />
      </section>

      <div className="content-grid">
        <div className="main-column">
          <InvoiceTable
            invoices={billList?.items}
            loading={!billList}
            incomplete={billList?.incomplete ?? false}
            onRetry={() => {
              setBillList(null);
              setBillAttempt(attempt => attempt + 1);
            }}
            onDownload={(bill, signal) => downloadCustomerBill(token, bill, signal)}
          />
        </div>
        <ProfilePanel
          customer={data?.customer}
          serviceNotes={data?.serviceNotes}
        />

   
        
      </div>
    </main>
  );
}
