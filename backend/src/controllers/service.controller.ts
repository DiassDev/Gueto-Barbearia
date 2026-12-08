import type { Request, Response } from "express";
import type { ServiceRepository } from "../repositories/service.repository.ts";

export function createServiceController(serviceRepository: ServiceRepository) {
  return {
    async list(_req: Request, res: Response): Promise<void> {
      const services = await serviceRepository.findAllActive();
      res.status(200).json({ services });
    },
  };
}
