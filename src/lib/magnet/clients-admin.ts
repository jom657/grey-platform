import { magnetQuery, magnetExecute } from "./db";
import {
  EDITABLE_COLUMNS,
  isEditableColumn,
  type MagnetClientPatch,
  type MagnetClientCreate,
} from "./clients-admin-schema";

export type MagnetClientRow = {
  id: number;
  client_name: string | null;
  business_name: string | null;
  services: string | null;
  client_drive: string | null;
  client_sheet: string | null;
  website: string | null;
  ga_id: string | null;
  swydo_dasboard_link: string | null;
  geogrids: string | null;
  ghl_location_id: string | null;
  fb_account_id: string | null;
  google_ads_id: string | null;
  lsa_customer_id: string | null;
  geogrid_links: string | null;
  review_link: string | null;
  client_status: boolean | null;
  advice_local_link: string | null;
};

const SELECT_COLUMNS = ["id", ...EDITABLE_COLUMNS].join(", ");

export async function listAllClients(): Promise<MagnetClientRow[]> {
  return magnetQuery<MagnetClientRow>(
    `SELECT ${SELECT_COLUMNS} FROM clients ORDER BY LOWER(COALESCE(business_name, client_name, '')) ASC`
  );
}

export async function getMagnetClient(
  id: number
): Promise<MagnetClientRow | null> {
  const rows = await magnetQuery<MagnetClientRow>(
    `SELECT ${SELECT_COLUMNS} FROM clients WHERE id = $1 LIMIT 1`,
    [id]
  );
  return rows[0] ?? null;
}

export async function updateMagnetClient(
  id: number,
  patch: MagnetClientPatch
): Promise<MagnetClientRow> {
  const entries = Object.entries(patch).filter(
    ([k, v]) => isEditableColumn(k) && v !== undefined
  );
  if (entries.length === 0) {
    const existing = await getMagnetClient(id);
    if (!existing) throw new Error(`Client ${id} not found`);
    return existing;
  }
  const setClauses = entries.map(([k], i) => `${k} = $${i + 1}`).join(", ");
  const values: unknown[] = entries.map(([, v]) => v);
  values.push(id);
  const result = await magnetExecute<MagnetClientRow>(
    `UPDATE clients SET ${setClauses} WHERE id = $${values.length} RETURNING ${SELECT_COLUMNS}`,
    values
  );
  const row = result.rows[0];
  if (!row) throw new Error(`Client ${id} not found`);
  return row;
}

/**
 * Which Google login the GBP loader reads this client's locations with: null =
 * ours, else the MagnetOS agency id (its token_info_gmb_<id>.json). Kept out of
 * EDITABLE_COLUMNS on purpose: those are selected on every read, and this column
 * only exists once `ALTER TABLE clients ADD COLUMN gbp_login text` has run.
 */
export async function setMagnetGbpLogin(id: number, login: string | null): Promise<void> {
  await magnetExecute(`UPDATE clients SET gbp_login = $1 WHERE id = $2`, [login, id]);
}

export async function deleteMagnetClient(id: number): Promise<void> {
  const result = await magnetExecute(
    `DELETE FROM clients WHERE id = $1`,
    [id]
  );
  if (result.rowCount === 0) throw new Error(`Client ${id} not found`);
}

export async function createMagnetClient(
  input: MagnetClientCreate
): Promise<MagnetClientRow> {
  const entries = Object.entries(input).filter(
    ([k, v]) => isEditableColumn(k) && v !== undefined
  );
  if (entries.length === 0) {
    throw new Error("At least business_name is required");
  }
  const cols = entries.map(([k]) => k).join(", ");
  const placeholders = entries.map((_, i) => `$${i + 1}`).join(", ");
  const values: unknown[] = entries.map(([, v]) => v);
  const result = await magnetExecute<MagnetClientRow>(
    `INSERT INTO clients (${cols}) VALUES (${placeholders}) RETURNING ${SELECT_COLUMNS}`,
    values
  );
  const row = result.rows[0];
  if (!row) throw new Error("Insert returned no row");
  return row;
}
