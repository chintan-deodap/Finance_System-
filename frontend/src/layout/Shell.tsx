import { Outlet } from 'react-router-dom';
import { LiveDataSync } from '../live/LiveData';
import { LiveProvider, useLive } from '../live/LiveProvider';
import { LiveRecords } from '../live/LiveRecords';
import { LoginPage, LoginSplash } from '../live/LoginPage';
import { MailProvider } from '../mail/MailProvider';
import { Sidebar } from './Sidebar';
import { Toast } from './Toast';
import { TopBar } from './TopBar';

export function Shell() {
  return (
    <LiveProvider>
      <SignedIn />
    </LiveProvider>
  );
}

/** Everyone signs in (also on this PC): the app only after the backend knows who you are. */
function SignedIn() {
  const live = useLive();
  if (live.status === 'checking') return <LoginSplash />;
  if (!live.ready) return <LoginPage />;
  return (
    <>
      <Sidebar />
      <TopBar />
      <MailProvider>
        <Outlet />
      </MailProvider>
      <Toast />
      <LiveDataSync />
      <LiveRecords />
    </>
  );
}
