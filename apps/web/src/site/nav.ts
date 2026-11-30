export interface NavLeaf { label: string; path: string; blurb?: string }
export interface NavItem { label: string; path?: string; children?: NavLeaf[] }

export const NAV: NavItem[] = [
  { label: 'Home', path: '/' },
  {
    label: 'About',
    children: [
      { label: 'Our mission', path: '/about', blurb: 'Why CasePilot AI exists' },
      { label: 'How it works', path: '/about/how-it-works', blurb: 'From complaint to decision, step by step' },
      { label: 'Security & trust', path: '/about/security', blurb: 'How data and AI are protected' },
    ],
  },
  {
    label: 'Services',
    children: [
      { label: 'Complaint process', path: '/services/complaints', blurb: 'What happens after you complain' },
      { label: 'AI-assisted casework', path: '/services/ai', blurb: 'Six supervised AI assistants' },
      { label: 'Case tracking', path: '/services/tracking', blurb: 'Follow progress and status' },
    ],
  },
  {
    label: 'Resources',
    children: [
      { label: 'FAQs', path: '/resources/faq', blurb: 'Quick answers' },
      { label: 'AI governance', path: '/resources/ai-governance', blurb: 'The rules our AI follows' },
      { label: 'Privacy notice', path: '/resources/privacy', blurb: 'How personal data is handled' },
    ],
  },
  { label: 'Contact', path: '/contact' },
];

export const ALL_PATHS = NAV.flatMap((n) => (n.path ? [n.path] : (n.children ?? []).map((c) => c.path)));
