# ComplianceDesk

ComplianceDesk is the compliance obligation tracker for the OneInsure compliance team and a sister tool to SociaDesk. You set up each obligation once as a **process template**. The system then:

- creates each cycle
- splits it into tasks with deadlines counted back from the statutory due date
- assigns owners and reviewers
- sends reminders and escalations until the filing is done and the proof is uploaded

The full scope is in [Compliance_Tracker_Features.md](Compliance_Tracker_Features.md).

## Run it locally (demo mode)

You need Node.js 18 or later. There is nothing to install.

```bash
npm run dev          # http://localhost:5000
npm test             # recurrence-engine sanity checks
```

Demo mode runs entirely in the browser. It loads the OneInsure compliance team (below), sample obligations and templates, with cycles since the start of this FY and simulated progress. Sign in as anyone to see their view.

| Person | Email | Roles |
|---|---|---|
| Mukta Bansal | mukta.bansal@oneinsure.com | Admin, Team Lead, Reviewer (super user) |
| Anirudh Baradwaj | anirudh.baradwaj@oneinsure.com | Compliance Lead: Team Lead, Reviewer (checks the filings) |
| Rochelle Mascarenhas | rochelle.mascarenhas@oneinsure.com | Compliance Officer: Member (maker for ROC, Board, IRDAI filings) |
| Deepin Agrawal | deepin.agrawal@oneinsure.com | Finance & Accounts Head: Member, Reviewer (GST, TDS, accounts) |
| Divyesh Patel | divyesh.patel@oneinsure.com | HR Lead: Member (PF, ESIC, payroll) |
| Seema Pipraiya | seema.pipraiya@oneinsure.com | ED's Office: Member, Team Lead (also gets the weekly summary) |
| Divesh Jain | divesh.jain@oneinsure.com | Chief Operating Officer: Viewer, escalation head |

The roles and who owns which sample obligation are a starting point. Change them in Admin → Users and on each obligation.

- **Simulate the scheduler:** go to Admin → Scheduler and pick a date to see which reminders and escalations would go out.
- **Start over:** Admin → Data → Reset demo data.
- **Open the app as a specific user:** add `?as=<email>` to the URL, e.g. `?as=deepin.agrawal@oneinsure.com`. This works in demo mode only.
- **External users** (auditors, consultants, CA firms): add one under Admin → Users → **Add external user**, assign them a task, then sign in as them. They see only My Tasks and the tasks assigned to them.

> ⚠️ **Sample data is unverified.** The seeded obligations, due dates and penalties come from Annexure A and are general-knowledge examples, not checked against current rules. Each is flagged *Unverified* until someone checks it against current MCA/IRDAI/GST/IT rules and ticks **Verified**. The holiday calendar only has fixed-date national holidays, so upload the full national + Maharashtra list each year (Admin → Holiday calendar).

## Production (Firebase)

> **Step-by-step instructions, including Resend, installing on phones and troubleshooting, are in [DEPLOY.md](DEPLOY.md).** Below is the short version.

The stack is Firebase Hosting, Firestore, Auth (Google and email link), Storage and Cloud Functions with Cloud Scheduler.

1. Create a Firebase project, or reuse the SociaDesk one (see open question 6). Then:
   - enable Firestore, Storage, and Auth with the Google and Email link providers
   - add your hosting domain to Auth → Authorized domains.
2. Paste the web app config into `public/js/config.js` and set `mode: 'firebase'`.
   For push notifications, also go to Project settings → Cloud Messaging → Web configuration → **Generate key pair**, and paste the public key into `vapidKey` in the same file. This key is public, not a secret.
3. Install the Firebase CLI with `npm i -g firebase-tools`, then:
   ```bash
   firebase login
   firebase use --add                       # pick the project
   cd functions && npm install && cd ..
   firebase functions:secrets:set RESEND_API_KEY
   # create functions/.env (in an editor, UTF-8) containing:
   #   MAIL_FROM=ComplianceDesk <compliance@mail.oneinsure.com>   (domain must be verified in Resend)
   firebase deploy                          # hosting, rules, indexes, functions
   ```
