import type { Request, Response } from "express";

export type DatabaseHealthCheck = () => boolean | Promise<boolean>;

export function createHealthController(checkDatabase: DatabaseHealthCheck) {
  return {
    async check(_req: Request, res: Response): Promise<void> {
      const timestamp = new Date().toISOString();
      const isConnected = await checkDatabase();

      if (!isConnected) {
        res.status(503).json({
          status: "error",
          database: "disconnected",
          timestamp,
        });
        return;
      }

      res.status(200).json({
        status: "ok",
        database: "connected",
        timestamp,
      });
    },
  };
}
