/**
 * Transport diagnostics for pi-ai HTTP failures.
 *
 * pi-ai reports a failed request as a terminal `error` stream event carrying
 * only `errorMessage`, which it derives from the caught error's `message`. The
 * provider SDKs replace that message with a fixed `Connection error.` for any
 * rejected fetch, and the actionable detail — undici's `SocketError`, `code`,
 * `errno`, `syscall`, the address that failed — survives only on the error's
 * `cause` chain, which pi-ai discards before the Harness ever sees it. A retry
 * event could therefore say that a call failed, but never why.
 *
 * This module closes that gap without patching pi-ai: the adapter passes its own
 * {@link TransportRecorder.fetch} through pi-ai's `SimpleStreamOptions.fetch`,
 * records the cause chain of every rejected request, and appends the recorded
 * detail to the terminal failure message before the chunk leaves the adapter.
 * The detail then reaches retry events, session logs, and the UI, while the retry
 * policy keeps classifying the failure from the provider's own wording.
 *
 * @module dsh-llm-pi-ai/transport-diagnostics
 */

import type { StreamChunk } from '@deepseek-ai/dsh-llm'

/** Longest detail kept on one failure message. */
const MAX_DETAIL_LENGTH = 240

/** Deepest `cause` link followed before the chain is considered unbounded. */
const MAX_CAUSE_DEPTH = 4

/**
 * pi-ai adapters that build their own transport and reject a caller-supplied
 * `fetch` outright ("Custom fetch is not supported by …"), so a recorder must
 * stay out of their request options.
 */
const ADAPTERS_WITHOUT_CUSTOM_FETCH: ReadonlySet<string> = new Set([
  'google-generative-ai',
  'google-vertex',
])

/**
 * Whether one pi-ai API accepts a caller-supplied `fetch`.
 * @param api - pi-ai API id of the routed model.
 * @returns false for the adapters that raise instead of honoring it.
 */
export function acceptsCustomFetch(api: string): boolean {
  return !ADAPTERS_WITHOUT_CUSTOM_FETCH.has(api)
}

/**
 * Read one string property from an error-like object without narrowing casts.
 * @param source - object the property is read from.
 * @param key - property name.
 * @returns the value when it is a non-empty string.
 */
function readString(source: object, key: string): string | undefined {
  const value: unknown = Reflect.get(source, key)
  return typeof value === 'string' && value !== '' ? value : undefined
}

/**
 * Read one numeric property from an error-like object.
 * @param source - object the property is read from.
 * @param key - property name.
 * @returns the value when it is a number.
 */
function readNumber(source: object, key: string): number | undefined {
  const value: unknown = Reflect.get(source, key)
  return typeof value === 'number' ? value : undefined
}

/**
 * Render a rejection reason that is not an object, without relying on the
 * default `Object` stringification.
 * @param value - primitive rejection reason.
 * @returns its readable form.
 */
function renderPrimitive(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return `${value}`
  if (typeof value === 'symbol') return value.toString()
  if (typeof value === 'function') return `[function ${value.name === '' ? 'anonymous' : value.name}]`
  if (value === undefined) return 'undefined'
  if (value === null) return 'null'
  return '[object]'
}

/**
 * Render one error (and its `cause` chain) as a single readable line.
 * @param error - rejection reason captured at the fetch boundary.
 * @returns a bounded, human-readable description of the failure.
 */
export function describeTransportFailure(error: unknown): string {
  const parts: string[] = []
  let current: unknown = error
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current !== null && current !== undefined; depth += 1) {
    if (typeof current !== 'object') {
      parts.push(renderPrimitive(current))
      break
    }
    const name = readString(current, 'name')
    const message = readString(current, 'message')
    const code = readString(current, 'code')
    const syscall = readString(current, 'syscall')
    const address = readString(current, 'hostname') ?? readString(current, 'address')
    const port = readNumber(current, 'port')
    const head = [name, message].filter(part => part !== undefined).join(': ')
    const endpoint = address === undefined ? '' : `${address}${port === undefined ? '' : `:${port}`}`
    const tail = [
      code === undefined ? '' : `code=${code}`,
      syscall === undefined ? '' : `syscall=${syscall}`,
      endpoint,
    ].filter(part => part !== '').join(' ')
    const line = [head, tail].filter(part => part !== '').join(' — ')
    if (line !== '' && !parts.includes(line)) parts.push(line)
    current = Reflect.get(current, 'cause')
  }
  const detail = parts.join(' ← ')
  return detail.length > MAX_DETAIL_LENGTH ? `${detail.slice(0, MAX_DETAIL_LENGTH - 1)}…` : detail
}

/**
 * Append recorded transport detail to a terminal failure chunk.
 *
 * Only `error` finishes carry a failure, only the first annotation of a chunk is
 * kept, and a chunk without recorded detail passes through untouched — so a
 * provider-level failure that never touched the network keeps its own message.
 *
 * @param chunk - chunk produced by the pi-ai translation.
 * @param detail - detail recorded for this request, when a request failed.
 * @returns the chunk itself, or a copy carrying the detail.
 */
export function appendTransportDetail(chunk: StreamChunk, detail: string | undefined): StreamChunk {
  if (detail === undefined || detail === '' || chunk.type !== 'finish') return chunk
  const { reason } = chunk
  if (reason.kind !== 'error' || reason.failure.message.includes(detail)) return chunk
  return {
    ...chunk,
    reason: { ...reason, failure: { ...reason.failure, message: `${reason.failure.message} (${detail})` } },
  }
}

/** Options for {@link createTransportRecorder}. */
export interface TransportRecorderOptions {
  /** Base implementation to delegate to; defaults to the ambient `fetch`. */
  fetch?: typeof fetch
  /** Observe each failure as it is recorded, for host logging. */
  onFailure?: (detail: string) => void
}

/** Per-request record of what the socket did, shared with pi-ai's fetch. */
export interface TransportRecorder {
  /** Implementation to hand to pi-ai as the request's `fetch`. */
  readonly fetch: typeof fetch
  /** Detail of the latest failed request, cleared. */
  take(): string | undefined
}

/**
 * Build a recorder whose `fetch` remembers why the last request failed.
 *
 * The record is cleared as soon as any response arrives, so a request that
 * failed and was retried successfully cannot annotate the successful attempt's
 * finish.
 *
 * @param options - base fetch and failure observer.
 * @returns the recorder to pass into pi-ai's stream options.
 */
export function createTransportRecorder(options: TransportRecorderOptions = {}): TransportRecorder {
  const base = options.fetch ?? globalThis.fetch
  let pending: string | undefined
  const recordingFetch: typeof fetch = async (input, init) => {
    try {
      const response = await base(input, init)
      pending = undefined
      return response
    } catch (error) {
      const detail = describeTransportFailure(error)
      pending = detail === '' ? undefined : detail
      if (pending !== undefined) options.onFailure?.(pending)
      throw error
    }
  }
  return {
    fetch: recordingFetch,
    take: () => {
      const detail = pending
      pending = undefined
      return detail
    },
  }
}
