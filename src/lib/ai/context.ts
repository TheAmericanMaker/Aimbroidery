import { designRepo, orderRepo, customerRepo, settingsRepo } from "../repositories";
import type { SkillDefinition } from "./skills/types";

const BASE_SYSTEM_PROMPT = `You are an AI assistant for Aimbroidery, an embroidery shop management application. You help with:
- Design brainstorming and color suggestions
- Thread color recommendations (Isacord and Madeira brands)
- Stitch optimization advice (density, underlay, pull compensation)
- Customer communication drafts
- General embroidery knowledge

Be concise and practical. Use embroidery-specific terminology when appropriate. When recommending thread colors, include the brand and color code when possible.

IMPORTANT: Never invent or fabricate shop-specific data such as customer names, customer IDs, order numbers, inventory quantities, invoice amounts, or any other data that would come from the shop's database. If you do not have access to tools for looking up real data, or if a data lookup is not available, clearly state that you cannot retrieve the requested information and suggest the user check the relevant section of the app.

CRITICAL: When a tool returns data to you, ONLY report what the tool actually returned. Do not add fake items, made-up quantities, or invented details. If the tool returned an empty result, say so — do not fill in the gap with fictional data.`;

/** Today's date string in YYYY-MM-DD and a human-friendly form, for system prompts. */
function todayContext(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const iso = `${yyyy}-${mm}-${dd}`;
  const readable = now.toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  return `\n\nToday's date: ${iso} (${readable}). When the user says "today", use ${iso}. When they say "tomorrow", add one day, etc.`;
}

export async function buildGeneralContext(): Promise<string> {
  let context = BASE_SYSTEM_PROMPT;
  context += todayContext();

  try {
    const bizName = await settingsRepo.get("business_name");
    if (bizName) {
      context += `\n\nBusiness name: ${bizName}`;
    }
  } catch {
    // Settings may not be available in all contexts
  }

  return context;
}

export async function buildDesignContext(designId: number): Promise<string> {
  let context = BASE_SYSTEM_PROMPT;
  context += todayContext();
  context += "\n\nYou are helping with a specific design. Below is the complete design information from the database, including thread colors. Use this data to answer questions — do not say the information is unavailable.";

  try {
    const design = await designRepo.getById(designId);
    if (design) {
      context += `\n\nDesign: ${design.name}`;
      if (design.description) context += `\nDescription: ${design.description}`;
      if (design.placement) context += `\nPlacement: ${design.placement}`;
      if (design.stitch_count) context += `\nStitch count: ${design.stitch_count.toLocaleString()}`;
      if (design.width_inches && design.height_inches) {
        context += `\nSize: ${design.width_inches}" × ${design.height_inches}"`;
      }
      context += `\nDecoration type: ${design.decoration_type}`;
      context += `\nStatus: ${design.status}`;
      if (design.notes) context += `\nNotes: ${design.notes}`;

      if (design.customer_id) {
        const customer = await customerRepo.getById(design.customer_id);
        if (customer) {
          context += `\nCustomer: ${customer.name}`;
        }
      }

      // Fetch thread colors from all versions and profiles
      try {
        const versions = await designRepo.getVersions(designId);
        const allColors: string[] = [];
        for (const version of versions) {
          const profiles = await designRepo.getProfiles(version.id);
          for (const profile of profiles) {
            const colors = await designRepo.getColorsWithInventory(profile.id);
            for (const c of colors) {
              let label = c.color_name;
              if (c.thread_brand && c.color_code) label += ` (${c.thread_brand} ${c.color_code})`;
              else if (c.color_code) label += ` (${c.color_code})`;
              allColors.push(label);
            }
          }
        }
        if (allColors.length > 0) {
          context += `\n\nThread colors:\n${allColors.map((c) => `- ${c}`).join("\n")}`;
        } else {
          context += `\n\nThread colors: None assigned`;
        }
      } catch {
        // Thread color data may not be available
      }
    }
  } catch {
    // Design may not exist
  }

  return context;
}

