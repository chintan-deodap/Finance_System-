import type { Capability, Role } from '../store/permissions';

/** What a nav item or route needs to decide whether the current role may see it. */
export interface NavCtx {
  role: Role;
  can: (k: Capability) => boolean;
}

export interface NavItem {
  key: string;
  label: string;
  to: string;
  /** Page title when it differs from the label. */
  title?: string;
  /** Build step that delivers this screen (shown on placeholders). */
  step: number;
  allow?: (c: NavCtx) => boolean;
  /** Red count badge, filled from data in later steps. */
  badge?: 'payReq' | 'reminders';
}

export interface NavGroup {
  title: string;
  items: NavItem[];
}

const SA = (c: NavCtx) => c.role === 'Super Admin';
const SA_FM = (c: NavCtx) => c.role === 'Super Admin' || c.role === 'Finance Manager';
const notViewer = (c: NavCtx) => c.role !== 'Viewer / Management';

/** Recon couriers in the prototype's order and labels. */
export const RECON_COURIERS: [code: string, label: string][] = [
  ['DT', 'DTDC'],
  ['TR', 'Trackon'],
  ['SM', 'Maruti'],
  ['EK', 'Instakart'],
  ['SR', 'Shiprocket'],
  ['BD', 'BlueDart'],
  ['DL', 'Delhivery'],
  ['AM', 'Amazon'],
];

/** Sidebar groups exactly as in the prototype (vCore G). */
export const NAV: NavGroup[] = [
  { title: '', items: [{ key: 'dash', label: 'Dashboard', to: '/', step: 8 }] },
  {
    title: 'Invoices',
    items: [
      { key: 'register', label: 'Month Register', to: '/register', step: 4 },
      { key: 'allInv', label: 'All Invoices', to: '/invoices', step: 4 },
      // Real data: the backend's invoice extraction (screens/live/ExtractInvoices.tsx); invoices then show on the pages above.
      { key: 'upload', label: 'Upload Invoice', to: '/upload', step: 4, allow: (c) => c.can('upload') },
      { key: 'payReq', label: 'Payment Requests', to: '/payment-requests', step: 5, badge: 'payReq' },
      { key: 'pay', label: 'Make Payment', to: '/pay', step: 5, allow: (c) => c.can('pay') },
      { key: 'payments', label: 'Payments', to: '/payments', step: 5 },
    ],
  },
  {
    title: 'Weight Disputes',
    items: [
      { key: 'disputes', label: 'All Disputes', to: '/disputes', title: 'Weight Disputes', step: 6 },
      { key: 'newWd', label: 'New Dispute', to: '/disputes/new', step: 6, allow: (c) => c.can('wd') },
      { key: 'reminders', label: 'Reminders', to: '/reminders', step: 6, allow: notViewer, badge: 'reminders' },
      { key: 'cn', label: 'CN Register', to: '/cn', step: 6 },
      // Real data: the backend's courier dispute emails (screens/live/LiveEmails.tsx). Viewers see them, without send controls.
      { key: 'emails', label: 'Dispute Emails', to: '/dispute-emails', step: 7 },
    ],
  },
  {
    title: 'Refund Claims',
    items: [
      { key: 'refunds', label: 'All Refunds', to: '/refunds', title: 'Refund Claims', step: 6 },
      { key: 'newRf', label: 'New Refund Claim', to: '/refunds/new', step: 6, allow: (c) => c.can('wd') },
      { key: 'mails', label: 'Mail History', to: '/mails', step: 7, allow: notViewer },
      { key: 'reports', label: 'Reports', to: '/reports', step: 8 },
    ],
  },
  {
    title: 'Courier Invoices',
    items: [
      ...RECON_COURIERS.map(
        ([code, label]): NavItem => ({
          key: `recon:${code}`,
          label,
          to: `/recon/${code}`,
          title: `${label} · Invoice reconciliation`,
          step: 9,
        }),
      ),
      { key: 'uploadLog', label: 'Upload Log', to: '/upload-log', step: 9 },
      { key: 'sync', label: 'Data Sync', to: '/sync', title: 'Data Sync', step: 9 },
    ],
  },
  { title: '', items: [{ key: 'rates', label: 'Courier Rates', to: '/rates', step: 9 }] },
  {
    title: 'Settings',
    items: [
      { key: 'sMail', label: 'Courier Mail IDs', to: '/settings/mail-ids', step: 7, allow: SA_FM },
      { key: 'sTpl', label: 'Mail Templates', to: '/settings/templates', step: 7, allow: SA_FM },
      { key: 'sCouriers', label: 'Couriers & Accounts', to: '/settings/couriers', step: 7, allow: SA },
      { key: 'sCompanies', label: 'Companies', to: '/settings/companies', step: 7, allow: SA },
      { key: 'sBanks', label: 'Bank Accounts', to: '/settings/banks', step: 7, allow: SA_FM },
      { key: 'sRem', label: 'Reminder Defaults', to: '/settings/reminders', step: 7, allow: SA },
      { key: 'sMailAcc', label: 'Mail Account', to: '/settings/mail-account', step: 7, allow: SA },
    ],
  },
  {
    title: 'Admin',
    items: [
      // Real backend accounts: the backend's admin role decides who may manage them, not the demo role switcher.
      { key: 'users', label: 'Users', to: '/admin/users', step: 11 },
      { key: 'roles', label: 'Roles', to: '/admin/roles', step: 7, allow: SA },
      { key: 'audit', label: 'Audit Log', to: '/admin/audit', step: 7, allow: SA },
      // The backend's admin role decides (like Users).
      { key: 'backups', label: 'Backups', to: '/admin/backups', step: 11 },
    ],
  },
];

export const NAV_ITEMS: NavItem[] = NAV.flatMap((g) => g.items);

export const isAllowed = (item: NavItem, c: NavCtx) => !item.allow || item.allow(c);

/** Which sidebar item is highlighted for a path (detail pages light up their list). */
export function activeKey(path: string): string {
  const clean = path.length > 1 ? path.replace(/\/+$/, '') : path;
  const exact = NAV_ITEMS.find((i) => i.to === clean);
  if (exact) return exact.key;
  if (clean.startsWith('/invoices/')) return 'register'; // invoice page belongs to the Month Register
  if (clean.startsWith('/disputes/')) return 'disputes';
  if (clean.startsWith('/refunds/')) return 'refunds';
  return '';
}
