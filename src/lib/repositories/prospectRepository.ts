import { query, execute } from "../database";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ProspectType =
  | "school"
  | "sports_team"
  | "sports_league"
  | "business"
  | "church"
  | "nonprofit"
  | "event"
  | "government"
  | "other";

export type ProspectStatus =
  | "new"
  | "researching"
  | "contacted"
  | "qualified"
  | "converted"
  | "lost";

export interface Prospect {
  id: number;
  name: string;
  type: ProspectType;
  location: string | null;
  description: string | null;
  event_name: string | null;
  event_date: string | null;
  website: string | null;
  calendar_feed_url: string | null;
  source: string | null;
  search_query: string | null;
  search_id: number | null;
  status: ProspectStatus;
  notes: string | null;
  customer_id: number | null;
  created_by: number | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProspectWithCounts extends Prospect {
  contact_count: number;
  outreach_count: number;
}

export interface ProspectData {
  name: string;
  type: ProspectType;
  location?: string | null;
  description?: string | null;
  event_name?: string | null;
  event_date?: string | null;
  website?: string | null;
  calendar_feed_url?: string | null;
  source?: string | null;
  search_query?: string | null;
  search_id?: number | null;
  notes?: string | null;
  created_by?: number | null;
}

export interface ProspectContact {
  id: number;
  prospect_id: number;
  name: string;
  title: string | null;
  email: string | null;
  phone: string | null;
  source: string | null;
  is_primary: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProspectContactData {
  prospect_id: number;
  name: string;
  title?: string | null;
  email?: string | null;
  phone?: string | null;
  source?: string | null;
  is_primary?: number;
  notes?: string | null;
}

export interface ProspectOutreach {
  id: number;
  prospect_id: number;
  contact_id: number | null;
  outreach_type: string;
  subject: string | null;
  body: string | null;
  status: string;
  email_log_id: number | null;
  sent_at: string | null;
  notes: string | null;
  created_by: number | null;
  created_at: string;
}

export interface ProspectOutreachData {
  prospect_id: number;
  contact_id?: number | null;
  outreach_type?: string;
  subject?: string | null;
  body?: string | null;
  status?: string;
  email_log_id?: number | null;
  sent_at?: string | null;
  notes?: string | null;
  created_by?: number | null;
}

export interface ProspectSearch {
  id: number;
  search_query: string;
  location: string | null;
  radius_miles: number | null;
  search_provider: string | null;
  result_count: number;
  raw_results: string | null;
  created_by: number | null;
  created_at: string;
}

export interface ProspectSearchData {
  search_query: string;
  location?: string | null;
  radius_miles?: number | null;
  search_provider?: string | null;
  result_count?: number;
  raw_results?: string | null;
  created_by?: number | null;
}

export interface PipelineStats {
  new: number;
  researching: number;
  contacted: number;
  qualified: number;
  converted: number;
  lost: number;
  total: number;
}

// ---------------------------------------------------------------------------
// Prospects CRUD
// ---------------------------------------------------------------------------

export async function getAll(filters?: {
  status?: ProspectStatus;
  type?: ProspectType;
}): Promise<ProspectWithCounts[]> {
  let sql = `
    SELECT p.*,
      (SELECT COUNT(*) FROM prospect_contacts WHERE prospect_id = p.id) as contact_count,
      (SELECT COUNT(*) FROM prospect_outreach WHERE prospect_id = p.id) as outreach_count
    FROM prospects p
    WHERE p.deleted_at IS NULL`;
  const params: unknown[] = [];
  let paramIdx = 1;

  if (filters?.status) {
    sql += ` AND p.status = $${paramIdx++}`;
    params.push(filters.status);
  }
  if (filters?.type) {
    sql += ` AND p.type = $${paramIdx++}`;
    params.push(filters.type);
  }
  sql += " ORDER BY p.created_at DESC";
  return await query<ProspectWithCounts>(sql, params);
}

export async function getById(id: number): Promise<Prospect | undefined> {
  const rows = await query<Prospect>(
    "SELECT * FROM prospects WHERE id = $1",
    [id]
  );
  return rows[0] ?? undefined;
}

export async function create(data: ProspectData): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO prospects (name, type, location, description, event_name, event_date, website, calendar_feed_url, source, search_query, search_id, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      data.name,
      data.type,
      data.location ?? null,
      data.description ?? null,
      data.event_name ?? null,
      data.event_date ?? null,
      data.website ?? null,
      data.calendar_feed_url ?? null,
      data.source ?? null,
      data.search_query ?? null,
      data.search_id ?? null,
      data.notes ?? null,
      data.created_by ?? null,
    ]
  );
  return { lastInsertId: result.lastInsertId };
}

