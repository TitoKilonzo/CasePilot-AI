import { useState, type ReactNode } from 'react';
import { ArrowRight, BrainCircuit, ClipboardCheck, FileSearch, Lock, Scale, Search, ShieldCheck, UserCheck } from 'lucide-react';

const Hero = ({ eyebrow, title, lead, children }: { eyebrow: string; title: string; lead: string; children?: ReactNode }) => (
  <section className="page-hero"><div className="wrap"><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p className="lead">{lead}</p>{children}</div></section>
);
const Section = ({ title, children, tint }: { title?: string; children: ReactNode; tint?: boolean }) => (
  <section className={`block ${tint ? 'tint' : ''}`}><div className="wrap">{title && <h2>{title}</h2>}{children}</div></section>
);
const Cards = ({ items }: { items: { icon?: ReactNode; title: string; text: string; href?: string }[] }) => (
  <div className="cards">{items.map((c) => (
    <article className="card" key={c.title}>{c.icon && <div className="card-icon">{c.icon}</div>}<h3>{c.title}</h3><p>{c.text}</p>{c.href && <a className="more" href={`#${c.href}`}>Learn more <ArrowRight size={16} /></a>}</article>
  ))}</div>
);
const Steps = ({ items }: { items: [string, string][] }) => (
  <ol className="steps">{items.map(([t, d], i) => <li key={t}><span>{i + 1}</span><div><h3>{t}</h3><p>{d}</p></div></li>)}</ol>
);

export function Home() {
  return (
    <>
      <section className="home-hero"><div className="wrap hero-grid">
        <div>
          <div className="eyebrow">From complaint to accountability</div>
          <h1>Fair, transparent and well-documented complaint handling.</h1>
          <p className="lead">CasePilot AI helps complaints bodies register, investigate and track complaints against advocates, with supervised AI assistance and a tamper-evident record of every action.</p>
          <div className="hero-actions"><a className="btn btn-primary btn-lg" href="#/services/complaints">How complaints work</a><a className="btn btn-outline btn-lg" href="#/signin">Staff sign in</a></div>
          <p className="hero-note"><ShieldCheck size={16} /> Independent prototype · synthetic demo data · not an official ACC system</p>
        </div>
        <div className="hero-panel" aria-hidden="true">
          <div className="hp-row"><b>ACC-2026-0001</b><span className="chip">Investigation</span></div>
          <p>Failure to account for client funds</p>
          <div className="hp-draft"><small>AI DRAFT · NEEDS REVIEW</small><p>Summary of allegations with source references. Awaiting an authorised officer.</p></div>
          <div className="hp-row"><span>Audit chain</span><span className="chip ok">Verified</span></div>
        </div>
      </div></section>
      <Section title="What you can do here">
        <Cards items={[
          { icon: <ClipboardCheck size={22} />, title: 'Understand the complaint process', text: 'Plain-language guidance on what to include, what happens next and how long each stage may take.', href: '/services/complaints' },
          { icon: <BrainCircuit size={22} />, title: 'Supervised AI assistance', text: 'Six narrowly scoped assistants prepare drafts. Officers review and decide; AI never does.', href: '/services/ai' },
          { icon: <Search size={22} />, title: 'Track a case', text: 'Stage-by-stage status so complainants and officers always know where a matter stands.', href: '/services/tracking' },
        ]} />
      </Section>
      <Section title="Built on trust" tint>
        <Cards items={[
          { icon: <Lock size={22} />, title: 'Protected by design', text: 'Role-based access, case-level authorisation, two-factor sign-in and encrypted connections.', href: '/about/security' },
          { icon: <Scale size={22} />, title: 'Grounded in approved law', text: 'Legal assistants cite only counsel-approved sources, or decline to answer.', href: '/resources/ai-governance' },
          { icon: <UserCheck size={22} />, title: 'Humans decide', text: 'Every AI output is a draft that a different authorised officer must approve.', href: '/about/how-it-works' },
        ]} />
      </Section>
      <Section title="The journey of a complaint">
        <Steps items={[['Intake', 'A complaint is registered and given a reference number.'], ['Preliminary review', 'An officer checks it is within the Commission’s remit.'], ['Investigation or ADR', 'Evidence is gathered, or the parties are offered resolution.'], ['Decision & referral', 'Authorised humans decide, with every step logged.']]} />
      </Section>
    </>
  );
}

export function About() {
  return (<>
    <Hero eyebrow="About" title="Our mission" lead="Make complaint handling faster, fairer and easier to hold to account, without ever replacing human judgment." />
    <Section><div className="prose">
      <p>Complaints about professional conduct are sensitive: people share confidential information, outcomes affect livelihoods, and delay erodes trust. CasePilot AI is a case-management prototype designed around three commitments.</p>
      <ul>
        <li><b>Accountability.</b> Every action is recorded in an append-only, hash-chained audit trail.</li>
        <li><b>Fairness.</b> Allegations are stored as allegations. AI is blocked from stating findings, guilt or outcomes.</li>
        <li><b>Privacy.</b> Personal details are pseudonymised before any AI processing, and access follows role and assignment.</li>
      </ul>
      <p className="callout">CasePilot AI is an independent prototype and not an official ACC system. Workflows, legal rules and timelines must be validated with ACC stakeholders and qualified Kenyan legal practitioners before operational use.</p>
    </div></Section>
  </>);
}

