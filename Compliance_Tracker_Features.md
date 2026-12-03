# Compliance Tracker — Features List (v1)

*Working name: "ComplianceDesk" (placeholder, change as needed). Sister tool to SociaDesk, built for the OneInsure compliance team.*

---

## 0. What this tool does, in one line

Every compliance obligation (annual, half-yearly, quarterly, monthly, one-off or event-based) gets set up once as a configurable **process template**. The system then creates the instance for each cycle, breaks it into tasks with deadlines counted back from the statutory due date, assigns owners, and keeps sending reminders and escalations until the filing is done and the proof is uploaded.

**Example: ROC annual filing.** The filing date is fixed, but the work starts weeks earlier: trial balance, audit, board meeting, AGM notice, AGM, then AOC-4 and MGT-7. Each step has its own owner and its own deadline, worked out as "X days before/after" an anchor date.

---

## 1. Users & roles

| Role | Can do |
|---|---|
| **Admin** | Everything, plus user management, master settings, holiday calendar, notification settings |
| **Team Lead** | Create/edit process templates, assign tasks, change deadlines, approve completions, see all dashboards |
| **Member (Maker)** | See and work on assigned tasks, upload documents, comment, mark tasks done (sent for review) |
| **Reviewer (Checker)** | Approve or reject a completed task (rejection needs a reason) |
| **Viewer / Management** | Read-only dashboards and reports (CEO, CFO, Board, auditors) |

- One person can hold more than one role (e.g. Team Lead and Reviewer)
- Login via Google/Email (same pattern as SociaDesk)
- Deep-link login from email reminders, straight into the task (reuse the SociaDesk approver deep-link pattern)

---

## 2. Obligation Master (what has to be complied with)

One record per compliance obligation:

- Name (e.g. "ROC Annual Filing – AOC-4")
- Regulator / authority: MCA/ROC, IRDAI, GST, Income Tax/TDS, RBI, SEBI, Labour (PF/ESIC/PT), Internal/Board, Other. **The list itself is configurable.**
- Law / section / circular reference (free text and a link)
- Category: Statutory filing, Regulatory return, Licence renewal, Board/Secretarial, Internal policy, Audit
- **Frequency:** Annual / Half-yearly / Quarterly / Monthly / One-time / Event-based (triggered manually, e.g. "Change in director → DIR-12 within 30 days")
- **Due date rule** (see Section 4)
- Importance: Critical / High / Medium / Low (**levels and colours configurable**)
- Penalty for non-compliance (free text, e.g. "₹100/day late fee"), shown on the task so people know what is at stake
- Default owner and default reviewer
- Linked process template (Section 3)
- Active/inactive toggle
- Bulk import of obligations from Excel

---

## 3. Process Flow Builder (the core configurable part)

The Team Lead builds a reusable template for each obligation, without code.

**Template structure:** Process → Stages → Tasks → Checklist items

