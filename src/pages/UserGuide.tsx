import { isValidElement, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { HOSTED_SERVICES_ENABLED } from "../lib/featureFlags";
import {
  BookOpen,
  Bot,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Cloud,
  DollarSign,
  FileText,
  Globe,
  HardDrive,
  Keyboard,
  LayoutDashboard,
  Mail,
  Network,
  Palette,
  Pin,
  Ribbon,
  Rocket,
  Search,
  Settings,
  Shield,
  ShoppingCart,
  Terminal,
  Trash2,
  TrendingUp,
  UserSearch,
  Users,
  X,
  Zap,
} from "lucide-react";

interface Section {
  id: string;
  icon: React.ElementType;
  title: string;
  keywords: string;
  content: React.ReactNode;
}

function getSearchText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(getSearchText).join(" ");
  if (isValidElement<{ children?: React.ReactNode }>(node)) {
    return getSearchText(node.props.children);
  }
  return "";
}

function GuideLink({ to, children }: { to: string; children: React.ReactNode }) {
  return (
    <Link to={to} className="font-medium text-primary hover:underline">
      {children}
    </Link>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="px-1.5 py-0.5 bg-surface-alt rounded border border-border text-xs font-mono">
      {children}
    </kbd>
  );
}

const sections: Section[] = [
  {
    id: "getting-started",
    icon: Rocket,
    title: "Getting Started",
    keywords: "first run setup onboarding owner account business tax machine invoice customer design order",
    content: (
      <div className="space-y-3">
        <p>A new installation walks you through the essentials before regular work begins.</p>
        <ol className="list-decimal list-inside space-y-2 ml-2">
          <li><strong>Create the owner account.</strong> Choose a unique username and password. Aimbroidery does not ship with a default password.</li>
          <li><strong>Complete onboarding.</strong> Enter business details, machine names, tax, and invoicing preferences.</li>
          <li><strong>Review Settings.</strong> Add your logo, numbering preferences, pricing templates, email configuration, and backup schedule.</li>
          <li><strong>Add a customer and design.</strong> These become reusable records for quotes, orders, proofs, and invoices.</li>
          <li><strong>Create the first order.</strong> Add one or more line items, placements, quantities, garment details, and a due date.</li>
        </ol>
        <p>Use <Kbd>Ctrl+K</Kbd> at any time to search shop records. Press <Kbd>?</Kbd> to see every keyboard shortcut.</p>
      </div>
    ),
  },
  {
    id: "navigation",
    icon: Pin,
    title: "Navigation & Toolbar",
    keywords: "sidebar toolbar reorder drag pin unpin collapse theme search debug assistant navigation",
    content: (
      <div className="space-y-3">
        <p>The sidebar contains all main work areas plus quick actions for Search, AI Assistant, Debug, and Theme.</p>
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li><strong>Reorder:</strong> Drag an item's handle to change its position.</li>
          <li><strong>Pin:</strong> Hover over an unpinned item and use its pin control to keep it at the bottom of the toolbar.</li>
          <li><strong>Unpin:</strong> Hover over a pinned item and use the unpin control to return it to the scrolling list.</li>
          <li><strong>Collapse:</strong> Use the sidebar collapse button when you want more workspace; icon tooltips identify each destination.</li>
          <li><strong>Persistence:</strong> Toolbar order and pins are saved on this installation.</li>
        </ul>
        <p>All local features remain available regardless of whether their navigation item is pinned.</p>
      </div>
    ),
  },
  {
    id: "daily-workflow",
    icon: LayoutDashboard,
    title: "Dashboard & Daily Workflow",
    keywords: "dashboard today daily due dates revenue low stock workflow",
    content: (
      <div className="space-y-3">
        <p>A typical production day can flow through these areas:</p>
        <ol className="list-decimal list-inside space-y-2 ml-2">
          <li><strong>Dashboard:</strong> Review open orders, due dates, revenue, recent work, and low-stock alerts.</li>
          <li><strong>Tasks and Calendar:</strong> Check today's assigned work and upcoming order or invoice dates.</li>
          <li><strong>Production:</strong> Move approved work across the Kanban board as it progresses.</li>
          <li><strong>Inventory:</strong> Resolve low-stock warnings or generate a purchase order.</li>
          <li><strong>Invoices:</strong> Create an invoice from finished work, send it, then record payment date and method.</li>
        </ol>
      </div>
    ),
  },
  {
    id: "orders-production",
    icon: ShoppingCart,
    title: "Orders & Production Queue",
    keywords: "quote approved production completed delivered cancelled kanban drag machine rush job sheet qr reorder",
    content: (
      <div className="space-y-3">
        <p>Orders connect a customer to one or more design placements and carry the job from quote through delivery.</p>
        <h4 className="font-semibold text-sm">Create and manage orders</h4>
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li>Use <GuideLink to="/orders/new">New Order</GuideLink> or <Kbd>n o</Kbd>, then choose a customer and add line items.</li>
          <li>Record garment type, color, brand/style, sourcing, quantity, placement, due date, rush status, and machine assignment.</li>
          <li>Pricing can be calculated from your selected pricing template and adjusted before saving.</li>
          <li>The status flow is <strong>Quote → Approved → In Production → Completed → Delivered</strong>; Cancelled is also available.</li>
          <li>Status changes require confirmation and are recorded in status history.</li>
        </ul>
        <h4 className="font-semibold text-sm">Production board</h4>
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li>The <GuideLink to="/production">Production Queue</GuideLink> is a Kanban board for Approved, In Production, Completed, and Delivered work.</li>
          <li>Drag cards between columns and confirm the change, or open an order for full details.</li>
          <li>Filter by assigned machine; cards show due-date, rush, quantity, garment, and customer context.</li>
          <li>Order detail provides a printable job sheet with thread information and a QR code.</li>
          <li>Completed or delivered orders can be reordered to prefill a new order.</li>
        </ul>
      </div>
    ),
  },
  {
    id: "calendar-tasks",
    icon: CalendarDays,
    title: "Calendar & Task Planner",
    keywords: "calendar month week day event task planner daily weekly priority dependency recurrence assigned ai blocked",
    content: (
      <div className="space-y-3">
        <h4 className="font-semibold text-sm">Calendar</h4>
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li>Use <GuideLink to="/calendar">Calendar</GuideLink> in month, week, or day view.</li>
          <li>Order start/due dates and invoice issue/due dates appear with links back to their records.</li>
          <li>Create custom timed or all-day events, including multi-day events, descriptions, and colors.</li>
        </ul>
        <h4 className="font-semibold text-sm">Task Planner</h4>
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li>Use <GuideLink to="/tasks">Tasks</GuideLink> in daily Kanban or weekly view; <Kbd>g k</Kbd> opens it directly.</li>
          <li>Set status, priority, category, due date/time, notes, recurrence, and blocking dependencies.</li>
          <li>Assign tasks to yourself or the AI Assistant. AI tasks run in the background when AI is configured.</li>
          <li>Read-only AI work can complete automatically; data-changing actions pause for confirmation.</li>
        </ul>
      </div>
    ),
  },
  {
    id: "customers",
    icon: Users,
    title: "Customers",
    keywords: "client company contact email phone address notes history csv import prospect",
    content: (
      <div className="space-y-3">
        <p>Customer records store contact information, company, address, and shop notes. A customer's detail page gathers related orders, designs, and invoices in one place.</p>
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li>Create a customer with <Kbd>n c</Kbd> or from the <GuideLink to="/customers">Customers</GuideLink> page.</li>
          <li>Search by name, company, email, or phone.</li>
          <li>Import customer lists from CSV through Settings → Data → Import Data.</li>
          <li>Deleting a customer sends it to Trash so it can be restored.</li>
        </ul>
      </div>
    ),
  },
  {
    id: "designs",
    icon: Palette,
    title: "Designs, Files & Approvals",
    keywords: "design version dst pes jef exp stitch preview image proof approval revision sew out thread profile needle",
    content: (
      <div className="space-y-3">
        <p>The design library keeps artwork, stitch data, revisions, approvals, and production information reusable across orders.</p>
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li>Create a design with <Kbd>n e</Kbd>; record customer, stitch count, dimensions, placement, and images.</li>
          <li>Create versions and attach DST, PES, JEF, or EXP files. Supported stitch files render an SVG path preview.</li>
          <li>Build thread profiles with color sequence, brand/code, hex color, and needle position.</li>
          <li>Track proof sent dates and outcomes including pending review, approval, revision requests, or rejection, along with customer feedback.</li>
          <li>Log physical sew-outs with pass/fail results and images.</li>
          <li>Use the consumption estimate to preview top and bobbin thread requirements for a quantity.</li>
        </ul>
      </div>
    ),
  },
  {
    id: "invoices",
    icon: FileText,
    title: "Invoices & Payments",
    keywords: "invoice draft sent paid overdue cancelled payment print pdf tax discount card processing late fee",
    content: (
      <div className="space-y-3">
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li>Create an invoice from an order detail page or use <GuideLink to="/invoices/new">New Invoice</GuideLink> / <Kbd>n i</Kbd>.</li>
          <li>Order line items can prefill the invoice; standalone invoices can be entered manually.</li>
          <li>Configure tax, discounts, card-processing fees, payment terms, and late fees.</li>
          <li>Status options are Draft, Sent, Paid, Overdue, and Cancelled.</li>
          <li>When paid, record the payment date and method. Sent and overdue totals appear as outstanding balances.</li>
          <li>Print the invoice or save it as a PDF using the operating system's print dialog.</li>
        </ul>
      </div>
    ),
  },
  {
    id: "pricing",
    icon: DollarSign,
    title: "Pricing Templates",
    keywords: "price stitch threshold overage hat garment quantity break placement applique puff digitizing surcharge calculator",
    content: (
      <div className="space-y-3">
        <p><GuideLink to="/settings/pricing">Pricing Templates</GuideLink> standardize estimates while still allowing order-level adjustments.</p>
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li>Set regular and hat base prices, included stitch thresholds, and per-1,000-stitch overage.</li>
          <li>Add quantity discounts and placement-specific fees.</li>
          <li>Configure color changes, puff, specialty garments, tag lines, individual names, re-bagging, special thread, and digitizing.</li>
          <li>Configure appliqué, nameplate, lettering, and number-height pricing.</li>
          <li>Use the live calculator on the template page to verify the breakdown before using a template on orders.</li>
        </ul>
      </div>
    ),
  },
  {
    id: "inventory",
    icon: Ribbon,
    title: "Inventory, Consumption & Purchase Orders",
    keywords: "thread spool supply stabilizer bobbin needle applique blank stock reorder transaction consumption purchase order receive pantone isacord madeira",
    content: (
      <div className="space-y-3">
        <h4 className="font-semibold text-sm">Inventory</h4>
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li>Track thread spools by brand, color code/name, quantity, spool size, cost, supplier, location, and minimum stock.</li>
          <li>Track stabilizer, bobbins, needles, appliqué material, blank garments, and other supplies by unit.</li>
          <li>Isacord and Madeira lookups help populate color swatches. Approximate Pantone® TCX matches are screen approximations, not official Pantone values.</li>
          <li>PANTONE® is a registered trademark of Pantone LLC. Aimbroidery is not affiliated with or endorsed by Pantone.</li>
          <li>Every adjustment records a reason in the <GuideLink to="/inventory-log">Inventory Activity Log</GuideLink>.</li>
        </ul>
        <h4 className="font-semibold text-sm">Consumption and replenishment</h4>
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li>Order and design pages estimate thread consumption from stitch count, quantity, configured rates, and waste factor.</li>
          <li>If enabled, completing an order deducts thread and records the order-linked transactions.</li>
          <li><GuideLink to="/purchase-orders">Purchase Orders</GuideLink> support Draft, Ordered, Partial, Received, and Cancelled status.</li>
          <li>Generate a reorder list from low-stock thread, then receive items to add stock automatically.</li>
          <li>CSV import/export supports thread and supply data.</li>
        </ul>
      </div>
    ),
  },
  {
    id: "analytics",
    icon: TrendingUp,
    title: "Reports & Production Analytics",
    keywords: "report analytics revenue customer design outstanding throughput turnaround machine utilization rush on time bottleneck csv pdf",
    content: (
      <div className="space-y-3">
        <p><GuideLink to="/reports">Reports</GuideLink> covers business performance such as revenue, order volume, top customers, popular designs, and outstanding invoices.</p>
        <p><GuideLink to="/production-analytics">Production Analytics</GuideLink> provides operational views for:</p>
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li>Production throughput and turnaround time</li>
          <li>Machine utilization and rush-order analysis</li>
          <li>On-time delivery and time spent in each status</li>
          <li>Bottleneck identification</li>
        </ul>
        <p>Choose a date range and export supported views to CSV or PDF when you need a shareable report.</p>
      </div>
    ),
  },
  {
    id: "automation",
    icon: Zap,
    title: "Automation Rules",
    keywords: "automation trigger condition action status change low inventory overdue approval email update status note cooldown enable disable",
    content: (
      <div className="space-y-3">
        <p><GuideLink to="/automation">Automation</GuideLink> runs repeatable actions when application events match your rules.</p>
        <ol className="list-decimal list-inside space-y-1 ml-2">
          <li>Create a rule and choose a trigger, such as a status change, low inventory, overdue order, or design approval.</li>
          <li>Narrow the rule with its available entity/status filters.</li>
          <li>Choose an action: send email, update status, or log a note.</li>
          <li>Set a cooldown to prevent duplicate actions, then enable the rule.</li>
        </ol>
        <p className="text-text-muted">Email actions require working SMTP settings. Keep new rules disabled until you have checked their trigger and message.</p>
      </div>
    ),
  },
  {
    id: "mailbox",
    icon: Mail,
    title: "Email, Templates & Mailbox",
    keywords: "smtp imap email template proof status mailbox inbox sent drafts trash compose reply attachment provider",
    content: (
      <div className="space-y-3">
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li>Configure SMTP in Settings → Email to send from Aimbroidery, including attachments.</li>
          <li>Configure IMAP in the same section to use the full <GuideLink to="/mailbox">Mailbox</GuideLink>.</li>
          <li>The Mailbox provides Inbox, Sent, Drafts, and Trash folders; compose, reply, mark read/unread, delete, and download attachments.</li>
          <li><GuideLink to="/settings/email-templates">Email Templates</GuideLink> customize proof, approval/revision, and order-status messages with record placeholders.</li>
          <li>Design and order pages can prepare contextual messages using those templates.</li>
        </ul>
        <p className="text-text-muted">If you do not configure SMTP/IMAP, local order, design, and invoice workflows still work.</p>
      </div>
    ),
  },
  {
    id: "ai-assistant",
    icon: Bot,
    title: "AI Assistant & Usage",
    keywords: "ai assistant chat ollama anthropic openai google gemini openrouter groq xai grok mistral api key provider skill tool write confirmation session history branching usage tokens budget cost",
    content: (
      <div className="space-y-3">
        <p>The AI Assistant can answer questions, inspect shop data through explicit tools, run analyses, draft content, and prepare supported record changes.</p>
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li>Open the assistant from the toolbar, <GuideLink to="/ai-chat">AI Chat</GuideLink>, <Kbd>Ctrl+J</Kbd>, or <Kbd>g a</Kbd>.</li>
          <li>Choose a provider in Settings → AI Assistant: local Ollama runs on your own hardware; cloud providers use an API key from your own account.{HOSTED_SERVICES_ENABLED ? " Aimbroidery AI also offers Fast, Balanced, and Powerful quality preferences." : ""}</li>
          <li>Design and order chat entry points include relevant record context.</li>
          <li>Data-changing tools show a confirmation step and enforce the current user's permissions.</li>
          <li>Conversation sessions are saved and support history, export, compaction, and branching.</li>
          {HOSTED_SERVICES_ENABLED && (
            <li><GuideLink to="/ai-usage">AI Usage History</GuideLink> shows hosted-provider token usage, requests, cost, and budget status. It is not used for local Ollama or bring-your-own provider billing.</li>
          )}
        </ul>
      </div>
    ),
  },
  {
    id: "customer-finder",
    icon: UserSearch,
    title: "Customer Finder",
    keywords: "prospect lead b2b web search serper serpapi google crawl contact email phone outreach scoring",
    content: (
      <div className="space-y-3">
        <p><GuideLink to="/customer-finder">Customer Finder</GuideLink> combines a configured web-search provider and AI to research potential business customers.</p>
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li>Search by location and prospect type, then review relevance scores and source links.</li>
          <li>Enrich prospects by finding official sites, contact/staff pages, emails, phone numbers, and likely decision-makers.</li>
          <li>Use AI to draft personalized outreach based on the prospect and discovered events.</li>
          <li>Configure Serper.dev, SerpAPI, Google Custom Search, or a supported self-hosted scraping option in Settings → Web Search API.</li>
        </ul>
        <p className="text-text-muted">This is an explicitly networked feature. Search-provider and AI credentials are required; other customer management remains offline-capable.</p>
      </div>
    ),
  },
  {
    id: "customer-portal",
    icon: Globe,
    title: "Customer Portal",
    keywords: "portal local lan cloud order status proof approval revision invoice owner mobile dashboard token link branding sync",
    content: (
      <div className="space-y-3">
        <p>Settings → Customer Portal runs a local embedded portal on your shop network{HOSTED_SERVICES_ENABLED ? " and, when configured, synchronizes to a hosted portal" : ""}.</p>
        <h4 className="font-semibold text-sm">Local/LAN portal</h4>
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li>Set shop branding, contact details, port, and whether other LAN devices may connect.</li>
          <li>Start or stop the embedded server from Settings.</li>
          <li>Generate secure token links for customers to view order status, respond to proofs, or view invoices.</li>
          <li>Generate or rotate the owner mobile-dashboard token; rotating it invalidates the old URL.</li>
        </ul>
        {HOSTED_SERVICES_ENABLED ? (
          <>
            <h4 className="font-semibold text-sm">Hosted portal</h4>
            <p>Cloud synchronization is available only when a hosted account and portal endpoint are configured. Local portal operation does not require a hosted account.</p>
          </>
        ) : (
          <>
            <h4 className="font-semibold text-sm">Internet-facing portal (roadmap)</h4>
            <p>Synchronizing the portal to a hosted service so customers can reach it from anywhere is a planned optional service and is not part of this release. The local portal does not require an account.</p>
          </>
        )}
      </div>
    ),
  },
  {
    id: "quickbooks",
    icon: ClipboardList,
    title: "QuickBooks Online",
    keywords: "quickbooks qbo oauth connect sync customer invoice payment auto history csv iif export accounting",
    content: (
      <div className="space-y-3">
        {HOSTED_SERVICES_ENABLED ? (
          <>
            <p>Open Settings → QuickBooks to connect and synchronize with QuickBooks Online when the hosted integration is configured.</p>
            <ul className="list-disc list-inside space-y-1 ml-2">
              <li>Connect through the QuickBooks authorization flow; Aimbroidery does not ask for your QuickBooks password.</li>
              <li>Sync customers first, then invoices and their paid/payment information from Aimbroidery to QuickBooks.</li>
              <li>Use sync badges and history to identify successes or failures.</li>
              <li>Enable periodic automatic sync and choose its interval if desired.</li>
              <li>CSV and IIF accounting exports remain available as a non-API fallback.</li>
            </ul>
            <p className="text-text-muted">The live integration is one-way from Aimbroidery to QuickBooks; it does not import or overwrite local records from QuickBooks.</p>
          </>
        ) : (
          <>
            <p>Live QuickBooks Online synchronization is a roadmap item: it depends on an optional hosted authorization service that is not part of this release.</p>
            <ul className="list-disc list-inside space-y-1 ml-2">
              <li>CSV and IIF accounting exports are available today from <GuideLink to="/settings/export">Settings → Data → Export</GuideLink>.</li>
              <li>Exports are one-way from Aimbroidery to your accounting software; they never modify local records.</li>
            </ul>
          </>
        )}
      </div>
    ),
  },
  {
    id: "users-roles",
    icon: Shield,
    title: "Users, Roles & Sign-In",
    keywords: "owner manager operator login password trusted workstation rbac permission audit status history user management",
    content: (
      <div className="space-y-3">
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li><strong>Owner:</strong> Full access, including Settings and user management.</li>
          <li><strong>Manager:</strong> Manages core business records but cannot manage users or owner-only settings.</li>
          <li><strong>Operator:</strong> Production-focused access to viewing work, updating production status, and sew-outs.</li>
        </ul>
        <p>Owners manage accounts in Settings → User Management. Users are deactivated rather than deleted so audit history remains intact.</p>
        <p>If an owner requires a password change, that user must set the new password at sign-in before the rest of the app is available.</p>
        <p>A private workstation may be explicitly trusted for automatic owner sign-in. Leave this disabled on shared computers; signing out clears trusted-workstation sign-in.</p>
        <p>Created-by fields and status history identify who made supported record and workflow changes.</p>
      </div>
    ),
  },
  {
    id: "multi-workstation",
    icon: Network,
    title: "Multi-Workstation LAN",
    keywords: "postgresql sqlite network server client database migration workstation shared session heartbeat lan",
    content: (
      <div className="space-y-3">
        <p>SQLite is the default local database. For a self-managed shared shop database, install PostgreSQL on a server computer and configure each workstation to connect over the LAN.</p>
        <ol className="list-decimal list-inside space-y-1 ml-2">
          <li>Back up the current installation.</li>
          <li>Configure PostgreSQL and network/firewall access on the server.</li>
          <li>In Settings → Database Connection, enter host, port, database, username, and password, then test the connection.</li>
          <li>Use the one-time SQLite → PostgreSQL migration from the source workstation.</li>
          <li>Connect the remaining workstations to the same database.</li>
        </ol>
        <p>There is no local seat, user, or workstation limit. Presence heartbeats remove stale workstation sessions automatically.</p>
      </div>
    ),
  },
  {
    id: "backups-data",
    icon: HardDrive,
    title: "Backups, Import & Export",
    keywords: "backup restore sqlite zip full export image design stitch appdata cloud s3 aes passphrase csv import export migration",
    content: (
      <div className="space-y-3">
        <h4 className="font-semibold text-sm">Local data protection</h4>
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li>These tools cover local SQLite, not a PostgreSQL/LAN database. Back up that server separately.</li>
          <li>Backup Now and scheduled local copies keep up to ten copies on this computer. Keep any matching write-ahead log with its database. <strong>Export Database</strong> omits that log. These copies can miss recent changes and do not include design files.</li>
          <li>For a replacement PC, save a <strong>Full Export (Zip)</strong> on protected storage off the PC. This unencrypted ZIP includes a consistent SQLite snapshot and available app files, including managed artwork and stitch files. Copy externally linked files separately.</li>
          <li><strong>Restore from Backup</strong> takes a ZIP, not a .db file. It overwrites matching data. Restart, re-enter unavailable credentials in Settings (new exports omit the vault key), then open an order and verify the artwork, approval, version and stitch preview. Restore external files at their original paths or reconnect them.</li>
          <li><strong>Open App Data Folder</strong> reveals local storage and backup locations.</li>
        </ul>
        <h4 className="font-semibold text-sm">Self-managed cloud backup</h4>
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li>Settings → Cloud Backup supports AWS S3 and S3-compatible storage such as Backblaze B2 or Wasabi.</li>
          <li>For temporary credentials, choose <strong>Amazon S3 — temporary AWS login</strong>. Use AWS CLI v2.32 or newer to sign in outside the app, for example <code>aws login --profile shop-backup --region us-east-1</code>. Choose a dedicated non-root user or role with limited permissions. Enter that profile name, the region and a general purpose bucket in the same AWS account. Test the connection and save. Switching to this mode clears the old endpoint and keys on save.</li>
          <li>The desktop uses the named AWS login session for each operation, not the default profile, access keys, SSO profiles or custom endpoints. The profile name is encrypted locally. The AWS SDK handles session refresh. When signed out or expired, sign in again and retry. Scheduled uploads need an active session. On a shared PC, run <code>aws logout --profile shop-backup</code> after use. Sign in separately on a replacement computer.</li>
          <li>Save settings and test the connection. Keep your storage credentials and passphrase outside the app. Neither cloud format includes the local vault key, externally linked file contents or a PostgreSQL database.</li>
          <li>To protect shop history, choose <strong>Backup contents → Shop records + files</strong>. Pick a frequency, choose <strong>Save Settings</strong>, check the destination and choose <strong>Confirm File Backups</strong>. Then use <strong>Cloud Backup Now</strong> for the first copy. Daily and weekly uploads run at app startup when due. Each sends a new encrypted package and may incur storage charges.</li>
          <li>File backups include SQLite records and available managed files linked to them: design pictures, approval proofs, sew-out photos, stitch files across saved versions (including inactive files) and the business logo. Check the receipt and backup history for omissions. Keep independent copies of externally linked files. Recover missing originals separately. A file with a recorded hash must match it.</li>
          <li>Existing plans stay <strong>Database only</strong> until you opt in. Those backups leave files in place on restore and cannot bring back missing pictures or stitch files. For a single file-inclusive copy without changing your plan, choose <strong>Upload Recovery</strong> and confirm the destination.</li>
          <li>In <strong>View Cloud Backups</strong>, the newest uploads appear first in local time. Filenames use UTC. Different snapshots can be the same size. Choose <strong>Review Database</strong> to check the downloaded customer, order and design counts (excluding Trash). Cancel if they look wrong. <strong>Restore Database</strong> replaces your local records and settings; it does not merge them. Restart and check a known customer and order. Matching counts alone do not confirm every record.</li>
          <li>If the app loses the restore result, do not retry. Fully exit and restart Aimbroidery. Check Customers and Orders, and keep your backups and the previous database copies until you know which records are present.</li>
          <li>File-inclusive backups have a 128 MiB total limit, 10,000 distinct paths and a 4 MiB file inventory limit. An oversized backup stops instead of switching to database only. For larger shops, use <strong>Full Export (Zip)</strong> and protect the unencrypted archive off the PC. Backups include shop accounts, messages and customer records.</li>
          <li>After restoring a shop, moving to a new computer or changing the destination, credentials or frequency, review your plan and confirm file backups again. A restored database cannot authorize file uploads by itself.</li>
          <li>On the replacement PC, configure storage with the original passphrase. Choose <strong>View Cloud Backups → Review Recovery</strong>, check omissions and close other instances before choosing <strong>Replace Local Shop</strong>. This replaces SQLite and settings, installs verified files in a new folder and clears trusted sign-in. Restart and sign in with your original shop account. Reconnect storage and services, re-enter credentials, reissue portal links and check the approved artwork and stitch preview before production.</li>
          <li>Downloads must finish within two minutes. Failed downloads and broken database references stop the restore before replacement. Each replacement keeps an unencrypted copy of the previous database. Note its location and protect it; these copies are not automatically deleted.</li>
        </ul>
        <h4 className="font-semibold text-sm">Portable data</h4>
        <p><GuideLink to="/settings/import">Import Data</GuideLink> and <GuideLink to="/settings/export">Export Data</GuideLink> provide CSV workflows with preview and column mapping for supported record types.</p>
      </div>
    ),
  },
  {
    id: "trash",
    icon: Trash2,
    title: "Trash & Recovery",
    keywords: "trash deleted restore permanent purge recovery order customer design invoice spool supply purchase order",
    content: (
      <div className="space-y-3">
        <p>Supported deleted records move to <GuideLink to="/trash">Trash</GuideLink> instead of disappearing immediately.</p>
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li>Search or filter deleted orders, customers, designs, invoices, spools, supplies, and purchase orders.</li>
          <li>Restore an item to return it to normal use.</li>
          <li>Permanent delete and Empty Trash cannot be undone.</li>
          <li>Choose an automatic purge age, or disable automatic purging if your retention policy requires manual review.</li>
        </ul>
      </div>
    ),
  },
  {
    id: "settings",
    icon: Settings,
    title: "Settings Reference",
    keywords: "business tax numbering production invoicing pricing smtp imap thread ai web search appearance database backup cloud portal quickbooks data users hosted",
    content: (
      <div className="space-y-3">
        <p>Settings is organized into collapsible sections. Use Expand All or Collapse All when reviewing multiple areas.</p>
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li><strong>{HOSTED_SERVICES_ENABLED ? "Hosted Services and User Management" : "User Management"}:</strong> {HOSTED_SERVICES_ENABLED ? "Optional cloud account plus owner-only local users and roles." : "Owner-only local users and roles."}</li>
          <li><strong>Business, Tax, Production, and Invoicing:</strong> Identity, logo, numbering, machines, rates, terms, and fees.</li>
          <li><strong>Pricing, Email, and Thread Consumption:</strong> Templates, SMTP/IMAP, and inventory deduction formulas.</li>
          <li><strong>AI Assistant and Web Search API:</strong> Providers, models, credentials, context controls, and Customer Finder search.</li>
          <li><strong>Appearance:</strong> Light, dark, or system theme and update checks.</li>
          <li><strong>Database and Backups:</strong> SQLite/PostgreSQL, local backup, full export/restore, and S3-compatible cloud backup.</li>
          <li><strong>{HOSTED_SERVICES_ENABLED ? "Customer Portal and QuickBooks" : "Customer Portal"}:</strong> {HOSTED_SERVICES_ENABLED ? "Local/hosted portal controls and accounting integration." : "Local portal server, branding, and token links."}</li>
          <li><strong>Data:</strong> CSV import/export and optional demo data.</li>
        </ul>
        <p>Use the main <strong>Save Settings</strong> button for page-level settings. Embedded panels may also provide their own save/test controls.</p>
      </div>
    ),
  },
  {
    id: "debug-console",
    icon: Terminal,
    title: "Debug Console",
    keywords: "debug log ai skill finder api system filter search export json clear resize ctrl d support",
    content: (
      <div className="space-y-3">
        <p>Open Debug from the toolbar or press <Kbd>Ctrl+D</Kbd>. The console captures in-memory application diagnostics for troubleshooting.</p>
        <ul className="list-disc list-inside space-y-1 ml-2">
          <li>Filter by level and category, search messages, and expand entries for metadata.</li>
          <li>Resize the panel or clear current entries.</li>
          <li>Export logs to JSON before closing the app if you need to share them for support.</li>
        </ul>
        <p className="text-text-muted">Debug output may include customer context or AI prompts. Review exported logs before sharing them.</p>
      </div>
    ),
  },
  {
    id: "hosted-services",
    icon: Cloud,
    title: HOSTED_SERVICES_ENABLED ? "Community App & Hosted Services" : "Community Edition & Roadmap",
    keywords: "open source community apache local self managed hosted huginn cloud account roadmap service availability offline limits",
    content: (
      <div className="space-y-3">
        <p>All local and self-managed features are included in the Apache-2.0 community application without invoice, seat, user, workstation, or feature-tier limits. Nothing in the app requires an online account.</p>
        <p>Local SQLite/PostgreSQL operation, local users and roles, local/LAN portal hosting, your own AI providers, and your own S3-compatible backup are all included.</p>
        {HOSTED_SERVICES_ENABLED ? (
          <>
            <p>Huginn-operated services—such as managed AI, hosted portal infrastructure, and managed integrations—require explicit endpoint configuration and a connected hosted account.</p>
            <p>Connecting or disconnecting Hosted Services does not lock or unlock local application features.</p>
          </>
        ) : (
          <p><strong>Roadmap:</strong> optional hosted services—managed AI without your own API key, an internet-facing customer portal, and live QuickBooks Online sync—are planned but not offered in this release. If you would use them, open a discussion on the project's GitHub page.</p>
        )}
      </div>
    ),
  },
];

