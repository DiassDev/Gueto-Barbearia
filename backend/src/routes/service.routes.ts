import { Router } from "express";
import { createServiceController } from "../controllers/service.controller.ts";
import type { ServiceRepository } from "../repositories/service.repository.ts";

export function createServiceRouter(serviceRepository: ServiceRepository): Router {
  const router = Router();
  const controller = createServiceController(serviceRepository);

  router.get("/services", controller.list);

  return router;
}
