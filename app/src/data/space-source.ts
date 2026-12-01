// Your home on the ohm service: the person's space in ohm-onboarding (`com.ohmmmm.space.*`,
// docs/space-and-agents.md there), read and written with the person's own grant. It answers the same
// HomeSource as the folder on this computer (local-source.ts), so the workspace runs one way for both.
//
// Every block, channel file and agents' file is one unit that keeps its place in the home (`path`) and
// its whole Markdown file as its text, so the files read exactly as they do in a folder. A unit's ID is
// made from the block's own vault ID, so the same block is always the same unit.
//
// What the service does not hold yet says so: friends-only blocks (the service has private and public),
// pictures, moving a channel, and publishing to the PDS. The cortex is memory and observations only.
import { isPostId } from "../../../vault/vault/file.mjs"
import { readNode, readVault, evidence } from "../../../vault/vault/node.mjs"
import {
  emptyPlan, mediaName, searchInput, type BlockFile, type BlockHead, type BlockRef, type ChannelHead, type CortexFile,
  type HistoryVersion, type HomeFile, type HomeSource, type Layer, type MoveTarget, type VisibilityMove,
} from "./source"
import type { SearchHit } from "./search"

const CHANNEL_FILE = "_channel.md"
const AGENTS = "agents/"

/** What the service answered about one unit. */
type UnitHead = { id: string; type: "block" | "channel" | "memory" | "observation"; title: string | null; path: string | null; visibility: "private" | "public"; revision: string; updatedAt: string }
type Unit = UnitHead & { body?: string }
type Listed = UnitHead & { unit: { body?: string; path?: string; title?: string; type: UnitHead["type"]; visibility: UnitHead["visibility"] } }

export type SpaceConnection = { origin: string; token: string; did: string; workspaceId: string; fetch?: typeof fetch }

/** The service's error codes, as the DOMException names the workspace already handles. */
const NAMES: Record<string, string> = {
  RevisionConflict: "InvalidStateError", NotFound: "NotFoundError", InvalidInput: "DataError", NeedsApproval: "NotAllowedError",
  Forbidden: "NotAllowedError", Unauthorized: "NotAllowedError", PayloadTooLarge: "DataError", RateLimited: "QuotaExceededError",
}
const notYet = (what: string) => new DOMException(`${what} is not on the ohm service yet.`, "NotSupportedError")
const FRIENDS = "Friends-only blocks are not on the ohm service yet: a block there is only yours or everyone's."

const base32 = (bytes: Uint8Array) => {
  const bits = [...bytes].map(byte => byte.toString(2).padStart(8, "0")).join("")
  return (bits.match(/.{1,5}/g) ?? []).map(group => "abcdefghijklmnopqrstuvwxyz234567"[parseInt(group.padEnd(5, "0"), 2)]).join("")
}
/** The unit for a vault ID: the ID itself when it is a vault TID, otherwise a short hash of it. */
export async function unitIdOf(key: string): Promise<string> {
  if (isPostId(key)) return `u_${key}`
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)))
  return `u_${base32(digest).slice(0, 26)}`
}
const folderOf = (path: string) => path.slice(0, -(CHANNEL_FILE.length + 1))
type Node = { type: string; id?: string; title?: string; visibility?: string }
const nodeOf = (path: string, text: string) => readNode(path, text)?.node as Node | undefined
/** A block's ID in the workspace: its vault ID, or the one its place gives it (as local-source does). */
const blockIdOf = (path: string, text: string) => nodeOf(path, text)?.id ?? `file:${path}`
const refOf = (path: string, text: string, layer: Layer): BlockRef => ({ id: blockIdOf(path, text), layer, store: layer === "private" ? "sealed" : "block" })
const unitType = (cortexPath: string) => cortexPath.startsWith("observations/") ? "observation" as const : "memory" as const

/**
 * Signs the app in to the person's space on this origin: a grant from their ohm sign-in (the account
 * app's `/api/account/workspace-grant`, which needs a recent sign-in), then their first workspace.
 * Null when they are not signed in here, or have no workspace yet.
 */
