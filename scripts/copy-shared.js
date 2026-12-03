// Copies public/js/shared → functions/shared so Cloud Functions run the same engine as the app.
// Runs automatically before `firebase deploy --only functions` (see firebase.json predeploy).
import { cpSync, rmSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'public', 'js', 'shared');
const dst = join(root, 'functions', 'shared');
rmSync(dst, { recursive: true, force: true });
mkdirSync(dst, { recursive: true });
cpSync(src, dst, { recursive: true });
console.log('Copied shared engine to functions/shared');
