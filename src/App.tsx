import { BrowserRouter, Routes, Route } from "react-router-dom";
import { useEffect, useState } from "react";
import { Layout } from "./components/Layout";
import { Dashboard } from "./pages/Dashboard";
import { Customers } from "./pages/Customers";
import { CustomerForm } from "./pages/CustomerForm";
import { CustomerDetail } from "./pages/CustomerDetail";
import { Orders } from "./pages/Orders";
import { OrderForm } from "./pages/OrderForm";
import { OrderDetail } from "./pages/OrderDetail";
import { Designs } from "./pages/Designs";
import { DesignForm } from "./pages/DesignForm";
import { DesignDetail } from "./pages/DesignDetail";
import { Invoices } from "./pages/Invoices";
import { InvoiceForm } from "./pages/InvoiceForm";
import { InvoiceDetail } from "./pages/InvoiceDetail";
import { ThreadInventory } from "./pages/ThreadInventory";
import { Reports } from "./pages/Reports";
import { ProductionAnalytics } from "./pages/ProductionAnalytics";
import { AutomationRules } from "./pages/AutomationRules";
import { Settings } from "./pages/Settings";
import { ProductionQueue } from "./pages/ProductionQueue";
import { PricingTemplates } from "./pages/PricingTemplates";
import { DataImport } from "./pages/DataImport";
import { UserGuide } from "./pages/UserGuide";
import { EmailTemplates } from "./pages/EmailTemplates";
import { DataExport } from "./pages/DataExport";
import { AIAssistant } from "./pages/AIChat";
import { CustomerFinder } from "./pages/CustomerFinder";
import { Trash } from "./pages/Trash";
import { PurchaseOrders } from "./pages/PurchaseOrders";
import { Mailbox } from "./pages/Mailbox";
import { Calendar } from "./pages/Calendar";
import { TaskPlanner } from "./pages/TaskPlanner";
import { InventoryLog } from "./pages/InventoryLog";
import { AIUsageHistory } from "./pages/AIUsageHistory";
import QuickBooksSettings from "./pages/QuickBooksSettings";
import { Login } from "./pages/Login";
import { OnboardingWizard } from "./components/OnboardingWizard";
import { ToastProvider } from "./components/Toast";
import { ConfirmProvider } from "./components/ConfirmDialog";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { ForcePasswordChange } from "./components/ForcePasswordChange";
import { InitialOwnerSetup } from "./components/InitialOwnerSetup";
import { initDatabase } from "./lib/database";
import { UNKNOWN_RESTORE, useRestoreGuard } from "./lib/restoreGuard";
import { settingsRepo } from "./lib/repositories";
import { credentialVault } from "./lib/credentialVault";
import { initializeTheme } from "./lib/theme";
import { checkAutoBackup } from "./lib/backup";
import { checkScheduledCloudBackup } from "./lib/cloudBackup";
import { checkScheduledReport } from "./lib/scheduledReports";
import { checkAutoTrashPurge } from "./lib/trash";
import { startQbAutoSync } from "./lib/qbSync";
import { startSync as startPortalSync } from "./lib/portalSync";
import { startTaskRunner } from "./lib/taskRunner";
import { runSessionMigrationIfNeeded } from "./lib/ai/sessionMigration";
import { migrateLegacyAIProviderSettings } from "./lib/ai/providerSettings";
import { HOSTED_SERVICES_ENABLED } from "./lib/featureFlags";
import { useAppStore } from "./lib/store";
import { recordSyncError } from "./lib/syncHealth";
import "./App.css";

