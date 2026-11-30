import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, LogOut, Menu, Scale, ShieldCheck, X } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { NAV } from './nav';

const isActive = (route: string, item: (typeof NAV)[number]) =>
  item.path ? route === item.path : (item.children ?? []).some((c) => c.path === route);

export default function SiteLayout({ route, children }: { route: string; children: ReactNode }) {
  const { me, logout } = useAuth();
  const [open, setOpen] = useState<string | null>(null);
  const [mobile, setMobile] = useState(false);
  const bar = useRef<HTMLElement>(null);

  useEffect(() => { setOpen(null); setMobile(false); }, [route]);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (bar.current && !bar.current.contains(e.target as Node)) setOpen(null); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(null); setMobile(false); } };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, []);

  return (
    <div className="site">
      <header className="site-header" ref={bar}>
        <div className="site-bar">
          <a className="site-brand" href="#/" aria-label="CasePilot AI home">
            <span className="brand-mark"><Scale size={22} /></span>
            <span><span className="brand-name">casepilot<span>AI</span></span><span className="site-tag">Legal integrity platform</span></span>
          </a>
          <button className="site-burger" aria-label={mobile ? 'Close menu' : 'Open menu'} aria-expanded={mobile} onClick={() => setMobile((v) => !v)}>{mobile ? <X size={24} /> : <Menu size={24} />}</button>
          <nav className={`site-nav ${mobile ? 'is-open' : ''}`} aria-label="Main">
            {NAV.map((item) => item.children ? (
              <div key={item.label} className={`nav-dd ${open === item.label ? 'is-open' : ''}`}
                onMouseEnter={() => window.matchMedia('(hover:hover) and (min-width:961px)').matches && setOpen(item.label)}
                onMouseLeave={() => window.matchMedia('(hover:hover) and (min-width:961px)').matches && setOpen(null)}>
                <button className={`nav-link ${isActive(route, item) ? 'is-active' : ''}`} aria-expanded={open === item.label} aria-haspopup="true"
                  onClick={() => setOpen(open === item.label ? null : item.label)}>
                  {item.label} <ChevronDown size={16} />
                </button>
                <div className="dd-menu" role="menu">
                  {item.children.map((c) => (
                    <a key={c.path} role="menuitem" href={`#${c.path}`} className={route === c.path ? 'is-active' : ''}>
                      <b>{c.label}</b>{c.blurb && <small>{c.blurb}</small>}
                    </a>
                  ))}
                </div>
              </div>
            ) : (
              <a key={item.label} href={`#${item.path}`} className={`nav-link ${isActive(route, item) ? 'is-active' : ''}`}>{item.label}</a>
            ))}
            <div className="nav-cta">
              {me ? (
                <>
                  <a className="btn btn-primary" href="#/app">Open workspace</a>
                  <button className="btn btn-ghost" onClick={() => void logout()}><LogOut size={16} /> Sign out</button>
                </>
              ) : (
                <a className="btn btn-primary" href="#/signin">Staff sign in</a>
              )}
            </div>
          </nav>
        </div>
      </header>

      <main className="site-main" id="main">{children}</main>

      <footer className="site-footer">
        <div className="foot-grid">
          <div>
            <div className="site-brand light"><span className="brand-mark"><Scale size={20} /></span><span className="brand-name">casepilot<span>AI</span></span></div>
            <p>An independent prototype for complaint management. AI output is a draft for human review, never a decision.</p>
          </div>
          {NAV.filter((n) => n.children).map((n) => (
            <div key={n.label}>
              <h4>{n.label}</h4>
              {n.children!.map((c) => <a key={c.path} href={`#${c.path}`}>{c.label}</a>)}
            </div>
          ))}
          <div><h4>Account</h4><a href="#/contact">Contact</a>{me ? <a href="#/app">Workspace</a> : <a href="#/signin">Staff sign in</a>}</div>
        </div>
        <div className="foot-base"><span><ShieldCheck size={14} /> Prototype · synthetic data only · not an official ACC system</span></div>
      </footer>
    </div>
  );
}
