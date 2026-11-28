process.env.SKIP_DB_INIT = "true";
// NODE_ENV is typed readonly in @types/node; Object.assign keeps the runtime
// assignment while satisfying the strict type check.
Object.assign(process.env, { NODE_ENV: "test" });
if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
