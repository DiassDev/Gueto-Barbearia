import type { DatabaseSync } from "node:sqlite";

export interface Service {
  id: string;
  slug: string;
  name: string;
  price_cents: number;
  duration_minutes: number;
  active: boolean;
}

interface ServiceRow {
  id: string;
  slug: string;
  name: string;
  price_cents: number;
  duration_minutes: number;
  active: number;
}

export interface ServiceRepository {
  findAllActive(): Service[] | Promise<Service[]>;
  findById(id: string): Service | null | Promise<Service | null>;
  findActiveByIds(ids: string[]): Service[] | Promise<Service[]>;
}

function mapRowToService(row: ServiceRow): Service {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    price_cents: row.price_cents,
    duration_minutes: row.duration_minutes,
    active: row.active === 1,
  };
}

export function createServiceRepository(db: DatabaseSync): ServiceRepository {
  const findAllActiveStmt = db.prepare(`
    SELECT id, slug, name, price_cents, duration_minutes, active
    FROM services
    WHERE active = 1
    ORDER BY name ASC
  `);

  const findByIdStmt = db.prepare(`
    SELECT id, slug, name, price_cents, duration_minutes, active
    FROM services
    WHERE id = ?
  `);

  return {
    findAllActive(): Service[] {
      const rows = findAllActiveStmt.all() as unknown as ServiceRow[];
      return rows.map(mapRowToService);
    },

    findById(id: string): Service | null {
      const row = findByIdStmt.get(id) as unknown as ServiceRow | undefined;
      return row ? mapRowToService(row) : null;
    },

    findActiveByIds(ids: string[]): Service[] {
      const uniqueIds = [...new Set(ids)];
      if (uniqueIds.length === 0) return [];

      const placeholders = uniqueIds.map(() => "?").join(", ");
      const stmt = db.prepare(`
        SELECT id, slug, name, price_cents, duration_minutes, active
        FROM services
        WHERE active = 1 AND id IN (${placeholders})
      `);
      const rows = stmt.all(...uniqueIds) as unknown as ServiceRow[];
      const byId = new Map(rows.map((row) => [row.id, mapRowToService(row)]));

      const ordered: Service[] = [];
      for (const id of uniqueIds) {
        const service = byId.get(id);
        if (service) ordered.push(service);
      }
      return ordered;
    },
  };
}