4. **Create the first Admin by hand.** In the Firestore console, add the document `users/mukta.bansal@oneinsure.com` with these fields:
   ```json
   { "name": "Mukta Bansal", "email": "mukta.bansal@oneinsure.com", "roles": ["admin", "lead", "reviewer"], "active": true }
   ```
   After that, Mukta signs in and clicks **Admin → Users → Add OneInsure team**, which adds the other six people with their roles and sets the COO as escalation head. A user's document ID is always their lower-case email.
5. **Set up master data.** Under Admin → Reminders, set **App URL** to the hosting URL; email links use it. Then add the holidays, regulators, users and obligations. You can import obligations in bulk from Excel: Obligations → Import has a downloadable template.

### What runs on the server

| Function | When | What it does |
|---|---|---|
| `dailyRun` | 08:00 IST every day | Creates cycles that are due (default: 60 days before the first task). Sends reminder ladders (T–15/7/3/1/0 by default), overdue escalations (+1 owner and reviewer, +3 lead, +7 head), the daily digest, and the weekly summary on the configured weekday. Every message is logged in `reminderLog`. |
| `sendOutboxEmail` | On create of `outbox/{id}` | Sends emails queued by the app (review requests, send-backs, completions, reassignments) through Resend. |
| `reconcileTask` | On update of `tasks/{id}` when an external user closes a task | Does what an external user's browser can't, because it only sees their own tasks: recalculates dependent deadlines, notifies the next steps' owners, and marks the cycle complete. |
| `sendPush` | On create of `notifications/{id}` with `push: true` | Sends a web push (Firebase Cloud Messaging) to every device the recipient turned push on for. Removes tokens of uninstalled devices and logs each send in `reminderLog`. |

Reminders run on the server, so they go out even if nobody has the app open. Email and WhatsApp keys exist only as Cloud Functions secrets and never in the browser or in localStorage.

### Security

- **Firestore rules** ([firestore.rules](firestore.rules)) enforce roles on the server:
  - Only Leads and Admins can change obligations, templates, deadlines and assignments.
  - Owners cannot approve their own task when a reviewer is set (maker-checker).
  - The audit trail is append-only.
  - Files are soft-deleted only.
  - Queued emails can only go to registered users.
- **Storage rules** ([storage.rules](storage.rules)): files are write-once and readable only by active users.

## Code map

```
public/
  index.html, css/app.css         Brand styling (OneInsure Brand Guidelines 2026)
  js/config.js                    demo | firebase mode, Firebase web config
  js/app.js                       Shell, navigation, router, notification bell
  js/auth.js                      Demo user picker / Firebase Google + email-link sign-in
  js/data.js                      In-memory cache + adapters (localStorage | Firestore)
  js/firebase.js                  Firebase SDK wiring
  js/services.js                  All state changes: validation, audit, notifications, email outbox
  js/files.js, js/excel.js        Uploads (IndexedDB | Firebase Storage), Excel import/export
  js/ui.js                        Safe HTML templating, modals, badges, permissions
  js/shared/                      Pure logic, shared with Cloud Functions:
    dates.js                        IST dates, FY, holidays, working days
    engine.js                       Periods, due date rules, cycle generation, task date recalculation
    automation.js                   Daily job: reminders, escalations, digest, weekly summary
    defaults.js, seed.js            Default settings, sample templates and obligations
  js/views/                       One file per screen
functions/index.js                Scheduled job + outbox mailer (uses a copy of js/shared)
scripts/                          dev server, engine tests, copy-shared (runs on deploy)
```

### Notifications

Every step in a process template has its own **Notifications** section in the builder (click the step):

| Event | Default recipients |
|---|---|
| Step is ready to start (the step before it is done) | Step owner |
| Submitted for review | Reviewer |
| Sent back by reviewer | Step owner |
| Step completed | Step owner |
| Reminders before due | Step owner |
| Overdue | The escalation ladder only; anyone ticked here is added to every escalation |

