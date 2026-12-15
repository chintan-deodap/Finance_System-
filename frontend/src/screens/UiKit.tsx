/**
 * Component gallery (/ui-kit, not in the sidebar). Shows every shared component with seed data so
 * the look can be checked against the prototype. Nothing here changes the business data except the
 * normal Export audit entry.
 */
import { useMemo, useState } from 'react';
import type { Column } from '../components/DataTable';
import { DropZone, FileSlot, Reading } from '../components/files';
import { CheckRow, Check, EmailChips, Field, Options, Select, TextArea, TextInput } from '../components/form';
import { ListScreen } from '../components/ListScreen';
import { courierFilter } from '../components/listFilter';
import { Modal } from '../components/Modal';
import { SegTabs, Toggle, UnderlineTabs } from '../components/tabs';
import { Button, Card, CardHeader, CourierChip, CourierLogo, EmptyState, FileBadge, Kv, Notice, PageHeader, Pill, Tag } from '../components/ui';
import type { Tone } from '../lib/colors';
import { inr } from '../lib/money';
import { INVOICE_TONE, wdTone } from '../store/selectors';
import { useData } from '../store/data';
import { useUi } from '../store/ui';
import type { Company, UploadLogEntry } from '../types';

const TONES: Tone[] = ['blue', 'green', 'amber', 'purple', 'grey', 'red'];

