/**
 * Isomorphic AI core — shared by the server route (POST /api/ai) and the
 * device transport's direct-to-provider client (src/lib/device-ai.ts).
 *
 * Everything here is runtime-agnostic: no Node APIs, no DOM, no Prisma —
 * just fetch + timers, so the exact same prompt assembly runs on the server
 * and inside the standalone APK. The route keeps only the parts that touch
 * its database (resolving a chatId into transcript lines) and the built-in
 * provider fallback; the device client keeps only the key lookup.
 *
 * Keys are supplied by the user and sent directly to the selected provider;
 * they are never stored server-side or included in an error message.
 */

import {
  getProvider,
  normalizeAiConfig,
  type AiConfig,
} from './ai-providers'

/** Modes shared by both transports. */
export type AiMode = 'translate' | 'explain' | 'reply' | 'summarize' | 'ask'

/* ---- Tuning constants (kept in lockstep with the route's old values) ---- */

export const MAX_TEXT = 4000
export const GEMINI_TIMEOUT_MS = 12_000
export const MAX_CONTEXT_MESSAGE_CHARS = 400
export const MAX_SUMMARY_INPUT_CHARS = 6000
export const MAX_ASK_TRANSCRIPT_CHARS = 8000
export const MAX_ASK_QUESTION_CHARS = 500
export const MAX_ASK_HISTORY = 6
export const MAX_ASK_TURN_CHARS = 1000

export const TRANSLATE_PROMPT =
  "You are a translation engine. Detect the language of the user's text and translate it into English. Reply with ONLY the translated text — no quotes, no explanations, no language name. If the text is already English, improve clarity slightly and return it."

export const EXPLAIN_PROMPT =
  'You help someone understand a chat message. In at most 120 words, explain what the message means: its intent/tone, any slang, abbreviations, cultural references or implied meaning. Be direct and friendly. Reply in plain text without markdown headers.'

export const SUMMARIZE_PROMPT =
  'You summarize WhatsApp chats into a punchy TL;DR. Use EXACTLY this plain-text format (no markdown, no extra lines):\n' +
  'Overview: one or two sentences about what this conversation is about.\n' +
  '• one short bullet point (up to 6 bullets — key moments, topics, plans or decisions)\n' +
  'Verdict: one fun, punchy one-liner about the chat.\n' +
  "Write in the chat's own language, keep a casual tone, and never invent facts."

export const ASK_PROMPT =
  'You answer questions about an imported WhatsApp chat transcript. Be concise and factual, use only the transcript, refer to people by their sender names, and say clearly when the transcript does not contain the answer.'

/** Short placeholder shown in the transcript for media-only messages. */
export const MEDIA_LABELS: Record<string, string> = {
  image: '[photo]',
  video: '[video]',
  gif: '[GIF]',
  audio: '[voice note]',
  sticker: '[sticker]',
  document: '[document]',
  contact: '[contact card]',
  location: '[location]',
  poll: '[poll]',
  media: '[media]',
  deleted: '[deleted message]',
}

/** Error carrying a user-facing message from prompt validation / the provider. */
export class AiError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AiError'
  }
}

/** Visible text of a message; media-only messages get a short placeholder. */
export function messageText(body: string, type: string): string {
  const trimmed = body.trim()
  if (trimmed) return trimmed.slice(0, MAX_CONTEXT_MESSAGE_CHARS)
  return `[${type === 'text' ? 'message' : type}]`
}

/** One "Name: text" transcript line for the summarize/ask modes. */
export function transcriptLine(m: {
  sender: string | null
  body: string
  type: string
}): string {
  const body = m.body.trim()
  const content = body
    ? body.slice(0, MAX_CONTEXT_MESSAGE_CHARS)
    : (MEDIA_LABELS[m.type] ?? `[${m.type || 'message'}]`)
  const name = m.sender?.trim() || 'Unknown'
  return `${name}: ${content}`
}

/**
 * Sanitized context lines from the device transport (null when absent):
 * string-only, each capped at 400 chars, at most 400 lines.
 */
export function sanitizeContextLines(raw: unknown): string[] | null {
  return Array.isArray(raw)
    ? raw
        .filter((l): l is string => typeof l === 'string')
        .map((l) => l.slice(0, MAX_CONTEXT_MESSAGE_CHARS))
        .slice(0, 400)
    : null
}

/** Sanitized persona name (null when absent/blank), capped at 80 chars. */
export function sanitizePersona(raw: unknown): string | null {
  return typeof raw === 'string' && raw.trim()
    ? raw.trim().slice(0, 80)
    : null
}

