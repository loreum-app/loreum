// PM2 processes of one blue/green slot. ops/deploy/loreum-deploy starts them
// with the LOREUM_* variables below set; see "Blue/green deploys" in
// docs/DEPLOYMENT.md. Shared settings come from each app's .env, a link to
// the shared env file; the values here differ per slot and take precedence.
function required(name) {
  const value = process.env[name];
  if (!value)
    throw new Error(`${name} is not set; start slots with loreum-deploy`);
  return value;
}

const slot = required("LOREUM_SLOT");
const dir = required("LOREUM_SLOT_DIR");
const apiPort = required("LOREUM_API_PORT");
const metricsPort = required("LOREUM_METRICS_PORT");
const webPort = required("LOREUM_WEB_PORT");
const liveSlotFile = required("LOREUM_LIVE_SLOT_FILE");

module.exports = {
  apps: [
    {
      name: `loreum-api-${slot}`,
      cwd: `${dir}/apps/api`,
      script: "dist/src/main.js",
      // PM2 stops a process with SIGINT and kills it after this many
      // milliseconds. The API uses the time to finish open requests (MCP
      // tool calls stream their answers) and running queue jobs; see
      // shutdown.ts. A job still running at the kill is retried.
      kill_timeout: 60_000,
      env: {
        API_PORT: apiPort,
        // Both slots run at once, so each needs its own metrics port.
        METRICS_PORT: metricsPort,
        // The API runs its queue workers only while this slot is live.
        LOREUM_SLOT: slot,
        LOREUM_LIVE_SLOT_FILE: liveSlotFile,
      },
    },
    {
      name: `loreum-web-${slot}`,
      cwd: `${dir}/apps/web`,
      script: "node_modules/next/dist/bin/next",
      // Loopback only: the web app trusts CF-Connecting-IP.
      args: ["start", "-p", webPort, "-H", "127.0.0.1"],
      env: {
        // Server-side rendering reads this slot's own API.
        API_INTERNAL_URL: `http://127.0.0.1:${apiPort}/v1`,
      },
    },
  ],
};
