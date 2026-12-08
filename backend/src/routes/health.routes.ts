import { Router } from "express";
import {
  createHealthController,
  type DatabaseHealthCheck,
} from "../controllers/health.controller.ts";

export function createHealthRouter(checkDatabase: DatabaseHealthCheck): Router {
  const router = Router();
  const controller = createHealthController(checkDatabase);

  router.get("/health", controller.check);

  return router;
}
