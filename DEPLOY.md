# Deploying ComplianceDesk to Firebase

This guide takes ComplianceDesk from the local demo to a live app on Firebase. When you're done, it will:
- run at its own web address with company sign-in
- install on laptops and phones
- send reminder emails and push notifications from the server every morning, even if nobody has the app open

It takes about an hour. Most of that is waiting for DNS changes and the first deploy.

**You will need:**
- A Google account that can create Firebase projects, and a company card for the Blaze plan.
- Someone who can add DNS records for oneinsure.com (IT). You need this for sending email, and for a custom web address if you want one.
- This folder on a Windows PC with Node.js 20 or later. Check with `node -v`.

---

## 1. Create the Firebase project (console, about 10 minutes)

1. Go to https://console.firebase.google.com → **Add project**. Use a name such as `oneinsure-compliancedesk`. Google Analytics is not needed.
2. **Switch to the Blaze plan** (bottom-left → Upgrade). Cloud Functions, the daily scheduler, secrets and file storage all require it.
   - Usage at this team's size should stay at or near the free allowance: a few rupees to a few hundred a month.
   - Under **Usage and billing → Details & settings**, set a **budget alert** (for example ₹1,000/month) so nothing surprises you.
3. **Firestore Database** → Create database:
   - Mode: **Production**.
   - Location: **asia-south1 (Mumbai)**.
   - ⚠️ The location cannot be changed later. It must be Mumbai, because the Cloud Functions are deployed to Mumbai and their Firestore triggers only work in the database's own region.
4. **Storage** → Get started. Choose Production mode and the same location (asia-south1).
5. **Authentication** → Get started → **Sign-in method**:
   - Enable **Google**.
   - Enable **Email/Password**, then turn on **Email link (passwordless sign-in)**. You can leave plain password sign-in off.
6. **Register the web app.** Go to Project settings (⚙) → General → Your apps → **Web (</>)**:
   - Nickname: `ComplianceDesk`. Do not tick "Also set up Hosting"; you'll deploy from the command line.
   - Copy the `firebaseConfig` values it shows.
7. **Get the push key.** Go to Project settings → **Cloud Messaging** → Web configuration → Web Push certificates → **Generate key pair**, and copy the key.

## 2. Configure the app (VS Code, 2 minutes)

Open [public/js/config.js](public/js/config.js):

```js
export const CONFIG = {
  mode: 'firebase',                  // was 'demo'
  ...
  firebase: {
    apiKey: '…', authDomain: '…', projectId: '…',
    storageBucket: '…', messagingSenderId: '…', appId: '…',   // from step 1.6
    vapidKey: '…',                                             // from step 1.7
  },
```

None of these values is a secret. Access is controlled by the security rules in [firestore.rules](firestore.rules) and [storage.rules](storage.rules). Never put the Resend key in this file.

## 3. Set up email sending with Resend (about 15 minutes, plus DNS wait)

