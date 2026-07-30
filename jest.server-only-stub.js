// Jest stub for the `server-only` package. The real module throws when imported
// outside a React Server Component; under Jest we just want it to be a no-op so
// server modules (e.g. load-catalog.ts) can be imported by unit tests.
module.exports = {};
