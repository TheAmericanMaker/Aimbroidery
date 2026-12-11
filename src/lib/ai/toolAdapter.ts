/**
 * toolAdapter.ts — Converts Aimbroidery SkillDefinitions into pi-agent-core AgentTools.
 *
 * This is the bridge between the existing skill system and pi-agent-core.
 * Each skill's hand-rolled JSON schema parameters are converted to TypeBox,
 * and the execute() return type is wrapped from string → AgentToolResult.
 */

import { Type, type TSchema } from "@sinclair/typebox";
import type { AgentTool, AgentToolResult } from "@mariozechner/pi-agent-core";
import type { TextContent } from "@mariozechner/pi-ai";
import type { SkillDefinition } from "./skills/types";
import type { UserRole } from "../permissions";
import { getAvailableSkills, registerAllSkills } from "./skills";
import { debugLog } from "../debugLogger";

// Human-readable labels for the UI
const SKILL_LABELS: Record<string, string> = {
  lookup_customer: "Look up customer",
  lookup_order: "Look up order",
  lookup_design: "Look up design",
  lookup_prospect: "Look up prospect",
  check_inventory: "Check inventory",
  check_invoices: "Check invoices",
  check_purchase_orders: "Check purchase orders",
  draft_email: "Draft email",
  draft_outreach: "Draft outreach",
  calculate_pricing: "Calculate pricing",
  analyze_pricing: "Analyze pricing",
  analyze_production: "Analyze production",
  forecast_inventory: "Forecast inventory",
  generate_reorder_list: "Generate reorder list",
  search_prospects: "Search prospects",
  find_prospect_contact: "Find prospect contact",
  create_order: "Create order",
  create_quote: "Create quote",
  create_invoice: "Create invoice",
  create_purchase_order: "Create purchase order",
  update_order_status: "Update order status",
  adjust_inventory: "Adjust inventory",
  browse_files: "Browse documents",
  create_file: "Create document",
  browse_tasks: "Browse tasks",
  create_task: "Create task",
  update_task: "Update task",
  plan_day: "Plan your day",
};

/**
 * Convert a hand-rolled JSON schema parameter to a TypeBox schema.
 * Handles the simple types used in Aimbroidery skills (string, number, boolean).
 */
function convertParameterToTypeBox(
  param: { type: string; description: string; enum?: string[] }
): TSchema {
  if (param.enum && param.enum.length > 0) {
    // TypeBox Enum via Union of Literals
    return Type.Union(
      param.enum.map((v) => Type.Literal(v)),
      { description: param.description }
    );
  }

  switch (param.type) {
    case "number":
    case "integer":
      return Type.Number({ description: param.description });
    case "boolean":
      return Type.Boolean({ description: param.description });
    case "string":
    default:
      return Type.String({ description: param.description });
  }
}

/**
 * Convert a SkillDefinition's parameters to a TypeBox schema.
 */
function convertSchemaToTypeBox(skill: SkillDefinition): TSchema {
  const properties: Record<string, TSchema> = {};
  const requiredFields = skill.parameters.required ?? [];

  for (const [key, param] of Object.entries(skill.parameters.properties)) {
    const schema = convertParameterToTypeBox(param);
    // If not required, wrap in Optional
    if (!requiredFields.includes(key)) {
      properties[key] = Type.Optional(schema);
    } else {
      properties[key] = schema;
    }
  }

  return Type.Object(properties);
}

/**
 * Wrap a skill's execute function to return AgentToolResult instead of string.
 * Also appends the formatting hint for smaller models.
 */
export function wrapSkillExecute(
  skillExecute: (params: Record<string, unknown>) => Promise<string>,
  skillName: string
) {
  return async (
    _toolCallId: string,
    params: unknown,
    _signal?: AbortSignal,
    _onUpdate?: unknown
  ): Promise<AgentToolResult<unknown>> => {
    debugLog.skill("INFO", `Executing skill: ${skillName}`, {
      skill: skillName,
      params,
    });

    const startTime = Date.now();
    let result: string;
    try {
      result = await skillExecute(params as Record<string, unknown>);
    } catch (err: unknown) {
      // Never let a skill exception propagate unhandled into pi-agent-core.
      // Return it as a structured tool result (matching registry.ts's
      // executeSkill) so the agent gets a usable message instead of the whole
      // run aborting.
      const message = err instanceof Error ? err.message : String(err);
      debugLog.skill("ERROR", `Skill failed: ${skillName}`, {
        skill: skillName,
        error: message,
      });
      const errorContent: TextContent[] = [
        { type: "text", text: `Error executing ${skillName}: ${message}` },
      ];
      return { content: errorContent, details: {} };
    }
    const elapsed = Date.now() - startTime;

    // Guard against empty results
    if (!result || result.trim() === "") {
      result = `The ${skillName} tool returned no data. The database may be empty for this query.`;
    }

    debugLog.skill("INFO", `Skill result: ${skillName} (${elapsed}ms)`, {
      skill: skillName,
      elapsed,
      resultLength: result.length,
      preview: result.slice(0, 200),
    });

    // Append formatting hint for smaller models
    const content: TextContent[] = [
      {
        type: "text",
        text:
          result +
          "\n\n[INSTRUCTION: Report the above data to the user exactly as shown. Include all specific items, names, codes, and numbers. Do not omit details or rephrase as recommendations.]",
      },
    ];

    return { content, details: {} };
  };
}

/**
 * Convert a SkillDefinition into a pi-agent-core AgentTool.
 */
function skillToAgentTool(skill: SkillDefinition): AgentTool {
  return {
    name: skill.name,
    label: SKILL_LABELS[skill.name] || skill.name,
    description: skill.description,
    parameters: convertSchemaToTypeBox(skill),
    execute: wrapSkillExecute(skill.execute.bind(skill), skill.name),
  };
}

/**
 * Load skills as AgentTools. When a pre-filtered skill list is provided
 * (from the skill router), use it directly. Otherwise fall back to loading
 * all available skills with DB access and RBAC checks.
 */
export function loadSkillsAsAgentTools(
  dbAccessEnabled: boolean,
  userRole?: UserRole,
  filteredSkills?: SkillDefinition[]
): AgentTool[] {
  registerAllSkills();
  const skills = filteredSkills ?? getAvailableSkills(dbAccessEnabled, userRole);
  return skills.map(skillToAgentTool);
}

export { SKILL_LABELS };
