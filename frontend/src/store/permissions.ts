/** Roles and the permission matrix, copied from the prototype's perm() and can(). */

export const ROLES = [
  'Super Admin',
  'Finance Manager',
  'Logistics Accounts Executive',
  'Logistics Manager',
  'Viewer / Management',
] as const;
export type Role = (typeof ROLES)[number];

/** The demo user shown for each role (prototype me()). */
export const ROLE_USER: Record<Role, string> = {
  'Super Admin': 'Hardik Vora',
  'Finance Manager': 'Rakesh Solanki',
  'Logistics Accounts Executive': 'Priya Nair',
  'Logistics Manager': 'Meera Joshi',
  'Viewer / Management': 'Anil Mehta',
};

export const PERMS = ['View', 'Upload-Edit', 'Change status', 'Make payment', 'Send mail', 'Delete', 'Export'] as const;
export type Perm = (typeof PERMS)[number];

export const MODULES = ['Invoices', 'Payments', 'Weight disputes'] as const;
export type Module = (typeof MODULES)[number];

export type PermRow = Record<Perm, boolean>;
export type PermMatrix = Record<Role, Record<Module, PermRow>>;

const mk = (on: readonly Perm[]): PermRow =>
  Object.fromEntries(PERMS.map((p) => [p, on.includes(p)])) as PermRow;

export function defaultPermMatrix(): PermMatrix {
  return {
    'Super Admin': { Invoices: mk(PERMS), Payments: mk(PERMS), 'Weight disputes': mk(PERMS) },
    'Finance Manager': {
      Invoices: mk(['View', 'Upload-Edit', 'Export']),
      Payments: mk(['View', 'Make payment', 'Send mail', 'Export']),
      'Weight disputes': mk(['View', 'Export']),
    },
    'Logistics Accounts Executive': {
      Invoices: mk(['View', 'Upload-Edit', 'Export']),
      Payments: mk(['View']),
      'Weight disputes': mk(['View', 'Upload-Edit', 'Change status', 'Send mail', 'Export']),
    },
    'Logistics Manager': {
      Invoices: mk(['View']),
      Payments: mk(['View']),
      'Weight disputes': mk(['View', 'Change status', 'Export']),
    },
    'Viewer / Management': {
      Invoices: mk(['View', 'Export']),
      Payments: mk(['View']),
      'Weight disputes': mk(['View']),
    },
  };
}

/** Capabilities the UI checks to show, hide or disable actions. */
export type Capability = 'pay' | 'upload' | 'wd' | 'wdFinal' | 'mail';

export function can(matrix: PermMatrix, role: Role, k: Capability): boolean {
  const p = matrix[role];
  switch (k) {
    case 'pay':
      return p.Payments['Make payment'];
    case 'upload':
      return p.Invoices['Upload-Edit'];
    case 'wd':
      return p['Weight disputes']['Upload-Edit'];
    case 'wdFinal':
      return p['Weight disputes']['Change status'];
    case 'mail':
      return p.Payments['Send mail'] || p['Weight disputes']['Send mail'];
  }
}

export const initials = (name: string) =>
  name
    .split(' ')
    .map((x) => x[0])
    .join('');
