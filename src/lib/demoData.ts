import { execute, query } from "./database";

const DEMO_TAG = "[DEMO]";

function daysFromNow(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().split("T")[0];
}

function daysAgo(days: number): string {
  return daysFromNow(-days);
}

function datetimeAgo(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().replace("T", " ").slice(0, 19);
}

export async function loadDemoData(): Promise<void> {
  const existing = await query<{ count: number }>(
    "SELECT COUNT(*) as count FROM customers WHERE notes LIKE $1",
    [`%${DEMO_TAG}%`]
  );
  if (existing[0]?.count > 0) {
    throw new Error("Demo data is already loaded. Remove it first before reloading.");
  }

  // 1. Pricing template
  await execute(
    `INSERT INTO pricing_templates (name, is_default, base_price, price_per_1k_stitches, color_change_fee, min_price,
      quantity_breaks, placement_fees, applique_pricing, stitch_threshold, overage_rate_per_1k, hat_base_price,
      puff_surcharge, specialty_garment_surcharge, tag_line_fee, individual_name_fee, rebagging_fee, special_thread_fee, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
    [
      "Standard Pricing", 1, 5.0, 0.45, 0.25, 5.0,
      JSON.stringify([
        { min_qty: 12, discount_percent: 5 },
        { min_qty: 24, discount_percent: 10 },
        { min_qty: 48, discount_percent: 15 },
        { min_qty: 72, discount_percent: 20 },
      ]),
      JSON.stringify({
        left_chest: 0, right_chest: 0, center_chest: 0,
        full_back: 3.0, sleeve: 1.5, hat_front: 0, hat_side: 2.75, hat_back: 2.75,
      }),
      JSON.stringify({
        letter_rate: 3.5, nameplate_rate: 8.0, per_color_fee: 1.5,
        digitizing_surcharge: 25.0, number_rate_small: 4.0, number_rate_large: 6.0,
      }),
      7000, 0.45, 5.5, 2.0, 0.5, 2.75, 10.0, 0.5, 3.0,
      DEMO_TAG,
    ]
  );

  // 2. Thread spools
  const spoolData = [
    ["Isacord", "0015", "Bone White", "#F5F5DC", 10, 3, "5500yd", 4.5, "Marathon"],
    ["Isacord", "5944", "Black", "#000000", 12, 3, "5500yd", 4.5, "Marathon"],
    ["Isacord", "0600", "Red", "#FF0000", 6, 2, "5500yd", 4.5, "Marathon"],
    ["Isacord", "1120", "Blue", "#0000FF", 5, 2, "5500yd", 4.5, "Marathon"],
    ["Isacord", "1532", "Forest Green", "#006400", 4, 2, "5500yd", 4.5, "Marathon"],
    ["Isacord", "0132", "Gold", "#FFD700", 3, 2, "5500yd", 4.5, "Marathon"],
    ["Isacord", "2001", "Chocolate Brown", "#8B4513", 2, 2, "5500yd", 4.5, "Marathon"],
    ["Isacord", "4240", "Steel Grey", "#808080", 7, 2, "5500yd", 4.5, "Marathon"],
    ["Isacord", "0501", "Pink", "#FFC0CB", 1, 2, "5500yd", 4.5, "Marathon"],
    ["Isacord", "0221", "Dark Orange", "#FF8C00", 3, 2, "5500yd", 4.5, "Marathon"],
    ["Isacord", "1510", "Emerald", "#228B22", 8, 2, "5500yd", 4.5, "Marathon"],
    ["Isacord", "0840", "Purple", "#9932CC", 2, 2, "5500yd", 4.5, "Marathon"],
    ["Isacord", "1102", "Royal Blue", "#4169E1", 6, 2, "5500yd", 4.5, "Marathon"],
    ["Madeira", "1000", "White", "#FFFFFF", 9, 3, "5500yd", 5.25, "Madeira USA"],
    ["Madeira", "1080", "Red", "#FF0000", 4, 2, "5500yd", 5.25, "Madeira USA"],
    ["Madeira", "1023", "Gold", "#FFD700", 3, 2, "5500yd", 5.25, "Madeira USA"],
    ["Madeira", "1177", "Royal Blue", "#4169E1", 1, 2, "5500yd", 5.25, "Madeira USA"],
    ["Isacord", "3713", "Orange", "#FFA500", 0, 2, "5500yd", 4.5, "Marathon"],
  ];
  for (const s of spoolData) {
    await execute(
      `INSERT INTO thread_spools (thread_brand, color_code, color_name, hex_color, quantity_on_hand,
        minimum_stock, spool_size, cost_per_spool, supplier, notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [...s, DEMO_TAG]
    );
  }

  // 3. Customers
  const customers = [
    ["Sarah Mitchell", "Mitchell's Landscaping", "sarah@mitchells-landscaping.example", "(616) 555-0142", "101 Example Rd, Lakeview, MI 49000"],
    ["James Rodriguez", "Riverside Youth Soccer", "jrodriguez@riverside-soccer.example", "(616) 555-0287", "202 Sample Ave, Lakeview, MI 49000"],
    ["Karen Walsh", "Walsh Family Dentistry", "karen@walsh-family-dental.example", "(269) 555-0319", "303 Demo St, Riverton, MI 49001"],
    ["Tom & Linda Baker", null, "bakerfamily@mail.example", "(616) 555-0456", "404 Placeholder Ln, Lakeview, MI 49000"],
    ["Devon Park", "Park City CrossFit", "devon@park-city-crossfit.example", "(616) 555-0538", "505 Fictional Way, Maple Grove, MI 49002"],
    ["Angela Nowak", "Lakeshore Hops Brewing Co.", "angela@lakeshore-hops-brewing.example", "(616) 555-0671", "606 Mockup Blvd, Lakeview, MI 49000"],
  ];
  const customerIds: number[] = [];
  for (const c of customers) {
    const r = await execute(
      `INSERT INTO customers (name, company, email, phone, address, notes, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$7)`,
      [...c, `Longtime customer. ${DEMO_TAG}`, datetimeAgo(90)]
    );
    customerIds.push(r.lastInsertId);
  }

  // 4. Designs
  const designDefs = [
    { name: "Mitchell's Landscaping Logo", custIdx: 0, placement: "left chest", w: 3.5, h: 3.0, stitches: 8500, status: "production_ready", decType: "embroidery" },
    { name: "Mitchell's Landscaping Logo (Cap)", custIdx: 0, placement: "cap front", w: 4.0, h: 2.5, stitches: 5200, status: "approved", decType: "embroidery" },
    { name: "Riverside Youth Soccer Crest", custIdx: 1, placement: "center chest", w: 4.5, h: 5.0, stitches: 12000, status: "production_ready", decType: "embroidery" },
    { name: "Walsh Dentistry Monogram", custIdx: 2, placement: "left chest", w: 2.5, h: 2.5, stitches: 3800, status: "approved", decType: "embroidery" },
    { name: "Baker Wedding 6/14 Script", custIdx: 3, placement: "center back", w: 8.0, h: 4.0, stitches: 15000, status: "draft", decType: "embroidery" },
    { name: "Park City CrossFit Skull Logo", custIdx: 4, placement: "full back", w: 10.0, h: 12.0, stitches: 22000, status: "in_revision", decType: "embroidery" },
    { name: "Lakeshore Hops Brewing Hops Emblem", custIdx: 5, placement: "left chest", w: 3.5, h: 3.5, stitches: 9500, status: "production_ready", decType: "embroidery" },
    { name: "Lakeshore Hops Brewing \"Staff\"", custIdx: 5, placement: "sleeve", w: 3.0, h: 1.0, stitches: 2200, status: "approved", decType: "embroidery" },
  ];
  const designIds: number[] = [];
  for (const d of designDefs) {
    const r = await execute(
      `INSERT INTO designs (name, customer_id, description, placement, width_inches, height_inches,
        stitch_count, status, decoration_type, notes, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11)`,
      [
        d.name, customerIds[d.custIdx],
        `${d.name} — ${d.placement} placement`,
        d.placement, d.w, d.h, d.stitches, d.status, d.decType,
        DEMO_TAG, datetimeAgo(60),
      ]
    );
    designIds.push(r.lastInsertId);
  }

  // 5. Design versions
  const versionDefs: { designIdx: number; versions: { num: number; label: string; ready: number; notes: string }[] }[] = [
    { designIdx: 0, versions: [
      { num: 1, label: "Initial digitize", ready: 0, notes: "First pass at logo conversion" },
      { num: 2, label: "Adjusted leaf detail for small format", ready: 1, notes: "Reduced density on leaves, improved at 3.5in" },
    ]},
    { designIdx: 1, versions: [
      { num: 1, label: "Cap adaptation", ready: 1, notes: "Widened for cap front, reduced stitch count" },
    ]},
    { designIdx: 2, versions: [
      { num: 1, label: "First draft from vector", ready: 0, notes: "Direct conversion from AI file" },
      { num: 2, label: "Updated crest colors per coach feedback", ready: 0, notes: "Changed navy to royal blue" },
      { num: 3, label: "Final — coach approved 3/1", ready: 1, notes: "Added gold outline per request" },
    ]},
    { designIdx: 3, versions: [
      { num: 1, label: "Clean monogram WFD", ready: 1, notes: "Simple block letter monogram" },
    ]},
    { designIdx: 4, versions: [
      { num: 1, label: "Script draft — cursive font", ready: 0, notes: "Initial script layout for wedding napkins" },
    ]},
    { designIdx: 5, versions: [
      { num: 1, label: "Initial skull concept", ready: 0, notes: "Bold skull with crossed barbells" },
      { num: 2, label: "Revised proportions", ready: 0, notes: "Skull smaller, more emphasis on text ring" },
    ]},
    { designIdx: 6, versions: [
      { num: 1, label: "Logo digitize from label scan", ready: 0, notes: "Scanned from beer label" },
      { num: 2, label: "Optimized stitch count", ready: 1, notes: "Reduced fill density, cleaner at 3.5in" },
    ]},
    { designIdx: 7, versions: [
      { num: 1, label: "Simple block text", ready: 1, notes: "STAFF in block letters" },
    ]},
  ];
  const versionIds: number[][] = [];
  for (const vd of versionDefs) {
    const ids: number[] = [];
    for (const v of vd.versions) {
      const r = await execute(
        `INSERT INTO design_versions (design_id, version_number, label, is_production_ready, change_notes, created_at)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [designIds[vd.designIdx], v.num, v.label, v.ready, v.notes, datetimeAgo(50 - v.num * 5)]
      );
      ids.push(r.lastInsertId);
    }
    versionIds.push(ids);
  }

  // 6. Thread profiles + colors (for production-ready versions)
  const profileDefs: { versionIds: number[]; vIdx: number; name: string; colors: [number, string, string, string, string][] }[] = [
    // Mitchell's Landscaping v2
    { versionIds: versionIds[0], vIdx: 1, name: "Standard Colors", colors: [
      [1, "Forest Green", "1532", "Isacord", "#006400"],
      [2, "Chocolate Brown", "2001", "Isacord", "#8B4513"],
      [3, "Bone White", "0015", "Isacord", "#F5F5DC"],
      [4, "Gold", "0132", "Isacord", "#FFD700"],
    ]},
    // Mitchell's Cap v1
    { versionIds: versionIds[1], vIdx: 0, name: "Cap Colors", colors: [
      [1, "Forest Green", "1532", "Isacord", "#006400"],
      [2, "Bone White", "0015", "Isacord", "#F5F5DC"],
      [3, "Gold", "0132", "Isacord", "#FFD700"],
    ]},
    // Riverside Soccer v3
    { versionIds: versionIds[2], vIdx: 2, name: "Team Colors", colors: [
      [1, "Royal Blue", "1102", "Isacord", "#4169E1"],
      [2, "Gold", "0132", "Isacord", "#FFD700"],
      [3, "White", "1000", "Madeira", "#FFFFFF"],
      [4, "Black", "5944", "Isacord", "#000000"],
      [5, "Red", "0600", "Isacord", "#FF0000"],
    ]},
    // Walsh Dentistry v1
    { versionIds: versionIds[3], vIdx: 0, name: "Professional", colors: [
      [1, "Royal Blue", "1177", "Madeira", "#4169E1"],
      [2, "White", "1000", "Madeira", "#FFFFFF"],
    ]},
    // Lakeshore Hops Brewing v2
    { versionIds: versionIds[6], vIdx: 1, name: "Brand Colors", colors: [
      [1, "Emerald", "1510", "Isacord", "#228B22"],
      [2, "Gold", "1023", "Madeira", "#FFD700"],
      [3, "Bone White", "0015", "Isacord", "#F5F5DC"],
      [4, "Chocolate Brown", "2001", "Isacord", "#8B4513"],
    ]},
    // Great Lakes Staff text v1
    { versionIds: versionIds[7], vIdx: 0, name: "Staff Text", colors: [
      [1, "Gold", "1023", "Madeira", "#FFD700"],
    ]},
  ];
  const profileIds: Map<number, number> = new Map(); // versionId -> profileId
  for (const pd of profileDefs) {
    const dvId = pd.versionIds[pd.vIdx];
    const r = await execute(
      `INSERT INTO thread_profiles (design_version_id, name) VALUES ($1, $2)`,
      [dvId, pd.name]
    );
    profileIds.set(dvId, r.lastInsertId);
    for (const [pos, colorName, code, brand, hex] of pd.colors) {
      await execute(
        `INSERT INTO thread_colors (thread_profile_id, needle_position, color_name, color_code, thread_brand, hex_color)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [r.lastInsertId, pos, colorName, code, brand, hex]
      );
    }
  }

  // 7. Orders
  const orderDefs = [
    { num: "ORD-2026-001", custIdx: 0, status: "delivered", dateAgo: 30, dueAgo: 20, garType: "Polo Shirt", garColor: "Navy", garBrand: "Gildan 8800", garSrc: "ordered", supplier: "SanMar", garCost: 8.5, qty: 24, ppu: 12.0, rush: 0, machine: "Machine 1" },
    { num: "ORD-2026-002", custIdx: 1, status: "in_production", dateAgo: 10, dueFuture: 5, garType: "Jersey", garColor: "Royal Blue", garBrand: "Augusta 1530", garSrc: "ordered", supplier: "S&S Activewear", garCost: 12.0, qty: 18, ppu: 14.0, rush: 0, machine: "Machine 1" },
    { num: "ORD-2026-003", custIdx: 2, status: "approved", dateAgo: 5, dueFuture: 10, garType: "Lab Coat", garColor: "White", garBrand: "WonderWink W123", garSrc: "customer_supplied", supplier: null, garCost: null, qty: 6, ppu: 8.0, rush: 0, machine: null },
    { num: "ORD-2026-004", custIdx: 3, status: "quote", dateAgo: 2, dueFuture: 30, garType: "Cocktail Napkin", garColor: "Ivory", garBrand: "Port Authority PT42", garSrc: "ordered", supplier: "SanMar", garCost: 1.25, qty: 120, ppu: 3.5, rush: 0, machine: null },
    { num: "ORD-2026-005", custIdx: 4, status: "in_production", dateAgo: 7, dueFuture: 3, garType: "T-Shirt", garColor: "Black", garBrand: "Next Level 3600", garSrc: "ordered", supplier: "S&S Activewear", garCost: 5.0, qty: 36, ppu: 10.0, rush: 1, machine: "Machine 2" },
    { num: "ORD-2026-006", custIdx: 5, status: "completed", dateAgo: 20, dueAgo: 10, garType: "Apron", garColor: "Black", garBrand: "Chef Designs 1751", garSrc: "ordered", supplier: "SanMar", garCost: 9.0, qty: 12, ppu: 11.0, rush: 0, machine: "Machine 2" },
    { num: "ORD-2026-007", custIdx: 0, status: "approved", dateAgo: 3, dueFuture: 7, garType: "Trucker Cap", garColor: "Green/White", garBrand: "Richardson 112", garSrc: "ordered", supplier: "SanMar", garCost: 4.5, qty: 12, ppu: 8.5, rush: 0, machine: null },
    { num: "ORD-2026-008", custIdx: 5, status: "quote", dateAgo: 1, dueFuture: 14, garType: "Polo Shirt", garColor: "Forest Green", garBrand: "Port Authority K500", garSrc: "ordered", supplier: "SanMar", garCost: 11.0, qty: 24, ppu: 13.0, rush: 0, machine: null },
  ];
  const orderIds: number[] = [];
  for (const o of orderDefs) {
    const dueDate = "dueFuture" in o ? daysFromNow(o.dueFuture!) : daysAgo(o.dueAgo!);
    const total = o.qty * o.ppu;
    const r = await execute(
      `INSERT INTO orders (order_number, customer_id, status, order_date, due_date, garment_type, garment_color,
        garment_brand_style, garment_source, garment_supplier, garment_cost, quantity, price_per_unit, total_price,
        rush, machine_assignment, notes, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$18)`,
      [
        o.num, customerIds[o.custIdx], o.status, daysAgo(o.dateAgo), dueDate,
        o.garType, o.garColor, o.garBrand, o.garSrc, o.supplier, o.garCost,
        o.qty, o.ppu, total, o.rush, o.machine, DEMO_TAG, datetimeAgo(o.dateAgo),
      ]
    );
    orderIds.push(r.lastInsertId);
  }

  // 8. Order line items — link orders to designs
  // Order->Design mapping: 0->0, 1->2, 2->3, 3->4, 4->5, 5->6, 6->1, 7->7
  const lineItemMap = [
    { orderIdx: 0, designIdx: 0, dvIds: versionIds[0], dvIdx: 1, placement: "left chest" },
    { orderIdx: 1, designIdx: 2, dvIds: versionIds[2], dvIdx: 2, placement: "center chest" },
    { orderIdx: 2, designIdx: 3, dvIds: versionIds[3], dvIdx: 0, placement: "left chest" },
    { orderIdx: 3, designIdx: 4, dvIds: versionIds[4], dvIdx: 0, placement: "center" },
    { orderIdx: 4, designIdx: 5, dvIds: versionIds[5], dvIdx: 1, placement: "full back" },
    { orderIdx: 5, designIdx: 6, dvIds: versionIds[6], dvIdx: 1, placement: "left chest" },
    { orderIdx: 6, designIdx: 1, dvIds: versionIds[1], dvIdx: 0, placement: "cap front" },
    { orderIdx: 7, designIdx: 7, dvIds: versionIds[7], dvIdx: 0, placement: "sleeve" },
  ];
  for (const li of lineItemMap) {
    const dvId = li.dvIds[li.dvIdx];
    const tpId = profileIds.get(dvId) ?? null;
    const od = orderDefs[li.orderIdx];
    await execute(
      `INSERT INTO order_line_items (order_id, design_id, design_version_id, thread_profile_id, placement, quantity, unit_price, notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [orderIds[li.orderIdx], designIds[li.designIdx], dvId, tpId, li.placement, od.qty, od.ppu, DEMO_TAG]
    );
  }

  // 9. Invoices
  const invoiceDefs = [
    { num: "INV-2026-001", orderIdx: 0, custIdx: 0, status: "paid", paidDate: daysAgo(18), payMethod: "check", cardRate: 0 },
    { num: "INV-2026-002", orderIdx: 1, custIdx: 1, status: "sent", paidDate: null, payMethod: null, cardRate: 0 },
    { num: "INV-2026-003", orderIdx: 2, custIdx: 2, status: "draft", paidDate: null, payMethod: null, cardRate: 0 },
    { num: "INV-2026-004", orderIdx: 5, custIdx: 5, status: "paid", paidDate: daysAgo(8), payMethod: "card", cardRate: 0.03 },
    { num: "INV-2026-005", orderIdx: 4, custIdx: 4, status: "sent", paidDate: null, payMethod: null, cardRate: 0 },
  ];
  const invoiceIds: number[] = [];
  for (const inv of invoiceDefs) {
    const od = orderDefs[inv.orderIdx];
    const subtotal = od.qty * od.ppu;
    const taxRate = 0.06;
    const taxAmount = Math.round(subtotal * taxRate * 100) / 100;
    const cardFeeAmt = Math.round(subtotal * inv.cardRate * 100) / 100;
    const total = Math.round((subtotal + taxAmount + cardFeeAmt) * 100) / 100;
    const issueDate = daysAgo(od.dateAgo - 1);
    const dueDate = daysFromNow(15 - od.dateAgo);
    const r = await execute(
      `INSERT INTO invoices (invoice_number, order_id, customer_id, status, subtotal, tax_rate, tax_amount,
        discount, total, issue_date, due_date, paid_date, payment_method, card_fee_rate, card_fee_amount, notes, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$17)`,
      [
        inv.num, orderIds[inv.orderIdx], customerIds[inv.custIdx], inv.status,
        subtotal, taxRate, taxAmount, 0, total, issueDate, dueDate,
        inv.paidDate, inv.payMethod, inv.cardRate, cardFeeAmt,
        DEMO_TAG, datetimeAgo(od.dateAgo),
      ]
    );
    invoiceIds.push(r.lastInsertId);
  }

  // 10. Invoice line items
  const invoiceLineDescs = [
    { invIdx: 0, desc: "Embroidery — Left Chest Logo × 24 Navy Polo Shirts", qty: 24, price: 12.0 },
    { invIdx: 1, desc: "Embroidery — Center Chest Crest × 18 Royal Blue Jerseys", qty: 18, price: 14.0 },
    { invIdx: 2, desc: "Embroidery — Left Chest Monogram × 6 White Lab Coats", qty: 6, price: 8.0 },
    { invIdx: 3, desc: "Embroidery — Left Chest Hops Emblem × 12 Black Aprons", qty: 12, price: 11.0 },
    { invIdx: 4, desc: "Embroidery — Full Back Skull Logo × 36 Black T-Shirts (RUSH)", qty: 36, price: 10.0 },
  ];
  for (const il of invoiceLineDescs) {
    await execute(
      `INSERT INTO invoice_line_items (invoice_id, description, quantity, unit_price, amount)
       VALUES ($1,$2,$3,$4,$5)`,
      [invoiceIds[il.invIdx], il.desc, il.qty, il.price, il.qty * il.price]
    );
  }

  // 11. Status changes (audit trail)
  const statusTrails: { type: string; id: number; transitions: [string, string, number][] }[] = [
    { type: "order", id: orderIds[0], transitions: [
      ["quote", "approved", 28], ["approved", "in_production", 26], ["in_production", "completed", 22], ["completed", "delivered", 20],
    ]},
    { type: "order", id: orderIds[1], transitions: [
      ["quote", "approved", 8], ["approved", "in_production", 5],
    ]},
    { type: "order", id: orderIds[4], transitions: [
      ["quote", "approved", 6], ["approved", "in_production", 4],
    ]},
    { type: "order", id: orderIds[5], transitions: [
      ["quote", "approved", 18], ["approved", "in_production", 16], ["in_production", "completed", 12],
    ]},
    { type: "invoice", id: invoiceIds[0], transitions: [
      ["draft", "sent", 25], ["sent", "paid", 18],
    ]},
    { type: "invoice", id: invoiceIds[3], transitions: [
      ["draft", "sent", 15], ["sent", "paid", 8],
    ]},
  ];
  for (const trail of statusTrails) {
    for (const [oldS, newS, ago] of trail.transitions) {
      await execute(
        `INSERT INTO status_changes (entity_type, entity_id, old_status, new_status, changed_at) VALUES ($1,$2,$3,$4,$5)`,
        [trail.type, trail.id, oldS, newS, datetimeAgo(ago)]
      );
    }
  }

  // 12. Sew-outs
  await execute(
    `INSERT INTO sew_outs (design_version_id, order_id, thread_profile_id, garment_description, result, notes, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [versionIds[0][1], orderIds[0], profileIds.get(versionIds[0][1])!, "Navy Gildan 8800 Polo, size L", "pass", "Clean registration, good density. Ready for production.", datetimeAgo(27)]
  );
  await execute(
    `INSERT INTO sew_outs (design_version_id, order_id, thread_profile_id, garment_description, result, notes, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [versionIds[6][1], orderIds[5], profileIds.get(versionIds[6][1])!, "Black Chef Designs 1751 Apron", "needs_adjustment", "Thread tension slightly loose on fill area. Tighten bobbin tension and re-run.", datetimeAgo(17)]
  );
}

export async function removeDemoData(): Promise<void> {
  // Find demo customer IDs
  const demoCustomers = await query<{ id: number }>(
    "SELECT id FROM customers WHERE notes LIKE $1",
    [`%${DEMO_TAG}%`]
  );
  if (demoCustomers.length === 0) {
    throw new Error("No demo data found to remove.");
  }
  const custIds = demoCustomers.map((c) => c.id);
  const custPh = custIds.map((_, i) => `$${i + 1}`).join(",");

  // Gather all related IDs up front
  const demoOrders = await query<{ id: number }>(
    `SELECT id FROM orders WHERE customer_id IN (${custPh})`, custIds
  );
  const orderIds = demoOrders.map((o) => o.id);

  const demoDesigns = await query<{ id: number }>(
    `SELECT id FROM designs WHERE customer_id IN (${custPh})`, custIds
  );
  const designIds = demoDesigns.map((d) => d.id);

  let versionIds: number[] = [];
  let profileIds: number[] = [];

  if (designIds.length > 0) {
    const dPh = designIds.map((_, i) => `$${i + 1}`).join(",");
    const demoVersions = await query<{ id: number }>(
      `SELECT id FROM design_versions WHERE design_id IN (${dPh})`, designIds
    );
    versionIds = demoVersions.map((v) => v.id);

    if (versionIds.length > 0) {
      const vPh = versionIds.map((_, i) => `$${i + 1}`).join(",");
      const demoProfiles = await query<{ id: number }>(
        `SELECT id FROM thread_profiles WHERE design_version_id IN (${vPh})`, versionIds
      );
      profileIds = demoProfiles.map((p) => p.id);
    }
  }

  let invoiceIds: number[] = [];
  if (orderIds.length > 0) {
    const oPh = orderIds.map((_, i) => `$${i + 1}`).join(",");
    const demoInvoices = await query<{ id: number }>(
      `SELECT id FROM invoices WHERE order_id IN (${oPh})`, orderIds
    );
    invoiceIds = demoInvoices.map((inv) => inv.id);
  }

  // Delete in FK-safe order: leaf tables first, then parent tables

  // Invoice line items
  if (invoiceIds.length > 0) {
    const iPh = invoiceIds.map((_, i) => `$${i + 1}`).join(",");
    await execute(`DELETE FROM invoice_line_items WHERE invoice_id IN (${iPh})`, invoiceIds);
  }

  // Status changes (all entity types)
  for (const iid of invoiceIds) {
    await execute("DELETE FROM status_changes WHERE entity_type = 'invoice' AND entity_id = $1", [iid]);
  }
  for (const oid of orderIds) {
    await execute("DELETE FROM status_changes WHERE entity_type = 'order' AND entity_id = $1", [oid]);
  }
  for (const did of designIds) {
    await execute("DELETE FROM status_changes WHERE entity_type = 'design' AND entity_id = $1", [did]);
  }

  // Invoices (references orders)
  if (invoiceIds.length > 0) {
    const iPh = invoiceIds.map((_, i) => `$${i + 1}`).join(",");
    await execute(`DELETE FROM invoices WHERE id IN (${iPh})`, invoiceIds);
  }

  // Order line items (references orders, designs, design_versions, thread_profiles)
  if (orderIds.length > 0) {
    const oPh = orderIds.map((_, i) => `$${i + 1}`).join(",");
    await execute(`DELETE FROM order_line_items WHERE order_id IN (${oPh})`, orderIds);
  }

  // Sew-outs (references design_versions, orders, thread_profiles)
  if (versionIds.length > 0) {
    const vPh = versionIds.map((_, i) => `$${i + 1}`).join(",");
    await execute(`DELETE FROM sew_outs WHERE design_version_id IN (${vPh})`, versionIds);
  }

  // Thread colors (references thread_profiles)
  if (profileIds.length > 0) {
    const pPh = profileIds.map((_, i) => `$${i + 1}`).join(",");
    await execute(`DELETE FROM thread_colors WHERE thread_profile_id IN (${pPh})`, profileIds);
    await execute(`DELETE FROM thread_profiles WHERE id IN (${pPh})`, profileIds);
  }

  // Design approvals (references design_versions)
  if (versionIds.length > 0) {
    const vPh = versionIds.map((_, i) => `$${i + 1}`).join(",");
    await execute(`DELETE FROM design_approvals WHERE design_version_id IN (${vPh})`, versionIds);
    await execute(`DELETE FROM design_versions WHERE id IN (${vPh})`, versionIds);
  }

  // Designs (references customers)
  if (designIds.length > 0) {
    const dPh = designIds.map((_, i) => `$${i + 1}`).join(",");
    await execute(`DELETE FROM designs WHERE id IN (${dPh})`, designIds);
  }

  // Orders (references customers)
  if (orderIds.length > 0) {
    const oPh = orderIds.map((_, i) => `$${i + 1}`).join(",");
    await execute(`DELETE FROM orders WHERE id IN (${oPh})`, orderIds);
  }

  // Customers
  await execute(`DELETE FROM customers WHERE id IN (${custPh})`, custIds);

  // Standalone demo data (no FK dependencies on above)
  await execute("DELETE FROM thread_spools WHERE notes LIKE $1", [`%${DEMO_TAG}%`]);
  await execute("DELETE FROM pricing_templates WHERE notes LIKE $1", [`%${DEMO_TAG}%`]);
}
