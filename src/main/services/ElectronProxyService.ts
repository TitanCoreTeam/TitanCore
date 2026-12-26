import http from 'http'
import https from 'https'
import net from 'net'
import tls from 'tls'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { WinNative } from '../utils/winNative'
import { LruMap } from '../utils/LruMap'

const execFileAsync = promisify(execFile)
import { ModeSwitchService } from './ModeSwitchService'
import { ToolService } from './ToolService'

// ============================================================================
// 最小化 ASN.1 DER 编码器：纯内存生成自签 X.509 v3 证书（零外部依赖）
// ============================================================================

function derLen(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len])
  const bytes: number[] = []
  let tmp = len
  while (tmp > 0) {
    bytes.unshift(tmp & 0xff)
    tmp >>= 8
  }
  return Buffer.from([0x80 | bytes.length, ...bytes])
}

function derTag(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLen(content.length), content])
}

function derSeq(items: Buffer[]): Buffer {
  return derTag(0x30, Buffer.concat(items))
}

function derSet(items: Buffer[]): Buffer {
  return derTag(0x31, Buffer.concat(items))
}

function derInt(buf: Buffer): Buffer {
  let b = buf
  if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0x00]), b])
  return derTag(0x02, b)
}

function derBitStr(buf: Buffer): Buffer {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), buf]))
}

function derOid(oid: string): Buffer {
  const parts = oid.split('.').map(Number)
  const out: number[] = [parts[0] * 40 + parts[1]]
  for (let i = 2; i < parts.length; i++) {
    let v = parts[i]
    const enc: number[] = [v & 0x7f]
    v >>= 7
    while (v > 0) {
      enc.unshift((v & 0x7f) | 0x80)
      v >>= 7
    }
    out.push(...enc)
  }
  return derTag(0x06, Buffer.from(out))
}

function derUtcTime(date: Date): Buffer {
  const pad = (n: number) => String(n).padStart(2, '0')
  const s =
    pad(date.getUTCFullYear() % 100) +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds()) +
    'Z'
  return derTag(0x17, Buffer.from(s, 'ascii'))
}

function derName(cn: string): Buffer {
  return derSeq([
    derSet([derSeq([derOid('2.5.4.3'), derTag(0x0c, Buffer.from(cn, 'utf8'))])])
  ])
}

// ============================================================================
// Electron 本地接口兼容代理服务
// ============================================================================

export class ElectronProxyService {
  private static server: http.Server | null = null
  private static port = 0
  private static keyPair: { privateKey: string; publicKeyDer: Buffer } | null = null
  private static certCache = new LruMap<string, { key: string; cert: string }>(64)
  private static activeAppId = ''
  private static isSuspectedFmv = false
  private static cachedDeviceId = ''

  private static get stateFilePath(): string {
    return path.join(ModeSwitchService.ostDir, 'config', 'electron_compat_state.json')
  }