For each event you can tick any of: **Step owner**, **Reviewer**, **Obligation owner**, **Next step owner(s)**, **Team Leads** and **Watchers** (named people outside the step, such as the CFO). Each step can also switch **email** and **push** off. The in-app bell always records every notification.

A step's settings are copied into each new cycle, so template edits apply to future cycles only, like every other template change.

**Step-by-step mode** (a toggle at the top of the builder) makes each step wait for the one before it, in the order shown. Steps are numbered and their dependencies are set automatically, including after you drag steps into a new order.

**Channels.** Delivery is decided at three levels:

| Who sets it | Where | What it controls |
|---|---|---|
| Admin | Admin → Reminders → Channels | Turns in-app, email or push on or off for everyone |
| The step | Its Notifications section in the builder | Email and push for that step |
| Each user | **My notifications**, in the sidebar | Their own email and push preferences, and whether push is on for the device they are using |

**Push notifications** work in Chrome, Edge and Firefox on desktop and Android. On iPhone, the user must first add ComplianceDesk to the Home Screen (iOS 16.4 or later).

While the app is visible, a new notification shows as a toast in the app. Otherwise it arrives as a system notification, and clicking it opens the task.

In demo mode, push works only between tabs. Keep one tab in the background, and use another tab, signed in as a different user, to send that user something (for example, submit a task for their review).

### External users

Auditors, consultants and CA firms can be given access to specific tasks without seeing anything else.

- **Adding one:** Admin → Users → **Add external user**. Enter their name, email, organisation and an **access until** date (default 90 days). They can be a maker (Member) or a checker (Reviewer) only.
- **Email domains:** only @oneinsure.com addresses can be added as staff, and those addresses can't be added as external. The domain list is `internalDomains` in the settings.
- **What they see:** only **My Tasks** and the tasks where they are the owner or the reviewer, including those tasks' checklists, documents and comments. They cannot open the dashboard, tracker, calendar, obligations, register, reports, audit trail or admin.
- **Enforced on the server:** the Firestore and Storage rules apply the same limits. External users cannot list other tasks, obligations or cycles, and cannot read other tasks' files or comments. Their sign-in stops after the access date.
- **Signing in:** usually with the email link, since they won't have a OneInsure Google account.
- **Known limits:**
  - An external user can fetch a single cycle, obligation or task record if they know its exact ID. The app uses this to show a task's due date and the steps it waits for, but they cannot browse or list those records.
  - Comments and files added before a task was reassigned to an external user stay staff-only.

### Key rules worth knowing

- **Due date rule types**:
  - fixed date(s) after period end (also covers quarterly TDS and half-yearly MSME-1)
  - day N of the next month
  - X days after period end
  - Nth working day
  - X days after an event (e.g. the AGM; entered or confirmed per cycle, and dependent dates recalculate)
  - a one-off date

  Holiday and weekend shifting is set per obligation.
- **Task deadlines** are `T ± days`. T is the statutory due date, or the event date for event-based rules. A deadline can also be pinned to another task's completion. Dates before T move earlier off weekends and holidays.
- **Template edits** apply to future cycles only. Running cycles keep the tasks they already have.
- **Compliance score** = cycles completed on time ÷ cycles due so far. This formula still needs to be agreed with the team (open question 8).

## Built so far

**Phase 1 (MVP), all built:**
- roles and login
- obligation master with Excel import
- process flow builder
- recurrence engine and holiday calendar
- My Tasks and task execution with maker-checker
- server-scheduled email reminders, escalations and digest
- compliance calendar and dashboard
- audit trail
- Excel export

**Phase 2 items already included:**
- Gantt-style process view
- Compliance Register
- Board report and certificate draft
- regulator extension workflow
- delegation / out-of-office
- per-step notification rules, step-by-step mode, and web push notifications
- template versioning (version number and future-cycles-only edits; "apply to the current cycle" is not built yet)

**Not built yet:**
- WhatsApp alerts (the channel toggle is a placeholder)
- workload / heatmap beyond the calendar's year view
- Phase 3 (AI assistant, Google Calendar sync, circular feeds)
