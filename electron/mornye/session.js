const crypto = require('crypto')
const { validateURL } = require('./network')

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex')
const hmac = (key, value) => crypto.createHmac('sha256', key).update(value).digest('base64url')
function signedHeaders(config, record, method, url, body, now = Date.now(), nonce = crypto.randomBytes(16).toString('hex')) {
  const prefix = config.headerPrefix || 'X-Sig-'
  const timestamp = new Date(now).toISOString()
  const hash = sha256(body)
  const window = Math.floor(now / 1000 / (config.timeWindowSeconds || 300))
  const rolling = hmac(record.session_secret, `${window}:${record.session_id}`)
  const canonical = [config.schemeLabel || 'SPOTIFLAC-HMAC-V1', method.toUpperCase(), new URL(url).pathname, '', hash, timestamp, nonce, record.session_id, config.appVersion || 'ext-1.0', config.platform || 'extension'].join('\n')
  return Object.fromEntries(Object.entries({ Session: record.session_id, Timestamp: timestamp, Nonce: nonce, 'Body-SHA256': hash, Signature: hmac(rolling, canonical), 'App-Version': config.appVersion || 'ext-1.0', Platform: config.platform || 'extension' }).map(([key,value]) => [prefix + key,value]))
}
function retryAfterSeconds(response, contract = {}) {
  const headerEntry = Object.entries(response?.headers || {}).find(([k]) => k.toLowerCase() === 'retry-after')
  const raw = Array.isArray(headerEntry?.[1]) ? headerEntry[1][0] : headerEntry?.[1]
  if (raw != null) {
    const secs = Number(String(raw).trim())
    if (Number.isFinite(secs) && secs > 0) return Math.ceil(secs)
    const dateMs = Date.parse(String(raw))
    if (Number.isFinite(dateMs) && dateMs > Date.now()) return Math.ceil((dateMs - Date.now()) / 1000)
  }
  const fromBody = Number(contract.retry_after_seconds ?? contract.retry_after ?? 0)
  return Number.isFinite(fromBody) && fromBody > 0 ? Math.ceil(fromBody) : 0
}
function retryDelayMs(seconds, attempt = 0) {
  const backoff = 250 << Math.min(4, attempt)
  const jitter = Math.floor(Math.random() * Math.max(1, Math.floor(backoff / 4)))
  return Math.max(Math.min(120, Math.max(0, seconds)) * 1000, backoff) + jitter
}
function waitAbortable(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Cancelled'))
    const onAbort = () => { clearTimeout(timer); reject(new Error('Cancelled')) }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve() }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
