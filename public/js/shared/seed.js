// Seed data: sample obligations + process templates from Annexure A of the features doc,
// and demo users. ⚠ All forms, due dates and penalties are UNVERIFIED examples — the compliance
// team must check each one before relying on it. Every seeded obligation has verified:false.

// The OneInsure compliance team. User IDs are the lower-case work email (same in demo and production).
const mail = n => `${n}@oneinsure.com`;
export const TEAM_USERS = [
  { id: mail('mukta.bansal'), name: 'Mukta Bansal', title: 'Administrator (super user)', roles: ['admin', 'lead', 'reviewer'] },
  { id: mail('rochelle.mascarenhas'), name: 'Rochelle Mascarenhas', title: 'Compliance Officer', roles: ['member'], backupId: mail('anirudh.baradwaj') },
  { id: mail('anirudh.baradwaj'), name: 'Anirudh Baradwaj', title: 'Compliance Lead', roles: ['lead', 'reviewer'], backupId: mail('mukta.bansal') },
  { id: mail('seema.pipraiya'), name: 'Seema Pipraiya', title: "ED's Office", roles: ['member', 'lead'] },
  { id: mail('divyesh.patel'), name: 'Divyesh Patel', title: 'HR Lead', roles: ['member'], backupId: mail('rochelle.mascarenhas') },
  { id: mail('deepin.agrawal'), name: 'Deepin Agrawal', title: 'Finance & Accounts Head', roles: ['member', 'reviewer'], backupId: mail('rochelle.mascarenhas') },
  { id: mail('divesh.jain'), name: 'Divesh Jain', title: 'Chief Operating Officer', roles: ['viewer'] },
].map(u => ({ ...u, email: u.id, active: true, external: false }));
/** Escalation heads (final step of escalation ladders). */
export const TEAM_HEADS = [mail('divesh.jain')];
// Kept for older imports
export const DEMO_USERS = TEAM_USERS;
export const DEMO_HEADS = TEAM_HEADS;

const fixed = (...md) => ({ type: 'fixedDates', dates: md.map(([d, m]) => ({ d, m })) });
const own = { type: 'obligationOwner' }, rev = { type: 'obligationReviewer' }, none = { type: 'none' };
const user = id => ({ type: 'user', id });
const T = (id, name, offset, extra = {}) => ({ id, name, anchor: 'T', offset, owner: own, reviewer: none, deps: [], checklist: [], requiredDocs: [], requiredFields: [], ...extra });
const cl = (...items) => items.map(text => ({ text, mandatory: true }));

