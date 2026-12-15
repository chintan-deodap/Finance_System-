// One-off: copies the prototype's rateData() JSON into src/data/rateData.ts unchanged.
// Run: node scripts/extract-rate-data.mjs   (check-screens then confirms the two are identical)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(root, 'docs', 'DeoDap-Finance-UI-Preview.html'), 'utf8');
const start = html.indexOf('rateData(){ return this._rd||(this._rd=');
if (start < 0) throw new Error('rateData() not found');
const from = html.indexOf('{', start + 'rateData(){ return this._rd||(this._rd='.length - 1);
let depth = 0;
let end = from;
for (; end < html.length; end++) {
  if (html[end] === '{') depth++;
  else if (html[end] === '}' && --depth === 0) break;
}
const data = JSON.parse(html.slice(from, end + 1));
const out = `/**
 * Contracted courier rate cards, copied unchanged from the prototype's rateData()
 * by scripts/extract-rate-data.mjs. Rates are provisional until confirmed against the contracts.
 */
import type { RateData } from '../lib/rates';

export const RATE_DATA: RateData = ${JSON.stringify(data, null, 2)};
`;
fs.writeFileSync(path.join(root, 'src', 'data', 'rateData.ts'), out);
console.log('couriers:', data.couriers.length, '· lastUpdated:', data.lastUpdated, '· bytes:', out.length);
