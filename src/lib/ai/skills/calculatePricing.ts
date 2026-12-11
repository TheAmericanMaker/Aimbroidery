import type { SkillDefinition } from "./types";
import { getDefaultTemplate, calculatePrice } from "../../pricing";

const calculatePricingSkill: SkillDefinition = {
  name: "calculate_pricing",
  description:
    "Calculate embroidery pricing using the shop's pricing template. Provides a breakdown of base price, stitch overage, color fees, placement surcharges, and quantity discounts.",
  parameters: {
    type: "object",
    properties: {
      stitch_count: {
        type: "number",
        description: "Total number of stitches in the design",
      },
      num_colors: {
        type: "number",
        description: "Number of thread colors used",
      },
      quantity: {
        type: "number",
        description: "Number of units/garments to embroider",
      },
      placement: {
        type: "string",
        description:
          "Garment placement (e.g. 'left_chest', 'full_back', 'cap_front', 'sleeve')",
      },
      is_hat: {
        type: "string",
        description: "Set to 'true' if this is a hat/cap (uses hat base pricing)",
        enum: ["true", "false"],
      },
    },
    required: ["stitch_count", "num_colors", "quantity"],
  },
  requiresDbAccess: true,

  async execute(params) {
    const stitchCount = Number(params.stitch_count);
    if (!stitchCount || isNaN(stitchCount) || stitchCount <= 0) {
      return "Please provide a valid stitch count (a number greater than 0).";
    }
    const numColors = Number(params.num_colors);
    if (isNaN(numColors) || numColors < 1) {
      return "Please provide a valid number of colors (at least 1).";
    }
    const quantity = Number(params.quantity);
    if (isNaN(quantity) || quantity < 1) {
      return "Please provide a valid quantity (at least 1).";
    }
    const placement = params.placement ? String(params.placement) : undefined;
    const isHat = String(params.is_hat ?? "false") === "true";

    const template = await getDefaultTemplate();
    if (!template) {
      return "No pricing template configured. Set up a pricing template in Settings > Pricing Templates.";
    }

    const result = calculatePrice(
      template,
      stitchCount,
      numColors,
      quantity,
      placement,
      isHat
    );

    const lines = [
      `Pricing Estimate (${quantity} unit${quantity > 1 ? "s" : ""})`,
      `Template: ${template.name}`,
      "",
      "Breakdown:",
      ...result.breakdown.map((b) => `  ${b}`),
      "",
      `Price per unit: $${result.pricePerUnit.toFixed(2)}`,
      `Total (${quantity} units): $${(result.pricePerUnit * quantity).toFixed(2)}`,
    ];

    return lines.join("\n");
  },
};

export default calculatePricingSkill;
