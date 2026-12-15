import { useCallback } from 'react';
import { downloadCsv, type CsvCell } from '../lib/export';
import { log } from '../store/audit';
import { useData } from '../store/data';
import { useSession } from '../store/session';
import { useUi } from '../store/ui';

/** Export Excel (CSV download) and Export PDF (print dialog); both write an Audit Log entry. */
export function useExport() {
  const { update } = useData();
  const { me } = useSession();
  const { toast } = useUi();
  const excel = useCallback(
    (name: string, heads: string[], rows: CsvCell[][]) => {
      downloadCsv(name, heads, rows);
      update((d) => log(d, me, 'Export', name, rows.length + ' rows · Excel (CSV)'));
      toast(name + ' downloaded · ' + rows.length + ' rows · opens in Excel');
    },
    [update, me, toast],
  );
  const pdf = useCallback(
    (name: string) => {
      update((d) => log(d, me, 'Export', name, 'PDF (print)'));
      toast('Choose "Save as PDF" in the print dialog');
      setTimeout(() => window.print(), 500);
    },
    [update, me, toast],
  );
  return { excel, pdf };
}