The server sends email through Resend (https://resend.com).

1. Create a Resend account, preferably with a shared team mailbox rather than a personal one.
2. **Domains → Add domain.** Use a sending subdomain such as `mail.oneinsure.com`, so your main domain's email reputation isn't affected.
3. Resend shows a few DNS records (an MX and TXT for SPF, and a TXT for DKIM). Ask IT to add them exactly as shown, then click **Verify**. It usually completes within an hour.
4. **API Keys → Create API key**, with *Sending access* only. Copy the key; you'll paste it in step 4.

Until the domain is verified, Resend only delivers to your own Resend login address.

## 4. Install the tools and deploy (PowerShell in VS Code, about 20 minutes)

Run these from the `Compliance Desk` folder.

```powershell
npm install -g firebase-tools
firebase login                 # opens the browser; sign in with the Google account that owns the project
firebase use --add             # pick the project, alias: prod (creates .firebaserc)

cd functions; npm install; cd ..

firebase functions:secrets:set RESEND_API_KEY     # paste the Resend key when asked (input is hidden)
```

If PowerShell says *"running scripts is disabled on this system"*, either:
- run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once, or
- type `firebase.cmd` instead of `firebase`.

**Create `functions/.env`.** Create it in VS Code, not with `echo`, because PowerShell's `echo` saves the file in an encoding Firebase can't read. It has one line:

```
MAIL_FROM=ComplianceDesk <compliance@mail.oneinsure.com>
```

The address must be on the domain you verified in Resend. This file is listed in `.gitignore`.

**Deploy everything:** hosting, security rules, indexes, storage rules and functions.

```powershell
firebase deploy
```

- The first deploy takes 5–10 minutes because Google switches on the APIs the functions need.
- If it fails with an Eventarc or "permission denied … service agent" error, wait 3–5 minutes and run `firebase deploy` again. This is a known first-time hiccup.

When it finishes it prints the address, for example `https://oneinsure-compliancedesk.web.app`.

**Check:** the Firebase console → **Functions** should list four functions:

| Function | Trigger |
|---|---|
| `dailyRun` | Schedule, 08:00 Asia/Kolkata |
| `sendOutboxEmail` | Firestore `outbox` |
| `reconcileTask` | Firestore `tasks` |
| `sendPush` | Firestore `notifications` |

## 5. Create the first Admin (console, 2 minutes)

Nobody can sign in until they have a user record. Create Mukta's by hand; she adds everyone else from the app.

1. Go to Firestore → **Start collection** and name it `users`.
2. Set **Document ID** to `mukta.bansal@oneinsure.com`, in lower case.
3. Add these fields:

   | Field | Type | Value |
   |---|---|---|
   | `name` | string | Mukta Bansal |
   | `email` | string | mukta.bansal@oneinsure.com |
   | `roles` | array | three string items: `admin`, `lead`, `reviewer` |
   | `active` | boolean | true |

4. Mukta opens the app URL and signs in with Google (or the email link) using that address.
5. She goes to **Admin → Users → Add OneInsure team**. This adds the other six people with their roles and makes the COO the escalation head:
   - Rochelle Mascarenhas
   - Anirudh Baradwaj
   - Seema Pipraiya
   - Divyesh Patel
   - Deepin Agrawal
   - Divesh Jain

If you will also be using the app yourself, add yourself from Admin → Users.

## 6. Set up the master data (in the app, about 30 minutes)

The live app starts empty. The demo's sample data stays in the demo.

1. **Admin → Reminders:** set **App URL** to the hosting address, which email links will use, and check that the Email and Push channels are ticked.
2. **Admin → Users:**
   - Check each person's roles and set a backup person for out-of-office.
   - Adjust the **escalation heads** if needed. The COO is set by default.
   - Add auditors, consultants or CA firms with **Add external user**. They only ever see the tasks assigned to them, until their access end date.
3. **Admin → Holiday calendar:** load this year's national and Maharashtra holidays.
4. **Process Templates:** build or adjust the step-by-step processes, including each step's owner and notifications.
5. **Obligations:** use **Import** with the Excel template, or add them one by one. Link each obligation to a template, then tick **Verified** once the due date rule has been checked.

## 7. Turn it into an app on each device

ComplianceDesk is an installable web app (PWA). It gets its own icon, opens in its own window, works from the taskbar, home screen and phone notifications, and has no browser address bar. No app store is needed.

| Device | How to install | Push notifications |
|---|---|---|
| Windows / Mac: Chrome or Edge | Click the **install icon** at the right end of the address bar, or ⋮ → *Install ComplianceDesk* | Sidebar → **My notifications** → *Turn on for this device* |
| Android: Chrome | ⋮ → **Install app** / *Add to Home screen* | Same as above, inside the installed app |
| iPhone / iPad: Safari, iOS 16.4+ | Share → **Add to Home Screen**, then open it from the home-screen icon | Same as above. Push only works after the app is installed, never in a Safari tab |

Each person sends themselves a **Send test** from *My notifications* to confirm push works on their device.

## 8. Optional: your own web address, e.g. compliance.oneinsure.com

1. In the Firebase console → **Hosting → Add custom domain**, enter `compliance.oneinsure.com`.
2. IT adds the TXT and A records it shows. The SSL certificate is issued automatically, usually within a few hours.
3. In **Authentication → Settings → Authorized domains**, add `compliance.oneinsure.com`.
4. Update **Admin → Reminders → App URL** to the new address.
5. Users who installed the app from the old address should install it again from the new one, because each address counts as a separate app.

## 9. Check that everything works end to end

- [ ] A second user can sign in. Someone who is not in Admin → Users is refused.
- [ ] An external user, signed in with the email link, sees only My Tasks and their own task. Typing `#/dashboard` in the address bar sends them back to My Tasks.
- [ ] Assign yourself a task, ask a colleague to submit one for your review, and confirm the email arrives. Check Resend → **Logs** if it doesn't.
- [ ] **Push:** put the installed app in the background and have a colleague send something to you, for example a task for review.
- [ ] **Scheduler:** don't wait until 08:00. Open Google Cloud console → **Cloud Scheduler** (same project), find `firebase-schedule-dailyRun-asia-south1` and click **Force run**. Then check:
  - Firebase → Functions → `dailyRun` → **Logs**, which should show a line like `dailyRun 2026-…: N cycles, … emails`
  - the bell, and your inbox
- [ ] Upload a document to a task, reload, and open it.

## Day-to-day

- **Releasing changes:** edit the files, then run `firebase deploy`. Use `firebase deploy --only hosting` if only the screens changed. The shared rules engine is copied into `functions/` automatically on each deploy.
- **Rolling back the website:** Hosting → Release history → *Rollback*.
- **Backups:** turn on Firestore **scheduled backups** (Firestore → Disaster recovery), at least daily with 7-day retention. This matters for an audit trail.
- **Logs:** use Firebase → Functions → Logs, Resend → Logs for email, and the app's own **Audit Trail**.
- **Costs:** watch Usage and billing. The budget alert from step 1 emails you if spending approaches it.
- **Changing the Resend key:** run `firebase functions:secrets:set RESEND_API_KEY`, then `firebase deploy --only functions`.

## Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| "… does not have access to ComplianceDesk yet" after sign-in | The `users/<email>` document is missing, the ID isn't lower case, or `active` is false. |
| Sign-in popup closes with *unauthorized-domain* | Add the domain under Authentication → Settings → Authorized domains. |
| Emails stuck as `queued` in Admin → Scheduler → Email outbox | The functions aren't deployed, or the secret is missing. Check the `sendOutboxEmail` logs. |
| Emails `failed` with Resend 403 | The domain isn't verified yet, or `MAIL_FROM` isn't on the verified domain. |
| *Push is not configured yet* | `vapidKey` is empty in config.js. Redeploy hosting after adding it. |
| Push works on desktop but not iPhone | The user opened it in Safari instead of from the Home Screen icon, or is on iOS older than 16.4. |
| Functions deploy error mentioning region or location | Firestore was created outside asia-south1. Either recreate the project with Mumbai, or change `REGION` in `functions/index.js` to match the database. |