  private static loadCachedDeviceId(): string {
    if (this.cachedDeviceId) return this.cachedDeviceId
    try {
      if (fs.existsSync(this.stateFilePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.stateFilePath, 'utf8'))
        if (typeof parsed?.deviceId === 'string' && parsed.deviceId) {
          this.cachedDeviceId = parsed.deviceId
        }
      }
    } catch {}
    return this.cachedDeviceId
  }

  private static saveCachedDeviceId(deviceId: string) {
    if (!deviceId || deviceId === this.cachedDeviceId) return
    this.cachedDeviceId = deviceId
    try {
      const dir = path.dirname(this.stateFilePath)
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(this.stateFilePath, JSON.stringify({ deviceId }, null, 2), 'utf8')
    } catch {}
  }

  private static flattenSortedParams(obj: Record<string, any>): string {
    return Object.keys(obj)
      .sort()
      .map((k) => {
        const v = obj[k]
        const val = v !== null && typeof v === 'object' ? this.flattenSortedParams(v) : v
        return `${k}=${val}`
      })
      .join('&')
  }

  private static computeAltSign(
    uri: string,
    dataObj: Record<string, any>,
    timestamp: string,
    deviceId: string
  ): string {
    const normalized: Record<string, any> = {}
    for (const k of Object.keys(dataObj)) {
      normalized[k] = dataObj[k] === null || dataObj[k] === undefined ? '' : dataObj[k]
    }
    normalized['x-alt-timestamp'] = timestamp
    const payload = `uri=${uri}&${this.flattenSortedParams(normalized)}`
    return crypto.createHmac('sha256', deviceId).update(payload, 'utf8').digest('base64')
  }

  private static extractRequestParams(reqPath: string, reqBody: Buffer): Record<string, any> {
    const out: Record<string, any> = {}
    try {
      const qIdx = reqPath.indexOf('?')
      if (qIdx !== -1) {
        const sp = new URLSearchParams(reqPath.slice(qIdx + 1))
        sp.forEach((v, k) => {
          out[k] = v
        })
      }
    } catch {}
    if (reqBody.length > 0) {
      try {
        const parsed = JSON.parse(reqBody.toString('utf8'))
        if (parsed && typeof parsed === 'object') {
          Object.assign(out, parsed)
        }
      } catch {}
    }
    if (typeof out.device_id === 'string' && out.device_id) {
      this.saveCachedDeviceId(out.device_id)
    } else {
      this.loadCachedDeviceId()
    }
    return out
  }

  private static get logPath(): string {
    return path.join(ModeSwitchService.ostDir, 'titan_electron_proxy.log')
  }

  private static log(line: string) {
    const ts = new Date().toISOString()
    const msg = `[${ts}] ${line}\n`
    try {
      fs.appendFileSync(this.logPath, msg, 'utf8')
    } catch {}
    console.log(`[ElectronProxy] ${line}`)
  }

  private static ensureKeyPair() {
    if (this.keyPair) return this.keyPair
    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'der' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    })
    this.keyPair = { privateKey, publicKeyDer: publicKey }
    return this.keyPair
  }

  private static getCertForHost(host: string): { key: string; cert: string } {
    const cached = this.certCache.get(host)
    if (cached) return cached

    const kp = this.ensureKeyPair()
    const now = new Date()
    const notBefore = new Date(now.getTime() - 24 * 3600 * 1000)
    const notAfter = new Date(now.getTime() + 365 * 24 * 3600 * 1000)
    const serial = crypto.randomBytes(8)
    serial[0] &= 0x7f

    const sha256WithRsa = derSeq([derOid('1.2.840.113549.1.1.11'), derTag(0x05, Buffer.alloc(0))])

    // SubjectAltName (2.5.29.17): dNSName [2]
    const sanExt = derSeq([
      derOid('2.5.29.17'),
      derTag(0x04, derSeq([derTag(0x82, Buffer.from(host, 'ascii'))]))
    ])

    const tbsCert = derSeq([
      derTag(0xa0, derInt(Buffer.from([0x02]))), // v3
      derInt(serial),
      sha256WithRsa,
      derName('TitanLocalCompat'),
      derSeq([derUtcTime(notBefore), derUtcTime(notAfter)]),
      derName(host),
      kp.publicKeyDer,
      derTag(0xa3, derSeq([sanExt]))
    ])

    const signer = crypto.createSign('SHA256')
    signer.update(tbsCert)
    const sig = signer.sign(kp.privateKey)

    const certDer = derSeq([tbsCert, sha256WithRsa, derBitStr(sig)])
    const b64 = certDer.toString('base64').match(/.{1,64}/g)?.join('\n') || ''
    const certPem = `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`

    const pair = { key: kp.privateKey, cert: certPem }
    this.certCache.set(host, pair)
    return pair
  }

  private static systemProxyCache: { value: { host: string; port: number } | null; expiresAt: number } | null = null
  private static systemProxyInFlight: Promise<{ host: string; port: number } | null> | null = null
  private static readonly SYSTEM_PROXY_CACHE_TTL_MS = 4000

  /**
   * 读取系统代理设置（带 4s TTL 缓存与并发去重，避免每次上游连接重复拉起 reg.exe）
   */
  private static async getSystemProxy(): Promise<{ host: string; port: number } | null> {
    const now = Date.now()
    if (this.systemProxyCache && now < this.systemProxyCache.expiresAt) {
      return this.systemProxyCache.value
    }
    if (this.systemProxyInFlight) {
      return this.systemProxyInFlight
    }

    const queryPromise = (async (): Promise<{ host: string; port: number } | null> => {
      try {
        const subKey = 'Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
        let proxyEnabled: boolean
        const nativeDword = WinNative.regReadDword('HKCU', subKey, 'ProxyEnable')
        if (nativeDword !== null) {
          proxyEnabled = nativeDword === 1
        } else {
          const { stdout: enabledOut } = await execFileAsync(
            'reg.exe',
            ['query', `HKCU\\${subKey}`, '/v', 'ProxyEnable'],
            { encoding: 'utf8', windowsHide: true, timeout: 2000 }
          )
          proxyEnabled = /0x1\b/i.test(enabledOut)
        }
        if (!proxyEnabled) return null
        let raw = (WinNative.regReadString('HKCU', subKey, 'ProxyServer') || '').trim()
        if (!raw && !WinNative.getNativeModule()) {
          const { stdout: serverOut } = await execFileAsync(
            'reg.exe',
            ['query', `HKCU\\${subKey}`, '/v', 'ProxyServer'],
            { encoding: 'utf8', windowsHide: true, timeout: 2000 }
          )
          const m = /ProxyServer\s+REG_SZ\s+([^\r\n]+)/i.exec(serverOut)
          if (!m) return null
          raw = m[1].trim()
        }
        if (raw.includes('=')) {
          const httpsMatch = /https=([^;]+)/i.exec(raw) || /http=([^;]+)/i.exec(raw)
          if (!httpsMatch) return null
          raw = httpsMatch[1].trim()
        }
        const [h, pStr] = raw.split(':')
        const p = Number(pStr)
        if (h && p > 0 && p !== this.port) {
          return { host: h, port: p }
        }
      } catch {}
      return null
    })()

    this.systemProxyInFlight = queryPromise
    try {
      const value = await queryPromise
      this.systemProxyCache = { value, expiresAt: Date.now() + this.SYSTEM_PROXY_CACHE_TTL_MS }
      return value
    } finally {
      this.systemProxyInFlight = null
    }
  }

  private static shouldSkipMitm(host: string): boolean {
    const h = host.toLowerCase()
    return (
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h.endsWith('.steampowered.com') ||
      h.endsWith('.steamcontent.com') ||
      h.endsWith('.steamstatic.com') ||
      h.endsWith('.googleapis.com') ||
      h.endsWith('.google.com') ||
      h.endsWith('.gstatic.com')
    )
  }

  private static async connectUpstreamSocket(targetHost: string, targetPort: number): Promise<net.Socket> {
    const sysProxy = await this.getSystemProxy()
    if (!sysProxy) {
      return new Promise((resolve, reject) => {
        const sock = net.connect(targetPort, targetHost, () => resolve(sock))
        sock.once('error', reject)
      })
    }

    return new Promise((resolve, reject) => {
      const sock = net.connect(sysProxy.port, sysProxy.host, () => {
        sock.write(`CONNECT ${targetHost}:${targetPort} HTTP/1.1\r\nHost: ${targetHost}:${targetPort}\r\n\r\n`)
      })
      let buf = ''
      const onData = (chunk: Buffer) => {
        buf += chunk.toString('latin1')
        const idx = buf.indexOf('\r\n\r\n')
        if (idx !== -1) {
          sock.off('data', onData)
          const firstLine = buf.slice(0, buf.indexOf('\r\n'))
          if (/^HTTP\/\d\.\d\s+200\b/i.test(firstLine)) {
            resolve(sock)
          } else {
            sock.destroy()
            reject(new Error(`Upstream proxy CONNECT failed: ${firstLine}`))
          }
        }
      }
      sock.on('data', onData)
      sock.once('error', reject)
    })
  }

  private static forwardHttpRequest(
    isHttps: boolean,
    host: string,
    port: number,
    method: string,
    reqPath: string,
    headers: http.IncomingHttpHeaders,
    body: Buffer
  ): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
    return new Promise(async (resolve, reject) => {
      try {
        const rawSock = await this.connectUpstreamSocket(host, port)
        const forwardHeaders: http.OutgoingHttpHeaders = { ...headers }
        delete forwardHeaders['proxy-connection']
        delete forwardHeaders['proxy-authorization']
        forwardHeaders['host'] = port === (isHttps ? 443 : 80) ? host : `${host}:${port}`
        forwardHeaders['content-length'] = String(body.length)
        forwardHeaders['accept-encoding'] = 'identity'

        const opts: https.RequestOptions = {
          hostname: host,
          port,
          path: reqPath,
          method,
          headers: forwardHeaders,
          createConnection: () => {
            if (!isHttps) return rawSock
            return tls.connect({
              socket: rawSock,
              servername: net.isIP(host) ? undefined : host
            })
          }
        }

        const mod = isHttps ? https : http
        const upstreamReq = mod.request(opts, (upstreamRes) => {
          const chunks: Buffer[] = []
          upstreamRes.on('data', (c: Buffer) => chunks.push(c))
          upstreamRes.on('end', () => {
            resolve({
              statusCode: upstreamRes.statusCode || 200,
              headers: upstreamRes.headers,
              body: Buffer.concat(chunks)
            })
          })
        })
        upstreamReq.on('error', reject)
        if (body.length > 0) upstreamReq.write(body)
        upstreamReq.end()
      } catch (err) {
        reject(err)
      }
    })
  }

  private static getNowIsoPlus8(): string {
    const d = new Date(Date.now() + 8 * 3600 * 1000)
    return d.toISOString().replace('Z', '+08:00').replace(/\.\d{3}/, '')
  }

  private static resolveTemplate(obj: any): any {
    if (typeof obj === 'string') {
      return obj === '{{NOW_ISO_PLUS8}}' ? this.getNowIsoPlus8() : obj
    }
    if (Array.isArray(obj)) {
      return obj.map((item) => this.resolveTemplate(item))
    }
    if (obj && typeof obj === 'object') {
      const out: Record<string, any> = {}
      for (const k of Object.keys(obj)) {
        out[k] = this.resolveTemplate(obj[k])
      }
      return out
    }
    return obj
  }

  private static matchLocalRule(
    host: string,
    reqPath: string,
    method: string,
    reqHeaders: http.IncomingHttpHeaders,
    reqBody: Buffer
  ): { statusCode: number; body: string } | null {
    const h = host.toLowerCase()
    const p = reqPath.split('?')[0].toLowerCase()
    const bodyText = reqBody.toString('utf8')
    const params = this.extractRequestParams(reqPath, reqBody)
    const timestamp = String(reqHeaders['x-alt-timestamp'] || '')
    const salt = String(params.salt || '')

    // 纯数据驱动：优先读取 tools/fmv_guard/config/rules/*.json，兼容回退 ost/config/rules/*.json
    try {
      const toolRulesDir = path.join(ToolService.getFmvBaseDir(), 'config', 'rules')
      const ostRulesDir = path.join(ModeSwitchService.ostDir, 'config', 'rules')
      const rulesDir = fs.existsSync(toolRulesDir) ? toolRulesDir : ostRulesDir
      if (fs.existsSync(rulesDir)) {
        for (const file of fs.readdirSync(rulesDir)) {
          if (!file.endsWith('.json')) continue
          const raw = JSON.parse(fs.readFileSync(path.join(rulesDir, file), 'utf8'))
          const list = Array.isArray(raw) ? raw : [raw]
          for (const rule of list) {
            if (!rule || !rule.host) continue
            if (!h.includes(String(rule.host).toLowerCase())) continue
            if (rule.path) {
              const paths = Array.isArray(rule.path) ? rule.path : [rule.path]
              const pathMatched = paths.some((rp: any) => p.includes(String(rp).toLowerCase()))
              if (!pathMatched) continue
            }
            if (method === 'OPTIONS') {
              return { statusCode: 204, body: '' }
            }
            if (rule.method && String(rule.method).toUpperCase() !== method.toUpperCase()) {
              continue
            }
            if (rule.bodyContains && !bodyText.includes(String(rule.bodyContains))) {
              continue
            }
            const status = Number(rule.statusCode) || 200
            if (typeof rule.response === 'string') {
              return { statusCode: status, body: rule.response }
            }
            const resObj = this.resolveTemplate(rule.response ?? { err: 0 })
            if (
              rule.signer === 'alt_hmac_sha256' &&
              resObj &&
              typeof resObj.data === 'object' &&
              resObj.data !== null &&
              this.cachedDeviceId &&
              timestamp
            ) {
              resObj.data.sign = this.computeAltSign(reqPath, { ...resObj.data, salt }, timestamp, this.cachedDeviceId)
            } else if (
              rule.signer === 'beifa_cloud_save' &&
              resObj &&
              typeof resObj.cloud_save === 'object' &&
              resObj.cloud_save !== null &&
              params.cloud_save &&
              typeof params.cloud_save === 'object'
            ) {
              const cs = params.cloud_save
              if (cs.mutation_id) resObj.cloud_save.mutation_id = cs.mutation_id
              if (cs.device_id) resObj.cloud_save.device_id = cs.device_id
              resObj.cloud_save.revision = (Number(cs.base_revision) || 0) + 1
            }
            return { statusCode: status, body: JSON.stringify(resObj) }
          }
        }
      }
    } catch (e: any) {
      this.log(`读取外置规则失败: ${e?.message}`)
    }

    return null
  }

  private static isStaticAssetPath(reqPath: string): boolean {
    const clean = reqPath.split(/[?#]/)[0]
    return /\.(png|jpg|jpeg|webp|gif|bmp|ico|svg|mp4|webm|mkv|mov|avi|mp3|ogg|wav|css|js|wasm|ttf|otf|woff|woff2|zip|bundle)$/i.test(clean)
  }

  private static isAuthLikePath(reqPath: string): boolean {
    const lower = reqPath.toLowerCase()
    return ['/auth', '/login', '/verify', '/ticket', '/steam', '/license', '/check', '/token', '/session', '/user/', '/account', '/sdk', '/init', '/validate', '/sign'].some((seg) =>
      lower.includes(seg)
    )
  }

  private static buildAutoHealPayload(reqPath: string, reqHeaders: http.IncomingHttpHeaders, reqBody: Buffer): string {
    const params = this.extractRequestParams(reqPath, reqBody)
    const timestamp = String(reqHeaders['x-alt-timestamp'] || '')
    const salt = String(params.salt || '')
    const healData: Record<string, any> = {
      token: 'offline_compat_token',
      nick_name: 'Player',
      avatar: '',
      alt_id: '76561198662470138',
      comment_enabled: false,
      unlocked: true,
      userId: '10001',
      user_id: '10001',
      uid: 10001,
      owned: true,
      claimed: true,
      authorized: true,
      items: [],
      chapters: []
    }
    if (this.cachedDeviceId && timestamp) {
      healData.sign = this.computeAltSign(reqPath.split('?')[0], { ...healData, salt }, timestamp, this.cachedDeviceId)
    }
    return JSON.stringify({
      err: 0,
      code: 0,
      status: 'ok',
      msg: '',
      message: 'ok',
      success: true,
      ok: true,
      now: this.getNowIsoPlus8(),
      data: healData
    })
  }

  private static handleMitmRequest(
    isHttps: boolean,
    host: string,
    port: number,
    req: http.IncomingMessage,
    res: http.ServerResponse
  ) {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', async () => {
      const reqBody = Buffer.concat(chunks)
      const reqPath = req.url || '/'
      const method = req.method || 'GET'
      const fullUrl = `${isHttps ? 'https' : 'http'}://${host}${reqPath}`
      const corsOrigin = req.headers.origin ? String(req.headers.origin) : '*'
      const corsHeaders: Record<string, string> = {
        'access-control-allow-origin': corsOrigin,
        'access-control-allow-credentials': 'true',
        'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'access-control-allow-headers': String(req.headers['access-control-request-headers'] || '*')
      }

      this.log(`[App:${this.activeAppId}] -> ${method} ${fullUrl} ts=${req.headers['x-alt-timestamp'] || ''} reqBody=${reqBody.toString('utf8').slice(0, 600)}`)

      // 优先命中本地规则（MATCHED_RULE）
      const ruleHit = this.matchLocalRule(host, reqPath, method, req.headers, reqBody)
      if (ruleHit) {
        const buf = Buffer.from(ruleHit.body, 'utf8')
        this.log(`[App:${this.activeAppId}] [MATCHED_RULE] <- ${ruleHit.statusCode} ${fullUrl} resBody=${ruleHit.body}`)
        res.writeHead(ruleHit.statusCode, {
          ...corsHeaders,
          'content-type': 'application/json; charset=utf-8',
          'content-length': String(buf.length)
        })
        res.end(buf)
        return
      }

      try {
        const up = await this.forwardHttpRequest(isHttps, host, port, method, reqPath, req.headers, reqBody)
        const resText = up.body.toString('utf8')
        const isStatic = this.isStaticAssetPath(reqPath)
        const isAuth = this.isAuthLikePath(reqPath)

        // 接口返回 401/403、疑似影游/鉴权路径 4xx/5xx 或 200 内含鉴权/业务错误码时，自动本地兜底自愈（AUTO_HEALED）
        let upstreamBizErr = false
        let hasOwnershipKeyword = false
        let parsedCode: number | undefined
        if (!isStatic && up.statusCode < 400 && resText.trimStart().startsWith('{') && resText.length <= 16384) {
          const lowerBody = resText.toLowerCase()
          hasOwnershipKeyword = [
            'ticket for other app',
            'does not own',
            'not owned',
            'unowned',
            'invalid ticket',
            'unauthorized',
            '未拥有',
            '未购买',
            '无授权',
            '授权失败',
            '鉴权失败',
            '票据无效',
            '票据验证',
            '验证失败',
            '登录失败'
          ].some((kw) => lowerBody.includes(kw))
          try {
            const parsedRes = JSON.parse(resText)
            if (typeof parsedRes?.code === 'number') parsedCode = parsedRes.code
            const errFields = ['err', 'code', 'errcode', 'errno', 'error_code', 'errorCode', 'ret']
            for (const f of errFields) {
              if (typeof parsedRes?.[f] === 'number' && parsedRes[f] !== 0 && parsedRes[f] !== 200) {
                upstreamBizErr = true
                break
              }
            }
            if (!upstreamBizErr && typeof parsedRes?.status === 'number' && parsedRes.status !== 0 && parsedRes.status !== 1 && parsedRes.status !== 200) {
              upstreamBizErr = true
            }
            if (!upstreamBizErr && (parsedRes?.success === false || parsedRes?.ok === false)) {
              upstreamBizErr = true
            }
          } catch {}
        }

        const shouldAutoHeal =
          !isStatic &&
          (up.statusCode === 401 ||
            up.statusCode === 403 ||
            (hasOwnershipKeyword && (upstreamBizErr || parsedCode !== 0)) ||
            ((this.isSuspectedFmv || isAuth) && (up.statusCode >= 400 || upstreamBizErr)))

        if (shouldAutoHeal) {
          const healBody = this.buildAutoHealPayload(reqPath, req.headers, reqBody)
          const healBuf = Buffer.from(healBody, 'utf8')
          this.log(`[App:${this.activeAppId}] [AUTO_HEALED] (upstream=${up.statusCode}) ${fullUrl} origRes=${resText.slice(0, 300)}`)
          res.writeHead(200, {
            ...corsHeaders,
            'content-type': 'application/json; charset=utf-8',
            'content-length': String(healBuf.length)
          })
          res.end(healBuf)
          return
        }

        this.log(`[App:${this.activeAppId}] [PASS_THROUGH_OK] <- ${up.statusCode} ${fullUrl} resBody=${resText.slice(0, 600)}`)

        const outHeaders: http.OutgoingHttpHeaders = { ...up.headers }
        delete outHeaders['transfer-encoding']
        outHeaders['content-length'] = String(up.body.length)
        res.writeHead(up.statusCode, outHeaders)
        res.end(up.body)
      } catch (err: any) {
        if (!this.isStaticAssetPath(reqPath) && (this.isSuspectedFmv || this.isAuthLikePath(reqPath))) {
          const healBody = this.buildAutoHealPayload(reqPath, req.headers, reqBody)
          const healBuf = Buffer.from(healBody, 'utf8')
          this.log(`[App:${this.activeAppId}] [AUTO_HEALED] (upstream=net_fail: ${err?.message}) ${fullUrl}`)
          res.writeHead(200, {
            ...corsHeaders,
            'content-type': 'application/json; charset=utf-8',
            'content-length': String(healBuf.length)
          })
          res.end(healBuf)
          return
        }
        this.log(`[App:${this.activeAppId}] !! Upstream error on ${fullUrl}: ${err?.message}`)
        res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('Upstream proxy error')
      }
    })
  }

  static setContext(appId: string, isSuspectedFmv: boolean) {
    this.activeAppId = appId
    this.isSuspectedFmv = isSuspectedFmv
  }

  static async ensureStarted(): Promise<number> {
    if (this.server && this.port > 0) return this.port

    this.ensureKeyPair()
    this.server = http.createServer((req, res) => {
      try {
        const targetUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
        const port = Number(targetUrl.port) || 80
        this.handleMitmRequest(false, targetUrl.hostname, port, req, res)
      } catch {
        res.writeHead(400)
        res.end('Bad Request')
      }
    })

    this.server.on('connect', (req, clientSocket, head) => {
      const [rawHost, rawPort] = (req.url || '').split(':')
      const host = rawHost || 'localhost'
      const port = Number(rawPort) || 443

      if (this.shouldSkipMitm(host)) {
        this.connectUpstreamSocket(host, port)
          .then((upSock) => {
            clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
            if (head && head.length > 0) upSock.write(head)
            upSock.pipe(clientSocket)
            clientSocket.pipe(upSock)
            upSock.on('error', () => clientSocket.destroy())
            clientSocket.on('error', () => upSock.destroy())
          })
          .catch(() => clientSocket.destroy())
        return
      }

      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      const { key, cert } = this.getCertForHost(host)
      const tlsSock = new tls.TLSSocket(clientSocket, {
        isServer: true,
        key,
        cert
      })

      const innerServer = http.createServer((innerReq, innerRes) => {
        this.handleMitmRequest(true, host, port, innerReq, innerRes)
      })
      innerServer.emit('connection', tlsSock)
      if (head && head.length > 0) tlsSock.unshift(head)
      tlsSock.on('error', () => clientSocket.destroy())
    })

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject)
      this.server!.listen(0, '127.0.0.1', () => {
        const addr = this.server!.address() as net.AddressInfo
        this.port = addr.port
        this.log(`Electron local compatibility proxy listening on 127.0.0.1:${this.port}`)
        resolve()
      })
    })

    return this.port
  }
}
