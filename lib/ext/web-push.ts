// 本地实现，替代 npm 包 `web-push`（离线环境装不上）。
//
// 只实现项目用到的两个能力：
//   generateVAPIDKeys()  —— 生成 P-256 的 VAPID 密钥对（base64url）
//   sendNotification()   —— 按 RFC 8291（aes128gcm）+ RFC 8292（VAPID）投递
//
// 加密与签名全部走 node:crypto，没有第三方依赖。

import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
} from "node:crypto";

export type WebPushSubscription = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

export type WebPushOptions = {
  vapidDetails?: { subject: string; publicKey: string; privateKey: string };
  TTL?: number;
};

export type WebPushError = Error & { statusCode?: number };

const toBase64Url = (value: Buffer | string): string => Buffer.from(value).toString("base64url");

function hkdf(ikm: Buffer, salt: Buffer, info: Buffer, length: number): Buffer {
  return Buffer.from(hkdfSync("sha256", ikm, salt, info, length));
}

/** 生成 VAPID 密钥对，格式与 web-push 包一致（base64url）。 */
export function generateVAPIDKeys(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spki = publicKey.export({ type: "spki", format: "der" });
  const pkcs8 = privateKey.export({ type: "pkcs8", format: "der" });
  // SPKI 末尾 65 字节是 0x04 || X || Y；PKCS#8 末尾 32 字节就是私钥本身。
  return {
    publicKey: toBase64Url(spki.subarray(spki.length - 65)),
    privateKey: toBase64Url(pkcs8.subarray(pkcs8.length - 32)),
  };
}

/** 按 RFC 8291 把明文打包成 aes128gcm 记录体。 */
function encryptPayload(payload: string, p256dh: string, authSecretBase64: string): Buffer {
  const uaPublic = Buffer.from(p256dh, "base64url");
  const authSecret = Buffer.from(authSecretBase64, "base64url");

  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const sharedSecret = ecdh.computeSecret(uaPublic);

  const keyInfo = Buffer.concat([
    Buffer.from("WebPush: info\u0000", "utf8"),
    uaPublic,
    asPublic,
  ]);
  const ikm = hkdf(sharedSecret, authSecret, keyInfo, 32);

  const salt = randomBytes(16);
  const cek = hkdf(ikm, salt, Buffer.from("Content-Encoding: aes128gcm\u0000", "utf8"), 16);
  const nonce = hkdf(ikm, salt, Buffer.from("Content-Encoding: nonce\u0000", "utf8"), 12);

  // 0x02 是最后一条记录的填充分隔符。
  const record = Buffer.concat([Buffer.from(payload, "utf8"), Buffer.from([0x02])]);
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const ciphertext = Buffer.concat([cipher.update(record), cipher.final(), cipher.getAuthTag()]);

  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(4096, 0);
  const keyIdLength = Buffer.from([asPublic.length]);

  return Buffer.concat([salt, recordSize, keyIdLength, asPublic, ciphertext]);
}

/** 生成 Authorization 头里的 VAPID 串（ES256 JWT）。 */
function buildVapidAuthorization(endpoint: string, vapid: NonNullable<WebPushOptions["vapidDetails"]>): string {
  const publicKeyBytes = Buffer.from(vapid.publicKey, "base64url");
  const signingKey = createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: toBase64Url(publicKeyBytes.subarray(1, 33)),
      y: toBase64Url(publicKeyBytes.subarray(33, 65)),
      d: vapid.privateKey,
    },
  });

  const header = toBase64Url(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = toBase64Url(
    JSON.stringify({
      aud: new URL(endpoint).origin,
      exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
      sub: vapid.subject,
    }),
  );
  const signingInput = `${header}.${claims}`;
  const signature = sign("sha256", Buffer.from(signingInput, "utf8"), {
    key: signingKey,
    dsaEncoding: "ieee-p1363",
  });

  return `vapid t=${signingInput}.${toBase64Url(signature)}, k=${vapid.publicKey}`;
}

/** 投递一条推送；失败时抛出带 statusCode 的错误（404 / 410 表示订阅已失效）。 */
export async function sendNotification(
  subscription: WebPushSubscription,
  payload: string,
  options: WebPushOptions = {},
): Promise<{ statusCode: number }> {
  if (!options.vapidDetails) {
    throw new Error("vapidDetails is required");
  }

  const body = encryptPayload(payload, subscription.keys.p256dh, subscription.keys.auth);
  const ttl = Math.max(0, Math.floor(options.TTL ?? 3600));

  const response = await fetch(subscription.endpoint, {
    method: "POST",
    headers: {
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(ttl),
      Authorization: buildVapidAuthorization(subscription.endpoint, options.vapidDetails),
    },
    body: new Uint8Array(body),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    const error = new Error(
      `Push failed with status ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`,
    ) as WebPushError;
    error.statusCode = response.status;
    throw error;
  }

  return { statusCode: response.status };
}

const webpush = { generateVAPIDKeys, sendNotification };

export default webpush;