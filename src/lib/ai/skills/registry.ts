import type { SkillDefinition, WriteActionPayload } from "./types";
import type { UserRole } from "../../permissions";

/** Lightweight tool definition for backward compatibility (tests, legacy callers). */
interface AITool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}
import { canAccess } from "../../permissions";
import { debugLog } from "../../debugLogger";

const skills: SkillDefinition[] = [];

export function registerSkill(skill: SkillDefinition) {
  skills.push(skill);
}

export function getAvailableSkills(
  dbAccessEnabled: boolean,
  userRole?: UserRole
): SkillDefinition[] {
  let available: SkillDefinition[];
  if (dbAccessEnabled) {
    available = [...skills];
  } else {
    available = skills.filter((s) => !s.requiresDbAccess);
  }
  if (userRole) {
    available = available.filter(
      (s) => !s.requiredPermission || canAccess(userRole, s.requiredPermission)
    );
  }
  return available;
}

export function getToolDefinitions(
  dbAccessEnabled: boolean,
  userRole?: UserRole
): AITool[] {
  return getAvailableSkills(dbAccessEnabled, userRole).map((s) => ({
    name: s.name,
    description: s.description,
    parameters: s.parameters,
  }));
}

export async function executeSkill(
  name: string,
  params: Record<string, unknown>
): Promise<string> {
  const skill = skills.find((s) => s.name === name);
  if (!skill) {
    debugLog.skill("WARN", `Unknown skill requested: ${name}`);
    return `Error: Unknown skill "${name}"`;
  }
  try {
    debugLog.skill("DEBUG", `executeSkill: ${name}`, { params });
    const result = await skill.execute(params);
    debugLog.skill("DEBUG", `executeSkill result: ${name}`, {
      resultLength: result.length,
    });
    return result;
  } catch (err: any) {
    debugLog.skill("ERROR", `executeSkill failed: ${name}`, {
      error: err?.message,
    });
    return `Error executing ${name}: ${err?.message || "Unknown error"}`;
  }
}

export async function buildSkillAction(
  name: string,
  params: Record<string, unknown>
): Promise<WriteActionPayload | null> {
  const skill = skills.find((s) => s.name === name);
  if (!skill?.requiresConfirmation || !skill.buildAction) return null;
  try {
    return await skill.buildAction(params);
  } catch (err: any) {
    debugLog.skill("ERROR", `buildAction failed for ${name}`, {
      error: err?.message,
      params,
    });
    throw err;
  }
}

export async function executeConfirmedSkill(
  name: string,
  payload: WriteActionPayload,
  userId: number
): Promise<string> {
  const skill = skills.find((s) => s.name === name);
  if (!skill?.executeConfirmed) {
    debugLog.skill("WARN", `Confirmed execution not supported: ${name}`);
    return `Error: Skill "${name}" does not support confirmed execution.`;
  }
  try {
    debugLog.skill("INFO", `Executing confirmed skill: ${name}`, {
      summary: payload.summary,
      userId,
    });
    const result = await skill.executeConfirmed(payload, userId);
    debugLog.skill("INFO", `Confirmed skill complete: ${name}`, {
      resultLength: result.length,
    });
    return result;
  } catch (err: any) {
    debugLog.skill("ERROR", `Confirmed skill failed: ${name}`, {
      error: err?.message,
    });
    return `Error executing ${name}: ${err?.message || "Unknown error"}`;
  }
}

export function getSkillByName(name: string): SkillDefinition | undefined {
  return skills.find((s) => s.name === name);
}
