import { spawn } from "node:child_process"
import type { Context, Plugin, PublicAPI, Result, WoxImage } from "@wox-launcher/wox-plugin"

const endpoint = "https://api.desearch.ai/search"
const requestTimeoutMs = 10_000
const icon: WoxImage = { ImageType: "relative", ImageData: "images/desearch.png" }

type View = {
  session: string | undefined
  term: string
  pending?: AbortController
  results?: Result[]
  message?: Result
}

let api: PublicAPI
let active: View | undefined

function status(Title: string, SubTitle: string): Result {
  return { Title, SubTitle, Icon: icon }
}

function sourceURL(value: unknown): URL | undefined {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value) || /[\\\s]/u.test(value)) return
  try {
    const url = new URL(value)
    return url.hostname && !url.username && !url.password ? url : undefined
  } catch {
    return
  }
}

function sourceText(value: unknown): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : ""
}

function sourceResults(rows: unknown[], key: string): Result[] {
  const results: Result[] = []
  const seen = new Set<string>()
  for (const row of rows.slice(0, 10)) {
    if (!row || typeof row !== "object") continue
    const source = row as Record<string, unknown>
    const url = sourceURL(source.url)
    const title = sourceText(source.title)
    if (!url || url.href.includes(key) || !title || seen.has(url.href)) continue
    const passage = Array.isArray(source.highlights) ? source.highlights.map(sourceText).find(Boolean) : undefined
    const subtitle = (passage || url.hostname).replaceAll(key, "[redacted]").slice(0, 600)

    seen.add(url.href)
    results.push({
      IdentityKey: url.href,
      Title: title.replaceAll(key, "[redacted]").slice(0, 200),
      SubTitle: subtitle,
      Score: 1000 - results.length,
      Icon: icon,
      Preview: subtitle.length > 120 ? { PreviewType: "text", PreviewData: subtitle } : undefined,
      Actions: [
        {
          Name: "Open source",
          IsDefault: true,
          Action: async ctx => {
            const env = { ...process.env }
            delete env.DESEARCH_API_KEY
            const opener = process.platform === "darwin" ? "/usr/bin/open" : "/usr/bin/xdg-open"
            const args = process.platform === "darwin" ? ["--", url.href] : [url.href]
            // On Linux xdg-open may stay alive as long as the browser.
            const child = spawn(opener, args, { env, detached: true, stdio: "ignore" })
            const showFailure = () => {
              void api.ShowToastMsg(ctx, { Message: "Could not open the source. Check your default browser." }).catch(() => {})
            }
            child.once("error", showFailure)
            child.once("exit", code => {
              if (code) showFailure()
            })
            child.unref()
          }
        }
      ]
    })
  }
  return results
}

function requestError(code: number): Result {
  switch (code) {
    case 401:
    case 403:
      return status("Desearch rejected the API key", "Check your key in Desearch Console, then quit and relaunch Wox with the updated key.")
    case 402:
      return status("Desearch credits required", "Check your credits or billing in Desearch Console.")
    case 429:
      return status("Desearch rate limit reached", "Wait briefly, then press Enter to try again.")
    default:
      return status("Desearch could not complete the search", "Check Desearch status and try again. HTTP " + code + ".")
  }
}

async function submit(ctx: Context, resultId: string, view: View, key: string) {
  if (active !== view || view.pending || view.results) return
  const request = new AbortController()
  const timeout = AbortSignal.timeout(requestTimeoutMs)
  view.pending = request
  const waiting = status("Searching Desearch", "Waiting for web results.")
  let visible = false
  try {
    visible = await api.UpdateResult(ctx, { Id: resultId, Title: waiting.Title, SubTitle: waiting.SubTitle })
    if (!visible || request.signal.aborted) return
    view.message = waiting
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: key, "Content-Type": "application/json" },
      redirect: "error",
      signal: AbortSignal.any([request.signal, timeout]),
      body: JSON.stringify({ query: view.term, mode: "fast", count: 10, highlights: true, page_text: false, summary: false })
    })
    if (!response.ok) {
      view.message = requestError(response.status)
      await response.body?.cancel()
    } else {
      const data: unknown = await response.json().catch(() => undefined)
      if (request.signal.aborted) return
      if (timeout.aborted) {
        view.message = status("Desearch search timed out", "Press Enter to try again.")
      } else if (!data || typeof data !== "object" || !("results" in data) || !Array.isArray(data.results)) {
        view.message = status("Desearch returned an unreadable response", "Press Enter to try again.")
      } else {
        const matches = sourceResults(data.results, key)
        if (matches.length) {
          view.results = matches
        } else {
          view.message = data.results.length ? status("Desearch returned no usable sources", "Edit your search or press Enter to try again.") : status("No web results", "Try different search terms.")
        }
      }
    }
  } catch {
    view.message = timeout.aborted ? status("Desearch search timed out", "Press Enter to try again.") : status("Could not connect to Desearch", "Check your connection and press Enter to try again.")
  } finally {
    view.pending = undefined
    if (visible && active === view && (await api.IsVisible(ctx)) && (await api.GetUpdatableResult(ctx, resultId))) {
      await api.RefreshQuery(ctx, { PreserveSelectedIndex: false })
    }
  }
}

export const plugin = {
  init: async (_ctx, params) => {
    api = params.API
  },
  query: async (_ctx, query) => {
    if (query.Type !== "input" || query.TriggerKeyword !== "desearch") return { Results: [] }
    const term = query.Search.trim()
    if (!active || active.term !== term || active.session !== query.SessionId) {
      active?.pending?.abort()
      active = { session: query.SessionId, term }
    }
    const view = active
    if (!term) return { Results: [status("Search the web with Desearch", "Type a search after desearch, then press Enter.")] }
    if ([...term].length > 2_000) {
      return { Results: [status("Search is too long", "Use 2,000 characters or fewer.")] }
    }
    const key = process.env.DESEARCH_API_KEY?.trim()
    if (!key) {
      return { Results: [status("Set your Desearch API key", "Quit and relaunch Wox with DESEARCH_API_KEY. See the plugin README.")] }
    }
    if (term.includes(key)) {
      return { Results: [status("Remove the API key from the query", "Type only the words you want to search for.")] }
    }
    if (view.pending && view.message) return { Results: [view.message] }
    if (view.results) return { Results: view.results }

    const row = view.message ?? status("Search Desearch", "Press Enter to send this query to Desearch.")
    return {
      Results: [
        {
          ...row,
          Actions: [
            {
              Name: "Search Desearch",
              IsDefault: true,
              PreventHideAfterAction: true,
              Action: (ctx, action) => submit(ctx, action.ResultId, view, key)
            }
          ]
        }
      ]
    }
  }
} satisfies Plugin