export async function update(
  id: number,
  data: Partial<ProspectData> & { status?: ProspectStatus; customer_id?: number; calendar_feed_url?: string | null }
): Promise<void> {
  const fields: string[] = [];
  const params: unknown[] = [];
  let idx = 1;

  const map: Record<string, unknown> = {
    name: data.name,
    type: data.type,
    location: data.location,
    description: data.description,
    event_name: data.event_name,
    event_date: data.event_date,
    website: data.website,
    calendar_feed_url: data.calendar_feed_url,
    source: data.source,
    search_query: data.search_query,
    notes: data.notes,
    status: data.status,
    customer_id: data.customer_id,
  };

  for (const [key, value] of Object.entries(map)) {
    if (value !== undefined) {
      fields.push(`${key} = $${idx++}`);
      params.push(value);
    }
  }
  if (fields.length === 0) return;

  fields.push(`updated_at = datetime('now')`);
  params.push(id);

  await execute(
    `UPDATE prospects SET ${fields.join(", ")} WHERE id = $${idx}`,
    params
  );
}

export async function remove(id: number): Promise<void> {
  await execute(
    "UPDATE prospects SET deleted_at = datetime('now') WHERE id = $1",
    [id]
  );
}

export async function restore(id: number): Promise<void> {
  await execute("UPDATE prospects SET deleted_at = NULL WHERE id = $1", [id]);
}

export async function permanentlyDelete(id: number): Promise<void> {
  await execute("DELETE FROM prospects WHERE id = $1", [id]);
}

export async function search(
  term: string
): Promise<{ id: number; name: string; type: string; location: string | null; status: string }[]> {
  return await query(
    `SELECT id, name, type, location, status FROM prospects
     WHERE deleted_at IS NULL AND (name LIKE $1 OR location LIKE $1 OR description LIKE $1)
     LIMIT 10`,
    [`%${term}%`]
  );
}

export async function getPipelineStats(): Promise<PipelineStats> {
  const rows = await query<{ status: string; cnt: number }>(
    `SELECT status, COUNT(*) as cnt FROM prospects WHERE deleted_at IS NULL GROUP BY status`
  );
  const stats: PipelineStats = {
    new: 0,
    researching: 0,
    contacted: 0,
    qualified: 0,
    converted: 0,
    lost: 0,
    total: 0,
  };
  for (const row of rows) {
    if (row.status in stats) {
      (stats as any)[row.status] = row.cnt;
    }
    stats.total += row.cnt;
  }
  return stats;
}

export async function convertToCustomer(
  prospectId: number
): Promise<{ customerId: number }> {
  const prospect = await getById(prospectId);
  if (!prospect) throw new Error("Prospect not found");

  // Create a customer record from the prospect
  const primaryContact = (await getContacts(prospectId)).find(
    (c) => c.is_primary
  );

  const custResult = await execute(
    `INSERT INTO customers (name, company, email, phone, notes)
     VALUES ($1,$2,$3,$4,$5)`,
    [
      primaryContact?.name ?? prospect.name,
      prospect.name,
      primaryContact?.email ?? null,
      primaryContact?.phone ?? null,
      `Converted from prospect #${prospect.id}. ${prospect.notes ?? ""}`.trim(),
    ]
  );

  // Link the prospect to the customer
  await update(prospectId, {
    status: "converted",
    customer_id: custResult.lastInsertId,
  });

  return { customerId: custResult.lastInsertId };
}

// ---------------------------------------------------------------------------
// Contacts
// ---------------------------------------------------------------------------

export async function getContacts(prospectId: number): Promise<ProspectContact[]> {
  return await query<ProspectContact>(
    "SELECT * FROM prospect_contacts WHERE prospect_id = $1 ORDER BY is_primary DESC, created_at ASC",
    [prospectId]
  );
}

