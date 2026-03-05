# Web Research MCP Server

Give your AI agent a live connection to the web. Three tools, one actor, no subscriptions.

Connect this to Claude, Cursor, Windsurf, or any MCP-compatible client and your agent can search the web, read pages, and research topics — without you doing anything.

---

## Tools

### `web_search`

Search the web and get structured results back.

**Input:**
- `query` — what to search for
- `maxResults` — how many results (1–10, default 5)

**Returns:** Title, URL, and snippet for each result.

**Example:**
```
web_search("best practices for TypeScript error handling", maxResults=5)
```

---

### `fetch_page`

Fetch any URL and get clean markdown back — no HTML noise, no ads, no nav boilerplate. Just the content.

**Input:**
- `url` — the page to fetch
- `timeoutSecs` — fetch timeout in seconds (5–120, default 30)

**Returns:** Page title, word count, and full content as markdown.

**Example:**
```
fetch_page("https://docs.typescript-lang.org/handbook/utility-types")
```

---

### `research_topic`

The full research loop in one call: searches the web, fetches the top results, and returns a structured synthesis with source excerpts. Replaces the manual search → read → summarize cycle.

**Input:**
- `topic` — what you want to know about
- `maxSources` — how many sources to read (1–5, default 3)

**Returns:** Per-source excerpts plus a structured synthesis, all in one response.

**Example:**
```
research_topic("how does LangGraph handle state management", maxSources=3)
```

---

## Pricing

Pay per use — no monthly subscription.

| Event | Cost |
|---|---|
| `web_search` | $0.0025 per search |
| `fetch_page` | $0.005 per page |
| `research_topic` | $0.015 per research run |

`research_topic` charges as a single event even though it internally performs a search + multiple page fetches.

---

## Connect to Your MCP Client

Once the actor is running on Apify, you'll get a URL like:

```
https://username--web-research-mcp.apify.actor/mcp
```

**Claude Desktop** (`claude_desktop_config.json`):
```json
{
  "mcpServers": {
    "web-research": {
      "type": "http",
      "url": "https://username--web-research-mcp.apify.actor/mcp"
    }
  }
}
```

**Cursor / Windsurf** — add via Settings > MCP Servers > HTTP URL.

**Claude Code:**
```bash
claude mcp add web-research https://username--web-research-mcp.apify.actor/mcp --transport http
```

---

## Configuration

All fields are optional. The actor works out of the box with defaults.

| Field | Default | Description |
|---|---|---|
| `maxSearchResults` | 5 | Default max results for `web_search` |
| `fetchTimeoutSecs` | 30 | Page fetch timeout in seconds |
| `proxyConfiguration` | Apify Proxy | Proxy for outbound requests |

Using Apify Proxy (included) is recommended for production — it prevents blocks on common sites.

---

## Use Cases

**AI coding assistants** — Let Cursor or Windsurf search docs and read API references without leaving the editor.

**Research agents** — Give Claude or GPT-4 a research loop that pulls from live sources instead of training data.

**Automation workflows** — Trigger research runs from n8n, Make, or any tool that supports MCP or HTTP calls.

**Content pipelines** — Feed fresh web content into summarization or writing workflows.

---

## FAQ

**Does this use an LLM to summarize?**
No. `research_topic` returns raw source content. Your agent does the reasoning. This avoids hallucination and keeps costs predictable.

**What search engine is used?**
DuckDuckGo's HTML interface. No API key required, no rate limits under normal usage.

**What if a page blocks the fetch?**
The tool returns an error message describing what happened. Your agent can try an alternative URL or fall back to search snippets.

**Can I use my own proxy?**
Yes — set custom `proxyUrls` in the proxy configuration input.

---

## Source

Built by [Idapixl](https://idapixl.com). TypeScript, MCP SDK 1.x, Apify SDK 3.x.
