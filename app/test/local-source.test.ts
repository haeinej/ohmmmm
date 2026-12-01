// The home on this computer, through `ohmmmm serve`, as the workspace's source (src/data/local-source.ts):
// a working copy read once through the bridge, edited at once, and written back only over the version
// read, merging into each file so nothing the workspace does not know is lost. Every person is invented.
import assert from "node:assert/strict"
import test from "node:test"
import { blobCid } from "../../vault/vault/core.mjs"
import { publishedLayer, withVisibility } from "../../vault/vault/visibility-folder.mjs"
import { readProperties, splitFile } from "../../vault/vault/file.mjs"
import { createLocalSource, fileId, mergeFile, UNPAIRED } from "../src/data/local-source"
import { byId, bySlug, channelRecords, journalOf } from "../src/data/workspace-data"
import { memoryBackend, setMediaBackend } from "../src/media/cache"
import { addImage, approveMoveRequest, autosave, collect, createDraft, deleteDoc, moveBlock, open, renameChannel, saveDraft, setSource, setVisibility, sourceChanged, waitingRequests } from "../src/workspace/store"

const TID = "3m2zx5u6ifk2a"
const bridge = { url: "http://127.0.0.1:8766", token: "QexdqYGJ2FZs7RkxcsaXaQMMXE0wJv3TqcHALTiddso" }
const PNG = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="), c => c.charCodeAt(0))
const props = (text: string) => readProperties(splitFile(text).head).properties as Record<string, unknown>

