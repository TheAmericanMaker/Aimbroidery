import type { Action } from "../../permissions";

export interface WriteActionPayload {
  skillName: string;
  actionType: string;
  summary: string;
  details: Record<string, unknown>;
  displayFields: { label: string; value: string }[];
}

export interface PendingAction {
  skillName: string;
  payload: WriteActionPayload;
  toolCallId: string;
}

export interface SkillDefinition {
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<
      string,
      { type: string; description: string; enum?: string[] }
    >;
    required?: string[];
  };
  /** Whether this skill queries the local database */
  requiresDbAccess: boolean;
  /** Whether this skill requires user confirmation before execution */
  requiresConfirmation?: boolean;
  /** RBAC action required to use this skill */
  requiredPermission?: Action;
  /** Execute the skill and return a human-readable result string */
  execute(params: Record<string, unknown>): Promise<string>;
  /** Build a preview payload for write skills (no DB write) */
  buildAction?(params: Record<string, unknown>): Promise<WriteActionPayload>;
  /** Execute the confirmed write action */
  executeConfirmed?(payload: WriteActionPayload, userId: number): Promise<string>;
}
