# Skills

Each skill has its own folder. `SKILL.md` is the instruction entry point; supporting
files stay beside it so the agent can read the complete method in one place.

[document-work](document-work/) turns each finished outcome into distinct human
and agent documentation. Its folder contains:

- [SKILL.md](document-work/SKILL.md): when and how to apply the skill.
- [Human writing guide](document-work/human-guide.md): purpose, dependency reasons and end-to-end use.
- [Agent writing guide](document-work/agent-guide.md): contracts, boundaries and verification.
- [Usage guide](document-work/README.md): what to expect and how to invoke it.
- [Agent contract](document-work/contract.md): integration and maintenance of the skill itself.

[build-tool](build-tool/SKILL.md) builds a small app for the person as a plain folder in
their home (`tools/<name>/index.html`), written with the agent's own file tools; `ohm serve`
puts it on their canvas and runs it sandboxed.

[vault](vault/SKILL.md) is how an agent works in the person's vault with the `ohm-vault` tools,
[start](start/SKILL.md) is the project's purpose and rules, and
[build-renderer](build-renderer/SKILL.md) makes a site's own pages build from records.

The curator, `design-home`, `suggest-labels`, `lint`, `host-pds`, `connections`, `migrate-site`
and `move-to-astro` were removed in the production refactor (tag `pre-refactor`).

The [repository README](../README.md) lists the other bundled skills.
