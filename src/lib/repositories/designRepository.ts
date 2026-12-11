import { query, execute } from "../database";
import { syncProof } from "../portalSync";

// ── Types ───────────────────────────────────────────────────────────────────

export interface DesignListItem {
  id: number;
  name: string;
  customer_name: string | null;
  customer_id: number | null;
  placement: string | null;
  status: string;
  stitch_count: number | null;
  version_count: number;
  file_count: number;
}

export interface Design {
  id: number;
  name: string;
  customer_id: number | null;
  description: string | null;
  placement: string | null;
  width_inches: number | null;
  height_inches: number | null;
  stitch_count: number | null;
  status: string;
  notes: string | null;
  decoration_type: string;
  applique_type: string | null;
  applique_material: string | null;
  applique_colors: string | null;
  created_at: string;
  updated_at: string;
}

export interface DesignWithCustomer extends Design {
  customer_name: string | null;
  customer_email: string | null;
}

export interface DesignVersion {
  id: number;
  design_id: number;
  version_number: number;
  label: string | null;
  is_production_ready: number;
  change_notes: string | null;
  created_at: string;
}

export interface DesignFile {
  id: number;
  design_version_id: number;
  file_name: string;
  file_path: string;
  file_format: string;
  file_hash: string | null;
  variant_label: string | null;
  notes: string | null;
  is_active: number;
}

export interface ThreadProfile {
  id: number;
  design_version_id: number;
  name: string;
  variant_label: string | null;
}

export interface ThreadColor {
  id: number;
  thread_profile_id: number;
  needle_position: number;
  color_name: string;
  color_code: string | null;
  thread_brand: string | null;
  hex_color: string | null;
  notes: string | null;
  pantone_code: string | null;
}

export interface DesignApproval {
  id: number;
  design_version_id: number;
  customer_id: number;
  status: string;
  sent_date: string | null;
  response_date: string | null;
  customer_feedback: string | null;
  proof_file_path: string | null;
  created_at: string;
  version_number?: number;
}

export interface SewOut {
  id: number;
  design_version_id: number;
  order_id: number | null;
  thread_profile_id: number | null;
  design_file_id: number | null;
  garment_description: string | null;
  result: string;
  notes: string | null;
  photo_path: string | null;
  created_at: string;
  version_number?: number;
}

export interface DesignOption {
  id: number;
  name: string;
  customer_name: string | null;
}

export interface VersionOption {
  id: number;
  design_id: number;
  version_number: number;
  label: string | null;
}

export interface FileOption {
  id: number;
  design_version_id: number;
  file_name: string;
  variant_label: string | null;
}

export interface ProfileOption {
  id: number;
  design_version_id: number;
  name: string;
}

// ── Design Data (for create/update) ─────────────────────────────────────────

export interface DesignData {
  name: string;
  customer_id: number | null;
  description: string | null;
  placement: string | null;
  width_inches: number | null;
  height_inches: number | null;
  stitch_count: number | null;
  status: string;
  notes: string | null;
  decoration_type: string;
  applique_type: string | null;
  applique_material: string | null;
  applique_colors: string | null;
  created_by?: number | null;
}

// ── Design CRUD ─────────────────────────────────────────────────────────────

export async function getAll(): Promise<DesignListItem[]> {
  return await query<DesignListItem>(
    `SELECT d.*, c.name as customer_name,
      (SELECT COUNT(*) FROM design_versions WHERE design_id = d.id) as version_count,
      (SELECT COUNT(*) FROM design_files df JOIN design_versions dv ON dv.id = df.design_version_id WHERE dv.design_id = d.id AND df.is_active = 1) as file_count
    FROM designs d
    LEFT JOIN customers c ON c.id = d.customer_id
    WHERE d.deleted_at IS NULL
    ORDER BY d.updated_at DESC`
  );
}

export async function getById(id: number): Promise<Design | undefined> {
  const rows = await query<Design>(
    `SELECT * FROM designs WHERE id = $1`,
    [id]
  );
  return rows[0] ?? undefined;
}

export async function getWithCustomer(id: number): Promise<DesignWithCustomer | undefined> {
  const rows = await query<DesignWithCustomer>(
    `SELECT d.*, c.name as customer_name, c.email as customer_email
    FROM designs d
    LEFT JOIN customers c ON c.id = d.customer_id
    WHERE d.id = $1`,
    [id]
  );
  return rows[0] ?? undefined;
}

