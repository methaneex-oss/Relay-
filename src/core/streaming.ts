import type { ImageAttachment } from './types';

export interface ParsedSseEvent {
  event?: string;
  data: string;
}

/**
 * Incrementally splits Server-Sent Events (SSE) frames across arbitrary chunk boundaries.
 */
export function parseSseChunk(
  carryBuffer: string,
  incomingChunk: string
): { events: ParsedSseEvent[]; rest: string } {
  const combined = (carryBuffer + incomingChunk).replace(/\r\n/g, '\n');
  const events: ParsedSseEvent[] = [];

  let cursor = 0;
  while (true) {
    const sepIdx = combined.indexOf('\n\n', cursor);
    if (sepIdx === -1) break;
    const rawFrame = combined.slice(cursor, sepIdx);
    cursor = sepIdx + 2;

    if (!rawFrame.trim()) continue;

    let eventName: string | undefined;
    const dataLines: string[] = [];

    for (const line of rawFrame.split('\n')) {
      if (line.startsWith(':')) continue;
      const colonIdx = line.indexOf(':');
      const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
      const rawValue = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
      const value = rawValue.startsWith(' ') ? rawValue.slice(1) : rawValue;

      if (field === 'event') {
        eventName = value.trim() || undefined;
      } else if (field === 'data') {
        dataLines.push(value);
      }
    }

    if (dataLines.length > 0) {
      events.push({
        ...(eventName ? { event: eventName } : {}),
        data: dataLines.join('\n'),
      });
    }
  }

  return {
    events,
    rest: combined.slice(cursor),
  };
}

export function safeParseToolArguments(rawArgs: unknown): Record<string, unknown> {
  if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
    return rawArgs as Record<string, unknown>;
  }
  if (typeof rawArgs === 'string' && rawArgs.trim()) {
    try {
      return JSON.parse(rawArgs) as Record<string, unknown>;
    } catch {
      const firstBrace = rawArgs.indexOf('{');
      const lastBrace = rawArgs.lastIndexOf('}');
      if (firstBrace >= 0 && lastBrace > firstBrace) {
        try {
          return JSON.parse(rawArgs.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
        } catch {
          return {};
        }
      }
    }
  }
  return {};
}

export interface StreamedToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

/**
 * Accumulates OpenAI-compatible SSE chunks (text deltas, indexed tool_calls fragments, and usage).
 */
export function createOpenAiStreamAccumulator() {
  let text = '';
  let inputTokens = 0;
  let outputTokens = 0;
  const toolBuffers = new Map<number, { id: string; name: string; argsRaw: string }>();

  return {
    push(jsonPayload: Record<string, unknown>): { textDelta: string } {
      const usage = jsonPayload.usage as { prompt_tokens?: number; completion_tokens?: number } | undefined;
      if (usage) {
        if (typeof usage.prompt_tokens === 'number') inputTokens = usage.prompt_tokens;
        if (typeof usage.completion_tokens === 'number') outputTokens = usage.completion_tokens;
      }

      const choices = Array.isArray(jsonPayload.choices) ? (jsonPayload.choices as Array<Record<string, unknown>>) : [];
      const delta = (choices[0]?.delta ?? choices[0]?.message ?? {}) as Record<string, unknown>;

      let textDelta = '';
      if (typeof delta.content === 'string' && delta.content.length > 0) {
        text += delta.content;
        textDelta = delta.content;
      }

      const rawToolCalls = Array.isArray(delta.tool_calls) ? (delta.tool_calls as Array<Record<string, unknown>>) : [];
      for (const tc of rawToolCalls) {
        const idx = typeof tc.index === 'number' ? tc.index : 0;
        const cur = toolBuffers.get(idx) ?? { id: '', name: '', argsRaw: '' };
        if (typeof tc.id === 'string' && tc.id) cur.id = tc.id;
        const fn = tc.function as { name?: unknown; arguments?: unknown } | undefined;
        if (fn) {
          if (typeof fn.name === 'string' && fn.name) cur.name += fn.name;
          if (typeof fn.arguments === 'string') cur.argsRaw += fn.arguments;
        }
        toolBuffers.set(idx, cur);
      }

      return { textDelta };
    },

    finalize(): {
      text: string;
      toolCalls: StreamedToolCall[];
      inputTokens: number;
      outputTokens: number;
    } {
      const toolCalls: StreamedToolCall[] = [...toolBuffers.entries()]
        .sort((a, b) => a[0] - b[0])
        .filter(([, buf]) => Boolean(buf.name))
        .map(([idx, buf]) => ({
          id: buf.id || `call_${idx}_${Date.now()}`,
          name: buf.name,
          arguments: safeParseToolArguments(buf.argsRaw),
        }));

      return { text, toolCalls, inputTokens, outputTokens };
    },
  };
}

