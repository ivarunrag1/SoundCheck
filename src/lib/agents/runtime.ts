// A small manual tool-use loop shared by the agents. Each agent passes only the tools its role
// allows; a call to any other tool name is refused here. Tool inputs are validated with Zod
// before they run, and the tools themselves call plain-code rules.

import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";

export const MODEL = "claude-opus-5-5";

export interface AgentTool {
  name: string;
  description: string;
  schema: z.ZodObject;
  run: (input: never) => unknown | Promise<unknown>;
}

export function defineTool<S extends z.ZodObject>(t: {
  name: string;
  description: string;
  schema: S;
  run: (input: z.infer<S>) => unknown | Promise<unknown>;
}): AgentTool {
  return t as AgentTool;
}

export interface ToolCallTrace {
  tool: string;
  input: unknown;
  output: unknown;
  isError: boolean;
}

export interface AgentResult {
  text: string;
  trace: ToolCallTrace[];
  stopReason: string;
}

let client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!client) client = new Anthropic();
  return client;
}

function toDefinition(t: AgentTool): Anthropic.Beta.BetaTool {
  const { $schema: _ignored, ...schema } = z.toJSONSchema(t.schema) as Record<string, unknown>;
  return { name: t.name, description: t.description, input_schema: schema as Anthropic.Beta.BetaTool.InputSchema };
}

export async function runAgent(opts: {
  system: string;
  tools: AgentTool[];
  messages: Anthropic.Beta.BetaMessageParam[];
  effort?: "low" | "medium" | "high";
  maxIterations?: number;
}): Promise<AgentResult> {
  const byName = new Map(opts.tools.map((t) => [t.name, t]));
  const definitions = opts.tools.map(toDefinition);
  const messages = [...opts.messages];
  const trace: ToolCallTrace[] = [];

  for (let i = 0; i < (opts.maxIterations ?? 10); i++) {
    const response = await getClient().beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      system: opts.system,
      tools: definitions,
      messages,
      output_config: { effort: opts.effort ?? "medium" },
      // On a safety decline, the API retries on a fallback model in the same call.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });

    if (response.stop_reason === "refusal") {
      return { text: "Sorry, I can't help with that request.", trace, stopReason: "refusal" };
    }
    if (response.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: response.content });
      continue;
    }

    const toolUses = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (toolUses.length === 0) {
      const text = response.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
      return { text, trace, stopReason: response.stop_reason ?? "end_turn" };
    }
    if (response.stop_reason === "max_tokens") throw new Error("Agent output was cut off before a tool call finished");

    messages.push({ role: "assistant", content: response.content });
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const call of toolUses) {
      const { output, isError } = await runTool(byName.get(call.name), call);
      trace.push({ tool: call.name, input: call.input, output, isError });
      results.push({ type: "tool_result", tool_use_id: call.id, content: JSON.stringify(output), is_error: isError });
    }
    messages.push({ role: "user", content: results });
  }
  return { text: "I stopped before finishing. Please try again.", trace, stopReason: "max_iterations" };
}

async function runTool(
  tool: AgentTool | undefined,
  call: Anthropic.Beta.BetaToolUseBlock,
): Promise<{ output: unknown; isError: boolean }> {
  if (!tool) return { output: { error: `Tool ${call.name} is not available to this agent` }, isError: true };
  const parsed = tool.schema.safeParse(call.input);
  if (!parsed.success) return { output: { error: `Invalid input: ${parsed.error.message}` }, isError: true };
  try {
    return { output: await tool.run(parsed.data as never), isError: false };
  } catch (err) {
    return { output: { error: err instanceof Error ? err.message : String(err) }, isError: true };
  }
}

// Turns SDK errors into a message the UI can show.
export function agentErrorMessage(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "The Anthropic API key is missing or invalid. Add ANTHROPIC_API_KEY to .env.local and restart.";
  if (err instanceof Anthropic.RateLimitError) return "The agent is rate limited. Try again in a minute.";
  if (err instanceof Anthropic.APIConnectionError) return "Could not reach the Anthropic API.";
  if (err instanceof Anthropic.APIError) return `Agent error (${err.status}): ${err.message}`;
  if (err instanceof Error && /api key|apiKey|authentication/i.test(err.message)) {
    return "The Anthropic API key is missing. Add ANTHROPIC_API_KEY to .env.local and restart.";
  }
  return err instanceof Error ? err.message : String(err);
}
