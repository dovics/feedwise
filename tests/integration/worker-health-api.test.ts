import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getServerSession } from "next-auth";
import { prisma } from "@/lib/prisma";
import { resetSyncConfigCache } from "@/lib/sync/config";
import { GET as getWorkerHealth } from "@/app/api/worker-health/route";
import { createTestUser, resetDatabase } from "../helpers/db";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));

const mockedGetServerSession = vi.mocked(getServerSession);
const MS_PER_MINUTE = 60_000;

function signInAs(userId: string): void {
  mockedGetServerSession.mockResolvedValue({
    user: {
      id: userId,
      email: `${userId}@example.com`,
      name: "Test User",
      role: "USER",
    },
    expires: new Date(Date.now() + 86_400_000).toISOString(),
  } as Awaited<ReturnType<typeof getServerSession>>);
}

async function setHeartbeat(minutesAgo: number | null): Promise<void> {
  await prisma.systemConfig.deleteMany({
    where: { key: "WORKER_HEARTBEAT" },
  });

  if (minutesAgo === null) {
    return;
  }

  await prisma.systemConfig.create({
    data: {
      key: "WORKER_HEARTBEAT",
      value: new Date(Date.now() - minutesAgo * MS_PER_MINUTE).toISOString(),
      description: "worker 心跳时间（ISO 时间戳）",
    },
  });
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("worker health API", () => {
  const originalWorkerEnabled = process.env.WORKER_ENABLED;

  beforeEach(async () => {
    await resetDatabase();
    await prisma.systemConfig.deleteMany({
      where: { key: { in: ["WORKER_HEARTBEAT", "SYNC_INTERVAL_MINUTES"] } },
    });
    await prisma.systemConfig.create({
      data: { key: "SYNC_INTERVAL_MINUTES", value: "10" },
    });
    resetSyncConfigCache();
    mockedGetServerSession.mockReset();
    delete process.env.WORKER_ENABLED;
  });

  afterEach(() => {
    process.env.WORKER_ENABLED = originalWorkerEnabled;
  });

  it("is healthy right after a heartbeat is written", async () => {
    const user = await createTestUser();
    signInAs(user.id);
    await setHeartbeat(3);

    const body = (await (await getWorkerHealth()).json()) as {
      enabled: boolean;
      stale: boolean;
    };

    expect(body.enabled).toBe(true);
    expect(body.stale).toBe(false);
  });

  it("goes stale once the heartbeat is older than two intervals", async () => {
    const user = await createTestUser();
    signInAs(user.id);
    await setHeartbeat(45);

    const body = (await (await getWorkerHealth()).json()) as {
      stale: boolean;
      staleForMs: number;
    };

    expect(body.stale).toBe(true);
    expect(body.staleForMs).toBeGreaterThanOrEqual(45 * MS_PER_MINUTE);
  });

  it("goes stale when the heartbeat row is missing", async () => {
    const user = await createTestUser();
    signInAs(user.id);
    await setHeartbeat(null);

    const body = (await (await getWorkerHealth()).json()) as {
      stale: boolean;
      heartbeat: string | null;
    };

    expect(body.stale).toBe(true);
    expect(body.heartbeat).toBeNull();
  });

  it("does not warn when the deployment has no worker", async () => {
    process.env.WORKER_ENABLED = "false";
    const user = await createTestUser();
    signInAs(user.id);
    await setHeartbeat(null);

    const body = (await (await getWorkerHealth()).json()) as {
      enabled: boolean;
      stale: boolean;
    };

    expect(body.enabled).toBe(false);
    expect(body.stale).toBe(false);
  });
});