export async function getByCustomerId(customerId: number): Promise<Design[]> {
  return await query<Design>(
    `SELECT * FROM designs WHERE deleted_at IS NULL AND customer_id = $1 ORDER BY updated_at DESC`,
    [customerId]
  );
}

export async function getOptions(): Promise<DesignOption[]> {
  return await query<DesignOption>(
    `SELECT d.id, d.name, c.name as customer_name
    FROM designs d
    LEFT JOIN customers c ON c.id = d.customer_id
    WHERE d.deleted_at IS NULL
    ORDER BY d.name`
  );
}

export async function count(): Promise<number> {
  const rows = await query<{ count: number }>(
    `SELECT COUNT(*) as count FROM designs WHERE deleted_at IS NULL`
  );
  return rows[0]?.count ?? 0;
}

export async function create(data: DesignData): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO designs (name, customer_id, description, placement, width_inches, height_inches, stitch_count, status, notes, decoration_type, applique_type, applique_material, applique_colors, created_by)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
    [
      data.name, data.customer_id, data.description, data.placement,
      data.width_inches, data.height_inches, data.stitch_count, data.status,
      data.notes, data.decoration_type, data.applique_type,
      data.applique_material, data.applique_colors, data.created_by ?? null,
    ]
  );
  return { lastInsertId: result.lastInsertId };
}

export async function update(id: number, data: DesignData): Promise<void> {
  await execute(
    `UPDATE designs SET name=$1, customer_id=$2, description=$3, placement=$4, width_inches=$5, height_inches=$6, stitch_count=$7, status=$8, notes=$9, decoration_type=$10, applique_type=$11, applique_material=$12, applique_colors=$13, updated_at=datetime('now') WHERE id=$14`,
    [
      data.name, data.customer_id, data.description, data.placement,
      data.width_inches, data.height_inches, data.stitch_count, data.status,
      data.notes, data.decoration_type, data.applique_type,
      data.applique_material, data.applique_colors, id,
    ]
  );
}

export async function updateStatus(id: number, status: string): Promise<void> {
  await execute(
    `UPDATE designs SET status=$1, updated_at=datetime('now') WHERE id=$2`,
    [status, id]
  );
}

export async function patchMetadata(
  id: number,
  data: Record<string, unknown>
): Promise<void> {
  const allowed = ["stitch_count", "width_inches", "height_inches"];
  const fields: string[] = [];
  const params: unknown[] = [];
  let idx = 1;
  for (const key of allowed) {
    if (data[key] !== undefined) {
      fields.push(`${key}=$${idx++}`);
      params.push(data[key]);
    }
  }
  if (fields.length === 0) return;
  fields.push("updated_at=datetime('now')");
  params.push(id);
  await execute(`UPDATE designs SET ${fields.join(", ")} WHERE id=$${idx}`, params);
}

export async function remove(id: number): Promise<void> {
  await execute("UPDATE designs SET deleted_at = datetime('now') WHERE id = $1", [id]);
}

export async function restore(id: number): Promise<void> {
  await execute("UPDATE designs SET deleted_at = NULL WHERE id = $1", [id]);
}

export async function permanentlyDelete(id: number): Promise<void> {
  // Cascade delete all related records
  const versions = await query<{ id: number }>(
    `SELECT id FROM design_versions WHERE design_id = $1`,
    [id]
  );
  for (const v of versions) {
    await execute(`DELETE FROM thread_colors WHERE thread_profile_id IN (SELECT id FROM thread_profiles WHERE design_version_id = $1)`, [v.id]);
    await execute(`DELETE FROM thread_profiles WHERE design_version_id = $1`, [v.id]);
    await execute(`DELETE FROM design_files WHERE design_version_id = $1`, [v.id]);
    await execute(`DELETE FROM design_approvals WHERE design_version_id = $1`, [v.id]);
    await execute(`DELETE FROM sew_outs WHERE design_version_id = $1`, [v.id]);
  }
  await execute(`DELETE FROM design_versions WHERE design_id = $1`, [id]);
  await execute(`DELETE FROM designs WHERE id = $1`, [id]);
}

// ── Versions ────────────────────────────────────────────────────────────────

export async function getVersions(designId: number): Promise<DesignVersion[]> {
  return await query<DesignVersion>(
    `SELECT * FROM design_versions WHERE design_id = $1 ORDER BY version_number ASC`,
    [designId]
  );
}