export const SEED_TEMPLATES = [
  {
    id: 'tpl_roc', name: 'ROC Annual Filing (AGM → AOC-4 → MGT-7)', version: 1,
    description: 'T = AGM date. Offsets are illustrative; the Team Lead sets the real ones.',
    stages: [
      { id: 's1', name: 'Accounts & audit', tasks: [
        T('t1', 'Finalise books / trial balance', -75, { owner: user('deepin.agrawal@oneinsure.com'), checklist: cl('All ledgers closed', 'Bank reconciliations done', 'Provisions booked'), requiredDocs: ['Final trial balance'] }),
        T('t2', 'Statutory audit completion', -45, { owner: user('deepin.agrawal@oneinsure.com'), reviewer: user('anirudh.baradwaj@oneinsure.com'), deps: ['t1'], requiredDocs: ['Signed audit report'] }),
      ] },
      { id: 's2', name: 'Board & AGM', tasks: [
        T('t3', "Board meeting to approve accounts & Directors' Report", -30, { deps: ['t2'], requiredDocs: ['Board resolution / minutes'], requiredFields: ['meetingDate'] }),
        T('t4', 'Issue AGM notice (21 clear days)', -22, { deps: ['t3'], checklist: cl('Notice sent to all members', 'Notice sent to auditors', 'Proof of dispatch saved'), requiredDocs: ['AGM notice'] }),
        T('t5', 'Conduct AGM, record minutes', 0, { deps: ['t4'], requiredDocs: ['AGM minutes'], requiredFields: ['meetingDate'] }),
      ] },
      { id: 's3', name: 'Filings', tasks: [
        T('t6', 'File AOC-4, capture SRN', 30, { deps: ['t5'], reviewer: rev, requiredDocs: ['Signed AOC-4 PDF', 'SRN challan'], requiredFields: ['srn', 'filingDate', 'amountPaid'] }),
        T('t7', 'File MGT-7, capture SRN', 60, { deps: ['t5'], reviewer: rev, requiredDocs: ['Signed MGT-7 PDF', 'SRN challan'], requiredFields: ['srn', 'filingDate', 'amountPaid'] }),
        T('t8', 'Upload all acknowledgements to Compliance Register', 62, { deps: ['t6', 't7'] }),
      ] },
    ],
  },
  {
    id: 'tpl_gst', name: 'GST monthly return', version: 1, description: 'T = statutory due date.',
    stages: [
      { id: 's1', name: 'Prepare', tasks: [
        T('g1', 'Collate sales / purchase data for the month', -6, { checklist: cl('Sales register exported', 'Credit notes included') }),
        T('g2', 'Reconcile with books and GSTR-2B', -3, { deps: ['g1'] }),
      ] },
      { id: 's2', name: 'File', tasks: [
        T('g3', 'File return, pay tax and capture ARN', 0, { deps: ['g2'], reviewer: rev, requiredDocs: ['Filed return acknowledgement'], requiredFields: ['arn', 'filingDate', 'amountPaid'] }),
      ] },
    ],
  },
  {
    id: 'tpl_tds', name: 'TDS quarterly return (24Q/26Q)', version: 1, description: 'T = statutory due date.',
    stages: [
      { id: 's1', name: 'Prepare', tasks: [
        T('d1', 'Collect deduction data for the quarter', -15),
        T('d2', 'Reconcile challans', -7, { deps: ['d1'], checklist: cl('All challans matched', 'Short deductions reviewed') }),
        T('d3', 'Prepare & validate return file', -3, { deps: ['d2'] }),
      ] },
      { id: 's2', name: 'File', tasks: [
        T('d4', 'File return and capture token / acknowledgement', 0, { deps: ['d3'], reviewer: rev, requiredDocs: ['Filed return acknowledgement'], requiredFields: ['ackNo', 'filingDate'] }),
      ] },
    ],
  },
  {
    id: 'tpl_payroll', name: 'Payroll statutory payment (PF / ESIC)', version: 1, description: 'T = statutory due date.',
    stages: [
      { id: 's1', name: 'Compute & pay', tasks: [
        T('p1', 'Freeze payroll data for the month', -5),
        T('p2', 'Compute contribution and generate challan', -3, { deps: ['p1'] }),
        T('p3', 'Pay and file return; capture challan', 0, { deps: ['p2'], reviewer: rev, requiredDocs: ['Payment challan'], requiredFields: ['challanNo', 'amountPaid'] }),
      ] },
    ],
  },
  {
    id: 'tpl_board', name: 'Quarterly Board meeting', version: 1, description: 'T = latest date for the meeting in the quarter. Minutes are anchored to the meeting task.',
    stages: [
      { id: 's1', name: 'Meeting', tasks: [
        T('b1', 'Draft agenda and circulate notice (7 days)', -10, { checklist: cl('Agenda approved by Chair', 'Notice sent to all directors') }),
        T('b2', 'Hold Board meeting', 0, { deps: ['b1'], requiredFields: ['meetingDate'] }),
        T('b3', 'Finalise and sign minutes', 15, { anchor: 'b2', deps: ['b2'], requiredDocs: ['Signed minutes'] }),
      ] },
    ],
  },
  {
    id: 'tpl_form', name: 'Standard statutory form', version: 1, description: 'Generic three-step flow for a single form. T = statutory due date.',
    stages: [
      { id: 's1', name: 'Filing', tasks: [
        T('f1', 'Collect information and documents', -10),
        T('f2', 'Prepare form', -5, { deps: ['f1'], reviewer: rev }),
        T('f3', 'File form and capture SRN / acknowledgement', 0, { deps: ['f2'], requiredDocs: ['Filed form & acknowledgement'], requiredFields: ['ackNo', 'filingDate'] }),
      ] },
    ],
  },
  {
    id: 'tpl_itr', name: 'Company income tax return', version: 1, description: 'T = statutory due date.',
    stages: [
      { id: 's1', name: 'Prepare', tasks: [
        T('i1', 'Tax audit / audit report available', -30, { owner: user('deepin.agrawal@oneinsure.com') }),
        T('i2', 'Compute total income and tax', -15, { deps: ['i1'] }),
        T('i3', 'Review computation', -5, { deps: ['i2'], owner: user('anirudh.baradwaj@oneinsure.com') }),
      ] },
      { id: 's2', name: 'File', tasks: [
        T('i4', 'File return and capture acknowledgement', 0, { deps: ['i3'], reviewer: rev, requiredDocs: ['ITR-V / acknowledgement'], requiredFields: ['ackNo', 'filingDate'] }),
      ] },
    ],
  },
];

