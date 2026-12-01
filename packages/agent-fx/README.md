# @patchsmith/agent-fx

The default app builder for chat and MCP. Uses the stock `@ai-sdk/harness-fx` adapter, native tools and session persistence, with Patchsmith instructions, six app-building skills, and one host-side deployment tool.

fx runs on the host. File and shell tools run in a persistent Vercel Sandbox; source is stored on the app's shared Drive. Before the first model step, workspace preparation initializes new apps with `patchsmith init --bare` and installs dependencies. The bare app contains configuration, tooling, bindings and the client root, with no example views or backend. Existing apps are preserved; interrupted installations resume using a setup marker. Deployment credentials stay on the host.

Each model step runs in a durable Workflow step. Finished turns save fx's resume state and stop the sandbox. Failed or cancelled turns invalidate the thread and remove its sandbox while preserving source. A database lease prevents concurrent app writers.

Harness-fx now stores self-contained checkpoints in the host-owned resume state. Threads saved by 1.0.69 contain sandbox file references and require a new thread after this upgrade. Let in-flight Workflow runs finish before rollout.

GPT-6.1 Sol and Sol Fast use low reasoning effort to reduce generation latency. Other models use their default effort.

The web host declares `libfx` directly so Nitro traces its native addons into the deployment. Keep that exact version aligned with the dependency pinned by `@ai-sdk/harness-fx`; Workflow externalizes `libfx`, so a different host version can replace the adapter's runtime in production. The web runtime resolution test guards this alignment.

Configure `AI_GATEWAY_API_KEY` or Vercel OIDC on the host, with optional `AI_GATEWAY_BASE_URL`.

## Instructions, skills, and examples

`src/instructions.md` routes tasks to the six skills registered in `src/skills.ts`, including `patchsmith-hooks` for host-triggered backend work and `patchsmith-backend` for Workers runtime compatibility, outbound requests, async lifetimes, and integration diagnostics. The backend guide explicitly covers unsupported `redirect: "error"` and adapts Cloudflare guidance to the APIs apps receive, without suggesting platform bindings or configuration. App-specific UI, callback, styling, view, tool, and hook contracts come from the CLI-generated `.agents/skills/patchsmith-capabilities/` skill in the app workspace. Its `references/hooks.md` index links to each host hook's input, output, and registration path; shared implementation guidance lives in `patchsmith-hooks`.

Skill guides and small workflow, form, function, and view examples are provisioned under `/workspace/.patchsmith-agent/references/`. Skill content contains only a pointer to its guide; the model reads the guide and any linked recipe when needed. Keep guide bodies and recipes out of both `HarnessAgentSkill.content` and `.files`: FX embeds those in the prompt. Tests verify the reference graph and that recipes remain outside the prompt.

The CLI's `agent-examples.test.ts` compiles complete marked recipes and generated code examples against public SDK declarations. When adding a complete source file, use an `<!-- example: src/path.tsx -->` marker immediately before its TypeScript fence and include the recipe in that test. Partial snippets should state their required surrounding context.

## Verification and publication

The agent calls `deploy` once implementation is ready. The host runs declared `format:fix`, `lint`, `format` and `test` scripts, then TypeScript and the Vite build. Apps exposing only a `check` script use that instead of separate lint/format checks. Tests run with `CI=true`; Vite/Vitest scripts permit an empty suite. Each phase must pass before the next phase or publication. Successful output contains phase timings and the deployment ID; failures contain the phase and compiler/test diagnostics with credentials redacted.

Routine checks belong to this tool. The model can run an individual check to diagnose a reported failure, then retry deployment after repairing the source. Regeneration and database migration generation remain explicit authoring commands.

The CLI beta containing `init --bare` must be published before deploying this agent version, since fresh sandboxes resolve `patchsmith@beta` during preparation.

## MCP

`@patchsmith/agent-fx/mcp` exports `createAppAgentMcp(backend, scopeNames)`. The backend supplies authorized app operations; the package registers exactly three tools:

- `list_apps`: a paginated, read-only lookup across the caller's authorized scopes.
- `create_app`: creates an app installation and launches an autonomous agent to build and deploy it. Takes `name`, optional `description`, the authorized scope name, and `prompt`.
- `edit_app`: launches an autonomous agent to edit and deploy an existing app. Takes `appId`, `prompt`, and optional `threadId`.

The `create_app` and `edit_app` descriptions explain that their agents write code, run commands, and publish apps. Calls without a thread ID start a new conversation; callers must not automatically retry a disconnected create/edit call. List does not launch an agent.

The endpoint implements MCP 2026-07-28 using the official SDK v2. It rejects legacy initialization, HTTP+SSE, and protocol sessions. Responses use request-scoped Server-Sent Events (SSE) with keepalives.

