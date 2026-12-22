import { NextResponse } from "next/server";
import { z } from "zod";
import { microsToUsd, usdToMicros } from "@mindit/ledger";
import { recordInferenceUsage } from "@/lib/accounting";
import { moderateInput } from "@/lib/moderation";
import { estimateCost } from "@/lib/pricing";
import { buildRegistry, defaultProviderId } from "@/lib/providers";
import { checkRateLimit, clientKey } from "@/lib/rate-limit";
import { getNetwork } from "@/lib/network";
import { searchWeb } from "@/lib/research";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

const MAX_QUERY_CHARS = Number(process.env.MINDIT_MAX_MESSAGE_CHARS ?? 12_000);

const bodySchema = z.object({
  query: z.string().trim().min(2).max(Math.min(2000, MAX_QUERY_CHARS)),
  providerId: z.string().min(1).max(64).optional(),
  model: z.string().min(1).max(128).optional(),
  userId: z.string().min(1).max(64).optional(),
  modelKey: z.string().min(1).max(128).optional(),
});

export async function POST(request: Request) {
  const rateLimit = checkRateLimit(
    `research:${clientKey(request)}`,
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
    return NextResponse.json({ error: "invalid request", details: parsed.error.flatten() }, { status: 400 });
  }

  const moderation = moderateInput(parsed.data.query);
  if (!moderation.allowed) {
    return NextResponse.json({ error: moderation.reason }, { status: 400 });
  }

  const registry = buildRegistry();
  let providerId: string;
  try {
    providerId = registry.get(parsed.data.providerId ?? defaultProviderId()).id;
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown provider";
    const hint =
      message.includes("deepseek") && !process.env.DEEPSEEK_API_KEY
        ? "deepseek is selected but DEEPSEEK_API_KEY is not set. add it to .env or switch MINDIT_LLM_DEFAULT back to ollama."
        : message;
    return NextResponse.json({ error: hint }, { status: 400 });
  }
  const provider = registry.get(providerId);
  const requestId = crypto.randomUUID();

  const abort = new AbortController();
  request.signal.addEventListener("abort", () => abort.abort(), { once: true });

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          // client disconnected
        }
      };

      try {
        send("status", { label: "searching the web" });
        const sources = await searchWeb(parsed.data.query);
        send("sources", { sources });
        send("status", {
          label:
            sources.length > 0
              ? `reading ${sources.length} source${sources.length === 1 ? "" : "s"}`
              : "no web results, using model knowledge",
        });

        const sourceBlock =
          sources.length > 0
            ? sources
                .map(
                  (source, index) =>
                    `[${index + 1}] ${source.title}\n${source.url}\n${source.snippet}`,
                )
                .join("\n\n")
            : "(web search returned no results. say so briefly if the question needs live data.)";

        const system = [
          "you are mindit research, careful and concise.",
          "write a short, well-structured answer to the user's question.",
          "use numbered citations like [1] that match the sources below when you rely on them.",
          "finish with a `sources` section only when you actually cited something. don't invent sources or urls.",
          "",
          "web sources:",
          sourceBlock,
        ].join("\n");

        for await (const chunk of provider.streamChat({
          messages: [
            { role: "system", content: system },
            { role: "user", content: parsed.data.query },
          ],
          model: parsed.data.model,
          signal: abort.signal,
        })) {
          if (chunk.type === "text") {
            send("token", { text: chunk.text });
          } else if (chunk.type === "done") {
            const providerCostMicros = provider.id === "ollama" ? 0 : usdToMicros(estimateCost(chunk.usage));
            let chargedMicros = 0;
            if (providerCostMicros > 0) {
              const usage = recordInferenceUsage(getNetwork(), {
                userId: parsed.data.userId,
                kind: "research",
                provider: provider.id,
                providerCostMicros,
                requestId,
                modelKey: parsed.data.modelKey,
                tokens: chunk.usage,
              });
              chargedMicros = usage.chargedMicros;
            }
            send("done", {
              usage: chunk.usage,
              finishReason: chunk.finishReason,
              costUsd: microsToUsd(chargedMicros),
              providerCostUsd: microsToUsd(providerCostMicros),
              requestId,
            });
          }
        }
      } catch (error) {
        if (!abort.signal.aborted) {
          send("error", {
            message: error instanceof Error ? error.message : "the research call failed",
          });
        }
      } finally {
        try {
          controller.close();
        } catch {
          // already closed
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
