// Prints a fresh VAPID key pair for the push reminder (TODO 4b), in the base64url format
// the server expects (same as `npx web-push generate-vapid-keys`). No dependencies.
//
//   node scripts/generate-vapid-keys.mjs
//
// Put the two values on the admin page as secrets VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY.
// Never commit them. A new pair invalidates every existing subscription: the app
// resubscribes on its next start (see server/README.md, "Push reminder").
import { generateKeyPairSync } from 'node:crypto';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const priv = privateKey.export({ format: 'jwk' });
const pub = publicKey.export({ format: 'jwk' });
const raw = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, 'base64url'), Buffer.from(pub.y, 'base64url')]);

console.log(`VAPID_PUBLIC_KEY=${raw.toString('base64url')}`);
console.log(`VAPID_PRIVATE_KEY=${priv.d}`);
