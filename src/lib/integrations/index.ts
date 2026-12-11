import { registerIntegration } from "./registry";
import { webSearchIntegration } from "./definitions/webSearch";

let registered = false;

export function registerAllIntegrations() {
  if (registered) return;
  registered = true;
  [
    webSearchIntegration,
    // Future: quickbooksIntegration,
    // Future: shopifyIntegration,
  ].forEach(registerIntegration);
}

export {
  getIntegration,
  getAllIntegrations,
  getAvailableIntegrations,
  getIntegrationsByCategory,
  loadIntegrationConfig,
  saveIntegrationConfig,
} from "./registry";
