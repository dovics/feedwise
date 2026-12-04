import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { resetSyncConfigCache } from "@/lib/sync/config";
import { GET as getHealthz } from "@/app/api/healthz/route";
import { resetDatabase } from "../helpers/db";

const MS_PER_MINUTE = 60_000;

async function setHeartbeat(minutesAgo: number | null): Promise<void> {
  await prisma.systemConfig.deleteMany({ where: { key: "WORKER_HEARTBEAT" } });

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

type Body = {
  status: string;
  db: string;
  worker: string;
  heartbeatAt: string | null;
};

async function call(): Promise<{ status: number; body: Body }> {
  const response = await getHealthz();
  return { status: response.status, body: (await response.json()) as Body };
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("GET /api/healthz", () => {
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
    delete process.env.WORKER_ENABLED;
  });

  afterEach(() => {
    process.env.WORKER_ENABLED = originalWorkerEnabled;
  });

  it("returns 200 ok against a live database with a fresh heartbeat", async () => {
    await setHeartbeat(2);

    const { status, body } = await call();

    expect(status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.db).toBe("ok");
    expect(body.worker).toBe("ok");
    expect(body.heartbeatAt).not.toBeNull();
  });

  it("stays 200 but degrades once the heartbeat is older than two intervals", async () => {
    await setHeartbeat(45);

    const { status, body } = await call();

    expect(status).toBe(200);
    expect(body.status).toBe("degraded");
    expect(body.worker).toBe("stale");
  });

  it("stays 200 and reports stale when the heartbeat row is missing", async () => {
    await setHeartbeat(null);

    const { status, body } = await call();

    expect(status).toBe(200);
    expect(body.worker).toBe("stale");
    expect(body.heartbeatAt).toBeNull();
  });

  it("reports disabled on a deployment without a worker", async () => {
    process.env.WORKER_ENABLED = "false";
    await setHeartbeat(null);

    const { status, body } = await call();

    expect(status).toBe(200);
    expect(body.worker).toBe("disabled");
  });
});