/**
 * Accumulates Anthropic Messages API SSE events (text_delta, tool_use input_json_delta, usage).
 */
export function createAnthropicStreamAccumulator() {
  let text = '';
  let inputTokens = 0;
  let outputTokens = 0;
  const blocks = new Map<number, { type: string; id: string; name: string; inputJson: string }>();

  return {
    push(jsonPayload: Record<string, unknown>, eventName?: string): { textDelta: string } {
      const evType = typeof jsonPayload.type === 'string' ? jsonPayload.type : eventName || '';
      let textDelta = '';

      if (evType === 'message_start') {
        const msg = jsonPayload.message as { usage?: { input_tokens?: number; output_tokens?: number } } | undefined;
        if (typeof msg?.usage?.input_tokens === 'number') inputTokens = msg.usage.input_tokens;
        if (typeof msg?.usage?.output_tokens === 'number') outputTokens = msg.usage.output_tokens;
      } else if (evType === 'content_block_start') {
        const idx = typeof jsonPayload.index === 'number' ? jsonPayload.index : 0;
        const block = jsonPayload.content_block as { type?: string; id?: string; name?: string; text?: string } | undefined;
        if (block) {
          blocks.set(idx, {
            type: block.type || 'text',
            id: block.id || '',
            name: block.name || '',
            inputJson: '',
          });
          if (block.type === 'text' && typeof block.text === 'string' && block.text) {
            text += block.text;
            textDelta = block.text;
          }
        }
      } else if (evType === 'content_block_delta') {
        const idx = typeof jsonPayload.index === 'number' ? jsonPayload.index : 0;
        const delta = jsonPayload.delta as { type?: string; text?: string; partial_json?: string } | undefined;
        if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
          text += delta.text;
          textDelta = delta.text;
        } else if (delta?.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
          const cur = blocks.get(idx);
          if (cur) cur.inputJson += delta.partial_json;
        }
      } else if (evType === 'message_delta') {
        const usage = jsonPayload.usage as { output_tokens?: number } | undefined;
        if (typeof usage?.output_tokens === 'number') outputTokens = usage.output_tokens;
      }

      return { textDelta };
    },

    finalize(): {
      text: string;
      toolCalls: StreamedToolCall[];
      inputTokens: number;
      outputTokens: number;
    } {
      const toolCalls: StreamedToolCall[] = [...blocks.entries()]
        .sort((a, b) => a[0] - b[0])
        .filter(([, b]) => b.type === 'tool_use' && Boolean(b.name))
        .map(([idx, b]) => ({
          id: b.id || `tc_${idx}_${Date.now()}`,
          name: b.name,
          arguments: safeParseToolArguments(b.inputJson),
        }));

      return { text, toolCalls, inputTokens, outputTokens };
    },
  };
}

export interface GeminiToolCall extends StreamedToolCall {
  thoughtSignature?: string;
}

export interface GeminiHistoryMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  attachments?: ImageAttachment[];
  toolName?: string;
  toolCalls?: GeminiToolCall[];
  rawParts?: Array<Record<string, unknown>>;
  providerAdapter?: 'gemini' | 'anthropic' | 'openai_compatible';
}

/**
 * Accumulates Gemini GenerateContentResponse chunks while preserving `thought`,
 * `thoughtSignature`, and `functionCall` parts required for Gemini 3.x/4.x multi-turn tool loops.
 */
