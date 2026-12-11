/**
 * AI module public API.
 *
 * After the pi-ai migration, the main entry points are:
 * - createBBAgent()   — Constructs a configured Agent instance
 * - resolveModel()    — Resolves the current AI model from settings
 * - isConfigured()    — Checks if an AI provider is set up
 *
 * The old provider constructors (createOllamaProvider, etc.) and the
 * chatWithSkills() tool loop have been replaced by the Agent.
 */

export {
  createBBAgent,
  resolveModel,
  type BBAgentOptions,
  type ProviderType,
  type QualityPreference,
} from "./agentFactory";

export { loadSkillsAsAgentTools, SKILL_LABELS } from "./toolAdapter";

import { settingsRepo } from "../repositories";

export async function isConfigured(): Promise<boolean> {
  const provider = await settingsRepo.get("ai_provider");
  return !!provider;
}
