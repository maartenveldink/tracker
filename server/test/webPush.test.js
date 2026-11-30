// Payload-less Web Push for the JSVM: SHA-256, ES256 (RFC 6979) and the VAPID request,
// checked against node:crypto and the published test vectors.
import { createHash, createHmac, createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadHookLib } from './loadHookLib.js';

const wp = loadHookLib('webPush.js');

const bytes = text => Array.from(Buffer.from(text, 'utf8'));
const hex = arr => Buffer.from(arr).toString('hex');

function nodeKeyPair() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = privateKey.export({ format: 'jwk' });
  const pub = publicKey.export({ format: 'jwk' });
  const raw = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(pub.x, 'base64url'),
    Buffer.from(pub.y, 'base64url'),
  ]);
  return { publicKey, privateB64: jwk.d, publicB64: raw.toString('base64url') };
}

describe('base64url', () => {
  it('round-trips every length and matches Node', () => {
    for (let n = 0; n < 70; n++) {
      const data = Array.from({ length: n }, (_, i) => (i * 37 + n) & 255);
      const enc = wp.base64UrlEncode(data);
      expect(enc).toBe(Buffer.from(data).toString('base64url'));
      expect(wp.base64UrlDecode(enc)).toEqual(data);
    }
  });
  it('accepts standard base64 with padding and rejects junk', () => {
    expect(wp.base64UrlDecode('+/8=')).toEqual([251, 255]);
    expect(wp.base64UrlDecode('a b')).toBeNull();
    expect(wp.base64UrlDecode('abcde')).toBeNull();
    expect(wp.base64UrlDecode(undefined)).toBeNull();
  });
});

describe('sha256 / hmac', () => {
  it('matches node:crypto, also across block boundaries', () => {
    for (const len of [0, 3, 55, 56, 63, 64, 65, 200]) {
      const data = Array.from({ length: len }, (_, i) => (i * 7) & 255);
      expect(hex(wp.sha256(data))).toBe(createHash('sha256').update(Buffer.from(data)).digest('hex'));
    }
  });
  it('hmac matches node:crypto for short and long keys', () => {
    for (const keyLen of [16, 64, 100]) {
      const key = Array.from({ length: keyLen }, (_, i) => i & 255);
      const data = bytes('Tijd om te trainen');
      expect(hex(wp.hmacSha256(key, data))).toBe(
        createHmac('sha256', Buffer.from(key)).update(Buffer.from(data)).digest('hex'),
      );
    }
  });
});

describe('signP256', () => {
  it('matches the RFC 6979 A.2.5 vector (P-256, SHA-256, "sample")', () => {
    const d = Array.from(Buffer.from('C9AFA9D845BA75166B5C215767B1D6934E50C3DB36E89B127B8A622B120F6721', 'hex'));
    const pub = wp.publicKeyFromPrivate(d);
    expect(hex(pub.slice(1, 33)).toUpperCase()).toBe('60FED4BA255A9D31C961EB74C6356D68C049B8923B61FA6CE669622E60F29FB6');
    expect(hex(pub.slice(33)).toUpperCase()).toBe('7903FE1008B8BC99A41AE9E95628BC64F2F1B20C2D7E9F5177A3C294D4462299');
    const sig = wp.signP256(d, bytes('sample'));
    expect(hex(sig.slice(0, 32)).toUpperCase()).toBe('EFD48B2AACB6A8FD1140DD9CD45E81D69D2C877B56AAF991C34D0EA84EAF3716');
    expect(hex(sig.slice(32)).toUpperCase()).toBe('F7CB1C942D657C41D436C7A1B6E29F65F3E900DBB9AFF4064DC4AB2F843ACDA8');
  });

  it('produces signatures node:crypto verifies, for fresh keys', () => {
    for (let i = 0; i < 3; i++) {
      const kp = nodeKeyPair();
      const keys = wp.parseVapidKeys(kp.publicB64, kp.privateB64);
      expect(keys).not.toBeNull();
      const msg = bytes(`bericht ${i}`);
      const sig = Buffer.from(wp.signP256(keys.privateBytes, msg));
      expect(verify('sha256', Buffer.from(msg), { key: kp.publicKey, dsaEncoding: 'ieee-p1363' }, sig)).toBe(true);
    }
  });
});

describe('parseVapidKeys', () => {
  it('rejects missing, malformed and mismatched keys', () => {
    const a = nodeKeyPair();
    const b = nodeKeyPair();
    expect(wp.parseVapidKeys('', '')).toBeNull();
    expect(wp.parseVapidKeys(a.publicB64, undefined)).toBeNull();
    expect(wp.parseVapidKeys('abc', a.privateB64)).toBeNull();
    expect(wp.parseVapidKeys(a.publicB64, b.privateB64)).toBeNull();
    expect(wp.parseVapidKeys(a.publicB64, a.privateB64).publicKey).toBe(a.publicB64);
  });
});

describe('pushRequest', () => {
  const kp = nodeKeyPair();
  const keys = wp.parseVapidKeys(kp.publicB64, kp.privateB64);
  const now = Date.parse('2026-11-30T17:00:00Z');

  it('is a body-less POST with a valid ES256 VAPID JWT for the endpoint origin', () => {
    const req = wp.pushRequest(keys, 'https://fcm.googleapis.com/fcm/send/abc:def', 'mailto:push@example.org', now);
    expect(req.method).toBe('POST');
    expect(req.body).toBe('');
    expect(req.headers.TTL).toBe(String(wp.PUSH_TTL_SECONDS));
    const m = /^vapid t=([^,]+), k=(.+)$/.exec(req.headers.Authorization);
    expect(m[2]).toBe(kp.publicB64);
    const [h, c, s] = m[1].split('.');
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(JSON.parse(Buffer.from(c, 'base64url').toString())).toEqual({
      aud: 'https://fcm.googleapis.com',
      exp: now / 1000 + 12 * 3600,
      sub: 'mailto:push@example.org',
    });
    const ok = verify(
      'sha256',
      Buffer.from(`${h}.${c}`),
      { key: createPublicKey({ key: kp.publicKey.export({ format: 'jwk' }), format: 'jwk' }), dsaEncoding: 'ieee-p1363' },
      Buffer.from(s, 'base64url'),
    );
    expect(ok).toBe(true);
  });

  it('refuses non-https endpoints', () => {
    expect(wp.pushRequest(keys, 'http://evil.example/x', 'mailto:a@b.c', now)).toBeNull();
    expect(wp.pushRequest(keys, 'javascript:alert(1)', 'mailto:a@b.c', now)).toBeNull();
    expect(wp.endpointAudience('https://Web.Push.Apple.com:443/abc')).toBe('https://web.push.apple.com');
    expect(wp.endpointAudience('https://push.example:8443/abc')).toBe('https://push.example:8443');
  });
});

describe('classifyPushResponse', () => {
  it('maps status codes', () => {
    expect(wp.classifyPushResponse(201)).toBe('ok');
    expect(wp.classifyPushResponse(404)).toBe('gone');
    expect(wp.classifyPushResponse(410)).toBe('gone');
    expect(wp.classifyPushResponse(429)).toBe('error');
    expect(wp.classifyPushResponse(0)).toBe('error');
  });
});