For each **stage/task**:
- Name and description / instructions (rich text, so SOP notes go here)
- Owner (person or role) and Reviewer (optional; if set, maker-checker applies)
- **Relative deadline**: "T – 30 days" (before the anchor) or "T + 5 days" (after), where T is the statutory due date *or* the completion date of another task
- **Dependencies**: Task B cannot start until Task A is done (finish-to-start). Optional parallel tasks
- Importance (can override the obligation's level)
- Checklist (sub-items to tick off)
- Required documents: list of files that must be uploaded before the task can be closed (e.g. "Signed AOC-4 PDF", "SRN challan")
- Required fields: custom fields to capture (e.g. SRN number, ARN, filing date, amount paid)
- Reminder rule (can override the default, see Section 6)
- Estimated effort (hours), optional, for workload view

**Builder features:**
- Drag-and-drop to reorder stages and tasks
- Visual flow / timeline preview: "If due date is 30 Oct, this is when each task falls"
- Duplicate a template (e.g. copy the quarterly TDS template to make the quarterly GST one)
- Template versioning: edits apply to future cycles only; running cycles stay unchanged unless the lead chooses "apply to current cycle"
- Template library: seed templates the team can edit (see Annexure A)

---

## 4. Recurrence & Due Date Engine

- **Financial-year aware** (April–March), plus calendar year where needed
- Due date rule types:
  - Fixed date every year (e.g. "30 September")
  - X days after period end (e.g. "monthly: 11th of next month", "quarterly: 31 days after quarter end")
  - X days after an event date (e.g. "AOC-4: 30 days after AGM date"). The event date is entered when known, and all dependent tasks recalculate automatically
  - Nth working day of month
- **Holiday calendar** (configurable, national and Maharashtra): if a due date falls on a holiday/weekend, choose "move earlier" or "move later" per obligation
- **Regulator extensions**: the lead can extend a due date for a cycle with a reason and a circular reference; all linked task dates shift
- **Auto-generation**: instances are created X days ahead (configurable, e.g. 60 days before the first task starts)
- Manual trigger for event-based obligations

---

## 5. Task Execution

- **My Tasks** view: Overdue / Due today / This week / Upcoming / Waiting for review
- Task statuses: Not started → In progress → Submitted for review → Approved/Done (or Rejected → back to In progress). Also Blocked (with reason) and N/A (with reason, needs lead approval)
- Comments thread on each task, with @mentions
- File uploads (Firebase Storage / Google Drive link, same as SociaDesk)
- Capture filing proof: acknowledgement number (SRN/ARN), filing date, challan/fee paid
- Reassign a task (lead only, or member with lead approval), with history kept
- Delegation / out-of-office: a member marks leave dates and their tasks auto-route to a backup
- Task cannot be closed until mandatory checklist items, documents and fields are complete

---

## 6. Reminders, Alerts & Escalations

Fully configurable at three levels: **global default → obligation → individual task**.

- **Reminder ladder** (example, configurable): T–15, T–7, T–3, T–1, due day
- **Overdue escalation ladder** (example): +1 day to owner and reviewer, +3 days to team lead, +7 days to Head/CFO
- Importance-based rules: Critical items can have more frequent reminders and faster escalation
- **Channels:**
  - In-app notifications (bell icon)
  - Email (Resend, the provider already chosen for SociaDesk)
  - WhatsApp (Phase 2, via n8n + WhatsApp Business API, same plan as SociaDesk)
- **Daily digest email** for each user: what's overdue, due today, due this week
- **Weekly summary** to the Team Lead and Management: status of all open obligations
- Editable notification templates (subject, body, variables like {{task}}, {{due_date}}, {{penalty}})
- Snooze is **not** allowed on Critical items
- Every reminder sent is logged (who, when, which channel), which helps in audits

---

## 7. Dashboards & Views

- **Compliance Calendar**: month/quarter/year views of all due dates, colour-coded by status and importance
- **Home Dashboard (Lead/Management):**
  - Due in next 7 / 30 / 90 days
  - Overdue items (with days overdue and penalty exposure)
  - Completed on time vs late, by month
  - Compliance score % (on-time filings / total due in period). **Formula to be agreed with the team.**
  - Status by regulator (MCA, IRDAI, GST, TDS…)
- **Process view** for each running instance: Gantt/timeline showing which stage is done, current and pending, e.g. "ROC FY25-26: 6 of 11 tasks done, AGM scheduled, AOC-4 due in 18 days"
- **Team workload**: open tasks per person, overdue per person
- **Heatmap**: months where many filings cluster (helps plan leave and resourcing)
- Filters: regulator, importance, owner, status, FY, frequency

---

## 8. Audit Trail & Records

- Immutable log of every action: created, edited, assigned, status changed, deadline changed (old → new value and reason), file uploaded, approved/rejected
- **Compliance Register**: a searchable archive of every filing done, with date, acknowledgement number and proof documents, by FY. This is what gets shown to auditors and IRDAI inspectors
- Documents are never hard-deleted (soft delete, visible to Admin only)

---

## 9. Reports & Exports

- Excel export of any list view (same as SociaDesk's Excel report, including file links)
- Monthly / quarterly **Compliance Status Report** (PDF/Excel) for the CEO/Board
- **Compliance Certificate draft**: a list of all obligations for the quarter with status, ready for the Board compliance certificate
- Overdue & penalty exposure report
- Person-wise performance (on-time %)

---

## 10. Admin & Configuration Settings

All configurable from UI, no code changes:
- Users, roles, teams
- Regulators / authorities list
- Categories
- Importance levels (names, colours, reminder intensity)
- Holiday calendar (yearly upload)
- Financial year settings
- Default reminder and escalation ladders
- Notification templates and channels on/off
- Custom fields library (SRN, ARN, Amount, etc.)

---

## 11. Technical Notes for Claude Code

- **Stack decision needed** (see open questions). Two options:
  - **A. Same as SociaDesk now**: vanilla JS + Firebase (Firestore, Auth, Storage), hosted on Firebase. Fastest to build and the team already knows it
  - **B. Planned SociaDesk future stack**: Node.js + PostgreSQL. Better for scheduled jobs and reporting
- **Recommendation:** start on Firebase, but put **Cloud Functions + Cloud Scheduler** in from day one. Reminders must run on a server schedule, **not** in the browser (a browser-only app can't send a reminder if nobody has it open)
- **Do not** store email/API config in localStorage (lesson from SociaDesk's EmailJS setup). Keep secrets in server-side environment config
- Split the code into modules/files rather than one 9,000-line index.html, so it is easier to maintain after handover
- Timezone: IST (Asia/Kolkata) for all dates and reminder times
- Mobile-responsive (members will open reminder links on phone)
- Firestore security rules by role

---

## 12. Phasing

**Phase 1 – MVP**
- Roles & login
- Obligation master + bulk Excel import
- Process flow builder (stages, tasks, relative deadlines, dependencies, checklist, required docs)
- Recurrence engine + holiday calendar
- My Tasks, task execution, maker-checker
- Email reminders + escalations + daily digest (server-scheduled)
- Compliance calendar + basic dashboard
- Audit trail
- Excel export

**Phase 2**
- WhatsApp alerts
- Gantt/timeline process view, workload and heatmap
- Compliance Register + Board report/certificate generator
- Template versioning, delegation/out-of-office
- Regulator extension workflow

**Phase 3 (nice to have)**
- AI assistant: "What's due for IRDAI this quarter?" or summarise a new circular into a draft obligation
- Google Calendar sync for due dates
- Pull in regulator circulars/notifications automatically

---

## 13. Open Questions (to confirm with the Compliance Team Lead)

1. Who is the Team Lead, and how many people are in the compliance team?
2. Stack: Firebase (same as SociaDesk) or Node/Postgres? (Recommendation in Section 11)
3. Which channels are needed in MVP: email only, or WhatsApp too?
4. Who should escalations finally reach: CFO, CEO, Principal Officer?
5. Is there an existing Excel compliance tracker we can bulk-import from?
6. Is a separate Firebase project needed, or should this sit inside the existing one?
7. Should the Board/auditors get a login (Viewer), or only receive reports?
8. Formula for compliance score

---

## Annexure A — Seed Templates (examples only)

> ⚠️ **All forms, due dates and rules below are from general knowledge, not verified. The compliance team must check each one against current MCA/IRDAI/GST/IT rules before loading.** They're only included so the builder ships with realistic sample data.

| Obligation | Regulator | Frequency | Due date rule (verify) |
|---|---|---|---|
| ROC – AOC-4 (financial statements) | MCA | Annual | 30 days from AGM |
| ROC – MGT-7 (annual return) | MCA | Annual | 60 days from AGM |
| AGM | MCA / Board | Annual | Within 6 months of FY end (30 Sep) |
| DIR-3 KYC | MCA | Annual | 30 Sep |
| DPT-3 | MCA | Annual | 30 Jun |
| MSME-1 | MCA | Half-yearly | 30 Apr / 31 Oct |
| Board meetings | MCA | Quarterly (min. 4/yr) | Gap ≤ 120 days |
| IRDAI broker returns / audited accounts / net worth certificate | IRDAI | Annual / periodic | As per current broker regulations |
| IRDAI broker licence renewal | IRDAI | Every 3 years | As per regulations |
| GSTR-1 / GSTR-3B | GST | Monthly | 11th / 20th of next month |
| TDS return (24Q/26Q) | Income Tax | Quarterly | 31 Jul / 31 Oct / 31 Jan / 31 May |
| Income Tax return (company) | Income Tax | Annual | 31 Oct (if audited) |
| PF / ESIC | Labour | Monthly | 15th of next month |

### Sample flow: ROC Annual Filing (T = AGM date)

| # | Task | Owner (example) | Deadline | Depends on |
|---|---|---|---|---|
| 1 | Finalise books / trial balance | Accounts | T – 75 days | — |
| 2 | Statutory audit completion | Auditor + Accounts | T – 45 days | 1 |
| 3 | Board meeting to approve accounts & Directors' Report | CS | T – 30 days | 2 |
| 4 | Issue AGM notice (21 clear days) | CS | T – 22 days | 3 |
| 5 | Conduct AGM, record minutes | CS | T | 4 |
| 6 | File AOC-4, capture SRN | CS | T + 30 days | 5 |
| 7 | File MGT-7, capture SRN | CS | T + 60 days | 5 |
| 8 | Upload all acknowledgements to Compliance Register | CS | T + 62 days | 6, 7 |

*Offsets above are illustrative. The Team Lead sets the real ones in the builder.*