The web host gives `/api/platform/app-agent/mcp` its own Vercel Function with a 300-second default. A stream can time out if the turn exceeds that duration. Set `MCP_FUNCTION_MAX_DURATION` in the build environment to raise it within your plan’s limit. A 1,800-second stream requires Vercel’s extended function duration on Pro or Enterprise. Other web routes retain their default duration.

`create_app` and `edit_app` send standard `notifications/progress` when the request supplies `_meta.progressToken`. Each notification contains `progressToken`, `progress`, and a human-readable `message`, following the [MCP progress specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/progress). `progress` is a monotonically increasing notification count. A message that generation has finished does not establish success: wait for the final result. Failed MCP tool calls have `isError: true`; a failed nested tool action may be repaired by the agent before the call completes. Clients that do not request progress still receive the final result. The `create_app` schema advertises the authorized scope names as an enum.

Standard progress messages include cumulative assistant text, command previews such as `Bash: pnpm check`, file paths such as `Read: src/app.tsx`, and tool outcomes such as `failed: Bash: pnpm check`. Nonzero tool exit codes and `isError: true` tool results are reported as failed; preliminary results are omitted. Previews collapse whitespace, remove terminal control sequences, and stay within 320 characters; truncated previews use an ellipsis. Commands containing credential markers are hidden. Reasoning, raw tool arguments, file contents, tool outputs, and bookkeeping chunks are excluded from progress messages. Preview text remains agent-generated data, not a guarantee that arbitrary text is free of sensitive information.

Unrecognized tools use their sanitized name, for example `Tool: browser_snapshot`. Their arbitrary arguments are not previewed. A blank name falls back to `Tool.`. Identical consecutive updates are omitted. Text updates are coalesced over 750 ms, with the latest pending text flushed at text-block boundaries, before significant activity changes, and before the final result. Tool and lifecycle changes are delivered immediately. During quiet work, the last message is repeated every 15 seconds to keep progress-aware client timeouts alive. Timers stop when the call completes, fails, or is cancelled.

The backend returns an `AppAgentMcpResult` containing `{ appId, answer, threadId, runId, finishReason }`. All fields are required and advertised in the tools' output schema. The platform collects only assistant text from the workflow stream; it does not assemble a full UI message or return internal messages, reasoning, tool transcripts, session state, or usage. Text blocks are separated by blank lines. `answer` defaults to `App agent run ended.` when there is no text. `finishReason` reports why generation stopped; it does not guarantee deployment success. A streamed error or abort fails the call and triggers workflow cleanup.

The final response contains one readable `content` text block with the answer. `structuredContent` contains the compact result, including the app/run/thread IDs for continuing with `edit_app`. The response has no additional serialized JSON text block. Render `progress.message` for live progress and read `structuredContent.answer` for the final answer. The backend's `onProgress` callback accepts internal `AppAgentMcpEvent` events, which the MCP adapter reduces before transmission.

For example, connect an MCP client and render progress events while the agent edits an app:

```ts
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";

const { url: platformMcpUrl, headers } = await patchsmith.mcp.transport({
  scopes,
  subjectId,
});
const client = new Client(
  { name: "host-agent", version: "1.0.0" },
  { versionNegotiation: { mode: { pin: "2026-07-28" } } }
);
await client.connect(
  new StreamableHTTPClientTransport(new URL(platformMcpUrl), {
    // URL and headers from await patchsmith.mcp.transport({ scopes, subjectId }).
    requestInit: { headers },
  })
);
const result = await client.callTool(
  { name: "edit_app", arguments: { appId, prompt: "Add a calendar view" } },
  {
    signal,
    timeout: 35 * 60_000,
    resetTimeoutOnProgress: true,
    onprogress: (progress) => {
      if (progress.message !== undefined) {
        renderAgentProgress(progress.message);
      }
    },
  }
);
```

The AI SDK MCP client currently does not expose `onprogress`; its standard tool adapter receives only the final result. Use an MCP client with progress support and forward updates into the host chat stream to display live builds. Keep the URL and headers returned by `mcp.transport` on the server.

The [current transport specification](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) does not support resumable SSE or `Last-Event-ID`. Closing a stream cancels the request. The platform attempts to stop the agent, delete its sandbox, and clear its resume state, then revokes its grant.

Stream and progress failures use the same cleanup. If sandbox deletion fails, its idle timeout releases it; process interruption can leave cleanup to the grant expiry and sandbox timeout.

Successful calls wait for workflow cleanup before the terminal result. A cancelled create may leave an app installation, and published changes are not rolled back. Use `list_apps` to inspect the app before starting a deliberate new call.
