import "dotenv/config";
import "reflect-metadata";
import { DataSource } from "typeorm";
import { RaindropBookmark } from "./entity/RaindropBookmark";
import { RaindropCollection } from "./entity/RaindropCollection";
import { RaindropTag } from "./entity/RaindropTag";
import { CreateRaindropTables1765843200000 } from "./migration/1765843200000-CreateRaindropTables";
import { RaindropError } from "./service/raindrop/raindropErrors";

const REQUIRED_ENV = [
  "RAINDROP_DB_HOST",
  "RAINDROP_DB_PORT",
  "RAINDROP_DB_USERNAME",
  "RAINDROP_DB_PASSWORD",
  "RAINDROP_DB_DATABASE",
];

export const RaindropDataSource = new DataSource({
  type: "postgres",
  host: process.env.RAINDROP_DB_HOST,
  port: Number(process.env.RAINDROP_DB_PORT),
  username: process.env.RAINDROP_DB_USERNAME,
  password: process.env.RAINDROP_DB_PASSWORD,
  database: process.env.RAINDROP_DB_DATABASE,
  synchronize: false,
  logging: false,
  // The extension needs administrator rights: see sql/raindrop/create-database.sql.
  installExtensions: false,
  parseInt8: true,
  connectTimeoutMS: 5000,
  entities: [RaindropCollection, RaindropTag, RaindropBookmark],
  migrations: [CreateRaindropTables1765843200000],
});

let connecting: Promise<DataSource> | undefined;

// Connects on first use, so a missing or unreachable database only affects /api/raindrop.
export const getRaindropDataSource = async (): Promise<DataSource> => {
  const missing = REQUIRED_ENV.filter((name) => !process.env[name]);
  if (missing.length > 0) {
    throw new RaindropError(
      503,
      `Raindrop database is not configured: missing ${missing.join(", ")}`
    );
  }
  connecting ??= RaindropDataSource.initialize();
  try {
    return await connecting;
  } catch (error) {
    connecting = undefined;
    console.error("Raindrop database connection failed", error);
    throw new RaindropError(503, "Raindrop database is unavailable");
  }
};
