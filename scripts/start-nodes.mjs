// Starts both local Fiber nodes and keeps them running until you press Ctrl-C.
// Each node writes its log to .fiber/nodes/<role>/fnn.log.
import { spawn } from "node:child_process";
import { existsSync, openSync, readFileSync } from "node:fs";
import { FIBER_DIR, NODES } from "../server/config.js";

const fnn = `${FIBER_DIR}bin/fnn`;
if (!existsSync(fnn)) {
  console.error("Missing .fiber/bin/fnn. Run `npm run fiber:get` first.");
  process.exit(1);
}

const children = [];
for (const [role, node] of Object.entries(NODES)) {
  const dir = `${FIBER_DIR}nodes/${role}`;
  if (!existsSync(`${dir}/password`)) {
    console.error(`Node "${role}" is not set up. Run \`npm run fiber:setup\` first.`);
    process.exit(1);
  }
  const log = openSync(`${dir}/fnn.log`, "a");
  const child = spawn(fnn, ["-c", `${dir}/config.yml`, "-d", dir], {
    env: {
      ...process.env,
      FIBER_SECRET_KEY_PASSWORD: readFileSync(`${dir}/password`, "utf8").trim(),
      RPC_LISTENING_ADDR: `127.0.0.1:${node.rpcPort}`,
      FIBER_LISTENING_ADDR: `/ip4/0.0.0.0/tcp/${node.p2pPort}`,
      FIBER_ANNOUNCED_NODE_NAME: node.name,
      RUST_LOG: process.env.RUST_LOG || "info",
    },
    stdio: ["ignore", log, log],
  });
  child.on("exit", (code) => {
    console.log(`${role} node exited with code ${code}. See ${dir}/fnn.log`);
    stopAll();
  });
  children.push(child);
  console.log(`started ${role} node (pid ${child.pid}), rpc ${node.rpcUrl}, log ${dir}/fnn.log`);
}

function stopAll() {
  for (const child of children) if (child.exitCode === null) child.kill("SIGTERM");
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on("SIGINT", stopAll);
process.on("SIGTERM", stopAll);
