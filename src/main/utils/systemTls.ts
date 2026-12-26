// File: src/main/utils/systemTls.ts
// Purpose: Merge OS system root CA certificates into Node's default TLS store
//          and provide read-only issuer diagnostics when TLS verification fails.
import tls from 'node:tls'

let systemCaInstalled = false

export const TLS_CERT_ERROR_CODES = new Set([
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_GET_ISSUER_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'ERR_TLS_CERT_SIGNATURE_ALGORITHM_UNSUPPORTED'
])

/**
 * Merge bundled Node CAs with Windows/OS system root CAs once at startup.
 * Keeps strict TLS verification enabled while trusting legitimate AV/proxy/corporate CAs
 * installed in the OS certificate store.
 */
export function installSystemCaCertificates(): void {
  if (systemCaInstalled) return
  systemCaInstalled = true

  if (typeof tls.getCACertificates !== 'function' || typeof tls.setDefaultCACertificates !== 'function') {
    console.warn('[SystemTLS] Current Node runtime does not support getCACertificates/setDefaultCACertificates')
    return
  }

  try {
    const bundled = tls.getCACertificates('bundled')
    const system = tls.getCACertificates('system')
    if (!Array.isArray(system) || system.length === 0) return

    const merged = Array.from(new Set([...bundled, ...system]))
    tls.setDefaultCACertificates(merged)
    const activeCount = tls.getCACertificates('default').length
    console.log(`[SystemTLS] Merged OS root CAs: bundled=${bundled.length}, system=${system.length}, active=${activeCount}`)
  } catch (err: any) {
    console.warn('[SystemTLS] Failed to merge OS root CAs, keeping runtime defaults:', err?.message || err)
  }
}

export function isTlsCertError(err: any): boolean {
  const code = String(err?.code || '').toUpperCase()
  return TLS_CERT_ERROR_CODES.has(code)
}

function sanitizeDiagField(val: unknown, maxLen = 48): string {
  return String(val ?? '')
    .replace(/[\r\n\t\[\],|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen)
}

/**
 * Read-only TLS handshake probe used ONLY after a certificate verification failure
 * to record the offending host and certificate issuer CN/O for support tickets.
 * Never sends HTTP data and never trusts the certificate.
 */
export function probeTlsIssuer(rawUrl: string, timeoutMs = 2500): Promise<string | null> {
  let host = ''
  let port = 443
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:') return Promise.resolve(null)
    host = parsed.hostname
    port = parsed.port ? Number(parsed.port) : 443
  } catch {
    return Promise.resolve(null)
  }
  if (!host) return Promise.resolve(null)

  return new Promise(resolve => {
    let done = false
    const finish = (value: string | null) => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve(value)
    }

    const socket = tls.connect(
      { host, port, servername: host, rejectUnauthorized: false },
      () => {
        try {
          const cert = socket.getPeerCertificate(false)
          const rawIssuer = cert?.issuer?.CN || cert?.issuer?.O || ''
          const issuer = sanitizeDiagField(rawIssuer) || 'UNKNOWN'
          const safeHost = sanitizeDiagField(host, 64)
          socket.end()
          finish(`host=${safeHost}|issuer=${issuer}`)
        } catch {
          socket.destroy()
          finish(`host=${sanitizeDiagField(host, 64)}|issuer=PROBE_ERR`)
        }
      }
    )

    const timer = setTimeout(() => {
      socket.destroy()
      finish(`host=${sanitizeDiagField(host, 64)}|issuer=TIMEOUT`)
    }, timeoutMs)

    socket.on('error', () => {
      socket.destroy()
      finish(null)
    })
  })
}
