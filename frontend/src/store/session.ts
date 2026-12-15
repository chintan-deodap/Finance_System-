import { useMemo } from 'react';
import { useLiveOptional } from '../live/LiveProvider';
import { useData } from './data';
import { can, ROLE_USER, ROLES, type Capability, type Role } from './permissions';
import { useUi } from './ui';

export interface Session {
  role: Role;
  /** Who is acting: the signed-in backend account (real data), "This PC" before sign-in, or the demo user of the role. */
  me: string;
  can: (k: Capability) => boolean;
  /** true = role and name come from the signed-in account; the "View as role" switch is not offered. */
  account: boolean;
}

/** The current viewer. Real data: the signed-in account's name and role (from the Users page); before sign-in,
 *  "This PC" with the role chosen in the user menu. Demo seed: the demo user of the chosen role. */
export function useSession(): Session {
  const { state } = useUi();
  const { data } = useData();
  const live = useLiveOptional();
  const user = !data.demo && live?.status === 'signed-in' ? live.user : null;
  return useMemo(() => {
    const role: Role = user && (ROLES as readonly string[]).includes(user.app_role ?? '') ? (user.app_role as Role) : state.role;
    const me = data.demo ? ROLE_USER[state.role] : user ? user.name || user.email : 'This PC';
    return { role, me, can: (k: Capability) => can(data.perm, role, k), account: !!user };
  }, [state.role, data.perm, data.demo, user]);
}
