# ohm vault

The vault is the part of ohm that knows what a person keeps: blocks and channels as Markdown files, the rules a block must meet, and the way a public block becomes a post on the person's own AT Protocol repository. Every published post is a [standard.site](https://standard.site) document (`site.standard.document`) with the post inside as `com.ohmmmm.post` content.

**Status, 2026-11-30.** This folder was cut down for production (see `production-refactor-plan.md` beside this repository). The Cloudflare vault service, friends and connections, mail, the curator, the Astro loader, Cirrus hosting and the mirror were removed; their code is at the git tag `pre-refactor`. The person's space is moving to the ohm service in ohm-onboarding, with this folder's format as the local copy.

## What is here

| Folder | What it is |
| --- | --- |
| [`vault/`](vault/) | The format and rules: a block as a file ([node.mjs](vault/node.mjs), [file.mjs](vault/file.mjs)), the index, the journal, grants, visibility moves, publish plans |
| [`mcp/`](mcp/) | The vault's tools for an agent on this computer ([local.mjs](mcp/local.mjs)), served by `ohm serve` at `/vault/mcp` |
| [`site-import/`](site-import/) | Bringing an existing website in: scan, plan, apply, compose |
| [`feed/`](feed/) | Talking to a PDS: records, standard.site documents, forms, rendering a post |
| [`scripts/`](scripts/) | The `ohm` commands |
| [`lexicons/`](lexicons/) | The post schema, `com.ohmmmm.post`, and the vault's own record types |
| [`skills/`](skills/) | The Claude Code plugin's skills |
| [`hooks/`](hooks/) | The plugin's hooks, which show Claude Code's activity on the person's canvas |

## Commands

From a checkout, `node bin/ohm.mjs <command>`; from anywhere, `npx github:haeinej/ohmmmm <command>`.

| Command | What it does |
| --- | --- |
| `vault` | Work with a vault folder on this machine: `init`, `index`, `status`, `inspect`, `search`, `mcp` |
| `site` | Bring an existing website in: `site scan`, `site import --plan FILE [--apply]`, `site compose`, `site check` |
| `publish` | Preview a post as a record; publish it with `--publish` |
| `profile` | Preview or save the profile |
| `posts` | List every public post on the PDS |
| `identity` | Show an identity and the record types in its repository |
| `lexicon` | Print a schema |
| `migrate` | Copy posts from an older post type to standard.site documents |
| `render` | Rebuild one of the site's own pages from a post |

Publishing needs `ATPROTO_APP_PASSWORD` in the command's own environment. Without `--publish`, nothing is written.

## The plugin

This folder is a Claude Code plugin (`/plugin install ohm --marketplace haeinej/ohmmmm`). It connects the agent to `ohm serve` on the person's computer with an agent key from `ohmmmm agents add claude-code`; that key reaches only the MCP routes. Its skills are listed in [skills/README.md](skills/README.md).

## Rules that stay

- **The post schema stays fixed.** Never add, rename or repurpose a field of `com.ohmmmm.post` or the profile ([docs/schema-layers.md](docs/schema-layers.md)).
- **Every post has a label, and its address comes from it:** `/posts/<label>/<sublabel>/<slug>` ([docs/labels.md](docs/labels.md)).
- **What an agent makes starts private.** Showing something to more people, publishing and deleting are the person's to approve.
- **Publish nothing without the owner's approval.** A record on a PDS is public the moment it is written.

## Develop

```sh
npm ci
npm test
```

Node 22.13 or later (the tests use `node:sqlite`).
