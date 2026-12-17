export interface ServerSentEvent {
  event?: string;
  data: string;
}

/**
 * incremental SSE parser. handles events split across network chunks and both
 * LF and CRLF line endings.
 */
export async function* parseSSE(body: ReadableStream<Uint8Array>): AsyncGenerator<ServerSentEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let next = takeEvent(buffer);
      while (next) {
        buffer = next.rest;
        const parsed = parseEvent(next.raw);
        if (parsed) yield parsed;
        next = takeEvent(buffer);
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      const parsed = parseEvent(buffer);
      if (parsed) yield parsed;
    }
  } finally {
    reader.releaseLock();
  }
}

function takeEvent(buffer: string): { raw: string; rest: string } | null {
  const match = /\r?\n\r?\n/.exec(buffer);
  if (!match || match.index === undefined) return null;
  return {
    raw: buffer.slice(0, match.index),
    rest: buffer.slice(match.index + match[0].length),
  };
}

export function parseEvent(raw: string): ServerSentEvent | null {
  const data: string[] = [];
  let event: string | undefined;

  for (const line of raw.split(/\r?\n/)) {
    if (!line || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);

    if (field === "data") data.push(value);
    else if (field === "event") event = value;
  }

  if (data.length === 0 && event === undefined) return null;
  return { event, data: data.join("\n") };
}
