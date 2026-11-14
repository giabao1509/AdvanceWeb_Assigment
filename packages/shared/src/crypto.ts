import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { LabError } from "./errors.js";
function encryptionKey(value = process.env.CREDENTIAL_ENCRYPTION_KEY) {
  const key = Buffer.from(value || "", "base64");
  if (key.length !== 32)
    throw new LabError(
      "BYOK_UNAVAILABLE",
      "Server chưa cấu hình khóa mã hóa cho API key riêng. Chạy pnpm env:setup.",
      false,
      503,
    );
  return key;
}
export function sealCredential(apiKey: string, jobId: string, key?: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", encryptionKey(key), iv);
  cipher.setAAD(Buffer.from(jobId));
  const encrypted = Buffer.concat([
    cipher.update(apiKey, "utf8"),
    cipher.final(),
  ]);
  return {
    ciphertext: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}
export function openCredential(
  record: { ciphertext: string; iv: string; tag: string },
  jobId: string,
  key?: string,
) {
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      encryptionKey(key),
      Buffer.from(record.iv, "base64"),
    );
    decipher.setAAD(Buffer.from(jobId));
    decipher.setAuthTag(Buffer.from(record.tag, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(record.ciphertext, "base64")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new LabError(
      "CREDENTIAL_UNAVAILABLE",
      "Không đọc được API key của job. Key có thể đã hết hạn hoặc khóa mã hóa server đã đổi.",
    );
  }
}
