// Loaded before anything else in main.ts: the Sentry SDK must start before
// the modules it instruments (http, express) are loaded. The Nest config
// module reads .env later, so it is read here too; values already in the
// environment win, as they do there.
import "dotenv/config";
import {
  errorReportingSettings,
  initErrorReporting,
} from "./observability/error-reporting";

const settings = errorReportingSettings(process.env);
if (settings) initErrorReporting(settings);
