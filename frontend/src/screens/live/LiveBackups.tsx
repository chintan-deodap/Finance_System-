/**
 * Backups (live, admin only): copies of the backend database (backend/app/services/backup.py → /api/backups).
 * The backend makes a daily copy by itself (BACKUP_HOUR in backend/.env) and keeps the last 7 daily and 10 manual
 * copies. "Back up now" makes a manual copy. "Test restore" restores a copy into a scratch file and checks it:
 * the live database is never touched from this page. A real restore is done with the backend stopped:
 *   cd backend ; .venv\Scripts\python scripts\restore_backup.py <name>
 */
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type BackupRow } from '../../api/client';
import { Button, Card, Notice, PageHeader, Pill } from '../../components/ui';
import { LiveGate, useLive } from '../../live/LiveProvider';
import { fmtUtc } from '../../live/liveModel';
import { useUi } from '../../store/ui';

const SUB = 'Copies of the finance database. A daily copy is made automatically; you can also make one now. Test restore checks a copy without touching the live database.';
type Info = Awaited<ReturnType<typeof api.backups>>;

export const sizeText = (b: number) => (b >= 1 << 30 ? (b / (1 << 30)).toFixed(2) + ' GB' : b >= 1 << 20 ? (b / (1 << 20)).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');
const KIND: Record<string, string> = { daily: 'Daily', manual: 'Manual', 'pre-restore': 'Before restore' };

export function LiveBackups() {
  const live = useLive();
  return (
    <main className="page">
      <PageHeader title="Backups" sub={SUB} />
      {live.ready ? <Body /> : <LiveGate>{null}</LiveGate>}
    </main>
  );
}

function Body() {
  const { user, onApiError } = useLive();
  const { toast } = useUi();
  const [info, setInfo] = useState<Info | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  const [reason, setReason] = useState('');
  const [denied, setDenied] = useState(false);

  const load = useCallback(async () => {
    try {
      setInfo(await api.backups());
      setErr('');
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) setDenied(true);
      else setErr(onApiError(e));
    }
  }, [onApiError]);
  // A signed-in non-admin is told so without asking (the backend would only refuse with 403).
  const allowed = !user || user.role === 'admin';
  useEffect(() => {
    if (allowed) void load();
  }, [load, allowed]);

  const run = async (key: string, f: () => Promise<string>) => {
    setBusy(key);
    try {
      toast(await f());
      setErr('');
      await load();
    } catch (e) {
      setErr(onApiError(e));
    } finally {
      setBusy('');
    }
  };

  if (denied || !allowed)
    return <Card style={{ marginTop: 14 }}><div className="muted">Only an admin can see and make backups.</div></Card>;
  if (!info) return err ? <Notice tone="red" style={{ marginTop: 14 }}>{err}</Notice> : <Card style={{ marginTop: 14 }}><div className="muted">Loading from the backend…</div></Card>;
  const s = info.settings;
  return (
    <>
      <Card style={{ marginTop: 14 }}>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 600 }}>Daily backup</span>
          <Pill tone={s.enabled ? 'green' : 'amber'}>{s.enabled ? 'On' : 'Off'}</Pill>
          <span className="muted small">after {String(s.hour).padStart(2, '0')}:00 · keeps {s.keep_daily} daily and {s.keep_manual} manual copies · folder {s.folder}</span>
          <div style={{ flex: 1 }} />
          <input className="inp" style={{ width: 240 }} aria-label="Reason" placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <Button kind="primary" size="sm" disabled={!!busy} onClick={() => run('new', async () => {
            const r = await api.backupNow(reason.trim());
            setReason('');
            return 'Backup made: ' + r.backup.name + (r.backup.ok ? '' : ' (check failed)');
          })}>{busy === 'new' ? 'Backing up…' : 'Back up now'}</Button>
        </div>
        {!s.enabled && <Notice tone="amber" style={{ marginTop: 8 }}>Automatic daily backups are off (BACKUP_ENABLED=false in backend/.env).</Notice>}
      </Card>
      {err && <Notice tone="red" style={{ marginTop: 12 }}>{err}</Notice>}
      <Card style={{ marginTop: 12, padding: 0 }}>
        {info.backups.length === 0 ? (
          <div className="muted" style={{ padding: 14 }}>No backup yet.</div>
        ) : (
          <table className="tbl" style={{ width: '100%', fontSize: 13 }}>
            <thead><tr><th>Made</th><th>Type</th><th>By / reason</th><th className="num">Size</th><th className="num">Rows</th><th>Check</th><th>Restore test</th><th /></tr></thead>
            <tbody>
              {info.backups.map((b: BackupRow) => (
                <tr key={b.name}>
                  <td title={b.name}>{fmtUtc(b.created_at)}</td>
                  <td>{KIND[b.kind] ?? b.kind}</td>
                  <td>{b.by || '–'}{b.reason ? ' · ' + b.reason : ''}</td>
                  <td className="num">{sizeText(b.size)}</td>
                  <td className="num">{b.rows.toLocaleString('en-IN')}</td>
                  <td>{b.ok ? <Pill tone="green">OK</Pill> : <Pill tone="red">{b.integrity || 'Failed'}</Pill>}</td>
                  <td>{b.restore_test ? (b.restore_test.ok ? <span title={fmtUtc(b.restore_test.tested_at)}><Pill tone="green">Passed</Pill></span> : <Pill tone="red">Failed</Pill>) : <span className="muted">Not tested</span>}</td>
                  <td><Button size="sm" disabled={!!busy} onClick={() => run(b.name, async () => {
                    const r = await api.testBackup(b.name);
                    return r.result.ok ? 'Restore test passed: ' + r.result.rows.toLocaleString('en-IN') + ' rows, same counts' : 'Restore test FAILED: ' + r.result.integrity;
                  })}>{busy === b.name ? 'Testing…' : 'Test restore'}</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <div className="muted small" style={{ marginTop: 8 }}>
        To restore a copy for real, stop the backend first, then run <code>scripts\restore_backup.py &lt;name&gt;</code> in the backend folder. It makes a copy of the current database before restoring.
      </div>
    </>
  );
}