/**
 * Validated prior Q/A pairs for the 'ask' mode: well-formed objects only,
 * strings capped, keeping at most the last 6 pairs.
 */
export function sanitizeAskHistory(raw: unknown): { q: string; a: string }[] {
  if (!Array.isArray(raw)) return []
  const pairs: { q: string; a: string }[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const q = (entry as { q?: unknown }).q
    const a = (entry as { a?: unknown }).a
    if (typeof q !== 'string' || typeof a !== 'string' || !q.trim()) continue
    pairs.push({
      q: q.trim().slice(0, MAX_ASK_TURN_CHARS),
      a: a.trim().slice(0, MAX_ASK_TURN_CHARS),
    })
  }
  return pairs.slice(-MAX_ASK_HISTORY)
}

/* ------------------------------------------------------------------ */
/* Prompt builders — one per mode, all operating on resolved inputs     */
/* ------------------------------------------------------------------ */

export interface BuiltPrompt {
  systemPrompt: string
  userText: string
}

/** 'translate' / 'explain' — plain text in, no transcript. */
export function buildTextPrompt(mode: 'translate' | 'explain', text: unknown): BuiltPrompt {
  if (typeof text !== 'string' || !text.trim()) {
    throw new AiError('Field "text" must be a non-empty string')
  }
  if (text.length > MAX_TEXT) {
    throw new AiError(`Field "text" must be at most ${MAX_TEXT} characters`)
  }
  return { systemPrompt: mode === 'translate' ? TRANSLATE_PROMPT : EXPLAIN_PROMPT, userText: text.trim() }
}

/**
 * 'reply' — persona + the last transcript line. Both transports resolve
 * these before calling (server: DB → messageText; device: context lines).
 */
export function buildReplyPrompt(persona: string, lastLine: string): BuiltPrompt {
  return {
    systemPrompt: `You are ${persona} in a casual WhatsApp chat. Reply naturally to the last message as ${persona} would — match the chat's language, tone and energy. Keep it under 40 words. Output ONLY the reply text.`,
    userText: lastLine || '…',
  }
}

/**
 * 'summarize' — chronological transcript lines (oldest first, newest last),
 * oldest lines dropped first when over the input budget.
 */
export function buildSummarizePrompt(lines: string[]): BuiltPrompt {
  if (lines.length === 0) {
    throw new AiError('This chat has no messages to summarize yet')
  }
  let trimmed = [...lines]
  let transcript = trimmed.join('\n')
  while (transcript.length > MAX_SUMMARY_INPUT_CHARS && trimmed.length > 1) {
    trimmed.shift()
    transcript = trimmed.join('\n')
  }
  return {
    systemPrompt: SUMMARIZE_PROMPT,
    userText: `Summarize this WhatsApp chat:\n\n${transcript}`,
  }
}

/**
 * 'ask' — question + chronological transcript lines + optional prior turns.
 * Over-budget transcripts keep the most recent context.
 */
export function buildAskPrompt(
  lines: string[],
  question: unknown,
  history: unknown
): BuiltPrompt {
  if (typeof question !== 'string' || !question.trim()) {
    throw new AiError('Field "question" must be a non-empty string')
  }
  if (question.length > MAX_ASK_QUESTION_CHARS) {
    throw new AiError(
      `Field "question" must be at most ${MAX_ASK_QUESTION_CHARS} characters`
    )
  }
  if (lines.length === 0) {
    throw new AiError('This chat has no messages to ask about yet')
  }
  let transcript = lines.join('\n')
  if (transcript.length > MAX_ASK_TRANSCRIPT_CHARS) {
    transcript = transcript.slice(-MAX_ASK_TRANSCRIPT_CHARS)
  }
  let askContext = `Chat transcript (oldest first, most recent last):\n\n${transcript}`
  const priorTurns = sanitizeAskHistory(history)
  if (priorTurns.length > 0) {
    askContext +=
      '\n\nEarlier turns of this conversation (oldest first):\n' +
      priorTurns.map((t) => `Q: ${t.q}\nA: ${t.a}`).join('\n')
  }
  return { systemPrompt: `${ASK_PROMPT}\n\n${askContext}`, userText: question.trim() }
}

/* ------------------------------------------------------------------ */
/* Provider calls — identical for server passthrough + direct device   */
/* ------------------------------------------------------------------ */

