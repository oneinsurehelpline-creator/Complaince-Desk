// ComplianceDesk runtime configuration.
//
// mode: 'demo'     – runs fully in the browser with sample data (localStorage + IndexedDB).
//                    Good for trying the tool and for training. Reminders are simulated
//                    from Admin → Scheduler; no real emails are sent.
//       'firebase' – production. Firestore + Firebase Auth + Storage; reminders, escalations
//                    and digests are sent by Cloud Functions on a server schedule.
//
// The Firebase web config below is NOT a secret (it identifies the project; access is enforced
// by Firestore/Storage security rules). Never put API keys for email/WhatsApp here – those live
// in Cloud Functions secrets (see README).

export const CONFIG = {
  mode: 'demo',
  appName: 'ComplianceDesk',
  firebase: {
    apiKey: '',
    authDomain: '',
    projectId: '',
    storageBucket: '',
    messagingSenderId: '',
    appId: '',
    // Web Push certificate public key (Firebase console → Project settings → Cloud Messaging →
    // Web configuration → Generate key pair). Public, not a secret. Needed for push notifications.
    vapidKey: '',
  },
  // Max upload size (MB)
  maxUploadMB: 20,
};

// Allow ?mode=firebase / ?mode=demo override for testing
try {
  const m = new URLSearchParams(location.search).get('mode');
  if (m === 'demo' || m === 'firebase') CONFIG.mode = m;
} catch { /* not in a browser */ }
