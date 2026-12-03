// Default master settings and constants. Shared by the app and the Cloud Functions.

export const ROLES = [
  { key: 'admin', label: 'Admin' },
  { key: 'lead', label: 'Team Lead' },
  { key: 'member', label: 'Member (Maker)' },
  { key: 'reviewer', label: 'Reviewer (Checker)' },
  { key: 'viewer', label: 'Viewer / Management' },
];

export const FREQUENCIES = [
  { key: 'annual', label: 'Annual', months: 12 },
  { key: 'half-yearly', label: 'Half-yearly', months: 6 },
  { key: 'quarterly', label: 'Quarterly', months: 3 },
  { key: 'monthly', label: 'Monthly', months: 1 },
  { key: 'one-time', label: 'One-time' },
  { key: 'event', label: 'Event-based' },
];

export const RULE_TYPES = [
  { key: 'fixedDates', label: 'Fixed date(s) after period end' },
  { key: 'dayOfNextMonth', label: 'Day N of the month after period end' },
  { key: 'daysAfterPeriodEnd', label: 'X days after period end' },
  { key: 'nthWorkingDay', label: 'Nth working day of the month after period end' },
  { key: 'event', label: 'X days after an event date' },
  { key: 'oneTime', label: 'One specific date' },
];

export const TASK_STATUS = {
  not_started: { label: 'Not started', tone: 'grey' },
  in_progress: { label: 'In progress', tone: 'blue' },
  submitted: { label: 'Submitted for review', tone: 'amber' },
  done: { label: 'Done', tone: 'green' },
  blocked: { label: 'Blocked', tone: 'red' },
  na_pending: { label: 'N/A (awaiting approval)', tone: 'amber' },
  na: { label: 'N/A', tone: 'grey' },
};
export const CLOSED = new Set(['done', 'na']);
export const isClosed = t => CLOSED.has(t.status);

export const DEFAULT_ESCALATIONS = [
  { after: 1, to: ['owner', 'reviewer'] },
  { after: 3, to: ['lead'] },
  { after: 7, to: ['head'] },
];