export async function getContactById(id: number): Promise<ProspectContact | undefined> {
  const rows = await query<ProspectContact>(
    "SELECT * FROM prospect_contacts WHERE id = $1",
    [id]
  );
  return rows[0] ?? undefined;
}

export async function addContact(data: ProspectContactData): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO prospect_contacts (prospect_id, name, title, email, phone, source, is_primary, notes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      data.prospect_id,
      data.name,
      data.title ?? null,
      data.email ?? null,
      data.phone ?? null,
      data.source ?? null,
      data.is_primary ?? 0,
      data.notes ?? null,
    ]
  );
  return { lastInsertId: result.lastInsertId };
}

export async function updateContact(
  id: number,
  data: Partial<ProspectContactData>
): Promise<void> {
  const fields: string[] = [];
  const params: unknown[] = [];
  let idx = 1;

  const map: Record<string, unknown> = {
    name: data.name,
    title: data.title,
    email: data.email,
    phone: data.phone,
    notes: data.notes,
    is_primary: data.is_primary,
  };

  for (const [key, value] of Object.entries(map)) {
    if (value !== undefined) {
      fields.push(`${key} = $${idx++}`);
      params.push(value);
    }
  }
  if (fields.length === 0) return;

  fields.push(`updated_at = datetime('now')`);
  params.push(id);
  await execute(
    `UPDATE prospect_contacts SET ${fields.join(", ")} WHERE id = $${idx}`,
    params
  );
}

export async function removeContact(id: number): Promise<void> {
  await execute("DELETE FROM prospect_contacts WHERE id = $1", [id]);
}

// ---------------------------------------------------------------------------
// Outreach
// ---------------------------------------------------------------------------

export async function getOutreach(prospectId: number): Promise<ProspectOutreach[]> {
  return await query<ProspectOutreach>(
    "SELECT * FROM prospect_outreach WHERE prospect_id = $1 ORDER BY created_at DESC",
    [prospectId]
  );
}

export async function addOutreach(data: ProspectOutreachData): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO prospect_outreach (prospect_id, contact_id, outreach_type, subject, body, status, email_log_id, sent_at, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      data.prospect_id,
      data.contact_id ?? null,
      data.outreach_type ?? "email",
      data.subject ?? null,
      data.body ?? null,
      data.status ?? "drafted",
      data.email_log_id ?? null,
      data.sent_at ?? null,
      data.notes ?? null,
      data.created_by ?? null,
    ]
  );
  return { lastInsertId: result.lastInsertId };
}

export async function updateOutreach(
  id: number,
  data: Partial<ProspectOutreachData>
): Promise<void> {
  const fields: string[] = [];
  const params: unknown[] = [];
  let idx = 1;

  const map: Record<string, unknown> = {
    subject: data.subject,
    body: data.body,
    status: data.status,
    email_log_id: data.email_log_id,
    sent_at: data.sent_at,
    notes: data.notes,
  };

  for (const [key, value] of Object.entries(map)) {
    if (value !== undefined) {
      fields.push(`${key} = $${idx++}`);
      params.push(value);
    }
  }
  if (fields.length === 0) return;

  params.push(id);
  await execute(
    `UPDATE prospect_outreach SET ${fields.join(", ")} WHERE id = $${idx}`,
    params
  );
}

// ---------------------------------------------------------------------------
// Searches
// ---------------------------------------------------------------------------

export async function logSearch(data: ProspectSearchData): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO prospect_searches (search_query, location, radius_miles, search_provider, result_count, raw_results, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [
      data.search_query,
      data.location ?? null,
      data.radius_miles ?? null,
      data.search_provider ?? null,
      data.result_count ?? 0,
      data.raw_results ?? null,
      data.created_by ?? null,
    ]
  );
  return { lastInsertId: result.lastInsertId };
}

export async function getSearchHistory(
  limit = 20
): Promise<ProspectSearch[]> {
  return await query<ProspectSearch>(
    "SELECT * FROM prospect_searches ORDER BY created_at DESC LIMIT $1",
    [limit]
  );
}

export async function getSearchById(id: number): Promise<ProspectSearch | undefined> {
  const rows = await query<ProspectSearch>(
    "SELECT * FROM prospect_searches WHERE id = $1",
    [id]
  );
  return rows[0] ?? undefined;
}