interface GeminiResponse {
  candidates?: {
    content?: {
      parts?: { text?: unknown }[]
    }
  }[]
}

interface ChatCompletionResponse {
  choices?: { message?: { content?: unknown } }[]
}

interface AnthropicResponse {
  content?: { type?: unknown; text?: unknown }[]
}

interface ProviderRequest {
  url: string
  headers: Record<string, string>
  body: Record<string, unknown>
}

/** Build the wire request for one provider. Keys go where that provider
 *  expects them: in the URL for Gemini, in a header for the others. */
function buildProviderRequest(
  config: AiConfig,
  systemPrompt: string,
  userText: string
): ProviderRequest {
  const provider = getProvider(config.provider)
  const model = config.model || provider.defaultModel
  const baseUrl = (config.baseUrl || provider.baseUrl || '').replace(/\/+$/, '')

  if (config.provider === 'gemini') {
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.key)}`,
      headers: { 'Content-Type': 'application/json' },
      body: {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userText }] }],
        generationConfig: { temperature: 0.7 },
      },
    }
  }

  if (config.provider === 'anthropic') {
    return {
      url: `${baseUrl}/messages`,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.key,
        'anthropic-version': '2023-06-01',
      },
      body: {
        model,
        max_tokens: 2048,
        system: systemPrompt,
        messages: [{ role: 'user', content: userText }],
      },
    }
  }

  // OpenAI and OpenRouter share the chat-completions wire format.
  return {
    url: `${baseUrl}/chat/completions`,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.key}`,
    },
    body: {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userText },
      ],
      temperature: 0.7,
    },
  }
}

/** Extract visible text for each provider, or '' when the shape is wrong. */
function responseText(providerId: AiConfig['provider'], data: unknown): string {
  if (providerId === 'gemini') {
    const gemini = data as GeminiResponse | null
    return (gemini?.candidates?.[0]?.content?.parts ?? [])
      .map((p) => (typeof p?.text === 'string' ? p.text : ''))
      .join('')
      .trim()
  }
  if (providerId === 'anthropic') {
    const anthropic = data as AnthropicResponse | null
    return (anthropic?.content ?? [])
      .map((block) =>
        block?.type === 'text' && typeof block.text === 'string'
          ? block.text
          : ''
      )
      .join('')
      .trim()
  }
  const chat = data as ChatCompletionResponse | null
  const content = chat?.choices?.[0]?.message?.content
  return typeof content === 'string' ? content.trim() : ''
}

/**
 * One request against the user's chosen AI provider with their own key.
 * Keys are supplied by the user and sent directly to that provider — the
 * app never stores them on a server. Throws AiError with user-friendly copy
 * on rejection: never leaks the raw HTTP error, response body or key.
 */
export async function callAi(
  config: AiConfig,
  systemPrompt: string,
  userText: string,
  signal?: AbortSignal
): Promise<string> {
  const cfg = normalizeAiConfig(config)
  const label = getProvider(cfg.provider).label
  if (!cfg.key) {
    throw new AiError(`Add your ${label} API key in Settings → AI`)
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS)
  const onOuterAbort = () => controller.abort()
  signal?.addEventListener('abort', onOuterAbort, { once: true })
  try {
    const request = buildProviderRequest(cfg, systemPrompt, userText)
    const res = await fetch(request.url, {
      method: 'POST',
      headers: request.headers,
      body: JSON.stringify(request.body),
      signal: controller.signal,
    })
    if (!res.ok) {
      await res.text().catch(() => '') // release the socket, never echo it
      if (res.status === 400 || res.status === 403) {
        throw new AiError(
          `That ${label} API key was rejected — check it in Settings`
        )
      }
      if (res.status === 429) {
        throw new AiError(`${label} rate limit reached — try again in a minute`)
      }
      throw new AiError(`${label} request failed — try again`)
    }
    const data = await res.json().catch(() => null)
    const result = responseText(cfg.provider, data)
    if (!result) throw new AiError(`${label} request failed — try again`)
    return result
  } catch (err) {
    if (err instanceof AiError) throw err
    // Abort (timeout) or network failure → generic friendly message
    throw new AiError(`${label} request failed — try again`)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onOuterAbort)
  }
}

/** Compatibility wrapper for the original Gemini-only callers. */
export async function callGemini(
  key: string,
  systemPrompt: string,
  userText: string,
  signal?: AbortSignal
): Promise<string> {
  return callAi({ provider: 'gemini', key }, systemPrompt, userText, signal)
}
