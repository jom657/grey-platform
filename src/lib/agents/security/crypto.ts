import { createCipheriv, createDecipheriv, randomBytes } from 'crypto'

const ALGORITHM = 'aes-256-gcm'
const IV_LENGTH = 12
const TAG_LENGTH = 16
const KEY_ID = /^k[1-9]\d*$/
const HEX_KEY = /^[0-9a-fA-F]{64}$/
// Ciphertexts written before key versioning have no prefix; they were
// encrypted with the original AGENT_ENCRYPTION_KEY, which is k1.
const LEGACY_KEY_ID = 'k1'

interface Keyring {
  keys: Map<string, Buffer>
  newest: string
}

// AGENT_ENCRYPTION_KEYS = "k1:<64 hex>,k2:<64 hex>" (newest last = used for
// new writes). Unset: AGENT_ENCRYPTION_KEY alone acts as k1, so existing
// environments keep working unchanged. Parsed per call (cheap) so a changed
// env is picked up without a restart in tests.
function getKeyring(): Keyring {
  const raw = process.env.AGENT_ENCRYPTION_KEYS?.trim()
  if (!raw) {
    const hex = process.env.AGENT_ENCRYPTION_KEY
    if (!hex) throw new Error('AGENT_ENCRYPTION_KEY environment variable is not set (or set AGENT_ENCRYPTION_KEYS)')
    if (!HEX_KEY.test(hex)) throw new Error('AGENT_ENCRYPTION_KEY must be 64 hex characters (32 bytes)')
    return { keys: new Map([[LEGACY_KEY_ID, Buffer.from(hex, 'hex')]]), newest: LEGACY_KEY_ID }
  }

  const keys = new Map<string, Buffer>()
  let newest = ''
  for (const entry of raw.split(',')) {
    const trimmed = entry.trim()
    if (!trimmed) continue
    const sep = trimmed.indexOf(':')
    const id = sep === -1 ? '' : trimmed.slice(0, sep)
    const hex = sep === -1 ? '' : trimmed.slice(sep + 1)
    if (!KEY_ID.test(id) || !HEX_KEY.test(hex)) {
      throw new Error('AGENT_ENCRYPTION_KEYS entries must look like "k<n>:<64 hex characters>", comma-separated')
    }
    if (keys.has(id)) throw new Error(`AGENT_ENCRYPTION_KEYS has a duplicate key id "${id}"`)
    keys.set(id, Buffer.from(hex, 'hex'))
    newest = id
  }
  if (!newest) throw new Error('AGENT_ENCRYPTION_KEYS is set but holds no keys')
  return { keys, newest }
}

function keyFor(ring: Keyring, id: string): Buffer {
  const key = ring.keys.get(id)
  if (!key) {
    throw new Error(
      `Unknown encryption key id "${id}": add it to AGENT_ENCRYPTION_KEYS (configured: ${[...ring.keys.keys()].join(', ')})`,
    )
  }
  return key
}

function splitCiphertext(encoded: string): { id: string; parts: string[] } {
  const parts = encoded.split(':')
  if (parts.length === 3) return { id: LEGACY_KEY_ID, parts }
  if (parts.length === 4 && /^k\d+$/.test(parts[0])) return { id: parts[0], parts: parts.slice(1) }
  throw new Error('Invalid encrypted key format')
}

// Returns k<n>:iv:tag:ciphertext, the last three hex-encoded.
export function encryptKey(plaintext: string): string {
  const ring = getKeyring()
  const key = keyFor(ring, ring.newest)
  const iv = randomBytes(IV_LENGTH)
  const cipher = createCipheriv(ALGORITHM, key, iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${ring.newest}:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`
}

// Accepts k<n>:iv:tag:ciphertext, or the legacy unprefixed iv:tag:ciphertext (k1).
export function decryptKey(encoded: string): string {
  const { id, parts } = splitCiphertext(encoded)
  const key = keyFor(getKeyring(), id)
  const [ivHex, tagHex, ciphertextHex] = parts
  const iv = Buffer.from(ivHex, 'hex')
  const tag = Buffer.from(tagHex, 'hex')
  const ciphertext = Buffer.from(ciphertextHex, 'hex')
  const decipher = createDecipheriv(ALGORITHM, key, iv)
  decipher.setAuthTag(tag)
  return decipher.update(ciphertext).toString('utf8') + decipher.final('utf8')
}

// The key id a ciphertext was written with ("k1" for legacy unprefixed ones).
export function ciphertextKeyId(encoded: string): string {
  return splitCiphertext(encoded).id
}

// For the rotation job (docs/runbooks/secret-rotation.md): returns the value
// re-encrypted with the newest key, or the input unchanged if it already is.
export function reencryptKey(encoded: string): string {
  const { id } = splitCiphertext(encoded)
  if (id === getKeyring().newest) return encoded
  return encryptKey(decryptKey(encoded))
}

export function maskKey(plaintext: string): string {
  if (plaintext.length <= 8) return '***'
  return plaintext.slice(0, 7) + '...' + plaintext.slice(-4)
}

// Intentional: tag length constant kept for documentation
void TAG_LENGTH
