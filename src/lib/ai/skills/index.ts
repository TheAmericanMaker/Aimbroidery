import { registerSkill } from "./registry";
import lookupCustomer from "./lookupCustomer";
import lookupOrder from "./lookupOrder";
import lookupDesign from "./lookupDesign";
import checkInventory from "./checkInventory";
import checkInvoices from "./checkInvoices";
import draftEmail from "./draftEmail";
import calculatePricing from "./calculatePricing";
import createCustomer from "./createCustomer";
import createOrder from "./createOrder";
import createQuote from "./createQuote";
import updateOrderStatus from "./updateOrderStatus";
import createInvoice from "./createInvoice";
import adjustInventory from "./adjustInventory";
import searchProspects from "./searchProspects";
import findProspectContact from "./findProspectContact";
import draftOutreach from "./draftOutreach";
import lookupProspect from "./lookupProspect";
import createPurchaseOrder from "./createPurchaseOrder";
import checkPurchaseOrders from "./checkPurchaseOrders";
import generateReorderList from "./generateReorderList";
import analyzePricing from "./analyzePricing";
import forecastInventory from "./forecastInventory";
import analyzeProduction from "./analyzeProduction";
import { browseFiles, createFile } from "./manageFiles";
import browseTasks from "./browseTasks";
import createTask from "./createTask";
import updateTask from "./updateTask";
import planDay from "./planDay";
import syncQuickbooks from "./syncQuickbooks";
import { HOSTED_SERVICES_ENABLED } from "../../featureFlags";

let registered = false;

export function registerAllSkills() {
  if (registered) return;
  registered = true;
  [
    lookupCustomer,
    lookupOrder,
    lookupDesign,
    checkInventory,
    checkInvoices,
    draftEmail,
    calculatePricing,
    createCustomer,
    createOrder,
    createQuote,
    updateOrderStatus,
    createInvoice,
    adjustInventory,
    searchProspects,
    findProspectContact,
    draftOutreach,
    lookupProspect,
    createPurchaseOrder,
    checkPurchaseOrders,
    generateReorderList,
    analyzePricing,
    forecastInventory,
    analyzeProduction,
    browseFiles,
    createFile,
    browseTasks,
    createTask,
    updateTask,
    planDay,
    // QuickBooks sync goes through the hosted OAuth broker; only offer the
    // skill in builds that expose hosted services.
    ...(HOSTED_SERVICES_ENABLED ? [syncQuickbooks] : []),
  ].forEach(registerSkill);
}

export {
  getToolDefinitions,
  getAvailableSkills,
  executeSkill,
  buildSkillAction,
  executeConfirmedSkill,
  getSkillByName,
} from "./registry";
