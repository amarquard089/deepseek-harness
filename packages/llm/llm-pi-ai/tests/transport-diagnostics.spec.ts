import { describe, expect, it, vi } from 'vitest'
import type { FinishReason, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import { mapStopReason } from '../src/stream.ts'
import {
  acceptsCustomFetch,
  appendTransportDetail,
  createTransportRecorder,
  describeTransportFailure,
} from '../src/transport-diagnostics.ts'

/** Build the undici-style chain a rejected fetch leaves behind. */
function transportError(): TypeError {
  const socket = Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' })
  const refused = Object.assign(new Error('connect ECONNRESET 100.64.0.3:443'), {
    code: 'ECONNRESET',
    errno: -54,
    syscall: 'connect',
    address: '100.64.0.3',
    port: 443,
    cause: socket,
  })
  return Object.assign(new TypeError('fetch failed'), { cause: refused })
}

function finish(reason: FinishReason): StreamChunk {
  return { type: 'finish', reason }
}

function failedAssistant(errorMessage: string): AssistantMessage {
  return {
    role: 'assistant',
    content: [],
    api: 'openai-completions',
    provider: 'be-ai-cloud',
    model: 'BeAIVER-large',
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'error',
    errorMessage,
    timestamp: 1,
  }
}

describe('describeTransportFailure', () => {
  it('renders the cause chain the provider SDK flattens away', () => {
    const detail = describeTransportFailure(transportError())
    expect(detail).toContain('TypeError: fetch failed')
    expect(detail).toContain('code=ECONNRESET')
    expect(detail).toContain('syscall=connect')
    expect(detail).toContain('100.64.0.3:443')
    expect(detail).toContain('UND_ERR_SOCKET')
    expect(detail).not.toContain('\n')
  })

  it('does not repeat an identical layer and stops at a non-object cause', () => {
    const error = Object.assign(new Error('boom'), { cause: 'socket closed' })
    expect(describeTransportFailure(error)).toBe('Error: boom ← socket closed')
  })

  it('bounds the message it appends to a failure', () => {
    const long = Object.assign(new Error('x'.repeat(400)), { code: 'EPIPE' })
    const detail = describeTransportFailure(long)
    expect(detail.length).toBeLessThanOrEqual(240)
    expect(detail.endsWith('…')).toBe(true)
  })

  it('tolerates rejections that are not errors', () => {
    expect(describeTransportFailure(undefined)).toBe('')
    expect(describeTransportFailure('plain string')).toBe('plain string')
    expect(describeTransportFailure(42)).toBe('42')
  })
})

describe('createTransportRecorder', () => {
  it('passes the request through and records why it failed', async () => {
    const failure = transportError()
    const base = vi.fn().mockRejectedValue(failure)
    const onFailure = vi.fn()
    const recorder = createTransportRecorder({ fetch: base, onFailure })

    await expect(recorder.fetch('https://example.test/v1/chat/completions', { method: 'POST' }))
      .rejects.toBe(failure)
    expect(base).toHaveBeenCalledWith('https://example.test/v1/chat/completions', { method: 'POST' })
    expect(onFailure).toHaveBeenCalledTimes(1)
    expect(String(onFailure.mock.calls[0]?.[0])).toContain('code=ECONNRESET')

    expect(recorder.take()).toContain('100.64.0.3:443')
    expect(recorder.take()).toBeUndefined()
  })

  it('forgets a failure once any response arrives, so a retry cannot inherit it', async () => {
    const base = vi.fn()
      .mockRejectedValueOnce(transportError())
      .mockResolvedValueOnce(new Response('ok', { status: 200 }))
    const recorder = createTransportRecorder({ fetch: base })

    await expect(recorder.fetch('https://example.test/v1')).rejects.toBeInstanceOf(TypeError)
    await expect(recorder.fetch('https://example.test/v1')).resolves.toBeInstanceOf(Response)
    expect(recorder.take()).toBeUndefined()
  })

  it('records nothing when a rejection carries no detail', async () => {
    const recorder = createTransportRecorder({
      fetch: vi.fn().mockRejectedValue(Object.assign(new Error('') , { cause: undefined })),
    })
    await expect(recorder.fetch('https://example.test/v1')).rejects.toBeInstanceOf(Error)
    expect(recorder.take()).toBe('Error')
  })
})

describe('appendTransportDetail', () => {
  const failure = { message: 'Connection error.', code: 'TRANSPORT' as const }

  it('annotates the terminal failure once', () => {
    const chunk = finish({ kind: 'error', failure })
    const detail = 'TypeError: fetch failed — code=ECONNRESET syscall=connect'
    const annotated = appendTransportDetail(chunk, detail)
    expect(annotated).not.toBe(chunk)
    expect(annotated).toEqual({
      type: 'finish',
      reason: { kind: 'error', failure: { message: `Connection error. (${detail})`, code: 'TRANSPORT' } },
    })
    expect(appendTransportDetail(annotated, detail)).toBe(annotated)
  })

  it('leaves successful finishes, other chunks, and detail-less failures untouched', () => {
    const stop = finish({ kind: 'stop' })
    expect(appendTransportDetail(stop, 'code=ECONNRESET')).toBe(stop)
    const text: StreamChunk = { type: 'text-delta', index: 0, text: 'hi' }
    expect(appendTransportDetail(text, 'code=ECONNRESET')).toBe(text)
    const bare = finish({ kind: 'error', failure })
    expect(appendTransportDetail(bare, undefined)).toBe(bare)
    expect(appendTransportDetail(bare, '')).toBe(bare)
  })

  it('keeps the failure classified from the provider wording, not the annotation', () => {
    const reason = mapStopReason(failedAssistant(
      'Connection error. (TypeError: fetch failed — code=ECONNRESET syscall=connect 100.64.0.3:443)',
    ))
    expect(reason).toMatchObject({ kind: 'error', failure: { code: 'TRANSPORT' } })
  })
})

describe('acceptsCustomFetch', () => {
  it('skips the adapters that reject a caller-supplied fetch', () => {
    expect(acceptsCustomFetch('google-generative-ai')).toBe(false)
    expect(acceptsCustomFetch('google-vertex')).toBe(false)
  })

  it('keeps the recorder on every adapter that honors it', () => {
    expect(acceptsCustomFetch('openai-completions')).toBe(true)
    expect(acceptsCustomFetch('openai-responses')).toBe(true)
    expect(acceptsCustomFetch('anthropic-messages')).toBe(true)
  })
})
