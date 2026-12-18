export interface SearchSource {
  title: string;
  url: string;
  snippet: string;
}

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

function decodeEntities(text: string): string {
  return text
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** duckduckgo wraps result links in a redirect: /l/?uddg=<encoded>. */
function unwrapUrl(href: string): string | null {
  try {
    const url = href.startsWith("//") ? `https:${href}` : new URL(href, "https://duckduckgo.com").toString();
    const parsed = new URL(url);
    const target = parsed.searchParams.get("uddg");
    if (target) return target;
    if (parsed.hostname.includes("duckduckgo.com")) return null;
    return url;
  } catch {
    return null;
  }
}

interface WikiSearchResponse {
  query?: { search?: Array<{ title: string; snippet: string }> };
}

/** wikipedia's api is keyless and reliable; used when ddg throttles or blocks. */
async function searchWikipedia(
  query: string,
  limit: number,
  signal: AbortSignal,
): Promise<SearchSource[]> {
  const params = new URLSearchParams({
    action: "query",
    list: "search",
    srsearch: query,
    format: "json",
    srlimit: String(limit),
    origin: "*",
  });
  const response = await fetch(`https://en.wikipedia.org/w/api.php?${params.toString()}`, {
    headers: { "user-agent": USER_AGENT, accept: "application/json" },
    signal,
  });
  if (!response.ok) return [];
  const payload = (await response.json()) as WikiSearchResponse;
  return (payload.query?.search ?? []).map((item) => ({
    title: item.title,
    url: `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replaceAll(" ", "_"))}`,
    snippet: decodeEntities(item.snippet).slice(0, 320),
  }));
}

/**
 * keyless web search used by research mode. tries duckduckgo's html endpoint
 * and falls back to wikipedia. returns [] on any failure so callers can
 * degrade gracefully.
 */
export async function searchWeb(query: string, limit = 5): Promise<SearchSource[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);

  try {
    let sources: SearchSource[] = [];
    try {
      const response = await fetch("https://html.duckduckgo.com/html/", {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "user-agent": USER_AGENT,
        },
        body: new URLSearchParams({ q: query }).toString(),
        signal: controller.signal,
      });

      if (response.ok) {
        const html = await response.text();
        const seen = new Set<string>();

        const linkPattern =
          /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
        const snippetPattern =
          /<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/g;

        const links = [...html.matchAll(linkPattern)];
        const snippets = [...html.matchAll(snippetPattern)];

        for (let index = 0; index < links.length && sources.length < limit; index += 1) {
          const match = links[index];
          if (!match) continue;
          const url = unwrapUrl(match[1] ?? "");
          const title = decodeEntities(match[2] ?? "");
          if (!url || !title || seen.has(url)) continue;
          seen.add(url);
          sources.push({
            url,
            title,
            snippet: decodeEntities(snippets[index]?.[1] ?? "").slice(0, 320),
          });
        }
      }
    } catch {
      // fall through to wikipedia
    }

    if (sources.length === 0) {
      try {
        sources = await searchWikipedia(query, limit, controller.signal);
      } catch {
        sources = [];
      }
    }

    return sources;
  } finally {
    clearTimeout(timer);
  }
}