function Components() {
  const { data } = useData();
  const { toast } = useUi();
  const [seg, setSeg] = useState('');
  const [utab, setUtab] = useState('files');
  const [tog, setTog] = useState('list');
  const [sel, setSel] = useState('DIPL');
  const [chk, setChk] = useState(true);
  const [skip, setSkip] = useState(true);
  const [freq, setFreq] = useState(3);
  const [to, setTo] = useState(['accounts@bluedart.com']);
  const [ver, setVer] = useState({ raw: 1, pdf: 2, ver: 0 });
  const [picked, setPicked] = useState<string[]>([]);
  const [modal, setModal] = useState(false);
  const bump = (k: keyof typeof ver, label: string) => {
    setVer({ ...ver, [k]: ver[k] + 1 });
    toast(`${label} · v${ver[k] + 1} uploaded (gallery only, nothing saved)`);
  };

  return (
    <div style={{ display: 'grid', gap: 16, marginTop: 14 }}>
      <Card>
        <CardHeader title="Pills and tags" meta="6 tones · status colours" />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          {TONES.map((t) => (
            <Pill key={t} tone={t}>{t}</Pill>
          ))}
          {TONES.map((t) => (
            <Pill key={'s' + t} tone={t} small>{t} small</Pill>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          {Object.entries(INVOICE_TONE).map(([s, t]) => (
            <Pill key={s} tone={t}>{s}</Pill>
          ))}
          {['New', 'Dispute Raised', 'Dispute Final', 'CN Received'].map((s) => (
            <Pill key={s} tone={wdTone(s)}>{s}</Pill>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10, alignItems: 'center' }}>
          <Tag>Tax invoice</Tag>
          <Tag plain>Debit note</Tag>
          <FileBadge kind="XLS" />
          <FileBadge kind="PDF" />
          <FileBadge kind="VER" present={false} />
        </div>
      </Card>

      <Card>
        <CardHeader title="Couriers" meta={`${Object.keys(data.couriers).length} in seed data`} />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          {Object.keys(data.couriers).map((k) => (
            <CourierChip key={k} cr={k} />
          ))}
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 12 }}>
          {[18, 22, 26, 38].map((s) => (
            <CourierLogo key={s} cr="BD" size={s} />
          ))}
          <CourierLogo cr="DT" size={26} label="CF" />
        </div>
      </Card>

      <Card>
        <CardHeader title="Buttons" />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          <Button>Default</Button>
          <Button kind="primary">Primary</Button>
          <Button kind="outline">Outline</Button>
          <Button kind="excel">Export Excel</Button>
          <Button kind="pdf">Export PDF</Button>
          <Button kind="link">Link</Button>
          <Button size="sm">Small</Button>
          <Button kind="primary" size="lg">Large</Button>
          <Button disabled>Disabled</Button>
        </div>
      </Card>

      <Card>
        <CardHeader title="Form controls" />
        <div className="form-grid" style={{ marginTop: 10 }}>
          <Field label="Invoice number" hint="As printed on the PDF">
            <TextInput placeholder="GUJ/2627/D13943" mono />
          </Field>
          <Field label="Amount">
            <TextInput defaultValue="1,85,826.40" align="right" />
          </Field>
          <Field label="Company">
            <Select value={sel} options={data.companies.map((c) => [c.code, c.name] as const)} onChange={setSel} width="100%" />
          </Field>
          <Field label="Remark">
            <TextArea rows={2} placeholder="Optional" />
          </Field>
        </div>
        <div style={{ display: 'flex', gap: 16, alignItems: 'center', marginTop: 12, flexWrap: 'wrap' }}>
          <Check on={chk} onToggle={() => setChk(!chk)} label="Select row" />
          <CheckRow on={skip} onToggle={() => setSkip(!skip)}>Skip Sundays</CheckRow>
          <CheckRow on onToggle={() => undefined} locked>Always CC finance</CheckRow>
          <Options value={freq} options={[[1, 'Daily'], [2, 'Every 2 days'], [3, 'Every 3 days'], [7, 'Weekly']] as const} onChange={setFreq} />
        </div>
        <div style={{ marginTop: 12 }}>
          <div className="field-label">To</div>
          <EmailChips value={to} onChange={setTo} onError={toast} />
        </div>
      </Card>

      <Card>
        <CardHeader title="Tabs and toggles" />
        <div style={{ marginTop: 10 }}>
          <SegTabs
            value={seg}
            onChange={setSeg}
            tabs={[
              { value: '', label: 'All', count: data.inv.length },
              { value: 'New', label: 'New', count: 12, tone: 'blue' },
              { value: 'Part paid', label: 'Part paid', count: 3, tone: 'amber' },
              { value: 'Payment Done', label: 'Payment Done', count: 20, tone: 'green' },
            ]}
          />
        </div>
        <UnderlineTabs
          inCard
          value={utab}
          onChange={setUtab}
          tabs={['Files', 'Payments', 'Weight dispute', 'Mails', 'Remarks', 'Activity'].map((t) => ({ value: t.toLowerCase(), label: t }))}
        />
        <div style={{ marginTop: 12 }}>
          <Toggle value={tog} onChange={setTog} options={[['list', 'List'], ['kanban', 'Kanban']]} />
        </div>
        <div style={{ fontSize: 12, color: 'var(--mut)', marginTop: 6 }}>Tab counts here are illustrative; real counts come with each screen.</div>
      </Card>

      <Card>
        <CardHeader title="Notices, empty state, money rows" />
        <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
          <Notice tone="amber">Raw Excel total differs from the PDF total by ₹12.40.</Notice>
          <Notice tone="red">This invoice number already exists for this courier.</Notice>
          <Notice tone="acc">Mail mode is Save only: mails are saved, not sent.</Notice>
          <EmptyState title="No files yet">Upload the raw Excel and the PDF.</EmptyState>
          <div style={{ maxWidth: 320 }}>
            <Kv label="Invoice amount" value={inr(185826.4)} />
            <Kv label="TDS (2%)" value={inr(-3149.6)} />
            <Kv label="Net payable" value={inr(182676.8)} strong />
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader title="Files" meta="Re-upload keeps the older version" />
        <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
          <FileSlot label="Raw invoice Excel" ext="XLS" tone="green" version={ver.raw} name="BlueDart_Nov2026.xlsx" meta="2,130 rows" onUpload={() => bump('raw', 'Raw Excel')} onDownload={() => toast('Download is wired per screen')} />
          <FileSlot label="Invoice PDF" ext="PDF" tone="red" version={ver.pdf} name="BD_Nov2026.pdf" onUpload={() => bump('pdf', 'PDF')} onPreview={() => toast('Preview is wired per screen')} />
          <FileSlot label="Verified Excel" ext="VER" tone="purple" version={ver.ver} name="" onUpload={() => bump('ver', 'Verified Excel')} />
        </div>
        <DropZone multiple style={{ marginTop: 12 }} onFiles={(f) => setPicked(f.map((x) => x.name))}>
          Drop files here or click to choose
        </DropZone>
        {picked.length > 0 && <Reading>Picked (read in the browser only): {picked.join(', ')}</Reading>}
      </Card>

      <Card>
        <CardHeader title="Modal" />
        <Button style={{ marginTop: 10 }} onClick={() => setModal(true)}>Open modal</Button>
        {modal && (
          <Modal
            title="Mail preview"
            onClose={() => setModal(false)}
            banner={{ tone: 'amber', content: 'Save only mode: this mail will be saved, not sent.' }}
            footer={
              <>
                <Button onClick={() => setModal(false)}>Cancel</Button>
                <Button kind="primary" onClick={() => setModal(false)}>Done</Button>
              </>
            }
          >
            Escape or × closes it. Clicking outside does not, so typed text is not lost.
          </Modal>
        )}
      </Card>
    </div>
  );
}

function UploadLogDemo() {
  const { data } = useData();
  const columns = useMemo<Column<UploadLogEntry>[]>(
    () => [
      { key: 'd', head: 'Date', width: '170px', text: (r) => r.d },
      { key: 'cr', head: 'Courier', width: '140px', text: (r) => data.couriers[r.cr]?.n ?? r.cr, render: (r) => <CourierChip cr={r.cr} /> },
      { key: 'type', head: 'Type', width: '130px', text: (r) => r.type },
      { key: 'file', head: 'File', width: 'minmax(220px,1fr)', text: (r) => r.file, mono: true },
      { key: 'rows', head: 'Rows', width: '90px', align: 'right', text: (r) => r.rows.toLocaleString('en-IN') },
      { key: 'flag', head: 'Flagged', width: '90px', align: 'right', text: (r) => r.flag, bold: true },
      { key: 'by', head: 'By', width: '140px', text: (r) => r.by },
    ],
    [data.couriers],
  );
  const types = [...new Set(data.uploads.map((u) => u.type))];
  return (
    <ListScreen
      title="DataTable demo · Upload Log"
      sub="Seed data. Search, tabs, courier filter and Export work."
      columns={columns}
      rows={data.uploads}
      rowKey={(r) => r.d + r.file}
      exportName="Upload Log"
      tabs={{ value: (r) => r.type, options: types }}
      filters={[courierFilter(data, (r: UploadLogEntry) => r.cr)]}
      searchPlaceholder="Search file, courier or person"
    />
  );
}

function InlineFormDemo() {
  const { data } = useData();
  const [rows, setRows] = useState<Company[]>(() => data.companies.slice());
  const columns: Column<Company>[] = [
    { key: 'code', head: 'Code', width: '120px', text: (r) => r.code, mono: true },
    { key: 'name', head: 'Name', width: 'minmax(240px,1fr)', text: (r) => r.name },
  ];
  return (
    <ListScreen
      title="Inline form demo · Companies"
      sub="Adds to this page only; the real Companies screen comes in step 7."
      columns={columns}
      rows={rows}
      rowKey={(r) => r.code}
      form={{
        title: 'Add a company',
        submitLabel: 'Add',
        fields: [
          { key: 'code', label: 'Code', placeholder: 'e.g. DPL', flex: '1' },
          { key: 'name', label: 'Legal name', placeholder: 'e.g. DeoDap Private Limited', flex: '3' },
        ],
        onSubmit: (v) => {
          const code = v.code.trim().toUpperCase();
          if (!code || !v.name.trim()) return 'Enter a code and a name.';
          if (rows.some((r) => r.code === code)) return `${code} already exists.`;
          setRows(rows.concat([{ code, name: v.name.trim() }]));
        },
      }}
    />
  );
}

export function UiKit() {
  const [view, setView] = useState('components');
  const toggle = (
    <Toggle value={view} onChange={setView} options={[['components', 'Components'], ['table', 'DataTable'], ['form', 'Inline form']]} />
  );
  if (view === 'components')
    return (
      <main className="page">
        <PageHeader title="UI kit" sub="Shared components from step 3, shown with seed data." actions={toggle} />
        <Components />
      </main>
    );
  return (
    <>
      <div style={{ position: 'fixed', top: 62, right: 24, zIndex: 5 }} className="no-print">{toggle}</div>
      {view === 'table' ? <UploadLogDemo /> : <InlineFormDemo />}
    </>
  );
}
