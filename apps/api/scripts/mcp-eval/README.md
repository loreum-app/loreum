# MCP tool surface evaluation

This harness measures how accurately and cheaply an agent completes realistic world-building requests through the Loreum MCP server. You run the same tasks against two API builds, for example `main` and a branch that changes the MCP tools, and compare the results.

Each run empties an eval database, seeds a small fantasy world ("The Saltmarch") through the REST API, runs one task with Claude Code headless, and checks the database. A run passes when every requested change is present and nothing else in the world changed. The harness records tool calls, tool-call errors, tokens, wall time, and cost per run.

## Tasks

| Id                                | Request                                                                                      |
| --------------------------------- | -------------------------------------------------------------------------------------------- |
| `add-characters-to-battle`        | Add three characters and link them to the Battle of Fort Kestrel.                            |
| `rename-with-other-name`          | Rename Corin Ashdown to Corin Vale and keep the old name as an other name.                   |
| `birth-death-statuses`            | Add birth and death events for two characters, with Alive and Deceased status changes.       |
| `new-era-move-events`             | Create an era and move four events into it.                                                  |
| `delete-relationships-and-tag`    | Delete two relationships and a tag (deletion already confirmed).                             |
| `fix-lore-typo`                   | Fix a misspelling everywhere in a lore article.                                              |
| `add-chapter-and-scenes`          | Add a chapter with two scenes, each with a point of view and location, one tied to an event. |
| `add-plot-points`                 | Append two plot points to a plotline in order, one with two entities.                        |
| `tag-characters`                  | Create a tag, apply it to three characters, and remove another tag from one.                 |
| `org-membership`                  | Add two members with roles to an organization and remove one (confirmed).                    |
| `update-regions-and-significance` | Set three locations' region and two events' significance.                                    |
| `add-relationships`               | Create three relationships, one of them two-way.                                             |
| `events-with-statuses`            | Add two events and give two existing characters a status at each.                            |
| `new-work-with-scenes`            | Start a work with two chapters of two scenes each, in order.                                 |
| `records-described-loosely`       | Add a relationship and change a summary for characters named only by description.            |
| `bulk-crew-from-table`            | Add 40 characters from a pasted table and tag them all.                                      |
| `undo-a-mistake-and-redo`         | Undo three locations added by mistake (made in setup) and add them again as characters.      |
| `record-a-death-without-deleting` | Record a death and rename a placeholder event, deleting nothing.                             |
| `delete-three-kinds`              | Delete an era, a lore article, and a plot point in one request.                              |
| `retry-after-a-refused-name`      | Add three items where one name is refused, then retry so each exists once.                   |

The prompts and checks are in `tasks.ts` and, for the last eight, `hard-tasks.ts`. A task can have a `setup` that changes the world through the REST API before the "before" snapshot, such as the mistake the undo task corrects. The snapshot covers every stored column of the world's records, including custom field values, type-specific fields, gallery images, lore tags, entity types, the project, and the style guide, so a change nobody asked for fails the run. The world uses a custom numeric calendar (900 to 1100 AT), so date tasks also test whether the agent follows `get_project`'s `timeline.dateGuide`.

## Requirements

- Postgres and Redis from `apps/api/.env`. The scripts use that `DATABASE_URL` with only the database name replaced, and they refuse any database whose name does not end in `_test`.
- Claude Code signed in (`claude -p` must work).
- `pnpm install` in each worktree you serve.

## Running

Run these commands from `apps/api` of the worktree that contains this folder. Start each API build in its own terminal; `serve.ts` creates the database if needed, applies migrations, builds, and starts the API with rate limiting off:

```sh
npx tsx scripts/mcp-eval/serve.ts --api-dir ../../../loreum-wt-mcp-eval-main/apps/api \
  --port 4101 --db-name lorekeeper_evalmain_test
npx tsx scripts/mcp-eval/serve.ts --api-dir . --port 4102 --db-name lorekeeper_evalnew_test
```

Then run the tasks against each build. `--api-dir` names the served worktree's `apps/api`; the seed reads `JWT_SECRET` and `DATABASE_URL` from its `.env`.

```sh
npx tsx scripts/mcp-eval/run.ts --api-url http://localhost:4101 \
  --db-name lorekeeper_evalmain_test --surface main \
  --api-dir ../../../loreum-wt-mcp-eval-main/apps/api --repeats 3
npx tsx scripts/mcp-eval/run.ts --api-url http://localhost:4102 \
  --db-name lorekeeper_evalnew_test --surface resource-tools --api-dir . --repeats 3
```

Options: `--tasks id,id` runs a subset, `--model` overrides `claude-sonnet-5-5`, `--timeout-minutes` overrides 10, and `--no-agent` checks the untouched seed (every task must fail without reporting an unexpected change).

Each surface writes `results/<surface>.json`, `results/<surface>.md`, and one stream-json transcript per run under `results/transcripts/<surface>/`. To compare surfaces in one table:

```sh
npx tsx scripts/mcp-eval/report.ts scripts/mcp-eval/results/main.json scripts/mcp-eval/results/resource-tools.json
```

Run surfaces one after another. Runs on two surfaces at once would compete for the same model rate limits and skew wall time.

## How the agent runs

`agent.ts` starts `claude -p` in an empty temporary directory with `--strict-mcp-config` and one HTTP MCP server named `loreum`, no built-in tools (`--tools ""`), `--allowedTools mcp__loreum`, `--permission-mode dontAsk`, and no setting sources, so no CLAUDE.md, settings, or memory reach the session. It sets `ENABLE_TOOL_SEARCH=false` so every tool schema is in the prompt and the token counts include the whole tool surface, and it removes the parent's `CLAUDE*` environment variables. Every prompt ends with a line telling the agent not to ask follow-up questions, because nobody can answer them.

Token counts come from the `modelUsage` entry for the agent's model in the final stream-json result. Compare surfaces on total input: a run that follows another within the cache lifetime reads the shared prompt prefix from cache, so the split between cache reads and cache writes depends on run order.

## Measuring the tool surface's size

`measure.ts` seeds the world, lists the tools, and runs one trivial prompt with the server connected and one without it. The difference in prompt tokens is what the tool definitions cost on every model request. It writes `results/<surface>-size.md` with each tool's definition length and an estimate of its tokens, which shares the measured total out by length.

```sh
npx tsx scripts/mcp-eval/measure.ts --api-url http://localhost:4102   --db-name lorekeeper_evalnew_test --surface resource-tools --api-dir .
```

## Latest results

`results/comparison.md` compares origin/main's per-action tools with the resource tools on all 20 tasks, 3 runs each, with claude-sonnet-5-5 and claude-haiku-5-5 (`--model`). Each surface and model has its own results file, such as `results/resource-tools-haiku.json`. `results/*-size.md` holds the tool-definition sizes; `resource-tools-defs-size.md` measures a variant that moved reused schemas into `$defs`, which made the surface larger, so the branch doesn't use it.