class SignedSession {
  constructor(config, storage, network, owner) {
    this.config = config; this.storage = storage; this.network = network; this.owner = owner
    this.namespace = sha256([config.namespace || owner, config.baseUrl, config.appVersion || 'ext-1.0', config.platform || 'extension'].join('\n'))
    this.generation = 0
  }
  record() {
    const record = this.storage.read(this.namespace, 'session')
    if (!record.install_id) { record.install_id = crypto.randomBytes(16).toString('hex'); this.save(record) }
    return record
  }
  save(record) { this.storage.write(this.namespace, 'session', record) }
  usable(record) { return !!(record.session_id && record.session_secret && Date.parse(record.expires_at) > Date.now()) }
  endpoint(path) {
    const base = new URL(this.config.baseUrl)
    const url = new URL(`${base.href.replace(/\/$/, '')}/${String(path).replace(/^\/+/, '')}`)
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname.replace(/\/$/, '') + '/')) throw new Error('Signed-session path escaped its base URL')
    return url.href
  }
  status() {
    const record = this.record()
    return { authenticated: this.usable(record) && !this.blocked, verification_required: !!this.pending, expires_at: record.expires_at || '', session_id: record.session_id || '', install_id: record.install_id, app_version: this.config.appVersion || 'ext-1.0', platform: this.config.platform || 'extension', auth_url: this.pending?.url || '' }
  }
  clear() { const record = this.record(); this.generation++; this.save({ install_id: record.install_id }); this.pending = null; this.blocked = false; this.lastTicket = null; return { success: true } }
  verification() { return { ok: false, needsVerification: true, error: 'VERIFY_REQUIRED', auth_url: this.pending?.url || '', open_auth_url: this.pending?.url || '' } }
  async bootstrap(signal) {
    if (this.flight) return this.flight
    this.flight = (async () => {
      const generation = this.generation, record = this.record()
      const url = new URL(this.endpoint(this.config.endpoints?.bootstrap || '/bootstrap'))
      url.searchParams.set('app_version', this.config.appVersion || 'ext-1.0'); url.searchParams.set('install_id', record.install_id)
      const started = Date.now()
      let response
      for (let attempt = 0; attempt < 3; attempt++) {
        response = await this.network.jsonResponse(url.href, { signal })
        if (response.status !== 429) break
        let contract = {}; try { contract = JSON.parse(response.body) } catch {}
        const code = String(contract.code || '').toUpperCase()
        const busy = code === 'V2_BUSY' && (!contract.origin || String(contract.origin).toLowerCase() === 'gateway') && contract.retryable !== false && (!contract.retry_mode || String(contract.retry_mode).toLowerCase() === 'same_operation')
        const delayMs = retryDelayMs(retryAfterSeconds(response, contract), attempt)
        if (!busy || attempt >= 2 || Date.now() - started + delayMs >= 25000) break
        await waitAbortable(delayMs, signal)
      }
      if (!response.ok) throw new Error(`Signed-session bootstrap returned HTTP ${response.status}`)
      const body = JSON.parse(response.body)
      if (generation !== this.generation) throw new Error('Session changed during authentication')
      if (body.session_id && body.session_secret && body.expires_at) { this.save({ ...record, ...body }); this.pending = null; this.blocked = false; return true }
      let authUrl = body.auth_url || body.challenge_url
      let state = crypto.randomBytes(24).toString('base64url')
      if (!authUrl && body.challenge_id) {
        const challenge = new URL(this.endpoint(this.config.endpoints?.challenge || '/challenge'))
        const callback = new URL(this.config.callbackUrl || 'mornye://session-grant')
        callback.searchParams.set('cb_version', 'v2grant'); callback.searchParams.set('state', state)
        challenge.searchParams.set('id', body.challenge_id)
        challenge.searchParams.set('cb', callback.href)
        authUrl = challenge.href
      }
      const challenge = validateURL(authUrl, this.network.permissions)
      const nested = challenge.searchParams.get('cb') || challenge.searchParams.get('callback_url') || challenge.searchParams.get('redirect_uri')
      const nestedState = nested ? new URL(nested).searchParams.get('state') : ''
      state = challenge.searchParams.get('state') || nestedState || state
      if (!challenge.searchParams.get('state') && !nestedState) challenge.searchParams.set('state', state)
      this.pending = { url: challenge.href, state, createdAt: Date.now() }
      return false
    })().finally(() => { this.flight = null })
    return this.flight
  }
  async completeGrant(grant, signal) {
    grant ||= this.pendingGrant
    if (!grant) throw new Error('No pending verification grant')
    if (this.exchange) return this.exchange
    this.exchange = (async () => {
      const generation = this.generation, record = this.record()
      let response
      for (let attempt = 0; attempt < 3; attempt++) {
        response = await this.network.jsonResponse(this.endpoint(this.config.endpoints?.exchange || '/session/exchange'), {
          method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ grant, install_id: record.install_id, app_version: this.config.appVersion || 'ext-1.0', platform: this.config.platform || 'extension' }),
        })
        if (response.status !== 429) break
        let contract = {}; try { contract = JSON.parse(response.body) } catch {}
        const code = String(contract.code || '').toUpperCase()
        const retry = retryAfterSeconds(response, contract)
        const busy = code === 'V2_BUSY' && (!contract.origin || String(contract.origin).toLowerCase() === 'gateway') && contract.retryable !== false && (!contract.retry_mode || String(contract.retry_mode).toLowerCase() === 'same_operation')
        if (!busy || retry >= 30 || attempt >= 2) break
        await waitAbortable(retryDelayMs(retry, attempt), signal)
      }
      if (!response.ok) throw new Error(`Session exchange returned HTTP ${response.status}`)
      const body = JSON.parse(response.body)
      if (!body.session_id || !body.session_secret || !body.expires_at) throw new Error('Session exchange omitted its session fields')
      if (generation !== this.generation) throw new Error('Session changed during authentication')
      this.save({ ...record, session_id: body.session_id, session_secret: body.session_secret, expires_at: body.expires_at, ...(body.refresh_after ? { refresh_after: body.refresh_after } : {}) })
      this.pending = null; this.pendingGrant = null; this.blocked = false
      return { success: true }
    })().finally(() => { this.exchange = null })
    return this.exchange
  }
  async callback(raw, signal) {
    let url = new URL(raw)
    if (url.searchParams.get('cb')) url = new URL(url.searchParams.get('cb'))
    const callbacks = this.config.callbackUrl
      ? [new URL(this.config.callbackUrl)]
      : [new URL('mornye://session-grant'), new URL('spotiflac://session-grant')]
    const validCallback = callbacks.some(expected =>
      url.protocol === expected.protocol &&
      url.host === expected.host &&
      url.pathname === expected.pathname
    )
    if (!validCallback || !this.pending || Date.now() - this.pending.createdAt > 180000 || !url.searchParams.get('state') || url.searchParams.get('state') !== this.pending.state) throw new Error('Invalid or expired verification callback')
    this.pendingGrant = url.searchParams.get('grant') || url.searchParams.get('code')
    return this.completeGrant(undefined, signal)
  }
  refreshDue(record) {
    if (!this.config.endpoints?.refresh || !this.usable(record)) return false
    const refreshAfter = Date.parse(record.refresh_after || '')
    if (Number.isFinite(refreshAfter)) return Date.now() >= refreshAfter
    return Date.parse(record.expires_at) - Date.now() <= 3600000
  }
  async refresh(record, signal) {
    if (!this.refreshDue(record)) return
    if (this.refreshing) return this.refreshing
    this.refreshing = (async () => {
      const generation = this.generation
      const response = await this.request(record, 'POST', this.config.endpoints.refresh, JSON.stringify({ install_id: record.install_id }), {}, signal)
      if (!response.ok) return
      const next = JSON.parse(response.body)
      if (generation === this.generation && this.record().session_id === record.session_id) this.save({ ...record, ...Object.fromEntries(['session_id', 'session_secret', 'expires_at', 'refresh_after'].filter(k => next[k]).map(k => [k,next[k]])) })
    })().finally(() => { this.refreshing = null })
    return this.refreshing
  }
  request(record, method, path, body, headers, signal) {
    const url = this.endpoint(path)
    return this.network.jsonResponse(url, { method: method.toUpperCase(), body, signal, headers: { 'Content-Type': 'application/json', ...headers, ...signedHeaders(this.config, record, method, url, body) } })
  }
  async signedFetch(method, path, body = '', headers = {}, signal) {
    try {
      const upperMethod = String(method || 'GET').trim().toUpperCase()
      const ticketHeaderName = `${this.config.headerPrefix || 'X-Sig-'}Ticket`.toLowerCase()
      const requestHeaders = { ...(headers || {}) }
      const ticketKey = Object.keys(requestHeaders).find(k => k.toLowerCase() === ticketHeaderName)
      const isTicketMint = upperMethod === 'POST' && !!this.config.endpoints?.tickets && path === this.config.endpoints.tickets
      let record = this.record()
      if (!this.usable(record) || this.blocked) {
        if (!await this.bootstrap(signal)) return this.verification()
        record = this.record()
      }
      if (!ticketKey) {
        await this.refresh(record, signal).catch(() => {})
        record = this.record()
      }
      const started = Date.now()
      let providerRetries = 0, sessionRetries = 0, ticketReplaced = false
      for (;;) {
        const response = await this.request(record, upperMethod, path, body, requestHeaders, signal)
        if (isTicketMint && response.status === 200) {
          try {
            const parsed = JSON.parse(response.body)
            const id = parsed.ticket_id || parsed.ticket
            if (typeof id === 'string' && id) this.lastTicket = { id, body, sessionId: record.session_id }
          } catch {}
        }
        let contract = {}; try { contract = JSON.parse(response.body) } catch {}
        const code = String(contract.code || '').toUpperCase()
        const origin = String(contract.origin || '').toLowerCase()
        const action = String(contract.action || '').toLowerCase()
        const retryMode = String(contract.retry_mode || '').toLowerCase()
        const retrySecs = retryAfterSeconds(response, contract)

        const replaceTicket = response.status === 403 && code === 'TICKET_INVALID' && contract.retryable === true && (!origin || origin === 'gateway') && (!retryMode || retryMode === 'same_operation')
        if (replaceTicket && !ticketReplaced && upperMethod === 'POST' && ticketKey && this.config.endpoints?.tickets && this.lastTicket?.sessionId === record.session_id) {
          const delayMs = retryDelayMs(retrySecs, 0)
          if (Date.now() - started + delayMs < 50000) {
            await waitAbortable(delayMs, signal)
            const replacement = await this.request(record, 'POST', this.config.endpoints.tickets, this.lastTicket.body, {}, signal)
            if (replacement.status === 200) {
              let nextTicket = ''
              try { const parsed = JSON.parse(replacement.body); nextTicket = parsed.ticket_id || parsed.ticket || '' } catch {}
              if (nextTicket && nextTicket !== this.lastTicket.id) {
                this.lastTicket = { id: nextTicket, body: this.lastTicket.body, sessionId: record.session_id }
                requestHeaders[ticketKey] = nextTicket
                ticketReplaced = true
                continue
              }
            }
          }
        }

        const busy = response.status === 429 && code === 'V2_BUSY' && (!origin || origin === 'gateway') && contract.retryable !== false && (!retryMode || retryMode === 'same_operation')
        const providerRetry = response.status === 503 && origin === 'provider' && code === 'PROVIDER_UNAVAILABLE' && contract.retryable === true && retryMode === 'same_operation'
        if (busy || providerRetry) {
          const delayMs = retryDelayMs(retrySecs, providerRetries)
          if (providerRetries < (busy ? 4 : 2) && Date.now() - started + delayMs < 50000) {
            providerRetries++
            await waitAbortable(delayMs, signal)
            continue
          }
        }

        const reset = response.status === 401 && origin === 'gateway' && code === 'SESSION_INVALID' && action === 'bootstrap_session'
        const verify = response.status === 428 && origin === 'gateway' && code === 'VERIFY_REQUIRED' && action === 'verify'
        if ((reset || verify) && sessionRetries < 1) {
          sessionRetries++
          if (reset) this.clear(); else this.blocked = true
          if (!await this.bootstrap(signal)) return this.verification()
          record = this.record()
          if (!ticketKey) continue
        }

        return { ...response, ...(code ? { error_code: code, error_origin: origin, error_action: action, retry_after_seconds: retrySecs } : {}) }
      }
    } catch (error) { return { ok: false, error: error.message } }
  }
}
module.exports = { SignedSession, signedHeaders }
