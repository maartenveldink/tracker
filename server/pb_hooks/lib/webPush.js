// Web Push without payload (a "tickle") for the PocketBase JSVM (goja), in plain JS.
//
// The JSVM has no WebCrypto and `$security` only offers HMAC JWTs, but goja has BigInt,
// which is enough for the one asymmetric step a payload-less push needs: the VAPID JWT
// (RFC 8292), an ES256 signature (ECDSA P-256 + SHA-256). Deterministic nonces (RFC 6979)
// so no secure random source is needed. There is no payload, so no RFC 8291 encryption:
// the service worker shows a fixed generic text (privacy: nothing about the user travels).
// See docs/plan.web-push.md. Tested in server/test/webPush.test.js against node:crypto
// and the RFC 6979 test vector.
//
// Pure: no PocketBase globals, no Node modules; CommonJS like the other hook libs.

// --- bytes / base64url -------------------------------------------------------------------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function base64UrlEncode(bytes) {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
  }
  if (i < bytes.length) {
    const rest = bytes.length - i;
    const n = (bytes[i] << 16) | (rest === 2 ? bytes[i + 1] << 8 : 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    if (rest === 2) out += B64[(n >> 6) & 63];
  }
  return out;
}

/** base64url (or standard base64, padding optional) -> byte array; null when invalid. */
function base64UrlDecode(text) {
  if (typeof text !== 'string') return null;
  const s = text.trim().replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) return null;
  const out = [];
  let buf = 0;
  let bits = 0;
  for (let i = 0; i < s.length; i++) {
    buf = (buf << 6) | B64.indexOf(s[i]);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buf >> bits) & 255);
      buf &= (1 << bits) - 1;
    }
  }
  return out;
}