export const DEFAULT_SETTINGS = {
  id: 'global',
  orgName: 'OneInsure',
  appUrl: 'http://localhost:5000',
  fyStartMonth: 4,
  weekendDays: [0],
  regulators: ['MCA/ROC', 'IRDAI', 'GST', 'Income Tax/TDS', 'RBI', 'SEBI', 'Labour (PF/ESIC/PT)', 'Internal/Board', 'Other'],
  categories: ['Statutory filing', 'Regulatory return', 'Licence renewal', 'Board/Secretarial', 'Internal policy', 'Audit'],
  importance: [
    { key: 'critical', label: 'Critical', color: '#C70900', reminders: [30, 15, 7, 3, 2, 1, 0], escalations: [{ after: 1, to: ['owner', 'reviewer', 'lead'] }, { after: 2, to: ['head'] }], allowSnooze: false },
    { key: 'high', label: 'High', color: '#E15800', reminders: [15, 7, 3, 1, 0], escalations: DEFAULT_ESCALATIONS, allowSnooze: true },
    { key: 'medium', label: 'Medium', color: '#00B0FF', reminders: [7, 3, 1, 0], escalations: DEFAULT_ESCALATIONS, allowSnooze: true },
    { key: 'low', label: 'Low', color: '#9AA3AF', reminders: [7, 1, 0], escalations: [{ after: 3, to: ['owner', 'reviewer'] }, { after: 7, to: ['lead'] }], allowSnooze: true },
  ],
  defaultReminders: [15, 7, 3, 1, 0],
  defaultEscalations: DEFAULT_ESCALATIONS,
  generateAheadDays: 60,
  headUserIds: [],
  // Email domains of OneInsure staff. Anyone else must be added as an external user.
  internalDomains: ['oneinsure.com'],
  externalDefaultDays: 90,
  holidays: [],
  channels: { inapp: true, email: true, push: true, whatsapp: false },
  digest: { enabled: true },
  weekly: { enabled: true, weekday: 1 },
  scoreBasis: 'instances',
  customFields: [
    { key: 'srn', label: 'SRN', type: 'text' },
    { key: 'arn', label: 'ARN', type: 'text' },
    { key: 'ackNo', label: 'Acknowledgement no.', type: 'text' },
    { key: 'filingDate', label: 'Filing date', type: 'date' },
    { key: 'amountPaid', label: 'Fee / amount paid (₹)', type: 'number' },
    { key: 'challanNo', label: 'Challan no.', type: 'text' },
    { key: 'meetingDate', label: 'Meeting date', type: 'date' },
  ],
  emailTemplates: {
    reminder: {
      subject: 'Reminder: {{task}} is due {{due_date}}',
      body: 'Hi {{name}},\n\n"{{task}}" for {{obligation}} ({{period}}) is due on {{due_date}} ({{rel}}).\n\nPenalty if missed: {{penalty}}\n\nOpen the task: {{link}}',
    },
    escalation: {
      subject: 'OVERDUE: {{task}} ({{days_overdue}} days)',
      body: 'Hi {{name}},\n\n"{{task}}" for {{obligation}} ({{period}}) was due on {{due_date}} and is {{days_overdue}} days overdue.\nOwner: {{owner}}\nPenalty exposure: {{penalty}}\n\nOpen the task: {{link}}',
    },
    review: {
      subject: 'Waiting for your review: {{task}}',
      body: 'Hi {{name}},\n\n{{owner}} has submitted "{{task}}" ({{obligation}}, {{period}}) for review. Due {{due_date}}.\n\nReview it here: {{link}}',
    },
    assigned: {
      subject: 'Assigned to you: {{task}}',
      body: 'Hi {{name}},\n\n"{{task}}" for {{obligation}} ({{period}}) has been assigned to you. Due {{due_date}}.\n\nOpen the task: {{link}}',
    },
    completed: {
      subject: 'Completed: {{task}}',
      body: 'Hi {{name}},\n\n"{{task}}" for {{obligation}} ({{period}}) has been completed (owner: {{owner}}).\n\nOpen the task: {{link}}',
    },
    rejected: {
      subject: 'Sent back: {{task}}',
      body: 'Hi {{name}},\n\n{{reviewer}} sent back "{{task}}" with this reason:\n{{reason}}\n\nOpen the task: {{link}}',
    },
    digest: {
      subject: 'Your compliance tasks for {{date}}',
      body: 'Hi {{name}},\n\nOverdue: {{overdue_count}}\nDue today: {{today_count}}\nDue this week: {{week_count}}\n\n{{list}}\n\nOpen ComplianceDesk: {{link}}',
    },
    weekly: {
      subject: 'Weekly compliance summary – {{date}}',
      body: 'Hi {{name}},\n\nOpen obligations: {{open_count}}\nOverdue tasks: {{overdue_count}}\nDue in next 7 days: {{week_count}}\nCompliance score (FY to date): {{score}}\n\n{{list}}\n\nDashboard: {{link}}',
    },
  },
};

/** Fill any keys missing from stored settings with defaults (handles upgrades). */
/** External user helpers (shared by the app, rules mirror these). */
export const EXTERNAL_ROLES = ['member', 'reviewer'];
export const isExternalUser = u => !!u?.external;
export const accessExpired = (u, today) => !!u?.accessUntil && u.accessUntil < today;
/** End of the access day in IST, as epoch ms (what the security rules compare against). */
export const accessUntilMs = ymd => (ymd ? Date.parse(`${ymd}T23:59:59+05:30`) : 0);

export function withDefaults(s) {
  const out = { ...DEFAULT_SETTINGS, ...(s || {}) };
  out.emailTemplates = { ...DEFAULT_SETTINGS.emailTemplates, ...(s?.emailTemplates || {}) };
  out.channels = { ...DEFAULT_SETTINGS.channels, ...(s?.channels || {}) };
  return out;
}
