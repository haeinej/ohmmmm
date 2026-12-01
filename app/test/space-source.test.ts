// The app's home on the ohm service (src/data/space-source.ts), run against the service's own code from
// a sibling ohm-onboarding checkout, in memory. Skipped where that checkout is not beside this one (CI).
// Synthetic owner and content only.
import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import test from "node:test"
import { fileURLToPath } from "node:url"

const sibling = fileURLToPath(new URL("../../../ohm-onboarding/services/workspace/src/router.ts", import.meta.url))
const skip = existsSync(sibling) ? false : "needs ../ohm-onboarding beside ohmmmm"

async function space() {
  const root = "../../../ohm-onboarding/"
  const { ControlDb } = await import(`${root}services/workspace/src/control.ts`)
  const { createWorkspaceService } = await import(`${root}services/workspace/src/router.ts`)
  const { Sealer } = await import(`${root}services/workspace/src/seal.ts`)
  const { LocalSqliteStore } = await import(`${root}packages/storage/src/local-sqlite.ts`)
  const { SCOPES } = await import(`${root}packages/contracts/src/methods.ts`)
  const control = new ControlDb()
  const sealer = await Sealer.fromRaw(crypto.getRandomValues(new Uint8Array(32)), "test-1")
  const service = createWorkspaceService({ control, store: new LocalSqliteStore(), environment: "test", allowLocalIdentity: true, sealer })
  const did = "did:web:someone.example.test"
  control.linkIdentity({ userId: "user_someone", did, mode: "managed", status: "linked" })
  const { token } = await control.createGrant({ userId: "user_someone", did, scopes: SCOPES, environment: "test", clientName: "test", ttlSeconds: 3600 })
  const fetch = ((input: RequestInfo | URL, init?: RequestInit) => service(new Request(input, init))) as typeof globalThis.fetch
  const made = await (await fetch("http://ohm.test/xrpc/com.ohmmmm.workspace.create", {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ name: "Home", idempotencyKey: "test-key-create" }),
  })).json() as { workspaceId: string }
  const { createSpaceSource } = await import("../src/data/space-source")
  return createSpaceSource({ origin: "http://ohm.test", token, did, workspaceId: made.workspaceId, fetch })
}

const block = (id: string, title: string, body: string) => ({ path: `notes/${title.toLowerCase().replace(/\W+/g, "-")}.md`, text: `---\nid: ${id}\nkind: text\ntitle: ${title}\n---\n${body}\n` })

test("blocks round-trip through the ohm service as their own files, under their own IDs", { skip }, async () => {
  const source = await space()
  const ref = { id: "3n3aaaaaaaaab", layer: "private" as const, store: "sealed" as const }
  const file = block(ref.id, "Morning walk", "The heron was back.")
  const { version } = await source.saveBlock(ref, file, null)
  const heads = await source.listBlocks()
  assert.deepEqual(heads.map(head => [head.id, head.path, head.title, head.layer]), [["3n3aaaaaaaaab", "notes/morning-walk.md", "Morning walk", "private"]])
  assert.equal((await source.readBlock(ref)).text, file.text)
  await assert.rejects(source.saveBlock(ref, block(ref.id, "Morning walk", "Stale."), "rnotthisone"), { name: "InvalidStateError" })
  const next = await source.saveBlock(ref, block(ref.id, "Morning walk", "Then it flew off."), version)
  const history = await source.history(ref)
  assert.deepEqual(history.map(each => each.version), [next.version, version])
  assert.match((await source.readVersion(ref, version)).text, /The heron was back/)
  assert.equal((await source.search({ query: "flew" }))[0].title, "Morning walk")
  await source.deleteBlock(ref, next.version)
  assert.deepEqual(await source.listBlocks(), [])
})

test("a block made under a draft ID is found again by the ID in its file", { skip }, async () => {
  const source = await space()
  await source.saveBlock({ id: "draft-1", layer: "private", store: "sealed" }, block("3n3jyvh6jycji", "Seed packets", "Basil."), null)
  const [head] = await source.listBlocks()
  assert.equal(head.id, "3n3jyvh6jycji")
  assert.match((await source.readBlock(head)).text, /Basil/)
})

test("channels and the cortex are units too; friends-only is refused plainly", { skip }, async () => {
  const source = await space()
  await source.channels.save({ path: "notes/_channel.md", text: "---\ntitle: Notes\n---\n" }, null)
  assert.deepEqual((await source.channels.list()).map(each => [each.path, each.title]), [["notes", "Notes"]])
  await source.cortex.save("observation-1", { path: "observations/walks.md", text: "Walks early." }, null)
  assert.deepEqual((await source.cortex.list()).map(each => [each.id, each.text]), [["observations/walks.md", "Walks early."]])
  await assert.rejects(source.cortex.save("skill-1", { path: "skills/x/SKILL.md", text: "x" }, null), { name: "DataError" })
  await assert.rejects(source.saveBlock({ id: "3n3aaaaaaaaad", layer: "friends", store: "block" }, block("3n3aaaaaaaaad", "Shared", "x"), null), { name: "NotSupportedError" })
  await assert.rejects(source.channels.move("notes", "elsewhere", null), { name: "NotSupportedError" })
})

test("approving with a grant older than ten minutes asks for a new grant once, then retries", async () => {
  const { createSpaceSource } = await import("../src/data/space-source")
  const seen: string[] = []
  let signedInRecently = true
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input))
    const bearer = new Headers(init?.headers).get("Authorization")
    seen.push(`${url.pathname} ${bearer ?? "cookie"}`)
    if (url.pathname === "/api/account/workspace-grant") return signedInRecently ? Response.json({ token: "fresh-token" }) : Response.json({ code: "SESSION_NOT_FRESH" }, { status: 403 })
    if (bearer === "Bearer old-token") return Response.json({ error: "Forbidden", message: "Managing grants needs a recent grant", reason: "FreshAuthenticationRequired" }, { status: 403 })
    return Response.json({ proposal: { state: "approved" } })
  }) as typeof globalThis.fetch
  const source = createSpaceSource({ origin: "http://ohm.test", token: "old-token", did: "did:web:someone.example.test", workspaceId: "ws_1", fetch })
  await source.agents.answer("prop_1", true)
  assert.deepEqual(seen, [
    "/xrpc/com.ohmmmm.space.answerProposal Bearer old-token",
    "/api/account/workspace-grant cookie",
    "/xrpc/com.ohmmmm.space.answerProposal Bearer fresh-token",
  ])

  signedInRecently = false
  const stale = createSpaceSource({ origin: "http://ohm.test", token: "old-token", did: "did:web:someone.example.test", workspaceId: "ws_1", fetch })
  await assert.rejects(stale.agents.answer("prop_1", true), { name: "NotAllowedError", message: /sign in to ohm again/ })
})