export function HowItWorks() {
  return (<>
    <Hero eyebrow="About" title="How it works" lead="A supervised pipeline from registration to review, with a human at every decision point." />
    <Section title="Case lifecycle"><Steps items={[
      ['Register', 'Registry officers create the case. Details are validated and the action is logged.'],
      ['Assign', 'Cases are assigned to an officer. Others see nothing unless their role allows it.'],
      ['Analyse with AI (optional)', 'The officer runs an assistant. Data is minimised and pseudonymised first.'],
      ['Review', 'A different authorised officer approves or rejects each AI draft.'],
      ['Decide', 'People make the determination; the system records who did what and when.'],
    ]} /></Section>
    <Section title="What happens to an AI request" tint><Steps items={[
      ['Check permission', 'Role and case access are verified before anything else.'],
      ['Protect', 'Names and contact details are replaced with placeholders; unnecessary fields are dropped.'],
      ['Screen', 'Case text is treated as data, scanned for manipulation attempts and fenced from instructions.'],
      ['Validate', 'The response must match a strict format, cite real references and contain no verdict language.'],
      ['Hold for review', 'The result is a draft until a reviewer approves it.'],
    ]} /></Section>
  </>);
}

export function Security() {
  return (<>
    <Hero eyebrow="About" title="Security & trust" lead="Defence in depth for confidential complaint data and for the AI that supports it." />
    <Section><Cards items={[
      { icon: <Lock size={22} />, title: 'Sign-in', text: 'Strong password hashing, lockout, server-side sessions that can be revoked, and mandatory two-factor authentication in production.' },
      { icon: <UserCheck size={22} />, title: 'Access control', text: 'Role-based permissions plus case-level checks. Administrators manage the platform but cannot read case content.' },
      { icon: <FileSearch size={22} />, title: 'Audit trail', text: 'Hash-chained, append-only log that the database itself refuses to edit or delete, with built-in verification.' },
      { icon: <BrainCircuit size={22} />, title: 'AI containment', text: 'Assistants have no tools, no internet and no write access. Output is validated and always reviewed by a person.' },
      { icon: <ShieldCheck size={22} />, title: 'Web protections', text: 'CSRF tokens, strict content-security policy, origin checks and rate limiting.' },
      { icon: <Scale size={22} />, title: 'Honest limits', text: 'Evidence storage, malware scanning and an independent penetration test are still required before real use.' },
    ]} /></Section>
  </>);
}

export function ServiceComplaints() {
  return (<>
    <Hero eyebrow="Services" title="Complaint process" lead="What to expect, in plain language." />
    <Section title="What to include in a complaint"><div className="prose"><ul>
      <li>Your name and how to reach you.</li><li>The advocate or firm concerned.</li><li>What happened, with dates.</li><li>Any documents you already have, such as letters or receipts.</li></ul>
      <p>Complaints should be in writing and describe the conduct complained of, the advocate concerned and the dates involved.</p></div></Section>
    <Section title="After you submit" tint><Steps items={[['Acknowledgement', 'You receive a reference number.'], ['Preliminary review', 'The Commission checks that the complaint falls within its mandate.'], ['Investigation or resolution', 'Evidence is gathered, or the parties may be offered resolution.'], ['Outcome', 'You are told the outcome and any next steps.']]} />
      <p className="callout">Online complaint submission is not yet available in this prototype. Statutory timelines and procedures must be confirmed with the Commission.</p></Section>
  </>);
}

export function ServiceAI() {
  const agents: [string, string][] = [
    ['Intake intelligence', 'Classifies complaints and extracts key particulars.'],
    ['Evidence analyst', 'Reviews evidence text and builds timelines.'],
    ['Legal research assistant', 'Finds approved sources and quotes them verbatim, or abstains.'],
    ['Investigation copilot', 'Prepares briefs, checklists and interview prompts.'],
    ['Citizen support', 'Explains the process in English or Kiswahili (public, no case data).'],
    ['Operations analyst', 'Summarises caseload trends with small-number suppression.'],
  ];
  return (<>
    <Hero eyebrow="Services" title="AI-assisted casework" lead="Six narrowly scoped assistants that prepare drafts for people to review." />
    <Section><Cards items={agents.map(([title, text]) => ({ icon: <BrainCircuit size={22} />, title, text }))} />
      <p className="callout">Assistants cannot determine misconduct, credibility, guilt, sanctions, closure or referral.</p></Section>
  </>);
}

export function ServiceTracking() {
  return (<>
    <Hero eyebrow="Services" title="Case tracking" lead="Every case moves through clearly named stages." />
    <Section><div className="stage-row">{['Received', 'Preliminary review', 'Investigation', 'Awaiting response', 'IHADR', 'Prosecution review', 'Closed'].map((s) => <span key={s} className="chip">{s}</span>)}</div>
      <div className="prose"><p>Officers see the cases assigned to them; supervisors see all cases. Each stage change is recorded with who made it and when.</p><p className="callout">Public tracking by reference number is planned but not yet available in this prototype.</p></div></Section>
  </>);
}

