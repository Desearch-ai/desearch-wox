import { randomUUID } from "node:crypto"
import { spawn, type ChildProcess } from "node:child_process"
import { EventEmitter } from "node:events"
import type { ActionContext, Context, ExecuteResultAction, PublicAPI, Query, Result } from "@wox-launcher/wox-plugin"
import { plugin } from "../index"

jest.mock("node:child_process", () => ({
  spawn: jest.fn()
}))

const context = {} as Context
const actionContext = { ResultId: "row-id" } as ActionContext
const api = {
  GetUpdatableResult: jest.fn(),
  IsVisible: jest.fn(),
  RefreshQuery: jest.fn(),
  ShowToastMsg: jest.fn(),
  UpdateResult: jest.fn()
}
const query = async (term: string) =>
  (
    await plugin.query(context, {
      Id: randomUUID(),
      Type: "input",
      TriggerKeyword: "desearch",
      RawQuery: "desearch " + term,
      Search: term,
      Selection: {} as Query["Selection"],
      Env: {} as Query["Env"],
      IsGlobalQuery: () => false
    })
  ).Results
const invoke = (row: Result) => (row.Actions?.[0] as ExecuteResultAction).Action(context, actionContext)
const originalKey = process.env.DESEARCH_API_KEY
let key: string
let fetchMock: jest.SpyInstance

beforeEach(async () => {
  key = randomUUID()
  process.env.DESEARCH_API_KEY = key
  fetchMock = jest.spyOn(globalThis, "fetch")
  api.GetUpdatableResult.mockResolvedValue({ Id: actionContext.ResultId })
  api.IsVisible.mockResolvedValue(true)
  api.RefreshQuery.mockResolvedValue(undefined)
  api.ShowToastMsg.mockResolvedValue(undefined)
  api.UpdateResult.mockResolvedValue(true)
  await plugin.init(context, { API: api as unknown as PublicAPI, PluginDirectory: "." })
  await query("")
})

afterEach(() => {
  if (originalKey === undefined) delete process.env.DESEARCH_API_KEY
  else process.env.DESEARCH_API_KEY = originalKey
  jest.restoreAllMocks()
  jest.clearAllMocks()
})

test("typing, blank queries and missing keys make no requests", async () => {
  expect((await query("  "))[0].Actions).toBeUndefined()
  const staleRow = (await query("geo"))[0]
  expect((await query("geology"))[0].Title).toBe("Search Desearch")
  await invoke(staleRow)
  const [credentialRow] = await query("geology " + key)
  expect(credentialRow.Title).toBe("Remove the API key from the query")
  expect(credentialRow.Actions).toBeUndefined()
  expect(JSON.stringify(credentialRow)).not.toContain(key)
  delete process.env.DESEARCH_API_KEY
  expect((await query("geology"))[0].Actions).toBeUndefined()
  expect(fetchMock).not.toHaveBeenCalled()
})

test("a deliberate search preserves rank, filters links and opens the selected source", async () => {
  fetchMock.mockResolvedValue(
    Response.json({
      results: [
        { title: "First", url: "https://example.org/geology", highlights: ["First matching passage"] },
        { title: "Invalid protocol", url: "javascript:void(0)" },
        { title: "Invalid credentials", url: "https://name:password@example.org/" },
        { title: "Invalid separator", url: "https:/example.org/" },
        { title: "Duplicate", url: "https://example.org/geology" },
        { title: "Second", url: "http://example.org/history", highlights: ["Second matching passage"] }
      ]
    })
  )
  const [row] = await query("geology")
  await Promise.all([invoke(row), invoke(row)])
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(fetchMock).toHaveBeenCalledWith(
    "https://api.desearch.ai/search",
    expect.objectContaining({
      method: "POST",
      redirect: "error",
      headers: { Authorization: key, "Content-Type": "application/json" },
      body: JSON.stringify({ query: "geology", mode: "fast", count: 10, highlights: true, page_text: false, summary: false })
    })
  )

  const results = await query("geology")
  expect(results.map(({ Title, SubTitle }) => [Title, SubTitle])).toEqual([
    ["First", "First matching passage"],
    ["Second", "Second matching passage"]
  ])
  expect(results[0].Score).toBeGreaterThan(results[1].Score ?? 0)
  const child = Object.assign(new EventEmitter(), { unref: jest.fn() })
  jest.mocked(spawn).mockReturnValue(child as unknown as ChildProcess)
  await invoke(results[1])
  const expectedArgs = process.platform === "darwin" ? ["--", "http://example.org/history"] : ["http://example.org/history"]
  expect(spawn).toHaveBeenCalledWith(
    expect.any(String),
    expectedArgs,
    expect.objectContaining({
      detached: true,
      stdio: "ignore",
      env: expect.not.objectContaining({ DESEARCH_API_KEY: expect.anything() })
    })
  )
  expect(child.unref).toHaveBeenCalledTimes(1)
  expect(api.ShowToastMsg).not.toHaveBeenCalled()
  child.emit("exit", 3)
  expect(api.ShowToastMsg).toHaveBeenCalledWith(context, { Message: "Could not open the source. Check your default browser." })
})

test.each([
  [401, "Desearch rejected the API key"],
  [402, "Desearch credits required"],
  [403, "Desearch rejected the API key"],
  [429, "Desearch rate limit reached"],
  [503, "Desearch could not complete the search"]
])("HTTP %s shows a safe error and never retries automatically", async (code, title) => {
  fetchMock.mockResolvedValue(new Response(key, { status: code }))
  await invoke((await query("geology"))[0])
  const [row] = await query("geology")
  expect(row.Title).toBe(title)
  expect(JSON.stringify(row)).not.toContain(key)
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

test.each([
  ["{}", "Desearch returned an unreadable response"],
  ["broken json", "Desearch returned an unreadable response"],
  ['{"results":[]}', "No web results"],
  ['{"results":[null,{"title":"Broken link","url":"file:///tmp/file"}]}', "Desearch returned no usable sources"]
])("handles an unexpected or empty result body", async (body, title) => {
  fetchMock.mockResolvedValue(new Response(body))
  await invoke((await query("geology"))[0])
  expect((await query("geology"))[0].Title).toBe(title)
})

test("redirect and transport failures cannot display provider diagnostics", async () => {
  fetchMock.mockRejectedValue(new Error(key))
  await invoke((await query("geology"))[0])
  const [row] = await query("geology")
  expect(row.Title).toBe("Could not connect to Desearch")
  expect(JSON.stringify(row)).not.toContain(key)
})

test("the request has a bounded timeout", async () => {
  jest.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort())
  fetchMock.mockImplementation((_url, options) => {
    options.signal.throwIfAborted()
  })
  await invoke((await query("geology"))[0])
  expect(AbortSignal.timeout).toHaveBeenCalledWith(10_000)
  expect((await query("geology"))[0].Title).toBe("Desearch search timed out")
})

test("an edit aborts the active request and prevents a stale refresh", async () => {
  let started!: () => void
  const fetchStarted = new Promise<void>(resolve => {
    started = resolve
  })
  fetchMock.mockImplementation(
    (_url, options) =>
      new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(options.signal.reason))
        started()
      })
  )
  const action = invoke((await query("geology"))[0])
  await fetchStarted
  expect((await query("astronomy"))[0].Title).toBe("Search Desearch")
  await action
  expect(api.RefreshQuery).not.toHaveBeenCalled()
})
