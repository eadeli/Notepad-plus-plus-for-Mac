// Claude connect: runs the conversation and the editor-tool loop in the main
// process (where the API key lives) and streams events to the renderer.

import Anthropic from "@anthropic-ai/sdk";

export interface ClaudeConfig {
  apiKey?: string;
  model: string;
  effort: "low" | "medium" | "high" | "xhigh" | "max";
  editMode: boolean;
}

export type ToolExecutor = (name: string, input: Record<string, unknown>) => Promise<{ content: string; isError?: boolean }>;
export type EventSink = (ev: Record<string, unknown>) => void;

const SYSTEM_PROMPT = `You are Claude, built into "Notepad++ Mac", a Notepad++-style text and code editor for macOS.
The user is editing files in the editor. Their messages may include the current selection, the current file, or all open files, wrapped in <document> tags with the file name, language and line numbers where relevant.

How to answer:
- Be direct and practical. Use Markdown. Put code in fenced code blocks with a language tag, because the editor shows "Replace selection", "Insert at cursor", "Open in new tab" and "Compare" buttons on each code block.
- When you rewrite a selection or file, return the complete replacement in one code block so it can be applied as-is, with nothing elided.
- Keep explanations short unless the user asks for depth.

When editor tools are available (edit mode is on):
- Use list_documents and read_document to look at open files before editing them.
- Prefer edit_document with an exact, unique old_text for targeted changes; use set_document_content only for full rewrites, and create_document for new files.
- Your edits land in the editor as unsaved changes that the user can review and undo. Never claim a file was saved to disk.
- After editing, say briefly what you changed.`;

function editorTools(): Anthropic.Beta.BetaTool[] {
  return [
    {
      name: "list_documents",
      description: "List the documents open in the editor: id, name, file path (empty for unsaved new documents), language, whether it has unsaved changes, line count, and which one is active.",
      input_schema: { type: "object", properties: {}, required: [] },
    },
    {
      name: "read_document",
      description: "Read the text of an open document. Omit doc_id for the active document. Optionally pass start_line and end_line (1-based, inclusive) to read part of a long file. Returns the text with line numbers.",
      input_schema: {
        type: "object",
        properties: {
          doc_id: { type: "string", description: "Document id from list_documents; omit for the active document." },
          start_line: { type: "integer" },
          end_line: { type: "integer" },
        },
        required: [],
      },
    },
    {
      name: "edit_document",
      description: "Replace one exact occurrence of old_text with new_text in an open document. old_text must match exactly (including whitespace) and appear exactly once; include enough surrounding lines to make it unique. Omit doc_id for the active document.",
      eager_input_streaming: true,
      input_schema: {
        type: "object",
        properties: {
          doc_id: { type: "string" },
          old_text: { type: "string" },
          new_text: { type: "string" },
        },
        required: ["old_text", "new_text"],
      },
    },
    {
      name: "set_document_content",
      description: "Replace the entire content of an open document. Use only for full rewrites. Omit doc_id for the active document.",
      eager_input_streaming: true,
      input_schema: {
        type: "object",
        properties: { doc_id: { type: "string" }, content: { type: "string" } },
        required: ["content"],
      },
    },
    {
      name: "create_document",
      description: "Open a new unsaved tab with the given content. name is a suggested file name such as utils.py, used to pick syntax highlighting.",
      eager_input_streaming: true,
      input_schema: {
        type: "object",
        properties: { name: { type: "string" }, content: { type: "string" } },
        required: ["content"],
      },
    },
  ];
}

// Validate tool input against the schema's required fields and types. The
// streaming parser can hand back a truncated object, so never trust it blindly.
function validateInput(tool: Anthropic.Beta.BetaTool | undefined, input: unknown): string | null {
  if (!tool) return "unknown tool";
  if (!input || typeof input !== "object" || Array.isArray(input)) return "input must be an object";
  const schema = tool.input_schema as { properties?: Record<string, { type: string }>; required?: string[] };
  for (const key of schema.required || []) if (!(key in (input as object))) return `missing required field: ${key}`;
  for (const [k, v] of Object.entries(input as object)) {
    const t = schema.properties?.[k]?.type;
    if (!t) continue;
    if (t === "string" && typeof v !== "string") return `${k} must be a string`;
    if (t === "integer" && !(typeof v === "number" && Number.isInteger(v))) return `${k} must be an integer`;
  }
  return null;
}

export class ClaudeSession {
  private history: Anthropic.Beta.BetaMessageParam[] = [];
  private current: { abort: () => void } | null = null;

  reset() {
    this.abort();
    this.history = [];
  }

  abort() {
    this.current?.abort();
    this.current = null;
  }

