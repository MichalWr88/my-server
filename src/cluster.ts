import "dotenv/config";
import cluster from "node:cluster";
import { startFastifyServer } from "./server/server";

const numClusterWorkers = parseInt(process.argv[2] || "1");

export const startClusterServer = () => {
  if (cluster.isPrimary) {
    for (let i = 0; i < numClusterWorkers; i++) {
      cluster.fork();
    }

    const startedAt = new Map<number, number>();
    cluster.on("fork", (worker) => startedAt.set(worker.id, Date.now()));

    // Replace crashed workers (PM2 used to do this). A worker that dies right
    // after start points at a config error, so exit and let Docker's restart
    // policy back off instead of forking in a tight loop.
    cluster.on("exit", (worker, code, signal) => {
      console.log(
        `worker ${worker.process.pid} died (code ${code}, signal ${signal})`
      );
      if (worker.exitedAfterDisconnect) return;
      const uptime = Date.now() - (startedAt.get(worker.id) ?? 0);
      startedAt.delete(worker.id);
      if (uptime < 5000) {
        console.error("worker crashed during startup, exiting");
        process.exit(1);
      }
      cluster.fork();
    });
  } else {
    startFastifyServer();
  }
};