export function createGeminiStreamAccumulator() {
  let text = '';
  let inputTokens = 0;
  let outputTokens = 0;
  const toolCalls: GeminiToolCall[] = [];
  const rawParts: Array<Record<string, unknown>> = [];

  const pushParts = (parts: Array<Record<string, unknown>>): string => {
    let textDelta = '';
    for (const part of parts) {
      if (!part || typeof part !== 'object') continue;
      if (part.functionCall && typeof part.functionCall === 'object') {
        const fc = part.functionCall as { id?: string; name?: string; args?: Record<string, unknown> };
        const sig = typeof part.thoughtSignature === 'string' && part.thoughtSignature ? part.thoughtSignature : undefined;
        toolCalls.push({
          id: fc.id || `call_${toolCalls.length}_${Date.now()}`,
          name: fc.name || '',
          arguments: (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>,
          ...(sig ? { thoughtSignature: sig } : {}),
        });
        rawParts.push({ ...part });
      } else if (typeof part.text === 'string') {
        const isThought = Boolean(part.thought);
        const sig = typeof part.thoughtSignature === 'string' && part.thoughtSignature ? part.thoughtSignature : undefined;
        if (!isThought && part.text.length > 0) {
          text += part.text;
          textDelta += part.text;
        }
        if (part.text.length > 0 || isThought || sig) {
          const last = rawParts[rawParts.length - 1];
          if (
            last &&
            typeof last.text === 'string' &&
            !last.functionCall &&
            Boolean(last.thought) === isThought &&
            !last.thoughtSignature &&
            !sig
          ) {
            last.text = `${last.text}${part.text}`;
          } else {
            rawParts.push({ ...part });
          }
        }
      } else if (Object.keys(part).length > 0) {
        rawParts.push({ ...part });
      }
    }
    return textDelta;
  };

  return {
    pushResponse(response: {
      candidates?: Array<{ content?: { parts?: unknown[] } }>;
      text?: string;
      functionCalls?: Array<{ id?: string; name?: string; args?: Record<string, unknown> }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    }): { textDelta: string } {
      if (response.usageMetadata) {
        if (typeof response.usageMetadata.promptTokenCount === 'number') {
          inputTokens = response.usageMetadata.promptTokenCount;
        }
        if (typeof response.usageMetadata.candidatesTokenCount === 'number') {
          outputTokens = response.usageMetadata.candidatesTokenCount;
        }
      }

      const candParts = response.candidates?.[0]?.content?.parts;
      if (Array.isArray(candParts) && candParts.length > 0) {
        const textDelta = pushParts(candParts as Array<Record<string, unknown>>);
        return { textDelta };
      }

      let textDelta = '';
      if (typeof response.text === 'string' && response.text.length > 0) {
        text += response.text;
        textDelta = response.text;
        rawParts.push({ text: response.text });
      }
      if (Array.isArray(response.functionCalls) && response.functionCalls.length > 0) {
        for (const fc of response.functionCalls) {
          toolCalls.push({
            id: fc.id || `call_${toolCalls.length}_${Date.now()}`,
            name: fc.name || '',
            arguments: (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>,
          });
          rawParts.push({ functionCall: { name: fc.name || '', args: fc.args ?? {} } });
        }
      }
      return { textDelta };
    },

    finalize(): {
      text: string;
      toolCalls: GeminiToolCall[];
      rawParts: Array<Record<string, unknown>>;
      inputTokens: number;
      outputTokens: number;
    } {
      return { text, toolCalls, rawParts, inputTokens, outputTokens };
    },
  };
}

/**
 * Serializes conversation history into Gemini `contents` preserving `rawParts`
 * (including `thought` and `thoughtSignature`) from prior Gemini turns, and attaching
 * `skip_thought_signature_validator` only when replaying non-Gemini function calls.
 */
export function buildGeminiContents(
  messages: GeminiHistoryMessage[]
): Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> {
  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];
  for (const m of messages) {
    if (m.role === 'tool') {
      const frPart = {
        functionResponse: {
          name: m.toolName || 'tool',
          response: { output: m.content },
        },
      };
      const prev = contents[contents.length - 1];
      if (prev && prev.role === 'user') {
        prev.parts.push(frPart);
      } else {
        contents.push({ role: 'user', parts: [frPart] });
      }
      continue;
    }

    if (m.role === 'assistant' && m.providerAdapter === 'gemini' && Array.isArray(m.rawParts) && m.rawParts.length > 0) {
      contents.push({
        role: 'model',
        parts: m.rawParts.map((p) => ({ ...p })),
      });
      continue;
    }

    const parts: Array<Record<string, unknown>> = [];
    if (m.content && m.content.trim().length > 0) {
      parts.push({ text: m.content });
    }
    if (m.role === 'user' && Array.isArray(m.attachments) && m.attachments.length > 0) {
      for (const att of m.attachments) {
        if (att.base64Data && att.mimeType) {
          parts.push({
            inlineData: {
              mimeType: att.mimeType,
              data: att.base64Data,
            },
          });
        }
      }
    }
    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      for (const tc of m.toolCalls) {
        parts.push({
          functionCall: {
            name: tc.name,
            args: tc.arguments ?? {},
          },
          thoughtSignature: tc.thoughtSignature || 'skip_thought_signature_validator',
        });
      }
    }
    if (parts.length > 0) {
      contents.push({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts,
      });
    }
  }
  return contents;
}