function App() {
  const unknownRestore = useRestoreGuard(s => s.phase === "unknown");
  const hydrateAuth = useAppStore((s) => s.hydrateAuth);
  const authRequired = useAppStore((s) => s.authRequired);
  const currentUser = useAppStore((s) => s.currentUser);
  const ownerSetupRequired = useAppStore((s) => s.ownerSetupRequired);
  const mustChangePassword = useAppStore((s) => s.mustChangePassword);
  const [ready, setReady] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [showOnboarding, setShowOnboarding] = useState(false);

  // Initialize database, theme, auth, and auto-backup on app start
  // Each step has its own error handling to prevent blank-screen failures (fixes D2.1, D2.2)
  useEffect(() => {
    async function boot() {
      // Step 1: Database — critical, cannot continue without it
      try {
        await initDatabase();
      } catch (err: any) {
        setBootError(`Database initialization failed: ${err?.message || "Unknown error"}. Check file permissions and disk space.`);
        return;
      }

      // Step 1.25: Migrate pre-Aimbroidery hosted AI setting names.
      try {
        await migrateLegacyAIProviderSettings();
      } catch (err) {
        console.error("AI provider settings migration failed:", err);
        recordSyncError("startup", err);
      }

      // Step 1.5: Credential vault — init encryption key + migrate plaintext credentials
      try {
        await credentialVault.init();
      } catch (err) {
        console.error("Credential vault initialization failed:", err);
        recordSyncError("vault", err);
      }

      // Step 2: Theme — non-critical, use defaults on failure
      try {
        await initializeTheme();
      } catch (err) {
        console.error("Theme initialization failed, using defaults:", err);
      }

      // Step 3: Auth — continue in single-user mode on failure
      try {
        await hydrateAuth();
      } catch (err) {
        console.error("Auth hydration failed:", err);
        recordSyncError("startup", err);
      }

      // Step 4: Background tasks — all non-critical, failures must not block boot
      try { await checkAutoBackup(); } catch (err) { console.error("Auto backup check failed:", err); recordSyncError("backup", err); }
      try { await checkScheduledCloudBackup(); } catch (err) { console.error("Cloud backup check failed:", err); recordSyncError("cloudBackup", err); }
      try { await checkScheduledReport(); } catch (err) { console.error("Scheduled report check failed:", err); recordSyncError("startup", err); }
      try { await checkAutoTrashPurge(); } catch (err) { console.error("Trash purge check failed:", err); recordSyncError("startup", err); }
      if (HOSTED_SERVICES_ENABLED) {
        try { await startPortalSync(); } catch (err) { console.error("Portal sync start failed:", err); recordSyncError("portal", err); }
      }
      try { await startTaskRunner(); } catch (err) { console.error("Task runner start failed:", err); recordSyncError("startup", err); }
      try { await runSessionMigrationIfNeeded(); } catch (err) { console.error("Session migration failed:", err); recordSyncError("startup", err); }
      if (HOSTED_SERVICES_ENABLED) {
        try { await startQbAutoSync(); } catch (err) { console.error("QB auto-sync start failed:", err); recordSyncError("qb", err); }
      }

      // Step 5: Onboarding check
      try {
        const completed = await settingsRepo.get("onboarding_completed");
        if (!completed || completed !== "true") {
          setShowOnboarding(true);
        }
      } catch (err) {
        console.error("Onboarding check failed:", err);
      }

      setReady(true);
    }

    boot();
  }, []);

  if (unknownRestore) {
    return (
      <main role="alert" className="max-w-xl mx-auto p-8 space-y-3">
        <h1 className="text-xl font-semibold text-warning">Check your shop before continuing</h1>
        <p>{UNKNOWN_RESTORE}</p>
      </main>
    );
  }

  // Show error state instead of permanent blank screen
  if (bootError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900 p-8">
        <div className="max-w-md w-full bg-white dark:bg-gray-800 rounded-lg shadow-lg p-6 text-center">
          <div className="text-red-500 text-4xl mb-4">⚠</div>
          <h1 className="text-xl font-semibold text-gray-900 dark:text-gray-100 mb-2">
            Startup Error
          </h1>
          <p className="text-gray-600 dark:text-gray-400 mb-4 text-sm">
            {bootError}
          </p>
          <button
            onClick={() => window.location.reload()}
            className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 text-sm font-medium"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!ready) return null;

  if (ownerSetupRequired) {
    return <InitialOwnerSetup />;
  }

  // If multi-user auth is required and no user is logged in, show login
  if (authRequired && !currentUser) {
    return <Login />;
  }

  return (
    <ErrorBoundary>
    <BrowserRouter>
    <ToastProvider>
    <ConfirmProvider>
      {/* Force password change blocks all app usage until resolved (fixes D4.1) */}
      {mustChangePassword && currentUser && <ForcePasswordChange />}
      {showOnboarding && (
        <OnboardingWizard onComplete={() => setShowOnboarding(false)} />
      )}
        <Routes>
          <Route element={<Layout />}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/customers" element={<Customers />} />
          <Route path="/customers/new" element={<CustomerForm />} />
          <Route path="/customers/:id" element={<CustomerDetail />} />
          <Route path="/customers/:id/edit" element={<CustomerForm />} />
          <Route path="/production" element={<ProductionQueue />} />
          <Route path="/calendar" element={<Calendar />} />
          <Route path="/tasks" element={<TaskPlanner />} />
          <Route path="/orders" element={<Orders />} />
          <Route path="/orders/new" element={<OrderForm />} />
          <Route path="/orders/:id" element={<OrderDetail />} />
          <Route path="/orders/:id/edit" element={<OrderForm />} />
          <Route path="/designs" element={<Designs />} />
          <Route path="/designs/new" element={<DesignForm />} />
          <Route path="/designs/:id" element={<DesignDetail />} />
          <Route path="/designs/:id/edit" element={<DesignForm />} />
          <Route path="/invoices" element={<Invoices />} />
          <Route path="/invoices/new" element={<InvoiceForm />} />
          <Route path="/invoices/:id" element={<InvoiceDetail />} />
          <Route path="/invoices/:id/edit" element={<InvoiceForm />} />
          <Route path="/thread-inventory" element={<ThreadInventory />} />
          <Route path="/purchase-orders" element={<PurchaseOrders />} />
          <Route path="/inventory-log" element={<InventoryLog />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/production-analytics" element={<ProductionAnalytics />} />
          <Route path="/automation" element={<AutomationRules />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/settings/pricing" element={<PricingTemplates />} />
          <Route path="/settings/email-templates" element={<EmailTemplates />} />
          <Route path="/settings/import" element={<DataImport />} />
          <Route path="/settings/export" element={<DataExport />} />
          {HOSTED_SERVICES_ENABLED && <Route path="/settings/quickbooks" element={<QuickBooksSettings />} />}
          <Route path="/mailbox" element={<Mailbox />} />
          <Route path="/ai-chat" element={<AIAssistant />} />
          {HOSTED_SERVICES_ENABLED && <Route path="/ai-usage" element={<AIUsageHistory />} />}
          <Route path="/customer-finder" element={<CustomerFinder />} />
          <Route path="/trash" element={<Trash />} />
          <Route path="/user-guide" element={<UserGuide />} />
        </Route>
      </Routes>
    </ConfirmProvider>
    </ToastProvider>
    </BrowserRouter>
    </ErrorBoundary>
  );
}

export default App;