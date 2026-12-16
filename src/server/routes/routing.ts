import { FastifyInstance } from "fastify";

import { jiraRoutes } from "./jiraRoutes";
import { mainRoutes } from "./mainRoutes";
import { userRoutes } from "./userRoutes";
import { mikrusRoutes } from "./mikrusRoutes";
import { raindropRoutes } from "./raindropRoutes";
import { getRaindropDataSource } from "../../raindrop-data-source";
import { RaindropClient } from "../../service/raindrop/raindropClient";
import { RaindropError } from "../../service/raindrop/raindropErrors";
import { RaindropService } from "../../service/raindrop/raindropService";
import { createRaindropStore } from "../../service/raindrop/raindropStore";

export const setRouting = (server: FastifyInstance) => {
  server.register(mainRoutes);
  server.register(jiraRoutes, { prefix: "api/jira" });
  server.register(userRoutes, { prefix: "api/user" });
  server.register(mikrusRoutes, { prefix: "api/mikrus" });
  server.register(raindropRoutes, {
    prefix: "api/raindrop",
    service: new RaindropService(
      new RaindropClient(process.env.RAINDROP_TOKEN),
      createRaindropStore(getRaindropDataSource),
      async () => {
        throw new RaindropError(503, "Embedding webhook is not configured");
      }
    ),
  });
};
