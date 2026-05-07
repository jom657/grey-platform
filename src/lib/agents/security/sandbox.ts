import { lookup } from 'dns/promises'

// RFC 1918 + loopback + link-local + APIPA private ranges
const PRIVATE_CIDRS: [number, number, number][] = [
  // [network, mask_bits, octets_to_check] for IPv4
]

function ipToLong(ip: string): number {
  return ip.split('.').reduce((acc, octet) => (acc << 8) + parseInt(octet, 10), 0) >>> 0
}

const BLOCKED_RANGES = [
  // loopback 127.0.0.0/8
  { start: ipToLong('127.0.0.0'), end: ipToLong('127.255.255.255') },
  // RFC 1918: 10.0.0.0/8
  { start: ipToLong('10.0.0.0'), end: ipToLong('10.255.255.255') },
  // RFC 1918: 172.16.0.0/12
  { start: ipToLong('172.16.0.0'), end: ipToLong('172.31.255.255') },
  // RFC 1918: 192.168.0.0/16
  { start: ipToLong('192.168.0.0'), end: ipToLong('192.168.255.255') },
  // Link-local / AWS metadata: 169.254.0.0/16
  { start: ipToLong('169.254.0.0'), end: ipToLong('169.254.255.255') },
  // Unspecified: 0.0.0.0/8
  { start: ipToLong('0.0.0.0'), end: ipToLong('0.255.255.255') },
]

function isPrivateIpv4(ip: string): boolean {
  const long = ipToLong(ip)
  return BLOCKED_RANGES.some((r) => long >= r.start && long <= r.end)
}

function isPrivateIpv6(ip: string): boolean {
  const lower = ip.toLowerCase()
  // loopback, ULA, link-local
  return lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')
}

export class SsrfError extends Error {
  constructor(msg: string) {
    super(msg)
    this.name = 'SsrfError'
  }
}

export async function assertSafeUrl(rawUrl: string): Promise<void> {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new SsrfError(`Invalid URL: ${rawUrl}`)
  }

  // Only allow http/https
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SsrfError(`Disallowed protocol: ${parsed.protocol}`)
  }

  const hostname = parsed.hostname

  // Block raw private IPs directly
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) {
    if (isPrivateIpv4(hostname)) {
      throw new SsrfError(`Private/reserved IPv4 address not allowed: ${hostname}`)
    }
  } else if (hostname.includes(':')) {
    // IPv6 literal
    const bare = hostname.replace(/^\[|\]$/g, '')
    if (isPrivateIpv6(bare)) {
      throw new SsrfError(`Private IPv6 address not allowed: ${hostname}`)
    }
  } else {
    // DNS hostname — resolve and check all A/AAAA records
    let addresses: { address: string; family: number }[]
    try {
      addresses = await lookup(hostname, { all: true })
    } catch {
      throw new SsrfError(`DNS resolution failed for: ${hostname}`)
    }
    for (const { address, family } of addresses) {
      if (family === 4 && isPrivateIpv4(address)) {
        throw new SsrfError(`Hostname resolves to private IP (${address}): ${hostname}`)
      }
      if (family === 6 && isPrivateIpv6(address)) {
        throw new SsrfError(`Hostname resolves to private IPv6 (${address}): ${hostname}`)
      }
    }
  }
}

export function fillTemplate(template: string, vars: Record<string, unknown>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    const val = vars[key]
    return val !== undefined && val !== null ? String(val) : ''
  })
}
