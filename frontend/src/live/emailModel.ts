/**
 * Helpers for the real email pages (screens/live/LiveEmails.tsx). The backend makes every decision about what
 * may be sent; these only format and pre-check what the user types, with the same rules as the backend
 * (backend/app/services/email.py): no placeholder addresses such as billing@dtdc.example.com.
 */
import type { Tone } from '../lib/colors';

/** Email history status -> label and colour. "skipped" = logged but not sent (sending switched off, or blocked). */
export const EMAIL_STATUS: Record<string, [string, Tone]> = {
  sent: ['Sent', 'green'],
  failed: ['Failed', 'red'],
  skipped: ['Not sent', 'amber'],
  dry_run: ['Dry run', 'blue'],
};
export const statusLabel = (s: string): [string, Tone] => EMAIL_STATUS[s] ?? [s, 'grey'];

/** Run status -> words. */
export const RUN_STATUS: Record<string, string> = {
  draft: 'Draft (not approved for emails)',
  ready_to_dispute: 'Ready to dispute',
  disputed: 'Disputed (emails sent)',
  closed: 'Closed',
};

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PLACEHOLDER_DOMAINS = ['example.com', 'example.net', 'example.org'];
const PLACEHOLDER_TLDS = ['example', 'test', 'invalid', 'localhost'];

export function isPlaceholderEmail(address: string): boolean {
  const domain = address.trim().split('@').pop()!.toLowerCase().replace(/\.$/, '');
  return PLACEHOLDER_DOMAINS.some((d) => domain === d || domain.endsWith('.' + d)) || PLACEHOLDER_TLDS.includes(domain.split('.').pop()!);
}

/** "a@x.in; b@y.in, c@z.in" (or one per line) -> ['a@x.in', 'b@y.in', 'c@z.in']. */
export function parseAddresses(text: string): string[] {
  return text.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
}

/** First problem with a list of addresses, or '' when all are fine. */
export function addressProblem(list: string[]): string {
  const bad = list.filter((a) => !EMAIL_RE.test(a));
  if (bad.length) return 'Not a valid email address: ' + bad.join(', ');
  const fake = list.filter(isPlaceholderEmail);
  if (fake.length) return "Placeholder address not allowed (use the courier's real address): " + fake.join(', ');
  return '';
}

/** {"DTDC": {"on hold": 218, "provisional (rate card not verified)": 2163}} -> ["DTDC: 218 on hold · 2,163 provisional (rate card not verified)"]. */
export function excludedLines(excluded: Record<string, Record<string, number>>, name: (code: string) => string = (c) => c): string[] {
  return Object.keys(excluded)
    .sort()
    .map((code) => name(code) + ': ' + Object.entries(excluded[code]).sort(([a], [b]) => a.localeCompare(b)).map(([why, n]) => n.toLocaleString('en-IN') + ' ' + why).join(' · '));
}

/** The Send button is usable only when the backend says this user may send, the email has no problems, sending is
 *  switched on, and the confirm word was typed. */
export function canPressSend(p: { canSend: boolean; sendable: boolean; sendingEnabled: boolean; typed: string; word: string }): boolean {
  return p.canSend && p.sendable && p.sendingEnabled && p.typed.trim() === p.word;
}