const FAQS: [string, string][] = [
  ['Is CasePilot AI an official ACC system?', 'No. It is an independent prototype that uses synthetic data.'],
  ['Does AI decide my complaint?', 'Never. AI produces drafts. Authorised officers review them and people make every decision.'],
  ['Is my personal information sent to an AI provider?', 'Names, emails, phone numbers and IDs are replaced with placeholders first, and live AI is disabled until a data-protection sign-off is recorded.'],
  ['Who can see my case?', 'Only staff whose role and assignment allow it. Administrators cannot read case content.'],
  ['What if the AI cites a law that does not exist?', 'Legal quotes must match approved source passages exactly. Otherwise the assistant declines to answer.'],
  ['Can I submit a complaint online?', 'Not yet in this prototype.'],
];
export function FAQ() {
  const [open, setOpen] = useState<number | null>(0);
  return (<>
    <Hero eyebrow="Resources" title="Frequently asked questions" lead="Short answers to common questions." />
    <Section><div className="faq">{FAQS.map(([q, a], i) => (
      <div key={q} className={`faq-item ${open === i ? 'is-open' : ''}`}>
        <button aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>{q}<span aria-hidden="true">{open === i ? '–' : '+'}</span></button>
        {open === i && <p>{a}</p>}
      </div>))}</div></Section>
  </>);
}

export function Governance() {
  return (<>
    <Hero eyebrow="Resources" title="AI governance" lead="The rules every AI assistant in CasePilot AI must follow." />
    <Section><div className="prose"><ol>
      <li><b>Narrow tasks.</b> Each assistant has a versioned purpose, input list and output format.</li>
      <li><b>No autonomy.</b> No tools, no internet, no decisions.</li>
      <li><b>Human review.</b> Drafts are approved by someone other than the requester.</li>
      <li><b>Grounding.</b> Legal answers come only from approved, versioned sources, or the assistant abstains.</li>
      <li><b>Data minimisation.</b> Only needed fields, pseudonymised, are processed.</li>
      <li><b>Auditability.</b> Who ran what, with which version, and who reviewed it is recorded.</li>
      <li><b>Evaluation.</b> Accuracy, citation correctness and manipulation resistance are tested before and after changes.</li>
    </ol></div></Section>
  </>);
}

export function Privacy() {
  return (<>
    <Hero eyebrow="Resources" title="Privacy notice" lead="How this prototype treats personal data." />
    <Section><div className="prose">
      <p>This prototype uses fictional data only. It must not be used with real complaint data until a data-protection impact assessment, lawful basis, retention schedule and processor agreements have been completed under applicable Kenyan law.</p>
      <ul><li>Sessions use a secure, HttpOnly cookie; no tracking or advertising cookies are used.</li><li>Audit entries store identifiers and hashes, not case content.</li><li>AI prompts are not stored in the audit log.</li></ul>
    </div></Section>
  </>);
}

export function Contact() {
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState('');
  return (<>
    <Hero eyebrow="Contact" title="Get in touch" lead="Questions about the prototype, a demonstration, or feedback." />
    <Section><div className="contact-grid">
      <form className="contact-form" onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        if (String(f.get('message')).trim().length < 10) return setErr('Please write at least a short sentence.');
        setErr(''); setSent(true);
      }}>
        <label>Your name<input name="name" required maxLength={100} autoComplete="name" /></label>
        <label>Email<input name="email" type="email" required maxLength={200} autoComplete="email" /></label>
        <label>Topic<select name="topic"><option>General question</option><option>Request a demo</option><option>Feedback</option><option>Security report</option></select></label>
        <label>Message<textarea name="message" rows={6} required maxLength={2000} /></label>
        {err && <div className="auth-error" role="alert">{err}</div>}
        {sent && <div className="callout" role="status">Thank you. This prototype does not transmit messages yet, so nothing was sent. Please contact the project team directly.</div>}
        <button className="btn btn-primary btn-lg">Send message</button>
        <p className="muted">Do not include real complaint details or personal data here.</p>
      </form>
      <aside className="contact-side"><h3>Other ways to reach us</h3><p>Complaints about an advocate should go to the Advocates Complaints Commission through its official channels.</p><p><a href="#/resources/faq">Read the FAQs →</a></p></aside>
    </div></Section>
  </>);
}

export function NotFound() {
  return <Hero eyebrow="404" title="Page not found" lead="That page does not exist."><a className="btn btn-primary" href="#/">Back to home</a></Hero>;
}

export const PAGES: Record<string, () => ReactNode> = {
  '/': Home, '/about': About, '/about/how-it-works': HowItWorks, '/about/security': Security,
  '/services/complaints': ServiceComplaints, '/services/ai': ServiceAI, '/services/tracking': ServiceTracking,
  '/resources/faq': FAQ, '/resources/ai-governance': Governance, '/resources/privacy': Privacy, '/contact': Contact,
};