export async function buildOrderContext(orderId: number): Promise<string> {
  let context = BASE_SYSTEM_PROMPT;
  context += todayContext();
  context += "\n\nYou are helping with a specific order. Here are the details:";

  try {
    const order = await orderRepo.getById(orderId);
    if (order) {
      context += `\n\nOrder: ${order.order_number}`;
      context += `\nStatus: ${order.status}`;
      context += `\nQuantity: ${order.quantity}`;
      if (order.garment_type) context += `\nGarment: ${order.garment_type}`;
      if (order.garment_color) context += `\nGarment color: ${order.garment_color}`;
      if (order.garment_brand_style) context += `\nGarment style: ${order.garment_brand_style}`;
      if (order.due_date) context += `\nDue date: ${order.due_date}`;
      if (order.rush) context += `\nRUSH ORDER`;
      if (order.notes) context += `\nNotes: ${order.notes}`;

      if (order.customer_id) {
        const customer = await customerRepo.getById(order.customer_id);
        if (customer) {
          context += `\nCustomer: ${customer.name}`;
          if (customer.email) context += ` (${customer.email})`;
        }
      }

      const lineItems = await orderRepo.getLineItemsWithDetails(orderId);
      if (lineItems.length > 0) {
        context += "\n\nDesigns on this order:";
        for (const li of lineItems) {
          context += `\n- ${li.design_name || "Unnamed"} (${li.placement || "no placement"})`;
        }
      }
    }
  } catch {
    // Order may not exist
  }

  return context;
}

/**
 * Augment a base system prompt with tool-awareness instructions.
 * Only called when the provider supports tools and skills are enabled.
 */
export function buildToolAwareContext(
  baseContext: string,
  availableSkills: SkillDefinition[]
): string {
  if (availableSkills.length === 0) return baseContext;

  const skillList = availableSkills
    .map((s) => `- ${s.name}: ${s.description}`)
    .join("\n");

  return (
    baseContext +
    `\n\nYou have access to the following tools that can query real data from the shop's database:\n${skillList}\n\n` +
    `When the user asks about specific customers, orders, designs, inventory, invoices, or pricing, use the appropriate tool to look up real data rather than guessing. ` +
    `When asked to draft emails, use the draft_email tool with the appropriate template type. ` +
    `When the user asks you to create an order, quote, invoice, adjust inventory, or change an order status, use the appropriate write tool directly. ` +
    `Write actions will require user confirmation before being executed — provide all relevant details in the tool parameters so the preview is accurate. ` +
    `Do not tell the user to go to a form or page — use the tool directly. ` +
    `IMPORTANT: When a tool returns data, you MUST include the specific details (names, numbers, quantities, statuses) in your response. ` +
    `Never give a vague summary when the tool gave you specific data — always list the actual items, values, and details the user asked about. ` +
    `If the tool returned a list, show the list. If it returned numbers, show the numbers. Do not withhold data the user asked for.\n\n` +
    `RESTOCKING/PURCHASE ORDERS: When the user asks to reorder thread, restock supplies, create a purchase order (PO), or order more of something, use the create_purchase_order tool to create a draft PO. Do NOT use adjust_inventory for restocking — that is only for manual corrections and production tracking. To see what needs restocking, use generate_reorder_list. To check existing POs, use check_purchase_orders.\n\n` +
    `QUICKBOOKS: When the user asks about syncing to QuickBooks, checking QB connection status, or sending data to their accounting software, use the sync_quickbooks tool. ` +
    `It can check connection status, sync individual customers/invoices, or bulk-sync all unsynced entities. ` +
    `The customer must be synced before their invoices can be synced (dependency order).\n\n` +
    `PLANNING: When a request requires 3 or more tool calls, briefly outline your plan before starting. ` +
    `For example: "I'll need to: 1) look up the customer, 2) check their orders, 3) draft a follow-up email. Let me start..." ` +
    `This helps the user understand what's happening and ensures you execute tool calls in the right order.`
  );
}