export async function connectSpace(origin = location.origin, send: typeof fetch = fetch): Promise<SpaceConnection | null> {
  const kept = sessionStorage.getItem("ohm.space")
  if (kept) {
    const connection = JSON.parse(kept) as SpaceConnection
    const check = await send(new URL("/xrpc/com.ohmmmm.space.listUnits?" + new URLSearchParams({ workspaceId: connection.workspaceId, type: "channel" }), origin), { headers: { Authorization: `Bearer ${connection.token}` } }).catch(() => null)
    if (check?.ok) return { ...connection, origin }
    sessionStorage.removeItem("ohm.space")
  }
  const granted = await send(new URL("/api/account/workspace-grant", origin), {
    method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clientName: "ohm app", ttlSeconds: 12 * 3600 }),
  }).catch(() => null)
  if (!granted?.ok) return null
  const { token, did } = await granted.json() as { token: string; did: string }
  const listed = await send(new URL("/xrpc/com.ohmmmm.workspace.list", origin), { headers: { Authorization: `Bearer ${token}` } })
  if (!listed.ok) return null
  const { workspaces } = await listed.json() as { workspaces: { workspaceId: string; status: string }[] }
  const workspace = workspaces.find(each => each.status === "active")
  if (!workspace) return null
  const connection = { origin, token, did, workspaceId: workspace.workspaceId }
  sessionStorage.setItem("ohm.space", JSON.stringify({ token, did, workspaceId: workspace.workspaceId }))
  return connection
}

