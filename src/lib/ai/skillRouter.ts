/**
 * skillRouter.ts — Lightweight skill subsetting based on user message keywords.
 *
 * Reduces the number of tool definitions sent to the LLM per request by
 * categorizing skills and selecting only relevant groups based on the user's
 * message.  This cuts input tokens roughly in half (from ~7,500 to ~3,500)
 * without meaningfully hurting response accuracy.
 *
 * Strategy:
 * - Core lookup skills (customer, order, design) are ALWAYS included.
 * - Other skills are grouped into categories with keyword triggers.
 * - If the user's message matches keywords for a category, that whole
 *   group is included.
 * - If NO keywords match (ambiguous query), ALL skills are included as
 *   a safe fallback — we never want to block a valid tool call.
 * - Email/draft is included whenever a customer or order lookup is likely,
 *   since follow-up emails are a common next step.
 */

import type { SkillDefinition } from "./skills/types";
import { debugLog } from "../debugLogger";

// ---------------------------------------------------------------------------
// Category definitions
// ---------------------------------------------------------------------------

interface SkillCategory {
  name: string;
  /** Skill names belonging to this category */
  skills: string[];
  /** Keywords that trigger inclusion of this category (lowercase) */
  keywords: string[];
}

const CORE_SKILLS = [
  "lookup_customer",
  "lookup_order",
  "lookup_design",
];

const CATEGORIES: SkillCategory[] = [
  {
    name: "inventory",
    skills: [
      "check_inventory",
      "adjust_inventory",
      "forecast_inventory",
      "generate_reorder_list",
      "create_purchase_order",
      "check_purchase_orders",
    ],
    keywords: [
      "thread", "spool", "stock", "inventory", "reorder", "restock",
      "purchase order", "po ", " po", "supply", "supplies", "needle",
      "bobbin", "stabilizer", "backing", "low on", "running out",
      "how many", "quantity", "warehouse",
    ],
  },
  {
    name: "orders",
    skills: [
      "create_order",
      "create_quote",
      "update_order_status",
      "calculate_pricing",
    ],
    keywords: [
      "order", "quote", "garment", "status", "rush", "due date",
      "placement", "left chest", "back", "cap", "hat", "shirt",
      "polo", "jacket", "hoodie", "new job", "new order",
      "create order", "price", "pricing",
    ],
  },
  {
    name: "invoicing",
    skills: [
      "check_invoices",
      "create_invoice",
      "analyze_pricing",
    ],
    keywords: [
      "invoice", "bill", "payment", "paid", "unpaid", "overdue",
      "outstanding", "charge", "tax", "total", "revenue", "profit",
      "margin", "cost", "owe", "owes",
    ],
  },
  {
    name: "email",
    skills: [
      "draft_email",
    ],
    keywords: [
      "email", "send", "draft", "message", "notify", "follow up",
      "follow-up", "followup", "reach out", "contact", "reminder",
      "confirmation", "approve", "approval",
    ],
  },
  {
    name: "prospects",
    skills: [
      "search_prospects",
      "find_prospect_contact",
      "lookup_prospect",
      "draft_outreach",
    ],
    keywords: [
      "prospect", "lead", "outreach", "new customer", "potential",
      "find business", "find compan", "customer finder", "cold",
      "pitch", "market", "target",
    ],
  },
  {
    name: "analytics",
    skills: [
      "analyze_pricing",
      "analyze_production",
    ],
    keywords: [
      "analytic", "analysis", "analyze", "production", "throughput",
      "turnaround", "utilization", "machine", "trend", "report",
      "performance", "efficiency", "statistics", "stats",
    ],
  },
  {
    name: "tasks",
    skills: [
      "browse_tasks",
      "create_task",
      "update_task",
      "plan_day",
    ],
    keywords: [
      "task", "plan", "todo", "to-do", "to do", "schedule",
      "daily", "weekly", "planner", "agenda", "what do i",
      "what should i", "priorit",
    ],
  },
  {
    name: "files",
    skills: [
      "browse_files",
      "create_file",
    ],
    keywords: [
      "file", "document", "folder", "browse", "create file",
      "save", "download", "export",
    ],
  },
  {
    name: "quickbooks",
    skills: [
      "sync_quickbooks",
    ],
    keywords: [
      "quickbooks", "qb ", " qb", "accounting", "sync to qb",
      "sync customer", "sync invoice", "bookkeeping",
    ],
  },
];

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

/**
 * Given a user message and the full list of available skills, return a
 * filtered subset containing only the skills likely to be relevant.
 *
 * Returns the full list if no keyword matches are found (safe fallback).
 */
export function routeSkills(
  userMessage: string,
  allSkills: SkillDefinition[]
): SkillDefinition[] {
  const messageLower = userMessage.toLowerCase();

  // Find which categories match
  const matchedCategories: string[] = [];
  const matchedSkillNames = new Set<string>(CORE_SKILLS);

  for (const category of CATEGORIES) {
    const matched = category.keywords.some((kw) => messageLower.includes(kw));
    if (matched) {
      matchedCategories.push(category.name);
      for (const skillName of category.skills) {
        matchedSkillNames.add(skillName);
      }
    }
  }

  // If nothing matched, send everything (safe fallback for ambiguous queries)
  if (matchedCategories.length === 0) {
    debugLog.ai("DEBUG", "Skill router: no keyword match, including all skills", {
      messagePreview: userMessage.slice(0, 100),
      totalSkills: allSkills.length,
    });
    return allSkills;
  }

  // Always include email when orders or customers are involved (common follow-up)
  if (matchedCategories.includes("orders") || matchedCategories.includes("invoicing")) {
    matchedSkillNames.add("draft_email");
  }

  // Filter skills
  const filtered = allSkills.filter((s) => matchedSkillNames.has(s.name));

  debugLog.ai("INFO", "Skill router: filtered tools", {
    messagePreview: userMessage.slice(0, 100),
    matchedCategories,
    totalSkills: allSkills.length,
    filteredSkills: filtered.length,
    skillNames: filtered.map((s) => s.name),
  });

  return filtered;
}

/**
 * Given a user message, return just the skill names that should be loaded.
 * Convenience wrapper when you need names rather than full definitions.
 */
export function routeSkillNames(
  userMessage: string,
  allSkillNames: string[]
): string[] {
  const messageLower = userMessage.toLowerCase();

  const matchedSkillNames = new Set<string>(CORE_SKILLS);
  let anyMatch = false;

  for (const category of CATEGORIES) {
    const matched = category.keywords.some((kw) => messageLower.includes(kw));
    if (matched) {
      anyMatch = true;
      for (const skillName of category.skills) {
        matchedSkillNames.add(skillName);
      }
    }
  }

  if (!anyMatch) return allSkillNames;

  return allSkillNames.filter((name) => matchedSkillNames.has(name));
}