export async function createVersion(
  designId: number,
  versionNumber: number,
  label: string | null
): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO design_versions (design_id, version_number, label) VALUES ($1, $2, $3)`,
    [designId, versionNumber, label]
  );
  return { lastInsertId: result.lastInsertId };
}

export async function updateVersion(
  id: number,
  data: { label?: string | null; is_production_ready?: number; change_notes?: string | null }
): Promise<void> {
  const fields: string[] = [];
  const params: unknown[] = [];
  let idx = 1;

  if (data.label !== undefined) {
    fields.push(`label=$${idx++}`);
    params.push(data.label);
  }
  if (data.is_production_ready !== undefined) {
    fields.push(`is_production_ready=$${idx++}`);
    params.push(data.is_production_ready);
  }
  if (data.change_notes !== undefined) {
    fields.push(`change_notes=$${idx++}`);
    params.push(data.change_notes);
  }

  if (fields.length === 0) return;

  params.push(id);
  await execute(
    `UPDATE design_versions SET ${fields.join(", ")} WHERE id=$${idx}`,
    params
  );
}

export async function deleteVersion(id: number): Promise<void> {
  await execute(`DELETE FROM design_versions WHERE id = $1`, [id]);
}

export async function clearProductionReady(designId: number): Promise<void> {
  await execute(`UPDATE design_versions SET is_production_ready = 0 WHERE design_id = $1`, [designId]);
}

export async function setVersionProductionReady(versionId: number): Promise<void> {
  await execute(`UPDATE design_versions SET is_production_ready = 1 WHERE id = $1`, [versionId]);
}

// ── Files ───────────────────────────────────────────────────────────────────

export async function getFiles(designVersionId: number): Promise<DesignFile[]> {
  return await query<DesignFile>(
    `SELECT * FROM design_files WHERE design_version_id = $1 ORDER BY file_name ASC`,
    [designVersionId]
  );
}

export async function createFile(data: {
  design_version_id: number;
  file_name: string;
  file_path: string;
  file_format: string;
  file_hash?: string | null;
  variant_label?: string | null;
  notes?: string | null;
}): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO design_files (design_version_id, file_name, file_path, file_format, file_hash, variant_label, notes)
    VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      data.design_version_id, data.file_name, data.file_path, data.file_format,
      data.file_hash ?? null, data.variant_label ?? null, data.notes ?? null,
    ]
  );
  return { lastInsertId: result.lastInsertId };
}

export async function deleteFile(id: number): Promise<void> {
  await execute(`DELETE FROM design_files WHERE id = $1`, [id]);
}

export async function deactivateFile(id: number): Promise<void> {
  await execute(`UPDATE design_files SET is_active = 0 WHERE id = $1`, [id]);
}

// ── Thread Profiles & Colors ────────────────────────────────────────────────

export async function getProfiles(designVersionId: number): Promise<ThreadProfile[]> {
  return await query<ThreadProfile>(
    `SELECT * FROM thread_profiles WHERE design_version_id = $1 ORDER BY name ASC`,
    [designVersionId]
  );
}

export async function getColors(profileId: number): Promise<ThreadColor[]> {
  return await query<ThreadColor>(
    `SELECT * FROM thread_colors WHERE thread_profile_id = $1 ORDER BY needle_position ASC`,
    [profileId]
  );
}

export async function createProfile(data: {
  design_version_id: number;
  name: string;
  variant_label?: string | null;
}): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO thread_profiles (design_version_id, name, variant_label) VALUES ($1, $2, $3)`,
    [data.design_version_id, data.name, data.variant_label ?? null]
  );
  return { lastInsertId: result.lastInsertId };
}

export async function deleteProfile(id: number): Promise<void> {
  await execute(`DELETE FROM thread_profiles WHERE id = $1`, [id]);
}

export async function createColor(data: {
  thread_profile_id: number;
  needle_position: number;
  color_name: string;
  color_code?: string | null;
  thread_brand?: string | null;
  hex_color?: string | null;
  notes?: string | null;
  pantone_code?: string | null;
}): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO thread_colors (thread_profile_id, needle_position, color_name, color_code, thread_brand, hex_color, notes, pantone_code)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      data.thread_profile_id, data.needle_position, data.color_name,
      data.color_code ?? null, data.thread_brand ?? null, data.hex_color ?? null,
      data.notes ?? null, data.pantone_code ?? null,
    ]
  );
  return { lastInsertId: result.lastInsertId };
}

