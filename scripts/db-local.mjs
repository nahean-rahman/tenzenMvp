#!/usr/bin/env node
// Persistent local PostgreSQL for dev and tests (ADR-003): data in .local/pg, port 54329,
// databases tenzen_dev and tenzen_test. Usage: node scripts/db-local.mjs start|stop|status|url [db]
import {
  DATA_DIR,
  DEV_DATABASES,
  PORT,
  isRunning,
  startCluster,
  stopCluster,
  urlFor,
} from "./lib/pg.mjs";

const [cmd, arg] = process.argv.slice(2);
switch (cmd) {
  case "start": {
    const started = await startCluster();
    console.log(
      started
        ? `Started local PostgreSQL on localhost:${PORT} (data: ${DATA_DIR})`
        : `Local PostgreSQL already running on localhost:${PORT}`,
    );
    console.log(`Databases: ${DEV_DATABASES.join(", ")}`);
    break;
  }
  case "stop":
    console.log(stopCluster() ? "Stopped local PostgreSQL" : "Local PostgreSQL was not running");
    break;
  case "status":
    if (isRunning()) console.log(`running on localhost:${PORT}`);
    else {
      console.log("stopped");
      process.exitCode = 3;
    }
    break;
  case "url":
    console.log(urlFor(arg ?? "tenzen_dev"));
    break;
  default:
    console.error("usage: node scripts/db-local.mjs start|stop|status|url [database]");
    process.exitCode = 2;
}