export function createSpaceSource(connection: SpaceConnection) {
  const { origin, workspaceId, did } = connection
  let token = connection.token
  const send = connection.fetch ?? fetch
  const key = () => `app-${crypto.randomUUID()}`

  // Approving and making agent keys need a grant from the last ten minutes (the service checks it).
  // The app asks the account app for a new one from the person's sign-in, once; if that sign-in is
  // older than ten minutes too, the person has to sign in again.
  async function regrant() {
    const granted = await send(new URL("/api/account/workspace-grant", origin), {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clientName: "ohm app", ttlSeconds: 12 * 3600 }),
    }).catch(() => null)
    if (!granted?.ok) throw new DOMException("For your security, sign in to ohm again, then try once more.", "NotAllowedError")
    token = (await granted.json() as { token: string }).token
    if (typeof sessionStorage !== "undefined") sessionStorage.setItem("ohm.space", JSON.stringify({ token, did, workspaceId }))
  }

  async function call<T>(method: string, input: Record<string, unknown>, verb: "GET" | "POST" = "GET", signal?: AbortSignal, fresh = false): Promise<T> {
    const url = new URL(`/xrpc/com.ohmmmm.${method}`, origin)
    const body = { workspaceId, ...input }
    if (verb === "GET") for (const [field, value] of Object.entries(body)) if (value !== undefined) url.searchParams.set(field, String(value))
    const idempotencyKey = key()
    const response = await send(url, {
      method: verb, signal, headers: { Authorization: `Bearer ${token}`, ...(verb === "POST" ? { "Content-Type": "application/json" } : {}) },
      ...(verb === "POST" ? { body: JSON.stringify({ ...body, idempotencyKey }) } : {}),
    })
    const answer = await response.json().catch(() => ({})) as Record<string, unknown>
    if (!response.ok && answer.reason === "FreshAuthenticationRequired" && !fresh) {
      await regrant()
      return call<T>(method, input, verb, signal, true)
    }
    if (!response.ok) throw new DOMException(String(answer.message ?? `The ohm service answered ${response.status}.`), NAMES[String(answer.error)] ?? "NetworkError")
    return answer as T
  }
  const all = async () => (await call<{ units: Listed[] }>("space.listUnits", { full: "1" })).units
  const read = (id: string) => call<{ unit: Unit; revision: string }>("space.getUnit", { id })
  const put = (id: string, replaces: string | null, unit: Record<string, unknown>) =>
    call<{ revision: string }>("space.putUnit", { id, replaces, unit }, "POST")

  // A block's unit comes from the vault ID in its own file. A block made in this session is known to the
  // workspace by a draft ID until it is read again, so that ID is remembered here too.
  const unitIds = new Map<string, string>()
  const unitOfBlock = async (refId: string, file?: HomeFile) => {
    if (file) {
      const id = await unitIdOf(nodeOf(file.path, file.text)?.id ?? refId)
      unitIds.set(refId, id)
      return id
    }
    return unitIds.get(refId) ?? unitIdOf(refId)
  }

  // The cortex's own IDs for files made in this session, by the path the service keeps them under.
  const cortexPaths = new Map<string, string>()

  type Space = HomeSource & { space: { did: string; workspaceId: string }; historyOf(unitId: string): Promise<HistoryVersion[]> }
  const agentKeys = async () => (await call<{ agents: { grantId: string; name: string; state: string; createdAt: string; expiresAt: string }[] }>("agents.list", {})).agents
  const source: Space = {
    space: { did, workspaceId },
    account() { return Promise.resolve({ did, user: { name: did }, mirrored: false, service: origin }) },

    async listBlocks(layers: readonly Layer[] = ["public", "friends", "private"]) {
      return (await all()).filter(each => each.type === "block" && each.path && layers.includes(each.visibility)).map((each): BlockHead => ({
        ...refOf(each.path!, each.unit.body ?? "", each.visibility), path: each.path!, title: each.title ?? undefined, version: each.revision,
      }))
    },
    async readBlock(ref: BlockRef): Promise<BlockFile> {
      const { unit, revision } = await read(await unitOfBlock(ref.id))
      return { path: unit.path!, text: unit.body ?? "", version: revision }
    },
    async saveBlock(ref: BlockRef, file: HomeFile, replaces: string | null) {
      if (ref.layer === "friends") throw new DOMException(FRIENDS, "NotSupportedError")
      const node = nodeOf(file.path, file.text)
      if (node?.type !== "block") throw new DOMException("Give a vault block file.", "DataError")
      const id = await unitOfBlock(ref.id, file)
      // Who sees a block is changed with its visibility control, never by saving it.
      const visibility = replaces === null ? ref.layer : undefined
      const { revision } = await put(id, replaces, { type: "block", path: file.path, body: file.text, ...(node.title ? { title: node.title } : {}), ...(visibility ? { visibility } : {}) })
      return { version: revision }
    },
    async deleteBlock(ref: BlockRef, replaces: string) {
      await call("space.deleteUnit", { id: await unitOfBlock(ref.id), replaces }, "POST")
    },
    async vault(layers: readonly Layer[] = ["public", "friends", "private"]) {
      return readVault((await all()).filter(each => each.path && (each.type === "channel" || (each.type === "block" && layers.includes(each.visibility))))
        .map(each => ({ path: each.path!, text: each.unit.body ?? "" })))
    },
    async connections(layers?: readonly Layer[]) { return evidence(await source.vault(layers)) as ReturnType<typeof evidence> },

    channels: {
      async list(): Promise<ChannelHead[]> {
        return (await all()).filter(each => each.type === "channel" && each.path).map(each => ({ path: folderOf(each.path!), version: each.revision, ...(each.title ? { title: each.title } : {}) }))
      },
      async read(path: string) {
        const { unit, revision } = await read(await unitIdOf(`channel:${path}`))
        return { path: `${path}/${CHANNEL_FILE}`, text: unit.body ?? "", version: revision }
      },
      async save(file: HomeFile, replaces: string | null) {
        const folder = file.path.replace(new RegExp(`/${CHANNEL_FILE}$`), "")
        const node = nodeOf(`${folder}/${CHANNEL_FILE}`, file.text)
        if (node?.type !== "channel") throw new DOMException("Give a channel file.", "DataError")
        const { revision } = await put(await unitIdOf(`channel:${folder}`), replaces, { type: "channel", path: `${folder}/${CHANNEL_FILE}`, body: file.text, ...(node.title ? { title: node.title } : {}) })
        return { version: revision }
      },
      async move(): Promise<never> { throw notYet("Moving a channel") },
      async remove(path: string, replaces: string) {
        await call("space.deleteUnit", { id: await unitIdOf(`channel:${path}`), replaces }, "POST")
      },
    },

    // The cortex is memory and observations, kept as private units under agents/ in the home.
    cortex: {
      async list(): Promise<CortexFile[]> {
        return (await all()).filter(each => (each.type === "memory" || each.type === "observation") && each.path?.startsWith(AGENTS)).map(each => {
          const path = each.path!.slice(AGENTS.length)
          return { id: path, path, text: each.unit.body ?? "", version: each.revision }
        })
      },
      async read(id: string): Promise<CortexFile> {
        const path = cortexPaths.get(id) ?? id
        const { unit, revision } = await read(await unitIdOf(`cortex:${path}`))
        return { id, path, text: unit.body ?? "", version: revision }
      },
      async save(id: string, file: HomeFile, replaces: string | null) {
        if (!/^(profile\.md|observations\/[^/]+\.md|memory\/[^/]+\.md)$/.test(file.path)) throw new DOMException("The cortex here keeps memory and observations only.", "DataError")
        cortexPaths.set(id, file.path)
        const { revision } = await put(await unitIdOf(`cortex:${file.path}`), replaces, { type: unitType(file.path), path: `${AGENTS}${file.path}`, body: file.text })
        return { version: revision }
      },
      async saveMany(changes: Parameters<HomeSource["cortex"]["saveMany"]>[0]) {
        const out: { id: string; version?: string; removed?: boolean }[] = []
        for (const change of changes) {
          if ("remove" in change) { await source.cortex.remove(change.id, change.replaces); out.push({ id: change.id, removed: true }) }
          else out.push({ id: change.id, ...await source.cortex.save(change.id, change.file, change.replaces) })
        }
        return out
      },
      async remove(id: string, replaces: string) {
        await call("space.deleteUnit", { id: await unitIdOf(`cortex:${cortexPaths.get(id) ?? id}`), replaces }, "POST")
      },
      async history(id: string) { return source.historyOf(await unitIdOf(`cortex:${cortexPaths.get(id) ?? id}`)) },
      async readVersion(id: string, rev: HistoryVersion["rev"]) {
        const path = cortexPaths.get(id) ?? id
        const { unit } = await call<{ unit: Unit }>("space.getVersion", { id: await unitIdOf(`cortex:${path}`), revision: String(rev) })
        return { path, text: unit.body ?? "" }
      },
      async journal() {
        const { entries } = await call<{ entries: { unitId: string; action: string; agentName: string | null; at: string }[] }>("space.getJournal", {})
        return entries.map((entry, seq) => ({ seq, created: entry.at, entry: { ...entry, by: entry.agentName ? `agent:${entry.agentName}` : "you" } }))
      },
    },

    media: {
      async has() { return [] as string[] },
      async put(bytes: Uint8Array<ArrayBuffer>): Promise<never> { void mediaName(bytes); throw notYet("A picture") },
      async get(): Promise<Blob> { throw notYet("A picture") },
      async rendition(): Promise<Blob> { throw notYet("A picture") },
    },
    moves: {
      async requests() { return [] },
      async decline() {},
      async record() { return { state: "done" } },
      publishPage(): string { throw notYet("Publishing to your PDS") },
    },

    // The person's agents: their keys, and what they asked for. An agent's ask is a proposal the service
    // keeps, with a card the service wrote from the exact change.
    agents: {
      async list() {
        const agents = await agentKeys()
        const { proposals } = await call<{ proposals: { agentName: string | null; state: string }[] }>("space.listProposals", { state: "waiting" })
        return agents.map(agent => ({
          agent: `agent:${agent.name}`, state: (agent.state === "revoked" ? "disconnected" : agent.state) as "active" | "paused" | "disconnected",
          firstSeen: agent.createdAt, lastSeen: agent.createdAt, waiting: proposals.filter(each => each.agentName === agent.name).length, recent: [],
        }))
      },
      async approvals() {
        const { proposals } = await call<{ proposals: { proposalId: string; agentName: string | null; state: string; plan: { action: string }; card: { title: string; lines: [string, string][]; destructive: boolean }; createdAt: string }[] }>("space.listProposals", { state: "waiting" })
        return proposals.map(each => ({
          id: each.proposalId, agent: `agent:${each.agentName ?? "client"}`, tool: each.plan.action === "delete" ? "vault_delete" : each.plan.action === "publish" ? "vault_publish" : "vault_set_visibility",
          shown: { ...Object.fromEntries(each.card.lines), title: each.card.title }, state: each.state as "waiting", asked: each.createdAt,
        }))
      },
      async answer(id: string, approve: boolean) { await call("space.answerProposal", { proposalId: id, answer: approve ? "approve" : "decline" }, "POST") },
      async setState(agent: string, state: "active" | "paused" | "disconnected") {
        const listed = (await agentKeys()).find(each => `agent:${each.name}` === agent)
        if (!listed) throw new DOMException("There is no such agent.", "NotFoundError")
        if (state === "disconnected") await call("access.revokeGrant", { grantId: listed.grantId }, "POST")
        else await call("agents.setState", { grantId: listed.grantId, state }, "POST")
      },
    },
    async agenda(): Promise<never> { throw notYet("The agenda") },

    async search(input: Parameters<HomeSource["search"]>[0], signal?: AbortSignal): Promise<SearchHit[]> {
      const { query, limit } = searchInput(input)
      const { units } = await call<{ units: (UnitHead & { excerpt: string })[] }>("space.searchUnits", { query, limit: String(Math.min(limit, 99)) }, "GET", signal)
      return units.filter(each => each.path && (each.type === "block" || each.type === "memory" || each.type === "observation")).map(each => ({
        id: each.type === "block" ? `file:${each.path}` : each.path!.slice(AGENTS.length), title: each.title ?? each.path!, kind: each.type === "block" ? "text" as const : each.path!.endsWith("profile.md") ? "profile" as const : "observation" as const,
        location: each.path!.split("/").slice(0, -1).join(" / "), excerpt: each.excerpt,
      }))
    },
    async historyOf(unitId: string): Promise<HistoryVersion[]> {
      const { versions } = await call<{ versions: { revision: string; createdAt: string; action: string | null }[] }>("space.getHistory", { id: unitId })
      return versions.filter(each => each.action !== "delete").map(each => ({ rev: each.revision, version: each.revision, created: each.createdAt }))
    },
    async history(ref: BlockRef) { return source.historyOf(await unitOfBlock(ref.id)) },
    async readVersion(ref: BlockRef, rev: HistoryVersion["rev"]) {
      const { unit } = await call<{ unit: Unit }>("space.getVersion", { id: await unitOfBlock(ref.id), revision: String(rev) })
      return { path: unit.path!, text: unit.body ?? "" }
    },
    visibilityMove(ref: BlockRef, to: Layer): VisibilityMove {
      if (to === "friends" || ref.layer === "friends") throw new DOMException(FRIENDS, "NotSupportedError")
      if (ref.layer === to) throw new DOMException("It is already there.", "NotSupportedError")
      return { from: ref.layer, to, action: to === "public" ? "publish" : "copy-and-remove", warning: to === "public" ? "Everyone will be able to see it." : "It will be only yours. Anyone who already saw it keeps what they saw." }
    },
    async moveVisibility(ref: BlockRef, target: MoveTarget, version: string) {
      if (target.layer === "friends") throw new DOMException(FRIENDS, "NotSupportedError")
      const answer = await call<{ revision: string }>("space.setVisibility", { id: await unitOfBlock(ref.id), replaces: version, visibility: "private" }, "POST")
      return { ref: { ...ref, layer: "private" as const, store: "sealed" as const }, version: answer.revision, cleanupPending: false }
    },
    async publishPlan() { return emptyPlan() },
  }
  return source
}

export type SpaceSource = ReturnType<typeof createSpaceSource>
