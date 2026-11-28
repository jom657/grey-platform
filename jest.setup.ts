// Safe mode defaults to "off" (src/lib/platform/outbound.ts), which refuses
// every send. Existing suites exercise send paths with mocked networks, so the
// default under Jest is "live". Safe-mode tests set OUTBOUND_MODE themselves.
process.env.OUTBOUND_MODE ??= "live";
