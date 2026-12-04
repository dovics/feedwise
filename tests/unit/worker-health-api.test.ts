import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getServerSession } from "next-auth";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    systemConfig: { findUnique: vi.fn() },
  },
}));
vi.mock("@/lib/sync/config", () => ({
  getSyncConfig: vi.fn(async () => ({ intervalMinutes: 10 })),
}));

import { prisma } from "@/lib/prisma";
import { getSyncConfig } from "@/lib/sync/config";
import { GET as getWorkerHealth } from "@/app/api/worker-health/route";

const mockedGetServerSession = vi.mocked(getServerSession);
const mockedFindUnique = vi.mocked(prisma.systemConfig.findUnique);
const mockedGetSyncConfig = vi.mocked(getSyncConfig);

function signIn(): void {
  mockedGetServerSession.mockResolvedValue({
    user: { id: "u1", email: "u1@example.com", name: "User", role: "USER" },
    expires: new Date(Date.now() + 86_400_000).toISOString(),
  } as Awaited<ReturnType<typeof getServerSession>>);
}

describe("GET /api/worker-health", () => {
  const originalWorkerEnabled = process.env.WORKER_ENABLED;

  beforeEach(() => {
    mockedGetServerSession.mockReset();
    mockedFindUnique.mockReset();
    mockedGetSyncConfig.mockReset();
    mockedGetSyncConfig.mockResolvedValue({ intervalMinutes: 10 } as never);
    delete process.env.WORKER_ENABLED;
  });

  afterEach(() => {
    process.env.WORKER_ENABLED = originalWorkerEnabled;
  });

  it("rejects anonymous requests with 401", async () => {
    mockedGetServerSession.mockResolvedValue(null);

    const response = await getWorkerHealth();

    expect(response.status).toBe(401);
  });

  it("reports a fresh heartbeat as healthy", async () => {
    signIn();
    mockedFindUnique.mockResolvedValue({
      value: new Date().toISOString(),
    } as never);

    const body = (await (await getWorkerHealth()).json()) as {
      stale: boolean;
      enabled: boolean;
    };

    expect(body.enabled).toBe(true);
    expect(body.stale).toBe(false);
  });

  it("reports a heartbeat older than two intervals as stale", async () => {
    signIn();
    mockedFindUnique.mockResolvedValue({
      value: new Date(Date.now() - 45 * 60_000).toISOString(),
    } as never);

    const body = (await (await getWorkerHealth()).json()) as {
      stale: boolean;
      staleForMs: number;
    };

    expect(body.stale).toBe(true);
    expect(body.staleForMs).toBeGreaterThanOrEqual(45 * 60_000);
  });

  it("reports a missing heartbeat row as stale", async () => {
    signIn();
    mockedFindUnique.mockResolvedValue(null);

    const body = (await (await getWorkerHealth()).json()) as {
      stale: boolean;
      heartbeat: string | null;
    };

    expect(body.stale).toBe(true);
    expect(body.heartbeat).toBeNull();
  });

  it("never reports stale when WORKER_ENABLED=false, even with no heartbeat", async () => {
    process.env.WORKER_ENABLED = "false";
    signIn();

    const body = (await (await getWorkerHealth()).json()) as {
      stale: boolean;
      enabled: boolean;
    };

    expect(body.enabled).toBe(false);
    expect(body.stale).toBe(false);
    // A disabled deployment must not even query for a heartbeat.
    expect(mockedFindUnique).not.toHaveBeenCalled();
  });

  it("honours the configured interval", async () => {
    signIn();
    mockedGetSyncConfig.mockResolvedValue({ intervalMinutes: 45 } as never);
    mockedFindUnique.mockResolvedValue({
      value: new Date(Date.now() - 60 * 60_000).toISOString(),
    } as never);

    const body = (await (await getWorkerHealth()).json()) as {
      stale: boolean;
      intervalMinutes: number;
    };

    // 60 minutes is inside 2 × 45.
    expect(body.intervalMinutes).toBe(45);
    expect(body.stale).toBe(false);
  });
});