  async send(userContent: string, cfg: ClaudeConfig, execTool: ToolExecutor, emit: EventSink) {
    let client: Anthropic;
    try {
      client = cfg.apiKey ? new Anthropic({ apiKey: cfg.apiKey }) : new Anthropic();
    } catch (e) {
      emit({ type: "error", message: authHelp(e) });
      emit({ type: "done" });
      return;
    }

    this.history.push({ role: "user", content: userContent });
    const tools = cfg.editMode ? editorTools() : [];
    const supportsFallback = /^claude-(opus|sonnet|fable)/.test(cfg.model) && !/haiku/.test(cfg.model);
    let aborted = false;
    let jsonRetries = 0;

    try {
      for (let turn = 0; turn < 25; turn++) {
        const params: Anthropic.Beta.MessageCreateParamsStreaming | any = {
          model: cfg.model,
          max_tokens: 64000,
          system: SYSTEM_PROMPT,
          messages: this.history,
          output_config: { effort: cfg.effort },
          cache_control: { type: "ephemeral" },
        };
        if (tools.length) params.tools = tools;
        if (supportsFallback) {
          params.betas = ["server-side-fallback-2026-07-01"];
          params.fallbacks = "default";
        }
        const stream = client.beta.messages.stream(params);
        this.current = { abort: () => { aborted = true; stream.abort(); } };
        stream.on("text", (delta: string) => emit({ type: "text", delta }));
        stream.on("contentBlock", (block: any) => {
          if (block.type === "fallback") emit({ type: "notice", message: `${block.from?.model} declined; continued on ${block.to?.model}.` });
        });

        let message: Anthropic.Beta.BetaMessage;
        try {
          message = await stream.finalMessage();
          jsonRetries = 0;
        } catch (err) {
          if (aborted) throw err;
          if (err instanceof Anthropic.APIError || jsonRetries++ >= 2) throw err;
          emit({ type: "notice", message: "Connection dropped or a tool input was unreadable; retrying." });
          continue;
        }

        if (message.stop_reason === "refusal") {
          this.history.push({ role: "assistant", content: message.content as any });
          emit({ type: "notice", message: `Claude declined this request${message.stop_details?.explanation ? ": " + message.stop_details.explanation : "."}` });
          break;
        }
        if (message.stop_reason === "pause_turn") {
          this.history.push({ role: "assistant", content: message.content as any });
          continue;
        }

        const toolUses = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
        this.history.push({ role: "assistant", content: message.content as any });
        if (!toolUses.length || message.stop_reason === "end_turn") {
          if (message.stop_reason === "max_tokens") emit({ type: "notice", message: "The reply hit the length limit and was cut off." });
          break;
        }
        if (message.stop_reason === "max_tokens") {
          // A tool input cut off here would parse as a partial object: don't run it.
          this.history.push({
            role: "user",
            content: toolUses.map((t) => ({ type: "tool_result" as const, tool_use_id: t.id, is_error: true, content: "Tool input was truncated by the output limit; send a smaller edit." })),
          });
          continue;
        }

        const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
        for (const t of toolUses) {
          const def = tools.find((d) => d.name === t.name);
          const problem = validateInput(def, t.input);
          emit({ type: "tool", name: t.name, input: summarizeInput(t.input) });
          if (problem) {
            results.push({ type: "tool_result", tool_use_id: t.id, is_error: true, content: `INVALID_INPUT: ${problem}` });
            emit({ type: "toolResult", name: t.name, ok: false, summary: problem });
            continue;
          }
          try {
            const r = await execTool(t.name, t.input as Record<string, unknown>);
            results.push({ type: "tool_result", tool_use_id: t.id, content: r.content, is_error: r.isError || undefined });
            emit({ type: "toolResult", name: t.name, ok: !r.isError, summary: r.content.slice(0, 160) });
          } catch (e: any) {
            results.push({ type: "tool_result", tool_use_id: t.id, is_error: true, content: String(e?.message || e) });
            emit({ type: "toolResult", name: t.name, ok: false, summary: String(e?.message || e) });
          }
        }
        this.history.push({ role: "user", content: results });
        emit({ type: "turn" });
      }
    } catch (err: any) {
      if (aborted) emit({ type: "notice", message: "Stopped." });
      else emit({ type: "error", message: describeError(err) });
      // Keep history valid: drop a trailing user turn that got no answer.
      const last = this.history[this.history.length - 1];
      if (last && last.role === "user") this.history.pop();
    } finally {
      this.current = null;
      emit({ type: "done" });
    }
  }
}

function summarizeInput(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const o = input as Record<string, unknown>;
  const parts: string[] = [];
  if (o.doc_id) parts.push(`doc ${o.doc_id}`);
  if (o.name) parts.push(String(o.name));
  if (o.start_line) parts.push(`lines ${o.start_line}-${o.end_line ?? "end"}`);
  if (typeof o.old_text === "string") parts.push(`${o.old_text.split("\n").length} line(s) replaced`);
  if (typeof o.content === "string") parts.push(`${o.content.split("\n").length} lines`);
  return parts.join(", ");
}

function authHelp(e: unknown): string {
  return `Claude is not connected: ${String((e as any)?.message || e)}\n\nOpen Settings > Claude Settings and paste an Anthropic API key, or run \`ant auth login\` in Terminal and restart the app.`;
}

function describeError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "The API key was rejected. Check it in Settings > Claude Settings, or run `ant auth login` in Terminal.";
  if (err instanceof Anthropic.PermissionDeniedError) return "This API key doesn't have access to that model. Try another model in the Claude panel.";
  if (err instanceof Anthropic.NotFoundError) return "Model not found. Pick another model in the Claude panel.";
  if (err instanceof Anthropic.RateLimitError) return "Rate limited by the API. Wait a moment and try again.";
  if (err instanceof Anthropic.BadRequestError) return `The API rejected the request: ${err.message}`;
  if (err instanceof Anthropic.APIConnectionError) return "Couldn't reach the Anthropic API. Check your internet connection.";
  if (err instanceof Anthropic.APIError) return `API error ${err.status}: ${err.message}`;
  const msg = String((err as any)?.message || err);
  if (/api key|credential|auth/i.test(msg)) return authHelp(err);
  return msg;
}