/** A bridge over files kept in memory, answering as home/serve.mjs does, with real versions. */
type Request = { id: string; by: string; path: string; from: string; to: string; why?: string; status: string }
function fakeHome(initial: Record<string, string>, journal: { events: unknown[]; texts: Record<string, string> } = { events: [], texts: {} }, requests: Request[] = []) {
  const disk = new Map(Object.entries(initial))
  const calls: string[] = []
  const version = (text: string) => blobCid(new TextEncoder().encode(text))
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
  const fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input)
    const headers = init.headers as Record<string, string>
    assert.equal(headers.Authorization, `Bearer ${bridge.token}`)
    const method = init.method ?? "GET"
    calls.push(`${method} ${url.pathname}${url.search ? `?${url.searchParams.get("path") ?? url.searchParams.get("channel")}` : ""}`)
    if (url.pathname === "/vault/journal") return json(200, journal)
    if (url.pathname === "/vault/keys") return json(200, { browsers: [], agents: [{ name: "claude-code", made: "2026-11-20T10:00:00.000Z" }], shared: false })
    if (url.pathname === "/vault/visibility") {
      const { path, to, asked } = JSON.parse(String(init.body)) as { path: string; to: string; asked?: string }
      if (asked) calls.push(`asked by ${asked}`)
      if (headers["If-Match"]?.replace(/"/g, "") !== await version(disk.get(path)!)) return json(412, { error: "The file changed since it was read" })
      const text = withVisibility(path, disk.get(path)!, to)
      disk.set(path, text)
      return json(200, { path, text, version: await version(text), layer: to })
    }
    // Publishing, as home/serve.mjs answers it: a plan whose confirm names its label, and the file marked after.
    if (url.pathname === "/vault/publish/plan") {
      const { path, label = "Notes", sublabel = "" } = JSON.parse(String(init.body)) as { path: string; label?: string; sublabel?: string }
      const text = disk.get(path)!
      const slug = path.split("/").at(-1)!.replace(/\.md$/, "")
      return json(200, {
        path, version: await version(text), layer: /visibility: public/.test(text) ? "public" : "private", update: false, slug, label, sublabel, labelSaved: false,
        address: `https://example.test/posts/${label.toLowerCase()}/${slug}`, attachments: [], notes: [], problems: [], needs: [], ready: true, confirm: `confirm-${label}`,
      })
    }
    if (url.pathname === "/vault/publish") {
      const { path, label, confirm } = JSON.parse(String(init.body)) as { path: string; label: string; confirm: string }
      if (headers["If-Match"]?.replace(/"/g, "") !== await version(disk.get(path)!)) return json(412, { error: "The file changed since it was read" })
      if (confirm !== `confirm-${label}`) return json(409, { error: "It changed since you saw the plan. Look at it again before publishing." })
      const text = publishedLayer(path, disk.get(path)!, "public")
      disk.set(path, text)
      return json(200, { path, address: `https://example.test/posts/${label.toLowerCase()}/walk`, update: false, files: [{ path, text, version: await version(text) }] })
    }
    if (url.pathname === "/vault/unpublish") {
      const { path, to } = JSON.parse(String(init.body)) as { path: string; to: string }
      if (headers["If-Match"]?.replace(/"/g, "") !== await version(disk.get(path)!)) return json(412, { error: "The file changed since it was read" })
      const text = publishedLayer(path, disk.get(path)!, to)
      disk.set(path, text)
      return json(200, { path, text, version: await version(text), layer: to, removed: true, address: "https://example.test/posts/notes/walk" })
    }
    if (url.pathname === "/vault/requests") return json(200, { requests: requests.filter(each => each.status === "waiting") })
    const deciding = /^\/vault\/requests\/(.+)$/.exec(url.pathname)
    if (deciding) {
      const request = requests.find(each => each.id === deciding[1])!
      const { approve } = JSON.parse(String(init.body)) as { approve: boolean }
      request.status = approve ? "approved" : "declined"
      if (!approve) return json(200, { request })
      const text = withVisibility(request.path, disk.get(request.path)!, request.to)
      disk.set(request.path, text)
      return json(200, { request, file: { path: request.path, text, version: await version(text) } })
    }
    if (url.pathname === "/vault/rename") {
      // As vault/vault/rename.mjs does it for these cases: files move, and a path link elsewhere is rewritten.
      const change = JSON.parse(String(init.body)) as { block?: string; home?: string; channel?: string; to?: string }
      const moves: [string, string][] = change.block
        ? [[change.block, `${change.home}/${change.block.split("/").at(-1)}`]]
        : [...disk.keys()].filter(path => path.startsWith(`${change.channel}/`)).map(path => [path, `${change.to}${path.slice(change.channel!.length)}`])
      if (moves.some(([, to]) => disk.has(to))) return json(409, { error: "There is already a file there" })
      const from = change.block ? change.block.replace(/\.md$/, "") : change.channel!
      const to = change.block ? moves[0][1].replace(/\.md$/, "") : change.to!
      for (const [a, b] of moves) { disk.set(b, disk.get(a)!); disk.delete(a) }
      const written = new Set(moves.map(([, b]) => b))
      for (const [path, text] of disk) {
        const next = text.replaceAll(`[[${from}`, `[[${to}`)
        if (next !== text) { disk.set(path, next); written.add(path) }
      }
      return json(200, { kind: change.block ? "block" : "channel", left: [], files: await Promise.all([...written].filter(path => path.endsWith(".md")).map(async path => ({ path, text: disk.get(path)!, version: await version(disk.get(path)!) }))) })
    }
    if (url.pathname === "/vault/files") {
      return json(200, { home: "mira.example.com", files: await Promise.all([...disk].filter(([path]) => path.endsWith(".md")).map(async ([path, text]) => ({ path, text, version: await version(text) }))) })
    }
    if (url.pathname === "/vault/file") {
      const path = url.searchParams.get("path")!
      const now = disk.has(path) ? await version(disk.get(path)!) : null
      const said = headers["If-Match"]?.replace(/"/g, "") ?? (headers["If-None-Match"] === "*" ? null : undefined)
      if (said === undefined) return json(428, { error: "Say which version" })
      if (said !== now) return json(412, { error: "The file changed since it was read", version: now })
      if (method === "DELETE") { disk.delete(path); return json(200, { path, removed: true }) }
      disk.set(path, String(init.body))
      return json(now ? 200 : 201, { path, version: await version(String(init.body)), created: !now })
    }
    const media = /^\/media\/(.+)$/.exec(url.pathname)
    if (media && method === "PUT") {
      const q = url.searchParams
      assert.equal(await blobCid(init.body as Uint8Array), media[1])
      const path = `${q.get("channel")}/${q.get("slug")}.md`
      const text = `---\nkind: media\ntitle: ${q.get("title")}\nalt: ${q.get("alt")}\nhash: ${media[1]}\nmime: image/png\nid: ${q.get("id")}\n---\n\n![[${q.get("name")}]]\n`
      disk.set(`${q.get("channel")}/${q.get("name")}`, "bytes")
      disk.set(path, text)
      return json(201, { created: true, path, text, version: await version(text) })
    }
    return json(404, { error: "Not here" })
  }) as unknown as typeof globalThis.fetch
  return { disk, calls, fetch }
}

const HOME = {
  "notes/walk.md": `---\ntitle: Slow walk\nmood: calm\norigin: /Users/mira/old/walk.md\ntags: [yanaka, cats]\nid: ${TID}\n---\n\nYanaka, lanterns, cats.\n`,
  "notes/no-id.md": "Just a line, with no properties.\n",
  "notes/_channel.md": "---\ntitle: Notes\nkept: yes\n---\n\nWhat I notice.\n",
  "essays/on-rain.md": "---\ntitle: On rain\nvisibility: public\n---\n\nA published essay.\n",
}

async function withHome(t: test.TestContext, files: Record<string, string> = HOME, journal?: Parameters<typeof fakeHome>[1], requests?: Request[]) {
  const home = fakeHome(files, journal, requests)
  const realFetch = globalThis.fetch
  globalThis.fetch = home.fetch
  const problems: string[] = []
  let changed = 0
  // Wired as src/main.tsx wires it: the workspace reads again when the bridge's answer changed files.
  const source = await createLocalSource(bridge, { onProblem: message => { problems.push(message) }, onChange: () => { changed++; return sourceChanged() } })
  await setSource(source)
  t.after(async () => { await source.settled(); globalThis.fetch = realFetch; await setSource(null) })
  return { ...home, source, problems, changes: () => changed }
}

test("the merge keeps every property the workspace does not know, their order, and the file's own form", () => {
  const original = HOME["notes/walk.md"]
  const written = `---\nkind: text\ntitle: Slow walk in the rain\nslug: walk\nvisibility: private\nupdated: 2026-11-24\nid: ${TID}\n---\n\nYanaka in the rain.\n`
  const merged = mergeFile(original, "notes/walk.md", written, "private")
  assert.equal(merged, `---\ntitle: Slow walk in the rain\nmood: calm\norigin: /Users/mira/old/walk.md\ntags: [yanaka, cats]\nid: ${TID}\nupdated: 2026-11-24\n---\n\nYanaka in the rain.\n`)
  // A file with no properties gains only what changed; kind and visibility it already says are not written.
  const plain = mergeFile(HOME["notes/no-id.md"], "notes/no-id.md", "---\nkind: text\ntitle: A line\nvisibility: private\n---\n\nJust a line, changed.\n", "private")
  assert.equal(plain, "---\ntitle: A line\n---\n\nJust a line, changed.\n")
  // A kind the body does not imply is written.
  assert.equal(props(mergeFile(HOME["notes/no-id.md"], "notes/no-id.md", "---\nkind: excerpt\n---\n\nJust a line.\n", "private")).kind, "excerpt")
})

test("the home is read through the bridge, and an edit is written back merged, over the version read", async t => {
  const { disk, calls, source, problems } = await withHome(t)
  const walk = byId(TID)!
  assert.deepEqual([walk.title, walk.homeChannel, walk.visibility], ["Slow walk", "notes", "private"])
  const plain = bySlug("no-id")!
  assert.equal(plain.id, fileId("notes/no-id.md"), "a block with no ID is known by its path")
  assert.match(plain.id, /^file-[a-z0-9]+$/, "with nothing the tree's row IDs use")
  assert.notEqual(fileId("notes/a.md"), fileId("notes/b.md"))
  assert.equal(bySlug("on-rain")!.visibility, "public")

  open(TID, "edit")
  await autosave(TID, { body: "Yanaka in the rain." })
  assert.equal(byId(TID)!.body, "Yanaka in the rain.", "the workspace has it as soon as the source answered")
  await source.settled()
  const saved = disk.get("notes/walk.md")!
  assert.match(saved, /^---\ntitle: Slow walk\nmood: calm\norigin: \/Users\/mira\/old\/walk\.md\ntags: \[yanaka, cats\]\nid: 3m2zx5u6ifk2a\nupdated: \d{4}-\d{2}-\d{2}\n---\n\nYanaka in the rain\.\n?$/)
  assert.ok(calls.includes("PUT /vault/file?notes/walk.md"))

  // Two edits in a row go in order, the second over the version the first wrote.
  await autosave(TID, { body: "Yanaka in the rain, then sun." })
  await autosave(TID, { title: "Rain, then sun" })
  await source.settled()
  assert.match(disk.get("notes/walk.md")!, /title: Rain, then sun[\s\S]*Yanaka in the rain, then sun\./)
  assert.deepEqual(problems, [])

  // Changed on disk meanwhile: nothing is written over it, and the person is told.
  disk.set("notes/walk.md", disk.get("notes/walk.md")!.replace("then sun", "then snow"))
  await autosave(TID, { body: "Mine." })
  await source.settled()
  assert.match(disk.get("notes/walk.md")!, /then snow/)
  assert.equal(problems.length, 1)
  assert.match(problems[0], /notes\/walk\.md was not saved to your home: it changed on disk since it was read/)
})

test("new blocks, images, channel order, moves and deletes reach the home", async t => {
  const { disk, calls, source, problems, changes } = await withHome(t, { ...HOME, "essays/link.md": "---\ntitle: Link\n---\n\nSee [[notes/lantern-shop]].\n" })
  setMediaBackend(memoryBackend())
  t.after(() => setMediaBackend(memoryBackend()))

  const draft = await createDraft({ homeChannel: "notes", title: "Lantern shop" })
  await saveDraft({ body: "Paper, wire, light." })
  const vaultId = byId(draft.id)!.vaultId!
  await source.settled()
  assert.ok(calls.includes("PUT /vault/file?notes/lantern-shop.md"))
  const made = disk.get("notes/lantern-shop.md")!
  assert.match(made, new RegExp(`id: ${vaultId}`))
  assert.equal(props(made).visibility, undefined, "private is the default, so it is not written")

  // An image: the bridge writes the file and its block; a later caption merges onto what it wrote.
  const image = await addImage({ name: "Wet street.png", type: "image/png", bytes: PNG, channel: "notes", alt: "A wet street" })
  await source.settled()
  assert.equal(disk.get("notes/wet-street.png"), "bytes")
  assert.match(disk.get("notes/wet-street.md")!, new RegExp(`id: ${byId(image.id)!.vaultId}`))
  open(image.id, "edit")
  await saveDraft({ body: "![[wet-street.png]]\n\nAfter the rain." })
  await source.settled()
  assert.match(disk.get("notes/wet-street.md")!, /^---\nkind: media\ntitle: Wet street\nalt: A wet street\nhash: b[a-z2-7]+\nmime: image\/png\nid: [a-z2-7]{13}\n[\s\S]*After the rain\./)

  // Into a channel's order: its _channel.md keeps its own properties and gains the order.
  await moveBlock(draft.id, "notes", "notes", { before: TID })
  await source.settled()
  const channel = props(disk.get("notes/_channel.md")!)
  assert.deepEqual([channel.title, channel.kept], ["Notes", "yes"], "its own properties stay")
  // A private block's slug never goes into the readable _channel.md, which is shared with the channel.
  assert.ok(!((channel.order as string[] | undefined) ?? []).includes("lantern-shop"))
  await collect(draft.id, "essays")
  await source.settled()
  assert.deepEqual(props(disk.get("notes/lantern-shop.md")!).channels, ["essays"])

  // Moving a block to another folder goes through the bridge's rename: the file moves, a link to its
  // old path elsewhere is rewritten, and the workspace reads what changed again.
  await moveBlock(draft.id, "notes", "essays")
  assert.equal(byId(draft.id)!.homeChannel, "essays", "the workspace has it as soon as the source answered")
  await source.settled()
  assert.equal(disk.has("notes/lantern-shop.md"), false)
  assert.match(disk.get("essays/lantern-shop.md")!, new RegExp(`id: ${vaultId}`))
  assert.match(disk.get("essays/link.md")!, /\[\[essays\/lantern-shop\]\]/)
  assert.ok(changes() > 0)
  assert.ok(calls.includes("POST /vault/rename"))

  // A channel renamed is one folder renamed, not a move per block.
  const before = calls.length
  await renameChannel("notes", "journal")
  await source.settled()
  assert.deepEqual(calls.slice(before).filter(call => call.startsWith("POST")), ["POST /vault/rename"])
  assert.ok(disk.has("journal/walk.md") && !disk.has("notes/walk.md"))
  assert.equal(byId(TID)!.homeChannel, "journal")
  assert.ok(channelRecords.some(channel => channel.path === "journal"))
  // Afterwards the moved block is still edited over the version the rename left.
  await autosave(TID, { body: "After the move." })
  await source.settled()
  assert.match(disk.get("journal/walk.md")!, /mood: calm[\s\S]*After the move\./)

  await deleteDoc(draft.id)
  await source.settled()
  assert.equal(disk.has("essays/lantern-shop.md"), false)
  assert.deepEqual(problems, [])
})

test("history starts from the vault's journal: who changed what, and the versions kept", async t => {
  const was = HOME["notes/walk.md"].replace("Yanaka, lanterns, cats.", "Yanaka.")
  const cid = async (text: string) => blobCid(new TextEncoder().encode(text))
  const journal = {
    events: [
      { at: "2026-11-20T09:00:00.000Z", op: "added", path: "notes/walk.md", by: "me", via: "add", hash: await cid(was) },
      { at: "2026-11-21T10:00:00.000Z", op: "changed", path: "notes/walk.md", by: "agent:claude-code", via: "write", before: await cid(was), hash: await cid(HOME["notes/walk.md"]) },
      { at: "2026-11-22T11:00:00.000Z", op: "changed", path: "notes/no-id.md", by: "unknown", via: "scan", hash: "bafkreinotkeptnotkeptnotkeptnotkept" },
    ],
    texts: { [await cid(was)]: was, [await cid(HOME["notes/walk.md"])]: HOME["notes/walk.md"] },
  }
  const { source } = await withHome(t, HOME, journal)
  const versions = source.history({ id: TID, layer: "private", store: "sealed" })
  assert.equal(versions.length, 2, "both kept versions; a change never kept is left out")
  const lines = journalOf().linesFor(TID)
  assert.deepEqual(lines.map(line => [line.op, line.actor.kind, line.actor.name]), [["create", "human", "you"], ["edit", "agent", "claude-code"]])
  assert.equal(journalOf().snapshotAt(lines[0].after)!.body, "Yanaka.")
  // A change made now follows on from the block as it was read, by you.
  open(TID, "edit")
  await autosave(TID, { body: "Yanaka, now." })
  const now = journalOf().linesFor(TID)
  assert.deepEqual(now.map(line => line.op), ["create", "edit", "edit"])
  assert.equal(journalOf().snapshotAt(now[2].before!)!.body, "Yanaka, lanterns, cats.")
  await source.settled()
})

test("who sees a block moves in its file once the person approves; public is Publish's; an agent's request waits for them", async t => {
  const requests: Request[] = [{ id: "5c3f8e6a-0000-4000-8000-000000000001", by: "agent:claude-code", path: "notes/no-id.md", from: "private", to: "friends", why: "To share with June.", status: "waiting" }]
  const { disk, calls, source, problems } = await withHome(t, HOME, undefined, requests)

  // The person, after the control's approval: the file is rewritten, and still reads as the same block.
  await setVisibility(TID, "friends")
  assert.equal(byId(TID)!.visibility, "friends", "the workspace has it as soon as the source answered")
  await source.settled()
  assert.ok(calls.includes("POST /vault/visibility"))
  // Only the layer changed: the file gains visibility, and kind so it stays a block, and nothing else.
  assert.equal(disk.get("notes/walk.md"), HOME["notes/walk.md"].replace(`id: ${TID}\n`, `id: ${TID}\nkind: text\nvisibility: friends\n`))
  // Back to only you, by the person: the property goes, kind stays.
  await setVisibility(TID, "private")
  await source.settled()
  assert.equal(props(disk.get("notes/walk.md")!).visibility, undefined)
  await setVisibility(TID, "friends")
  await source.settled()

  // An agent's move, approved by the person in the page, is sent with the agent that asked.
  await journalOf().actingAs({ kind: "agent", name: "Agent in this page" }, async () => { await setVisibility(TID, "private", { reason: "It names a friend." }) })
  await source.settled()
  assert.ok(calls.includes("asked by agent:Agent-in-this-page"))
  await setVisibility(TID, "friends")
  await source.settled()

  // Public is Publish's: nothing is sent, and the caller is told.
  const before = calls.length
  await assert.rejects(setVisibility(TID, "public"), /goes through Publish/)
  await source.settled()
  assert.equal(calls.length, before)
  assert.equal(byId(TID)!.visibility, "friends")
  assert.deepEqual(problems, [])

  // An agent's request waits; approved, the bridge moves the block and the workspace reads it again.
  // It is in the bell with the others: approved there, the same move runs, and the request is marked approved.
  const waiting = waitingRequests()
  assert.deepEqual(waiting.map(each => [each.askedBy, each.to, each.reason]), [["agent:claude-code", "friends", "To share with June."]])
  await approveMoveRequest(waiting[0].id)
  await source.settled()
  assert.equal(requests[0].status, "approved")
  assert.equal(bySlug("no-id")!.visibility, "friends")
  assert.equal(props(disk.get("notes/no-id.md")!).visibility, "friends")
  assert.deepEqual(await source.moves.requests(), [])
})

test("publishing goes through the plan the person saw, and the file is marked by the bridge's answer", async t => {
  const { disk, calls, source, problems } = await withHome(t)
  const ref = { id: TID, layer: "private" as const, store: "block" as const }
  const draft = await source.planPublish(ref)
  assert.deepEqual([draft.ready, draft.label, draft.address], [true, "Notes", "https://example.test/posts/notes/walk"])
  const walks = await source.planPublish(ref, { label: "Walks" })
  assert.equal(walks.address, "https://example.test/posts/walks/walk")

  // Changed after the plan: the plan is stale, and nothing is published.
  open(TID, "edit")
  await autosave(TID, { body: "Yanaka at night." })
  await assert.rejects(source.publishBlock(ref, walks), /changed since you saw the plan/)
  assert.ok(!calls.includes("POST /vault/publish"))

  const fresh = await source.planPublish(ref, { label: "Walks" })
  const done = await source.publishBlock(ref, fresh)
  assert.equal(done.address, "https://example.test/posts/walks/walk")
  assert.equal(byId(TID)!.visibility, "public", "the workspace reads the file the bridge marked")
  assert.equal(props(disk.get("notes/walk.md")!).visibility, "public")
  // The working copy and the disk agree, so what comes next is sent over the right version.
  assert.equal(source.readBlock({ ...ref, layer: "public" }).text, disk.get("notes/walk.md"))
  assert.deepEqual(problems, [])

  const down = await source.unpublishBlock({ ...ref, layer: "public" }, "friends")
  assert.deepEqual(down, { removed: true, address: "https://example.test/posts/notes/walk" })
  assert.equal(byId(TID)!.visibility, "friends")
  assert.equal(props(disk.get("notes/walk.md")!).visibility, "friends")
})

test("a key the bridge no longer takes says how to pair again", async t => {
  const realFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: "This is the agent key." }), { status: 403, headers: { "Content-Type": "application/json" } })) as typeof fetch
  t.after(() => { globalThis.fetch = realFetch })
  await assert.rejects(createLocalSource(bridge), (problem: unknown) => problem instanceof DOMException && problem.name === "NotAllowedError" && problem.message === UNPAIRED)
})

test("the Agents panel lists the agents that hold a key to the home; stopping one is done on this computer", async t => {
  const { source } = await withHome(t)
  const agents = await source.agents.list()
  assert.deepEqual(agents.map(each => [each.agent, each.state, each.firstSeen]), [["agent:claude-code", "active", "2026-11-20T10:00:00.000Z"]])
  assert.deepEqual(await source.agents.approvals(), [])
  await assert.rejects(source.agents.setState("agent:claude-code", "paused"), (problem: DOMException) => problem.name === "NotSupportedError" && /ohm agents remove claude-code/.test(problem.message))
})
