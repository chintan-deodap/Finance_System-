import { Navigate, Route, Routes, useParams, useSearchParams } from 'react-router-dom';
import { Shell } from './layout/Shell';
import { isAllowed, NAV_ITEMS, RECON_COURIERS, type NavItem } from './layout/nav';
import { NotAllowed, NotFound, Placeholder } from './screens/Placeholder';
import { UiKit } from './screens/UiKit';
import { AllInvoices } from './screens/invoices/AllInvoices';
import { InvoicePage } from './screens/invoices/InvoicePage';
import { MonthRegister } from './screens/invoices/MonthRegister';
import { UploadInvoice } from './screens/invoices/UploadInvoice';
import { MakePayment } from './screens/payments/MakePayment';
import { PaymentRequests, Payments } from './screens/payments/PaymentLists';
import { DisputeList } from './screens/disputes/DisputeList';
import { NewDispute } from './screens/disputes/NewDispute';
import { DisputePage } from './screens/disputes/DisputePage';
import { CnRegister, RemindersList } from './screens/disputes/DisputeLists';
import { MailAccount, MailIds, MailTemplates, ReminderDefaults } from './screens/settings/SettingsPages';
import { Dashboard } from './screens/dashboard/Dashboard';
import { DataSync } from './screens/live/DataSync';
import { LiveDisputes } from './screens/live/LiveDisputes';
import { LiveUsers } from './screens/live/LiveUsers';
import { LiveBackups } from './screens/live/LiveBackups';
import { DisputeEmails, LiveMailAccount, LiveMailHistory } from './screens/live/LiveEmails';
import { ReconScreen as ReconPage } from './screens/recon/ReconScreen';
import { CourierRates } from './screens/rates/CourierRates';
import { LiveRates } from './screens/live/LiveRates';
import { Reports } from './screens/dashboard/Reports';
import { AuditLog, BankAccounts, Companies, CouriersAccounts, MailHistory, Roles, UploadLog } from './screens/settings/SettingsLists';
import { useState, type ComponentType } from 'react';
import { UnderlineTabs } from './components/tabs';

/** Screens built so far, by nav key; the rest show their placeholder. */
const SCREENS: Record<string, ComponentType> = {
  dash: Dashboard,
  reports: Reports,
  rates: () => <DemoOrLive demo={CourierRates} live={LiveRates} />,
  register: MonthRegister,
  allInv: AllInvoices,
  upload: UploadInvoice,
  pay: MakePayment,
  payReq: PaymentRequests,
  payments: Payments,
  disputes: () => <WeightDisputes />,
  refunds: () => <DisputeList mod="rf" />,
  newWd: () => <NewDispute mod="wd" />,
  newRf: () => <NewDispute mod="rf" />,
  reminders: RemindersList,
  cn: CnRegister,
  mails: () => <DemoOrLive demo={MailHistory} live={LiveMailHistory} />,
  emails: DisputeEmails,
  uploadLog: UploadLog,
  sync: DataSync,
  // Same pages on real data: the Weight Dispute addresses and the courier dispute email come from the backend.
  sMail: MailIds,
  sTpl: MailTemplates,
  sCouriers: CouriersAccounts,
  sCompanies: Companies,
  sBanks: BankAccounts,
  sRem: ReminderDefaults,
  sMailAcc: () => <DemoOrLive demo={MailAccount} live={LiveMailAccount} />,
  users: LiveUsers,
  roles: Roles,
  audit: AuditLog,
  backups: LiveBackups,
};
import { useData } from './store/data';
import { useSession } from './store/session';

/** Real data: the backend's pages. The prototype's demo pages (and its simulated mail sending) only run on the
 *  demo seed of the automated checks. */
function DemoOrLive({ demo: D, live: L }: { demo: ComponentType; live: ComponentType }) {
  const { data } = useData();
  return data.demo ? <D /> : <L />;
}

/** Weight Disputes. Real data: the reconciliation disputes register, and the disputes entered by hand (New Dispute),
 *  saved in the backend with their credit notes and reminders. Demo seed: the prototype's list. */
function WeightDisputes() {
  const { data } = useData();
  const [params] = useSearchParams();
  const [tab, setTab] = useState<'recon' | 'manual'>(() => (params.get('tab') === 'manual' ? 'manual' : 'recon'));
  if (data.demo) return <DisputeList mod="wd" />;
  return (
    <>
      <div className="no-print" style={{ padding: '10px 22px 0' }}>
        <UnderlineTabs value={tab} onChange={(t) => setTab(t as 'recon' | 'manual')}
          tabs={[{ value: 'recon', label: 'From reconciliation' }, { value: 'manual', label: 'Entered by hand (' + data.wds.length + ')' }]} />
      </div>
      {tab === 'recon' ? <LiveDisputes /> : <DisputeList mod="wd" />}
    </>
  );
}

/** Renders a nav screen, or a notice when the current role may not open it. */
function Screen({ item }: { item: NavItem }) {
  const session = useSession();
  const title = item.title ?? item.label;
  if (!isAllowed(item, { role: session.role, can: session.can })) return <NotAllowed title={title} />;
  const S = SCREENS[item.key];
  return S ? <S /> : <Placeholder title={title} step={item.step} />;
}

function ReconScreen() {
  const { cr = '' } = useParams();
  const c = RECON_COURIERS.find(([code]) => code === cr.toUpperCase());
  if (!c) return <NotFound />;
  return <ReconPage key={c[0]} cr={c[0]} />;
}


export default function App() {
  const plain = NAV_ITEMS.filter((i) => !i.key.startsWith('recon:'));
  return (
    <Routes>
      <Route element={<Shell />}>
        {plain.map((item) => (
          <Route key={item.key} path={item.to} element={<Screen item={item} />} />
        ))}
        <Route path="/recon/:cr" element={<ReconScreen />} />
        {/* Invoice numbers can contain "/" (e.g. GUJ/2627/D13943); links encode them. */}
        <Route path="/invoices/*" element={<InvoicePage />} />
        <Route path="/disputes/:id" element={<DisputePage />} />
        <Route path="/refunds/:id" element={<DisputePage />} />
        <Route path="/ui-kit" element={<UiKit />} />
        {/* The former "Live invoices" pages: Upload Invoice, Upload Log and All Invoices show the same real data. */}
        <Route path="/live/extract" element={<Navigate to="/upload" replace />} />
        <Route path="/live/history" element={<Navigate to="/upload-log" replace />} />
        <Route path="/live/courier-invoices" element={<Navigate to="/invoices" replace />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
