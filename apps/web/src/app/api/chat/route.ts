import { NextResponse } from "next/server";
import { z } from "zod";
import { microsToUsd } from "@mindit/ledger";
import { ensureCreditFor, insufficientCreditBody, recordInferenceUsage } from "@/lib/accounting";
import { chatReserveMicros, providerCostMicrosFor, resolveInferenceProvider } from "@/lib/inference";
import { moderateInput } from "@/lib/moderation";
import { checkRateLimit, clientKey } from "@/lib/rate-limit";
import { getNetwork } from "@/lib/network";
import { sessionUserId } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_MESSAGE_CHARS = Number(process.env.MINDIT_MAX_MESSAGE_CHARS ?? 12_000);

const bodySchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["system", "user", "assistant"]),
        content: z.string().min(1).max(MAX_MESSAGE_CHARS),
      }),
    )
    .min(1)
    .max(60),
  providerId: z.string().min(1).max(64).optional(),
  model: z.string().min(1).max(128).optional(),
  /** anonymous browser id used to book usage in the ledger */
  userId: z.string().min(1).max(64).optional(),
  /** optional registered model version key (for creator revenue share) */
  modelKey: z.string().min(1).max(128).optional(),
});

const SYSTEM_PROMPT =
  "you are mindit, a helpful, concise ai assistant. answer in plain language. " +
  "use markdown when it helps. never invent wallet addresses, prices, or transaction details.";

export async function POST(request: Request) {
  const userId = await sessionUserId();
  // rate-limit by IP (abuse/cost guard) — session id alone is bypassable by cookie-less bots
  const rateLimit = checkRateLimit(
    `chat:${clientKey(request)}`,
    Number(process.env.MINDIT_RATE_LIMIT_PER_MINUTE ?? 30),
  );
  if (!rateLimit.ok) {
    return NextResponse.json(
      { error: "slow down a little. try again in a few seconds." },
      { status: 429, headers: { "retry-after": String(rateLimit.retryAfterSeconds) } },
    );
  }

  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return NextResponse.json({ error: "body must be json" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid request", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const lastUserMessage = [...parsed.data.messages]
    .reverse()
    .find((message) => message.role === "user");
  if (lastUserMessage) {
    const moderation = moderateInput(lastUserMessage.content);
    if (!moderation.allowed) {
      return NextResponse.json({ error: moderation.reason }, { status: 400 });
    }
  }

  const resolved = resolveInferenceProvider({
    providerId: parsed.data.providerId,
    model: parsed.data.model,
    modelKey: parsed.data.modelKey,
  });
  if (!resolved.ok) return NextResponse.json({ error: resolved.error }, { status: resolved.status });
  const { provider, providerId, model: requestedModel, modelKey: attributionModelKey } = resolved.value;

  // pre-flight credit check: paid providers need enough credit for the request reserve
  const promptChars = parsed.data.messages.reduce((sum, message) => sum + message.content.length, 0);
  const credit = ensureCreditFor(getNetwork(), userId, chatReserveMicros(providerId, promptChars));
  if (!credit.ok) return NextResponse.json(insufficientCreditBody(credit), { status: 402 });
  const requestId = crypto.randomUUID();

  const abort = new AbortController();
  request.signal.addEventListener("abort", () => abort.abort(), { once: true });

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };

      try {
        for await (const chunk of provider.streamChat({
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            ...parsed.data.messages,
          ],
          model: requestedModel,
          signal: abort.signal,
        })) {
          if (chunk.type === "text") {
            send("token", { text: chunk.text });
          } else if (chunk.type === "done") {
            // real inference accounting: book provider cost + user charge (idempotent per request)
            const providerCostMicros = providerCostMicrosFor(providerId, chunk.usage);
            let chargedMicros = 0;
            let ledgerReason: string | undefined;
            if (providerCostMicros > 0) {
              const usage = recordInferenceUsage(getNetwork(), {
                userId,
                kind: "chat",
                provider: provider.id,
                providerCostMicros,
                requestId,
                modelKey: attributionModelKey,
                tokens: chunk.usage,
              });
              chargedMicros = usage.chargedMicros;
              ledgerReason = usage.reason;
            }
            send("done", {
              usage: chunk.usage,
              finishReason: chunk.finishReason,
              costUsd: microsToUsd(chargedMicros),
              providerCostUsd: microsToUsd(providerCostMicros),
              requestId,
              ...(ledgerReason ? { accounting: ledgerReason } : {}),
            });
          }
        }
      } catch (error) {
        if (!abort.signal.aborted) {
          send("error", {
            message: error instanceof Error ? error.message : "the model call failed",
          });
        }
      } finally {
        try {
          controller.close();
        } catch {
          // client already disconnected
        }
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