function utf8Bytes(text) {
  const out = [];
  for (const ch of String(text)) {
    const c = ch.codePointAt(0);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

function bytesToBigInt(bytes) {
  let n = 0n;
  for (let i = 0; i < bytes.length; i++) n = (n << 8n) | BigInt(bytes[i]);
  return n;
}

function bigIntToBytes(n, length) {
  const out = new Array(length);
  for (let i = length - 1; i >= 0; i--) {
    out[i] = Number(n & 255n);
    n >>= 8n;
  }
  return out;
}

// --- SHA-256 / HMAC ----------------------------------------------------------------------

const K256 = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function sha256(bytes) {
  const msg = bytes.slice();
  const bitLen = bytes.length * 8;
  msg.push(0x80);
  while (msg.length % 64 !== 56) msg.push(0);
  const hi = Math.floor(bitLen / 0x100000000);
  msg.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255);
  msg.push((bitLen >>> 24) & 255, (bitLen >>> 16) & 255, (bitLen >>> 8) & 255, bitLen & 255);

  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < msg.length; off += 64) {
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      w[i] = ((msg[j] << 24) | (msg[j + 1] << 16) | (msg[j + 2] << 8) | msg[j + 3]) | 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K256[i] + w[i]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    h[0] = (h[0] + a) | 0;
    h[1] = (h[1] + b) | 0;
    h[2] = (h[2] + c) | 0;
    h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0;
    h[5] = (h[5] + f) | 0;
    h[6] = (h[6] + g) | 0;
    h[7] = (h[7] + hh) | 0;
  }
  const out = [];
  for (const x of h) out.push((x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255);
  return out;
}

function hmacSha256(key, data) {
  let k = key.length > 64 ? sha256(key) : key.slice();
  while (k.length < 64) k.push(0);
  const inner = sha256(k.map((b) => b ^ 0x36).concat(data));
  return sha256(k.map((b) => b ^ 0x5c).concat(inner));
}

// --- P-256 -------------------------------------------------------------------------------

const P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
const G = {
  x: 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n,
  y: 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n,
};

function mod(a, m) {
  const r = a % m;
  return r < 0n ? r + m : r;
}

function modInv(a, m) {
  let [r0, r1] = [mod(a, m), m];
  let [s0, s1] = [1n, 0n];
  while (r1 !== 0n) {
    const q = r0 / r1;
    [r0, r1] = [r1, r0 - q * r1];
    [s0, s1] = [s1, s0 - q * s1];
  }
  return mod(s0, m);
}

// Jacobian coordinates (X, Y, Z), affine x = X/Z^2, y = Y/Z^3; Z = 0 is infinity.
function jDouble(p) {
  if (p.z === 0n || p.y === 0n) return { x: 0n, y: 1n, z: 0n };
  const z2 = mod(p.z * p.z, P);
  const m = mod(3n * (p.x - z2) * (p.x + z2), P); // a = -3
  const y2 = mod(p.y * p.y, P);
  const s = mod(4n * p.x * y2, P);
  const x = mod(m * m - 2n * s, P);
  const y = mod(m * (s - x) - 8n * y2 * y2, P);
  const z = mod(2n * p.y * p.z, P);
  return { x, y, z };
}

function jAdd(p, q) {
  if (p.z === 0n) return q;
  if (q.z === 0n) return p;
  const pz2 = mod(p.z * p.z, P);
  const qz2 = mod(q.z * q.z, P);
  const u1 = mod(p.x * qz2, P);
  const u2 = mod(q.x * pz2, P);
  const s1 = mod(p.y * qz2 * q.z, P);
  const s2 = mod(q.y * pz2 * p.z, P);
  if (u1 === u2) return s1 === s2 ? jDouble(p) : { x: 0n, y: 1n, z: 0n };
  const h = mod(u2 - u1, P);
  const r = mod(s2 - s1, P);
  const h2 = mod(h * h, P);
  const h3 = mod(h2 * h, P);
  const x = mod(r * r - h3 - 2n * u1 * h2, P);
  const y = mod(r * (u1 * h2 - x) - s1 * h3, P);
  const z = mod(h * p.z * q.z, P);
  return { x, y, z };
}

function toAffine(p) {
  if (p.z === 0n) return null;
  const zi = modInv(p.z, P);
  const zi2 = mod(zi * zi, P);
  return { x: mod(p.x * zi2, P), y: mod(p.y * zi2 * zi, P) };
}

/** k * point (affine in, affine out; null = infinity). */
function multiply(k, point) {
  let result = { x: 0n, y: 1n, z: 0n };
  let addend = { x: point.x, y: point.y, z: 1n };
  let e = k;
  while (e > 0n) {
    if (e & 1n) result = jAdd(result, addend);
    addend = jDouble(addend);
    e >>= 1n;
  }
  return toAffine(result);
}

function isOnCurve(pt) {
  if (!pt || pt.x < 0n || pt.x >= P || pt.y < 0n || pt.y >= P) return false;
  return mod(pt.y * pt.y - (pt.x * pt.x * pt.x - 3n * pt.x + B), P) === 0n;
}

/** Uncompressed public key (65 bytes, 0x04 || X || Y) of a 32-byte private key. */
function publicKeyFromPrivate(privateBytes) {
  const pt = multiply(bytesToBigInt(privateBytes), G);
  return [4].concat(bigIntToBytes(pt.x, 32), bigIntToBytes(pt.y, 32));
}

/**
 * ECDSA P-256 / SHA-256 with an RFC 6979 deterministic nonce.
 * Returns the 64-byte r || s signature (the JWS ES256 form).
 */
function signP256(privateBytes, message) {
  const d = bytesToBigInt(privateBytes);
  const hash = sha256(message);
  const z = bytesToBigInt(hash);
  const x = bigIntToBytes(d, 32);
  const h1 = bigIntToBytes(mod(z, N), 32);

  let v = new Array(32).fill(1);
  let k = new Array(32).fill(0);
  k = hmacSha256(k, v.concat([0], x, h1));
  v = hmacSha256(k, v);
  k = hmacSha256(k, v.concat([1], x, h1));
  v = hmacSha256(k, v);

  for (let attempt = 0; attempt < 100; attempt++) {
    v = hmacSha256(k, v);
    const nonce = bytesToBigInt(v);
    if (nonce >= 1n && nonce < N) {
      const pt = multiply(nonce, G);
      const r = mod(pt.x, N);
      if (r !== 0n) {
        const s = mod(modInv(nonce, N) * (z + r * d), N);
        if (s !== 0n) return bigIntToBytes(r, 32).concat(bigIntToBytes(s, 32));
      }
    }
    k = hmacSha256(k, v.concat([0]));
    v = hmacSha256(k, v);
  }
  throw new Error('signP256: no valid nonce');
}

// --- VAPID -------------------------------------------------------------------------------

/**
 * Parses the VAPID key pair from env values (base64url, the format of
 * `npx web-push generate-vapid-keys`): a 32-byte private scalar and the matching
 * 65-byte uncompressed public key. Returns null when either is missing, malformed or
 * the two do not belong together, so a bad secret switches push off instead of sending
 * pushes that every push service refuses.
 */
function parseVapidKeys(publicKey, privateKey) {
  const pub = base64UrlDecode(publicKey);
  const priv = base64UrlDecode(privateKey);
  if (!pub || !priv || pub.length !== 65 || pub[0] !== 4 || priv.length !== 32) return null;
  const d = bytesToBigInt(priv);
  if (d < 1n || d >= N) return null;
  const point = { x: bytesToBigInt(pub.slice(1, 33)), y: bytesToBigInt(pub.slice(33)) };
  if (!isOnCurve(point)) return null;
  const derived = publicKeyFromPrivate(priv);
  for (let i = 0; i < 65; i++) if (derived[i] !== pub[i]) return null;
  return { publicKey: base64UrlEncode(pub), privateBytes: priv };
}

/** Origin of a push endpoint (the JWT audience), or null when not an https URL. */
function endpointAudience(endpoint) {
  if (typeof endpoint !== 'string') return null;
  const m = /^https:\/\/([A-Za-z0-9.-]+(?::\d{1,5})?)(?:[/?#]|$)/.exec(endpoint);
  return m ? `https://${m[1].toLowerCase().replace(/:443$/, '')}` : null;
}

/** VAPID JWT (ES256). `expiresAt` in epoch seconds, at most 24 h ahead (RFC 8292). */
function vapidJwt(keys, audience, subject, expiresAt) {
  const header = base64UrlEncode(utf8Bytes(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = base64UrlEncode(utf8Bytes(JSON.stringify({ aud: audience, exp: expiresAt, sub: subject })));
  const input = `${header}.${claims}`;
  return `${input}.${base64UrlEncode(signP256(keys.privateBytes, utf8Bytes(input)))}`;
}

/** Lifetime of a reminder push at the push service: a reminder hours late is useless. */
const PUSH_TTL_SECONDS = 4 * 60 * 60;

/**
 * The HTTP request for a payload-less push (RFC 8030 + RFC 8292): POST without body to
 * the endpoint. Null when the endpoint is not a valid https URL.
 */
function pushRequest(keys, endpoint, subject, nowMs) {
  const audience = endpointAudience(endpoint);
  if (!audience) return null;
  const exp = Math.floor(nowMs / 1000) + 12 * 60 * 60;
  return {
    url: endpoint,
    method: 'POST',
    body: '',
    headers: {
      Authorization: `vapid t=${vapidJwt(keys, audience, subject, exp)}, k=${keys.publicKey}`,
      TTL: String(PUSH_TTL_SECONDS),
      Urgency: 'normal',
      'Content-Length': '0',
    },
  };
}

/** What to do with a push service response: 'ok', 'gone' (delete the subscription) or 'error'. */
function classifyPushResponse(statusCode) {
  if (statusCode >= 200 && statusCode < 300) return 'ok';
  if (statusCode === 404 || statusCode === 410) return 'gone';
  return 'error';
}

module.exports = {
  base64UrlEncode,
  base64UrlDecode,
  utf8Bytes,
  sha256,
  hmacSha256,
  publicKeyFromPrivate,
  signP256,
  parseVapidKeys,
  endpointAudience,
  vapidJwt,
  pushRequest,
  classifyPushResponse,
  PUSH_TTL_SECONDS,
};
