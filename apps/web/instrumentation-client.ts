import * as Sentry from "@sentry/nextjs";
import { errorReportingOptions } from "@/lib/error-reporting";

// Reports uncaught errors in the browser when NEXT_PUBLIC_SENTRY_DSN was set
// at build time.
const options = errorReportingOptions();
if (options) Sentry.init(options);