export async function updateColor(
  id: number,
  data: {
    needle_position?: number;
    color_name?: string;
    color_code?: string | null;
    thread_brand?: string | null;
    hex_color?: string | null;
    notes?: string | null;
    pantone_code?: string | null;
  }
): Promise<void> {
  const fields: string[] = [];
  const params: unknown[] = [];
  let idx = 1;

  if (data.needle_position !== undefined) {
    fields.push(`needle_position=$${idx++}`);
    params.push(data.needle_position);
  }
  if (data.color_name !== undefined) {
    fields.push(`color_name=$${idx++}`);
    params.push(data.color_name);
  }
  if (data.color_code !== undefined) {
    fields.push(`color_code=$${idx++}`);
    params.push(data.color_code);
  }
  if (data.thread_brand !== undefined) {
    fields.push(`thread_brand=$${idx++}`);
    params.push(data.thread_brand);
  }
  if (data.hex_color !== undefined) {
    fields.push(`hex_color=$${idx++}`);
    params.push(data.hex_color);
  }
  if (data.notes !== undefined) {
    fields.push(`notes=$${idx++}`);
    params.push(data.notes);
  }
  if (data.pantone_code !== undefined) {
    fields.push(`pantone_code=$${idx++}`);
    params.push(data.pantone_code);
  }

  if (fields.length === 0) return;

  params.push(id);
  await execute(
    `UPDATE thread_colors SET ${fields.join(", ")} WHERE id=$${idx}`,
    params
  );
}

export async function deleteColor(id: number): Promise<void> {
  await execute(`DELETE FROM thread_colors WHERE id = $1`, [id]);
}

export async function deleteColorsByProfileId(profileId: number): Promise<void> {
  await execute(`DELETE FROM thread_colors WHERE thread_profile_id = $1`, [profileId]);
}

// ── Approvals ───────────────────────────────────────────────────────────────

export async function getApprovals(designId: number): Promise<(DesignApproval & { version_number: number })[]> {
  return await query<DesignApproval & { version_number: number }>(
    `SELECT da.*, dv.version_number
    FROM design_approvals da
    JOIN design_versions dv ON dv.id = da.design_version_id
    WHERE dv.design_id = $1
    ORDER BY da.created_at DESC`,
    [designId]
  );
}

export async function createApproval(data: {
  design_version_id: number;
  customer_id: number;
  status?: string;
  sent_date?: string | null;
  customer_feedback?: string | null;
  proof_file_path?: string | null;
}): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO design_approvals (design_version_id, customer_id, status, sent_date, customer_feedback, proof_file_path)
    VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      data.design_version_id, data.customer_id,
      data.status ?? "pending_review", data.sent_date ?? null,
      data.customer_feedback ?? null, data.proof_file_path ?? null,
    ]
  );
  syncProof(result.lastInsertId).catch(() => {});
  return { lastInsertId: result.lastInsertId };
}

export async function updateApprovalStatus(
  id: number,
  status: string,
  feedback?: string | null
): Promise<void> {
  await execute(
    `UPDATE design_approvals SET status=$1, customer_feedback=$2, response_date=datetime('now') WHERE id=$3`,
    [status, feedback ?? null, id]
  );
  syncProof(id).catch(() => {});
}

export async function updateApprovalWithResponseDate(
  id: number,
  status: string,
  responseDate: string
): Promise<void> {
  await execute(
    `UPDATE design_approvals SET status=$1, response_date=$2 WHERE id=$3`,
    [status, responseDate, id]
  );
  syncProof(id).catch(() => {});
}

export async function deleteDesignCascade(designId: number, versionIds: number[]): Promise<void> {
  for (const vId of versionIds) {
    await execute("DELETE FROM thread_colors WHERE thread_profile_id IN (SELECT id FROM thread_profiles WHERE design_version_id = $1)", [vId]);
    await execute("DELETE FROM thread_profiles WHERE design_version_id = $1", [vId]);
    await execute("DELETE FROM design_files WHERE design_version_id = $1", [vId]);
    await execute("DELETE FROM design_approvals WHERE design_version_id = $1", [vId]);
    await execute("DELETE FROM sew_outs WHERE design_version_id = $1", [vId]);
  }
  await execute("DELETE FROM design_versions WHERE design_id = $1", [designId]);
  await execute("DELETE FROM designs WHERE id = $1", [designId]);
}

