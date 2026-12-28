# Development rules

Rules for anyone changing the code. The contract these rules protect is
[DESIGN.md](DESIGN.md); the topology is [ARCHITECTURE.md](ARCHITECTURE.md).

## Layer rules

```text
infrastructure (MCP, CLI, repos, external services)  ──►  application (use cases)  ──►  domain
                     composition-root at src/app/intake/composition-root.ts
                     process bootstrap at src/main.ts
```

- `domain/**` and `application/**` must not import zod, `node:sqlite`,
  `node:http{,s}`, `@modelcontextprotocol/sdk` or anything under
  `infrastructure/**`. `domain/**` must not import `application/**`.
- Signer and ref-checker ports are domain ports (`domain/services/`);
  technical ports (logger, unit of work, write lock) live in
  `application/ports/`.
- Zod parsing lives only at driving edges: MCP tool schemas
  (`tools/*.tool.ts`) and config/CLI loaders (`infrastructure/config/`).
  Business validation (AIR contract, literal excerpts, lease, roles, dedupe,
  claim levels) lives in the use case or domain service.
- Repositories never open transactions. Multi-write operations run inside
  `IUnitOfWork.run(() => …)`; the callback is synchronous.
- The composition root is the only place that instantiates concrete adapters.

## Use cases

- One class per tool, file `{action}-{resource}.use-case.ts`, class
  `{Verbo}{Recurso}UseCase`, constructor injection only.
- `execute(payload): Promise<IProcessResponse<T>>` never throws for business
  flow: return `EProcessStatus.INVALID` with issues, or `EProcessStatus.ERROR`
  (via `internalErrorResponse()`) after logging the detail with
  `logUseCaseError`.
- Shared helpers for role checks, invalid responses and AIR issue mapping live
  in `application/process-response.utility.ts`; do not copy them into a use case.
- Use cases that read-modify-write run inside their injected `IWriteLock`
  (sqlite has one writer and handlers are async); the composition root wires one
  `SerialWriteLock` per process.

## Tool files

- One file per tool under
  `infrastructure/driving-adapters/mcp/tools/{name}.tool.ts` exporting
  `{NAME}_DESCRIPTION`, the complete zod input schema and a `create…Tool`
  factory. `inputShape` is always `Schema.shape` — never a degraded copy.
- Schemas are `strictObject`, mirror the AIR contract bounds (512 / 20000 /
  10000 / 1000, RFC 3339 timestamps) and call `.describe()` in English on
  every field and sub-object: the description is the contract the MCP client
  discovers.
- Tool names and roles live in `application/tool-role-policy.ts` (single source);
  the MCP server registers only the tools visible to the authenticated role, and
  the use case re-checks against the same table.
- `docs/tools.schema.json` is generated: after changing a schema run
  `npm run docs:schemas`; `test/docs.spec.ts` fails on drift.

## Repositories and store

- Ports live in `domain/repositories/*-interface.ts`; implementations in
  `infrastructure/repositories/sqlite/*.sqlite-repository.ts`. Operator config
  loaders live in `infrastructure/config/`, not in a repository.
- Receipts are append-only (sqlite triggers); never update or delete them.
- Keep unique partial indexes (`receipts_one_decision_uq`,
  `candidates_one_open_uq`) — they back the invariants of one decision per
  candidate and one open candidate per dedupe key.
- Evidence/source keys persist as JSON arrays (`sourceKey`), not with an
  embedded separator: SQLite truncates TEXT at NUL.

## Naming and naming-safe syntax

- Files `kebab-case`; interfaces `I…`; DTOs `I…Dto`; enums as `E…` const objects
  plus a same-name type (`enum` syntax is disabled by `erasableSyntaxOnly`).
- Use case: `submit-unit.use-case.ts` / `SubmitUnitUseCase`; repository port
  `unit-repository.interface.ts` / `IUnitRepository`; implementation
  `unit.sqlite-repository.ts` / `UnitSqliteRepository`; service
  `segment-records.service.ts` / `SegmentRecordsService`.
- Every subdirectory has an `index.ts` barrel.

## Documentation inside code

- TSDoc and comments in Spanish, high signal: explain the why (invariants,
  security, race conditions, external constraints), not what the code already
  says. No `@param` that restates the type.
- `.describe()` strings of zod schemas are in English because they are the
  MCP/JSON Schema contract, like tool descriptions and project docs.
- Never put secrets, real tokens or personal data in comments or examples.

## Commands

```bash
npm run typecheck      # tsc --noEmit
npm run lint           # biome check .
npm run format         # biome format --write .
npm run build          # tsdown -> dist/index.mjs, dist/server/main.mjs, dist/cli/*.mjs
npm test               # vitest run
npm run docs:schemas   # regenerate docs/tools.schema.json
npm run docs:dbml      # regenerate docs/database-schema.dbml
```

Layer leak check (must print nothing):

```bash
grep -rn "zod\|node:sqlite\|modelcontextprotocol\|node:http" \
  src/app/intake/domain src/app/intake/application
```

## Adding a tool

1. Add the payload/result DTOs in `domain/dtos`.
2. Add or extend repository ports and their sqlite implementations.
3. Write the use case (constructor DI, `IProcessResponse`, injected `IWriteLock` if it writes).
4. Wire it in `composition-root.ts`.
5. Add the role entry in `application/tool-role-policy.ts`.
6. Add `tools/{name}.tool.ts` with the complete zod schema and `.describe()`.
7. Register the tool (description, schema and factory) in `TOOL_SPECS` in
   `tool-registry.ts`; the MCP server and `docs/tools.schema.json` derive from it.
8. Add tests (use case + e2e tool visibility) and update `docs/REFERENCE.md`.
9. Run `npm run docs:schemas` and the verification commands.

## Change checklist

- [ ] `DESIGN.md` invariant still holds (or the change is an explicit decision).
- [ ] No layer leak; zod only at driving edges (MCP schemas, config/CLI loaders).
- [ ] Multi-write paths inside `IWriteLock` + `IUnitOfWork`.
- [ ] Secrets never reach logs, responses or the store.
- [ ] Tests updated or added; `docs/tools.schema.json` regenerated.
- [ ] Docs updated: `REFERENCE.md` for surface changes, `VERIFICATION.md` for
      behavior, `ARCHITECTURE.md` for topology or data changes.