const OB = (o) => ({ basis: 'FY', holidayShift: 'earlier', active: true, verified: false, lawRef: '', link: '', reminders: null, escalations: null, ...o });

export const SEED_OBLIGATIONS = [
  OB({ id: 'ob_roc', name: 'ROC Annual Filing – AGM, AOC-4 & MGT-7', regulator: 'MCA/ROC', category: 'Statutory filing', frequency: 'annual',
    dueRule: { type: 'event', days: 60, eventName: 'AGM', estimate: { d: 30, m: 9 } }, importance: 'critical',
    penalty: 'Additional fee per day of delay per form (verify current MCA fee rules)', ownerId: 'rochelle.mascarenhas@oneinsure.com', reviewerId: 'anirudh.baradwaj@oneinsure.com', templateId: 'tpl_roc',
    lawRef: 'Companies Act, 2013 – s.96, s.137, s.92 (verify)' }),
  OB({ id: 'ob_dir3', name: 'DIR-3 KYC', regulator: 'MCA/ROC', category: 'Statutory filing', frequency: 'annual', dueRule: fixed([30, 9]),
    importance: 'high', penalty: 'Late fee per director (verify)', ownerId: 'rochelle.mascarenhas@oneinsure.com', reviewerId: 'anirudh.baradwaj@oneinsure.com', templateId: 'tpl_form' }),
  OB({ id: 'ob_dpt3', name: 'DPT-3 (return of deposits)', regulator: 'MCA/ROC', category: 'Statutory filing', frequency: 'annual', dueRule: fixed([30, 6]),
    importance: 'medium', penalty: 'Additional fee as per MCA rules (verify)', ownerId: 'rochelle.mascarenhas@oneinsure.com', reviewerId: 'anirudh.baradwaj@oneinsure.com', templateId: 'tpl_form' }),
  OB({ id: 'ob_msme1', name: 'MSME-1 (half-yearly return)', regulator: 'MCA/ROC', category: 'Statutory filing', frequency: 'half-yearly', dueRule: fixed([30, 4], [31, 10]),
    importance: 'medium', penalty: 'As per Companies Act (verify)', ownerId: 'rochelle.mascarenhas@oneinsure.com', reviewerId: 'anirudh.baradwaj@oneinsure.com', templateId: 'tpl_form' }),
  OB({ id: 'ob_board', name: 'Board meeting (quarterly)', regulator: 'Internal/Board', category: 'Board/Secretarial', frequency: 'quarterly',
    dueRule: { ...fixed([30, 6], [30, 9], [31, 12], [31, 3]), within: true }, importance: 'high',
    penalty: 'Minimum 4 meetings a year, gap ≤ 120 days (verify)', ownerId: 'rochelle.mascarenhas@oneinsure.com', reviewerId: 'anirudh.baradwaj@oneinsure.com', templateId: 'tpl_board' }),
  OB({ id: 'ob_irdai_ann', name: 'IRDAI – annual audited accounts & net worth certificate (broker)', regulator: 'IRDAI', category: 'Regulatory return', frequency: 'annual',
    dueRule: fixed([30, 9]), importance: 'critical', penalty: 'Regulatory action / penalty under IRDAI regulations (verify)', ownerId: 'rochelle.mascarenhas@oneinsure.com', reviewerId: 'anirudh.baradwaj@oneinsure.com', templateId: 'tpl_form',
    lawRef: 'IRDAI (Insurance Brokers) Regulations – placeholder due date, set from current regulations' }),
  OB({ id: 'ob_irdai_lic', name: 'IRDAI broker licence renewal', regulator: 'IRDAI', category: 'Licence renewal', frequency: 'one-time',
    dueRule: { type: 'oneTime', date: '2027-12-31' }, importance: 'critical', penalty: 'Cannot operate without a valid licence', ownerId: 'rochelle.mascarenhas@oneinsure.com', reviewerId: 'anirudh.baradwaj@oneinsure.com',
    templateId: 'tpl_form', active: false, lawRef: 'Every 3 years – enter the actual renewal due date, then activate' }),
  OB({ id: 'ob_gstr1', name: 'GSTR-1', regulator: 'GST', category: 'Statutory filing', frequency: 'monthly', dueRule: { type: 'dayOfNextMonth', day: 11, monthsAfter: 1 },
    importance: 'high', penalty: 'Late fee per day (verify current GST rules)', ownerId: 'deepin.agrawal@oneinsure.com', reviewerId: 'anirudh.baradwaj@oneinsure.com', templateId: 'tpl_gst' }),
  OB({ id: 'ob_gstr3b', name: 'GSTR-3B', regulator: 'GST', category: 'Statutory filing', frequency: 'monthly', dueRule: { type: 'dayOfNextMonth', day: 20, monthsAfter: 1 },
    importance: 'critical', penalty: 'Late fee per day + interest on tax due (verify)', ownerId: 'deepin.agrawal@oneinsure.com', reviewerId: 'anirudh.baradwaj@oneinsure.com', templateId: 'tpl_gst' }),
  OB({ id: 'ob_tds', name: 'TDS return (24Q / 26Q)', regulator: 'Income Tax/TDS', category: 'Statutory filing', frequency: 'quarterly',
    dueRule: fixed([31, 7], [31, 10], [31, 1], [31, 5]), importance: 'high', penalty: '₹200/day late fee u/s 234E (verify)', ownerId: 'deepin.agrawal@oneinsure.com', reviewerId: 'anirudh.baradwaj@oneinsure.com', templateId: 'tpl_tds' }),
  OB({ id: 'ob_itr', name: 'Income tax return (company)', regulator: 'Income Tax/TDS', category: 'Statutory filing', frequency: 'annual', dueRule: fixed([31, 10]),
    importance: 'critical', penalty: 'Late fee u/s 234F + interest (verify)', ownerId: 'deepin.agrawal@oneinsure.com', reviewerId: 'anirudh.baradwaj@oneinsure.com', templateId: 'tpl_itr' }),
  OB({ id: 'ob_pf', name: 'PF contribution & ECR', regulator: 'Labour (PF/ESIC/PT)', category: 'Statutory filing', frequency: 'monthly', dueRule: { type: 'dayOfNextMonth', day: 15, monthsAfter: 1 },
    importance: 'high', penalty: 'Damages and interest on delayed payment (verify)', ownerId: 'divyesh.patel@oneinsure.com', reviewerId: 'anirudh.baradwaj@oneinsure.com', templateId: 'tpl_payroll' }),
  OB({ id: 'ob_esic', name: 'ESIC contribution', regulator: 'Labour (PF/ESIC/PT)', category: 'Statutory filing', frequency: 'monthly', dueRule: { type: 'dayOfNextMonth', day: 15, monthsAfter: 1 },
    importance: 'medium', penalty: 'Interest and damages on delay (verify)', ownerId: 'divyesh.patel@oneinsure.com', reviewerId: 'anirudh.baradwaj@oneinsure.com', templateId: 'tpl_payroll' }),
  OB({ id: 'ob_dir12', name: 'DIR-12 (change in director)', regulator: 'MCA/ROC', category: 'Board/Secretarial', frequency: 'event',
    dueRule: { type: 'event', days: 30, eventName: 'Change in director' }, importance: 'high', penalty: 'Additional fee per day (verify)', ownerId: 'rochelle.mascarenhas@oneinsure.com', reviewerId: 'anirudh.baradwaj@oneinsure.com', templateId: 'tpl_form' }),
];

/** Fixed-date national holidays only. Upload the full national + Maharashtra list every year. */
export function seedHolidays() {
  const out = [];
  for (const y of [2026, 2027, 2028]) {
    out.push(
      { date: `${y}-01-26`, name: 'Republic Day' }, { date: `${y}-04-14`, name: 'Dr. Ambedkar Jayanti' },
      { date: `${y}-05-01`, name: 'Maharashtra Day' }, { date: `${y}-08-15`, name: 'Independence Day' },
      { date: `${y}-10-02`, name: 'Gandhi Jayanti' }, { date: `${y}-12-25`, name: 'Christmas' },
    );
  }
  return out;
}
