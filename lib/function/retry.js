/**
 * retry.js — fallback & retry system untuk operasi network yang rentan timeout
 * (ETIMEDOUT, ENETUNREACH, QUERYTIMEOUT, ECONNRESET, 5xx, dll).
 *
 * Jumlah retry DARI CONFIG (Settings.autoretry, default 5) — ga hardcode.
 * Tiap retry log: 🔄 Auto Retry <label> x<n>. Pas retry habis → log error.
 */

import { getConfig } from '../handler/session-config.js'
import { logAutoRetry, logError } from '../handler/log.js'

// baca Settings.autoretry dari config session aktif (fallback 5)
function cfgRetries() {
    const n = Number(getConfig()?.ConfigBot?.Settings?.autoretry)
    return Number.isFinite(n) && n > 0 ? n : 5
}

export async function withRetry(fn, {
    maxRetries,          // default: config Settings.autoretry (ga hardcode)
    delayMs = 1500,
    backoff = 1.5,
    label = 'operation',
    onRetry = null,
    shouldRetry = (err) => {
        const msg = String(err?.message || err?.code || err || '').toLowerCase()
        const subMsgs = err instanceof AggregateError && Array.isArray(err.errors)
            ? err.errors.map(e => String(e?.message || e?.code || e)).join(' ').toLowerCase()
            : ''
        const full = `${msg} ${subMsgs}`
        return full.includes('timeout') ||
               full.includes('comms') ||
               full.includes('etimedout') ||
               full.includes('enetwork') ||
               full.includes('enetunreach') ||
               full.includes('econnreset') ||
               full.includes('econnrefused') ||
               full.includes('ehostunreach') ||
               full.includes('epipe') ||
               full.includes('socket closed') ||
               full.includes('network') ||
               full.includes('querytimeout') ||
               full.includes('504') ||
               full.includes('502') ||
               full.includes('503') ||
               full.includes('rate-overlimit') ||
               full.includes('stream_failure') ||
               full.includes('not connected')
    }
} = {}) {
    // resolve retry count: explicit > config > 5
    const max = (Number.isFinite(maxRetries) && maxRetries > 0) ? maxRetries : cfgRetries()
    let lastErr
    let curDelay = delayMs

    for (let attempt = 1; attempt <= max; attempt++) {
        try {
            return await fn(attempt)
        } catch (err) {
            lastErr = err
            // retry habis ATAU error ga layak retry → lempar (log error kalo retry abis)
            if (attempt === max || !shouldRetry(err)) {
                if (attempt === max && shouldRetry(err)) {
                    // semua percobaan habis karena error retryable → log error
                    logError(`AutoRetry habis (${label})`, err)
                }
                throw err
            }
            if (onRetry) {
                try { onRetry(attempt, err) } catch {}
            } else {
                // 🔄 Auto Retry <label> x<attempt>
                logAutoRetry(label, attempt)
            }
            await new Promise(r => setTimeout(r, curDelay))
            curDelay = Math.round(curDelay * backoff)
        }
    }
    throw lastErr
}
