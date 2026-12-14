/** A failed HTTP exchange must keep the socket cause pi-ai flattens away. */
import { describe, expect, it } from 'vitest'
import type { FinishReason, StreamChunk } from '@deepseek-ai/dsh-llm'
import { PiAiAdapter } from '../src/adapter.ts'
import { resolveProfiles } from '../src/config.ts'
import { memoryAuth } from './auth-double.ts'

/** Port with no listener: connecting fails immediately and deterministically. */
const DEAD_ENDPOINT = 'http://127.0.0.1:59999/v1'

function deadGatewayAdapter(onTransportFailure?: (detail: { provider: string; model: string; detail: string }) => void): PiAiAdapter {
  return new PiAiAdapter({
    profiles: () => resolveProfiles({
      'dead-gateway': {
        api: 'openai-completions',
        baseURL: DEAD_ENDPOINT,
        models: [{ id: 'dead-model', contextWindow: 8192, maxTokens: 512 }],
      },
    }),
    resolveApiKey: () => Promise.resolve('test-key'),
    auth: memoryAuth(),
    ...onTransportFailure === undefined ? {} : { onTransportFailure },
  })
}

async function drain(adapter: PiAiAdapter): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = []
  for await (const chunk of adapter.stream({
    provider: 'dead-gateway',
    model: 'dead-model',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }], source: { kind: 'user' }, id: 'm1' as never }],
  })) chunks.push(chunk)
  return chunks
}

/** Narrow the terminal chunk to its finish reason. */
function finishOf(chunks: StreamChunk[]): FinishReason {
  const last = chunks.at(-1)
  if (last?.type !== 'finish') throw new Error(`expected a finish chunk, got ${last?.type ?? 'nothing'}`)
  return last.reason
}

describe('transport diagnostics on an unreachable endpoint', () => {
  it('keeps the socket cause on the terminal failure instead of a bare provider message', async () => {
    const reason = finishOf(await drain(deadGatewayAdapter()))

    expect(reason).toMatchObject({ kind: 'error', failure: { code: 'TRANSPORT' } })
    if (reason.kind !== 'error') throw new Error('expected an error finish')
    // The provider SDK's own wording survives, so classification and retry policy
    // stay untouched, and the recorded cause is appended after it.
    expect(reason.failure.message).toMatch(/^Connection error\. \(.+/)
    expect(reason.failure.message).toMatch(/ECONNREFUSED|ECONNRESET|socket hang up/)
    expect(reason.failure.message).toContain('59999')
  })

  it('reports the same detail to the configured observer for host logging', async () => {
    const seen: string[] = []
    await drain(deadGatewayAdapter(detail => seen.push(`${detail.provider}/${detail.model}: ${detail.detail}`)))

    expect(seen).toHaveLength(1)
    expect(seen[0]).toContain('dead-gateway/dead-model')
    expect(seen[0]).toMatch(/ECONNREFUSED|ECONNRESET/)
  })

  it('does not annotate a failure that never reached the network', async () => {
    const adapter = new PiAiAdapter({
      profiles: () => resolveProfiles({
        'dead-gateway': {
          api: 'openai-completions',
          baseURL: DEAD_ENDPOINT,
          models: [{ id: 'dead-model', contextWindow: 8192, maxTokens: 512 }],
        },
      }),
      resolveApiKey: () => Promise.reject(new Error('credential reference missing')),
      auth: memoryAuth(),
    })

    await expect(drain(adapter)).rejects.toThrow('credential reference missing')
  })
})
