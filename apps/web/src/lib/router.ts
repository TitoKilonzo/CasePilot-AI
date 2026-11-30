import { useEffect, useState } from 'react';

/** Tiny hash router: works on any static host with no rewrite rules. */
const read = () => (window.location.hash.replace(/^#/, '') || '/').split('?')[0] || '/';
export function useRoute(): string {
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => { setRoute(read()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}
export const go = (path: string) => { window.location.hash = path; };