// ── Sew-Outs ────────────────────────────────────────────────────────────────

export async function getSewOuts(designId: number): Promise<(SewOut & { version_number: number; profile_name: string | null; file_name: string | null })[]> {
  return await query<SewOut & { version_number: number; profile_name: string | null; file_name: string | null }>(
    `SELECT so.*, dv.version_number,
      tp.name as profile_name, df.file_name
    FROM sew_outs so
    JOIN design_versions dv ON dv.id = so.design_version_id
    LEFT JOIN thread_profiles tp ON tp.id = so.thread_profile_id
    LEFT JOIN design_files df ON df.id = so.design_file_id
    WHERE dv.design_id = $1
    ORDER BY so.created_at DESC`,
    [designId]
  );
}

export async function createSewOut(data: {
  design_version_id: number;
  order_id?: number | null;
  thread_profile_id?: number | null;
  design_file_id?: number | null;
  garment_description?: string | null;
  result?: string;
  notes?: string | null;
  photo_path?: string | null;
}): Promise<{ lastInsertId: number }> {
  const result = await execute(
    `INSERT INTO sew_outs (design_version_id, order_id, thread_profile_id, design_file_id, garment_description, result, notes, photo_path)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      data.design_version_id, data.order_id ?? null,
      data.thread_profile_id ?? null, data.design_file_id ?? null,
      data.garment_description ?? null, data.result ?? "pass",
      data.notes ?? null, data.photo_path ?? null,
    ]
  );
  return { lastInsertId: result.lastInsertId };
}

export async function deleteSewOut(id: number): Promise<void> {
  await execute(`DELETE FROM sew_outs WHERE id = $1`, [id]);
}

// ── Dropdown Options ────────────────────────────────────────────────────────

export async function getVersionOptions(designId: number): Promise<VersionOption[]> {
  return await query<VersionOption>(
    `SELECT id, design_id, version_number, label FROM design_versions WHERE design_id = $1 ORDER BY version_number ASC`,
    [designId]
  );
}

export async function getFileOptions(designVersionId: number): Promise<FileOption[]> {
  return await query<FileOption>(
    `SELECT id, design_version_id, file_name, variant_label FROM design_files WHERE design_version_id = $1 AND is_active = 1 ORDER BY file_name ASC`,
    [designVersionId]
  );
}

export async function getProfileOptions(designVersionId: number): Promise<ProfileOption[]> {
  return await query<ProfileOption>(
    `SELECT id, design_version_id, name FROM thread_profiles WHERE design_version_id = $1 ORDER BY name ASC`,
    [designVersionId]
  );
}

export async function getAllForExport(): Promise<Record<string, unknown>[]> {
  return await query<Record<string, unknown>>(
    `SELECT d.name, c.name as customer_name, d.stitch_count, d.width_inches, d.height_inches,
            d.placement, d.status, d.notes, d.created_at
     FROM designs d LEFT JOIN customers c ON d.customer_id = c.id WHERE d.deleted_at IS NULL ORDER BY d.name`
  );
}

export interface ThreadColorWithInventory {
  needle_position: number;
  color_name: string;
  color_code: string | null;
  thread_brand: string | null;
  hex_color: string | null;
  spool_id: number | null;
  quantity_on_hand: number | null;
  minimum_stock: number | null;
}

export async function getColorsWithInventory(profileId: number): Promise<ThreadColorWithInventory[]> {
  return await query<ThreadColorWithInventory>(
    `SELECT tc.needle_position, tc.color_name, tc.color_code, tc.thread_brand, tc.hex_color,
            ts.id as spool_id, ts.quantity_on_hand, ts.minimum_stock
     FROM thread_colors tc
     LEFT JOIN thread_spools ts ON ts.color_code = tc.color_code AND ts.thread_brand = tc.thread_brand
     WHERE tc.thread_profile_id = $1
     ORDER BY tc.needle_position`,
    [profileId]
  );
}

export async function search(term: string): Promise<{ id: number; name: string; description: string; placement: string }[]> {
  return await query<{ id: number; name: string; description: string; placement: string }>(
    `SELECT id, name, description, placement FROM designs
     WHERE deleted_at IS NULL AND (name LIKE $1 OR description LIKE $1 OR notes LIKE $1)
     LIMIT 5`,
    [`%${term}%`]
  );
}