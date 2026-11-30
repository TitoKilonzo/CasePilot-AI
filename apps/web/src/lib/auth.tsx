import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, setCsrf, setUnauthorizedHandler, type Me } from './api';

interface AuthCtx { me: Me | null; booting: boolean; accept: (m: Me) => void; refresh: () => Promise<void>; logout: () => Promise<void> }
const Ctx = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [booting, setBooting] = useState(true);
  const accept = useCallback((m: Me) => { setCsrf(m.csrfToken); setMe(m); }, []);
  const clear = useCallback(() => { setCsrf(''); setMe(null); }, []);
  const refresh = useCallback(() => api.me().then(accept), [accept]);
  useEffect(() => {
    setUnauthorizedHandler(clear);
    api.me().then(accept).catch(() => undefined).finally(() => setBooting(false));
  }, [accept, clear]);
  // Always clear local state, even if the network call fails: the user must never be stuck "signed in".
  const logout = useCallback(async () => { try { await api.logout(); } catch { /* server session expires on its own */ } clear(); window.location.hash = '/'; }, [clear]);
  const value = useMemo(() => ({ me, booting, accept, refresh, logout }), [me, booting, accept, refresh, logout]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
export function useAuth(): AuthCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}
