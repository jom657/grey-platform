import { createCipheriv, randomBytes } from "crypto";
import { ciphertextKeyId, decryptKey, encryptKey, reencryptKey } from "@/lib/agents/security/crypto";

const K1 = "a".repeat(64);
const K2 = "b".repeat(64);
const SECRET = "ya29.refresh-token-example";

// The format written before key versioning: iv:tag:ciphertext (hex), no key id.
function legacyEncrypt(plaintext: string, hexKey: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(hexKey, "hex"), iv);
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return `${iv.toString("hex")}:${cipher.getAuthTag().toString("hex")}:${ct.toString("hex")}`;
}

describe("versioned encryption keys", () => {
  const saved = { keys: process.env.AGENT_ENCRYPTION_KEYS, key: process.env.AGENT_ENCRYPTION_KEY };

  beforeEach(() => {
    delete process.env.AGENT_ENCRYPTION_KEYS;
    delete process.env.AGENT_ENCRYPTION_KEY;
  });

  afterAll(() => {
    if (saved.keys === undefined) delete process.env.AGENT_ENCRYPTION_KEYS;
    else process.env.AGENT_ENCRYPTION_KEYS = saved.keys;
    if (saved.key === undefined) delete process.env.AGENT_ENCRYPTION_KEY;
    else process.env.AGENT_ENCRYPTION_KEY = saved.key;
  });

  it("decrypts a k1 ciphertext after k2 is added", () => {
    process.env.AGENT_ENCRYPTION_KEYS = `k1:${K1}`;
    const enc = encryptKey(SECRET);
    expect(enc.startsWith("k1:")).toBe(true);

    process.env.AGENT_ENCRYPTION_KEYS = `k1:${K1},k2:${K2}`;
    expect(decryptKey(enc)).toBe(SECRET);
  });

  it("writes new ciphertexts with the newest key (last in the list)", () => {
    process.env.AGENT_ENCRYPTION_KEYS = `k1:${K1},k2:${K2}`;
    const enc = encryptKey(SECRET);
    expect(enc.startsWith("k2:")).toBe(true);
    expect(ciphertextKeyId(enc)).toBe("k2");
    expect(decryptKey(enc)).toBe(SECRET);

    // Really encrypted with k2: with only k1 configured it can't be read.
    process.env.AGENT_ENCRYPTION_KEYS = `k1:${K1}`;
    expect(() => decryptKey(enc)).toThrow(/k2/);
  });

  it("decrypts a legacy unprefixed ciphertext with k1", () => {
    const legacy = legacyEncrypt(SECRET, K1);
    process.env.AGENT_ENCRYPTION_KEYS = `k1:${K1},k2:${K2}`;
    expect(ciphertextKeyId(legacy)).toBe("k1");
    expect(decryptKey(legacy)).toBe(SECRET);
  });

  it("throws a clear error for an unknown key id", () => {
    process.env.AGENT_ENCRYPTION_KEYS = `k1:${K1}`;
    const enc = encryptKey(SECRET);
    const forged = enc.replace(/^k1:/, "k7:");
    expect(() => decryptKey(forged)).toThrow(/Unknown encryption key id "k7"/);
  });

  it("falls back to AGENT_ENCRYPTION_KEY as k1 when AGENT_ENCRYPTION_KEYS is unset", () => {
    process.env.AGENT_ENCRYPTION_KEY = K1;
    const legacy = legacyEncrypt(SECRET, K1);
    expect(decryptKey(legacy)).toBe(SECRET);
    const enc = encryptKey(SECRET);
    expect(enc.startsWith("k1:")).toBe(true);

    // The same data stays readable once the env moves to the keyring.
    delete process.env.AGENT_ENCRYPTION_KEY;
    process.env.AGENT_ENCRYPTION_KEYS = `k1:${K1},k2:${K2}`;
    expect(decryptKey(enc)).toBe(SECRET);
    expect(decryptKey(legacy)).toBe(SECRET);
  });

  it("re-encrypts a k1 (or legacy) ciphertext with the newest key", () => {
    process.env.AGENT_ENCRYPTION_KEYS = `k1:${K1},k2:${K2}`;
    const legacy = legacyEncrypt(SECRET, K1);
    const re = reencryptKey(legacy);
    expect(ciphertextKeyId(re)).toBe("k2");
    expect(decryptKey(re)).toBe(SECRET);
    // Already on the newest key: returned unchanged.
    expect(reencryptKey(re)).toBe(re);
  });

  it("rejects a malformed keyring", () => {
    process.env.AGENT_ENCRYPTION_KEYS = `k1:${K1},k2:short`;
    expect(() => encryptKey(SECRET)).toThrow(/AGENT_ENCRYPTION_KEYS/);
    process.env.AGENT_ENCRYPTION_KEYS = `key1:${K1}`;
    expect(() => encryptKey(SECRET)).toThrow(/AGENT_ENCRYPTION_KEYS/);
    process.env.AGENT_ENCRYPTION_KEYS = `k1:${K1},k1:${K2}`;
    expect(() => encryptKey(SECRET)).toThrow(/duplicate/i);
  });

  it("legacy ciphertext without k1 in the keyring fails clearly", () => {
    const legacy = legacyEncrypt(SECRET, K1);
    process.env.AGENT_ENCRYPTION_KEYS = `k2:${K2}`;
    expect(() => decryptKey(legacy)).toThrow(/k1/);
  });
});
