export type CaseRecord = { id: string; title: string; complainant: string; advocate: string; category: string; status: string; priority: string; updated: string; assignee: string; reference: string };
export const cases: CaseRecord[] = [
 { id:'1', reference:'ACC-2026-0148', title:'Failure to account for client funds', complainant:'Miriam Njoroge', advocate:'K. M. Waweru', category:'Client funds', status:'Investigation', priority:'High', updated:'Today, 09:42', assignee:'Grace M.' },
 { id:'2', reference:'ACC-2026-0147', title:'Failure to communicate case progress', complainant:'Daniel Otieno', advocate:'A. O. Omondi', category:'Communication', status:'Preliminary review', priority:'Normal', updated:'Today, 08:15', assignee:'Peter K.' },
 { id:'3', reference:'ACC-2026-0145', title:'Delayed release of client documents', complainant:'Faith Mwangi', advocate:'L. N. Kamau', category:'Client documents', status:'IHADR', priority:'Normal', updated:'Yesterday', assignee:'Anne W.' },
 { id:'4', reference:'ACC-2026-0142', title:'Alleged conflict of interest', complainant:'Samuel Kiptoo', advocate:'R. T. Mutua', category:'Conflict of interest', status:'Investigation', priority:'High', updated:'Yesterday', assignee:'Grace M.' },
 { id:'5', reference:'ACC-2026-0139', title:'Disputed professional fees', complainant:'Amina Hassan', advocate:'J. P. Maina', category:'Fees', status:'Awaiting response', priority:'Low', updated:'2 days ago', assignee:'Peter K.' },
 { id:'6', reference:'ACC-2026-0136', title:'Failure to honour professional undertaking', complainant:'David Kamau', advocate:'N. W. Gichuru', category:'Professional undertaking', status:'Prosecution review', priority:'High', updated:'3 days ago', assignee:'Anne W.' }
];
export const activity = [
 { initials:'GM', name:'Grace M.', action:'added an investigation note to', target:'ACC-2026-0148', time:'12 minutes ago', color:'gold' },
 { initials:'PK', name:'Peter K.', action:'requested additional documents for', target:'ACC-2026-0147', time:'48 minutes ago', color:'blue' },
 { initials:'AW', name:'Anne W.', action:'moved a complaint to IHADR for', target:'ACC-2026-0145', time:'2 hours ago', color:'silver' },
 { initials:'SY', name:'System', action:'generated a daily caseload summary', target:'', time:'3 hours ago', color:'dark' }
];
