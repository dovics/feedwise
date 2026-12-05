import { PrismaClient, Prisma } from "@/generated/prisma/client";
import { initializeApplication } from "./initialize";
import { logger } from "./logger";

/**
 * The client is created with three event-emitting log levels, so it is
 * `PrismaClient` parametrised by the events those levels produce. Without the
 * second type argument `$on` would accept `never` — the default `PrismaClient`
 * has no log events.
 */
type LoggedPrismaClient = PrismaClient<Prisma.PrismaClientOptions, 'query' | 'error' | 'warn'>;

const globalForPrisma = globalThis as unknown as {
  prisma: LoggedPrismaClient | undefined;
};

export const prisma = globalForPrisma.prisma ?? new PrismaClient<Prisma.PrismaClientOptions, 'query' | 'error' | 'warn'>({
  log: [
    { level: 'query', emit: 'event' },
    { level: 'error', emit: 'event' },
    { level: 'warn', emit: 'event' },
  ],
});

// Log SQL queries in development
if (process.env.NODE_ENV === 'development') {
  prisma.$on('query', (e: Prisma.QueryEvent) => {
    logger.debug('SQL Query', {
      query: e.query,
      params: e.params,
      duration: `${e.duration}ms`,
    });
  });
}

// Log SQL errors
prisma.$on('error', (e: Prisma.LogEvent) => {
  logger.error(
    'Database Error',
    new Error(e.message),
    {
      target: e.target,
      timestamp: new Date().toISOString(),
    }
  );
});

// Log SQL warnings
prisma.$on('warn', (e: Prisma.LogEvent) => {
  logger.warn('Database Warning', {
    message: e.message,
    timestamp: new Date().toISOString(),
  });
});

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

// Only initialize at runtime, not during build
// Skip initialization if SKIP_DB_INIT is set (used during Docker build)
if (process.env.SKIP_DB_INIT !== "true") {
  initializeApplication().catch((error) => {
    console.error("[Prisma] Failed to initialize application:", error);
    // Don't exit during build
    if (process.env.NODE_ENV === "production" && !process.env.CI) {
      process.exit(1);
    }
  });
}
