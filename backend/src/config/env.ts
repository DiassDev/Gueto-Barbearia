import "dotenv/config";

export interface EnvConfig {
  port: number;
  dbPath: string;
  corsOrigin: string;
}

const rawPort = process.env.PORT?.trim() || "3333";
const parsedPort = Number(rawPort);

if (!Number.isInteger(parsedPort) || parsedPort <= 0 || parsedPort > 65535) {
  throw new Error(`Invalid PORT environment variable: "${rawPort}"`);
}

export const env: EnvConfig = {
  port: parsedPort,
  dbPath: process.env.DB_PATH?.trim() || "./data/gueto.db",
  corsOrigin: process.env.CORS_ORIGIN?.trim() || "http://localhost:5173",
};