const shortcuts = [
  { keys: "Ctrl+K", label: "Search" },
  { keys: "Ctrl+J", label: "AI Assistant" },
  { keys: "Ctrl+D", label: "Debug Console" },
  { keys: "?", label: "Shortcuts help" },
  { keys: "g d", label: "Dashboard" },
  { keys: "g o", label: "Orders" },
  { keys: "g p", label: "Production" },
  { keys: "g c", label: "Customers" },
  { keys: "g e", label: "Designs" },
  { keys: "g t", label: "Inventory" },
  { keys: "g i", label: "Invoices" },
  { keys: "g r", label: "Reports" },
  { keys: "g k", label: "Tasks" },
  { keys: "g s", label: "Settings" },
  { keys: "g h", label: "User Guide" },
  { keys: "g a", label: "AI Assistant" },
  { keys: "n o", label: "New Order" },
  { keys: "n c", label: "New Customer" },
  { keys: "n e", label: "New Design" },
  { keys: "n i", label: "New Invoice" },
];

export function UserGuide() {
  const [openSections, setOpenSections] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState("");

  const filteredSections = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return sections;
    return sections.filter((section) =>
      `${section.title} ${section.keywords} ${getSearchText(section.content)}`
        .toLowerCase()
        .includes(query)
    );
  }, [searchQuery]);

  function toggle(id: string) {
    setOpenSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function expandVisible() {
    setOpenSections((prev) => new Set([...prev, ...filteredSections.map((section) => section.id)]));
  }

  function collapseVisible() {
    const visibleIds = new Set(filteredSections.map((section) => section.id));
    setOpenSections((prev) => new Set([...prev].filter((id) => !visibleIds.has(id))));
  }

  const allVisibleExpanded = filteredSections.length > 0
    && filteredSections.every((section) => openSections.has(section.id));

  function openFromContents(id: string) {
    setOpenSections((prev) => new Set(prev).add(id));
    window.requestAnimationFrame(() => {
      document.getElementById(`section-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <div className="flex items-start justify-between gap-4 mb-5">
        <div className="flex items-center gap-3">
          <BookOpen size={24} className="text-primary" />
          <div>
            <h1 className="text-2xl font-bold">User Guide</h1>
            <p className="text-text-muted text-sm">Current workflows and features in Aimbroidery</p>
          </div>
        </div>
        <button
          onClick={allVisibleExpanded ? collapseVisible : expandVisible}
          disabled={filteredSections.length === 0}
          className="text-xs text-text-muted hover:text-text cursor-pointer disabled:opacity-50"
        >
          {allVisibleExpanded ? "Collapse Visible" : "Expand Visible"}
        </button>
      </div>

      <div className="relative mb-5">
        <label htmlFor="guide-search" className="sr-only">Search the guide</label>
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none" />
        <input
          id="guide-search"
          type="search"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          placeholder="Search the guide"
          className="w-full bg-surface border border-border rounded-lg pl-9 pr-10 py-2.5 text-sm outline-none focus:border-primary"
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => setSearchQuery("")}
            aria-label="Clear guide search"
            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-text-muted hover:text-text rounded cursor-pointer"
          >
            <X size={15} />
          </button>
        )}
      </div>

      {filteredSections.length > 0 ? (
        <>
          <nav aria-label="User guide contents" className="bg-surface rounded-lg border border-border p-4 mb-6">
            <h2 className="font-semibold text-sm mb-2">
              {searchQuery ? `${filteredSections.length} matching topics` : "Contents"}
            </h2>
            <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1">
              {filteredSections.map((section) => (
                <button
                  key={section.id}
                  onClick={() => openFromContents(section.id)}
                  className="flex items-center gap-1.5 text-sm text-primary hover:underline text-left cursor-pointer"
                >
                  <section.icon size={12} />
                  {section.title}
                </button>
              ))}
            </div>
          </nav>

          <div className="space-y-2 mb-8">
            {filteredSections.map((section) => {
              const isOpen = openSections.has(section.id);
              return (
                <section key={section.id} id={`section-${section.id}`} className="bg-surface rounded-lg border border-border scroll-mt-4">
                  <h2>
                    <button
                      type="button"
                      onClick={() => toggle(section.id)}
                      aria-expanded={isOpen}
                      aria-controls={`guide-content-${section.id}`}
                      className="w-full flex items-center gap-2 px-4 py-3 text-left cursor-pointer hover:bg-surface-alt/50 rounded-lg transition-colors"
                    >
                      {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                      <section.icon size={16} className="text-primary" />
                      <span className="font-semibold text-sm">{section.title}</span>
                    </button>
                  </h2>
                  {isOpen && (
                    <div
                      id={`guide-content-${section.id}`}
                      className="px-4 pb-4 text-sm text-text-muted leading-relaxed"
                    >
                      {section.content}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        </>
      ) : (
        <div className="bg-surface rounded-lg border border-border p-8 text-center mb-8">
          <Search size={24} className="mx-auto mb-2 text-text-muted" />
          <p className="font-medium">No guide topics match “{searchQuery}”</p>
          <button onClick={() => setSearchQuery("")} className="text-sm text-primary hover:underline mt-2 cursor-pointer">
            Clear search
          </button>
        </div>
      )}

      <section className="bg-surface rounded-lg border border-border p-4">
        <div className="flex items-center gap-2 mb-3">
          <Keyboard size={16} className="text-primary" />
          <h2 className="font-semibold text-sm">Keyboard Shortcuts</h2>
        </div>
        <p className="text-xs text-text-muted mb-3">Two-key shortcuts must be entered within a short interval and are disabled while typing in a field.</p>
        <div className="grid sm:grid-cols-2 gap-x-8 gap-y-1.5">
          {shortcuts.map((shortcut) => (
            <div key={shortcut.keys} className="flex items-center justify-between gap-3 text-sm">
              <span className="text-text-muted">{shortcut.label}</span>
              <Kbd>{shortcut.keys}</Kbd>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
