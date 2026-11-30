import { AuthProvider, useAuth } from './lib/auth';
import { useRoute } from './lib/router';
import App from './App';
import { SignInPage, WorkspaceGate } from './components/AuthGate';
import SiteLayout from './site/SiteLayout';
import { NotFound, PAGES } from './site/pages';

function Router() {
  const route = useRoute().replace(/\/+$/, '') || '/';
  const { logout } = useAuth();
  if (route === '/signin') return <SignInPage />;
  if (route === '/app' || route.startsWith('/app/')) return <WorkspaceGate>{(me) => <App me={me} onLogout={() => void logout()} />}</WorkspaceGate>;
  const Page = PAGES[route] ?? NotFound;
  return <SiteLayout route={route}><Page /></SiteLayout>;
}

export default function Root() { return <AuthProvider><Router /></AuthProvider>; }
