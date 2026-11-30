// Agents: the coding agents connected to ohm's tools, and the actions they wait for the member to approve.
import assert from "node:assert/strict"
import test from "node:test"
import { describe, summaryOf } from "../src/workspace/AgentsPanel"
import { answerAgent, loadAgents, setAgentState, setSource, waitingAgentActions } from "../src/workspace/store"
import { createFixtureSource } from "./fixtures/fixture-source"

test("an agent's action waits in Agents until the member approves or declines it", async () => {
  const fixture = createFixtureSource()
  await setSource(fixture)
  try {
    assert.deepEqual(await loadAgents(), { agents: [], approvals: [] })
    const save = fixture.agentAsks("agent:claude", "vault_save", { post: "The walk", audience: "only you", changes: ["body"] })
    const remove = fixture.agentAsks("agent:claude", "vault_delete", { post: "Old draft" })
    const loaded = await loadAgents()
    assert.deepEqual(loaded.agents.map(agent => [agent.agent, agent.state, agent.lastTool, agent.waiting]), [["agent:claude", "active", "vault_delete", 2]])
    assert.equal(waitingAgentActions(), 2)
    // Each card says what the action is, in the person's words.
    assert.deepEqual([describe(loaded.approvals[0]).title, describe(loaded.approvals[0]).lines], ["Change a post", [["Post", "The walk"], ["Seen by", "only you"], ["Changes", "body"]]])
    assert.equal(describe(loaded.approvals[1]).title, "Remove a post for good")
    // A closed card says what it is about in one line.
    assert.equal(summaryOf(loaded.approvals[0]), "The walk · only you")
    assert.deepEqual(await answerAgent(save.id, true), { id: save.id, state: "approved" })
    await assert.rejects(answerAgent(save.id, false), { name: "InvalidStateError" })
    assert.deepEqual(await answerAgent(remove.id, false), { id: remove.id, state: "declined" })
    assert.equal((await loadAgents()).approvals.length, 0)
    assert.equal(waitingAgentActions(), 0)
  } finally {
    await setSource(null)
  }
})

test("the member pauses, disconnects and allows again an agent; disconnecting declines what it waited for", async () => {
  const fixture = createFixtureSource()
  await setSource(fixture)
  try {
    const waiting = fixture.agentAsks("agent:codex", "vault_publish", { changes: 2 })
    await assert.rejects(setAgentState("codex", "paused"), { name: "DataError" })
    await assert.rejects(setAgentState("agent:codex", "gone" as never), { name: "DataError" })
    await setAgentState("agent:codex", "paused")
    assert.equal((await loadAgents()).agents[0].state, "paused")
    await setAgentState("agent:codex", "disconnected")
    assert.equal(waiting.state, "declined")
    await setAgentState("agent:codex", "active")
    assert.equal((await loadAgents()).agents[0].state, "active")
  } finally {
    await setSource(null)
  }
})
