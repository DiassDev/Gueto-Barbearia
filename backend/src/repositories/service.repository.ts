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
  };
}
