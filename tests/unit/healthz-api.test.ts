import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: vi.fn(),
    systemConfig: { findUnique: vi.fn() },
  },
}));
vi.mock("@/lib/sync/config", () => ({
  getSyncConfig: vi.fn(async () => ({ intervalMinutes: 10 })),
}));

import { prisma } from "@/lib/prisma";
import { getSyncConfig } from "@/lib/sync/config";
import { GET as getHealthz } from "@/app/api/healthz/route";

const mockedQueryRaw = vi.mocked(prisma.$queryRaw);
const mockedFindUnique = vi.mocked(prisma.systemConfig.findUnique);
const mockedGetSyncConfig = vi.mocked(getSyncConfig);

type Body = {
  status: string;
  db: string;
  worker: string;
  heartbeatAt: string | null;
  error?: string;
};

async function call(): Promise<{ status: number; body: Body }> {
  const response = await getHealthz();
  return { status: response.status, body: (await response.json()) as Body };
}

describe("GET /api/healthz", () => {
  const originalWorkerEnabled = process.env.WORKER_ENABLED;

  beforeEach(() => {
    mockedQueryRaw.mockReset();
    mockedFindUnique.mockReset();
    mockedGetSyncConfig.mockReset();
    mockedQueryRaw.mockResolvedValue([{ "?column?": 1 }] as never);
    mockedGetSyncConfig.mockResolvedValue({ intervalMinutes: 10 } as never);
    delete process.env.WORKER_ENABLED;
  });

  afterEach(() => {
    process.env.WORKER_ENABLED = originalWorkerEnabled;
  });

  it("returns 200 with every field when the db and worker are healthy", async () => {
    const heartbeat = new Date().toISOString();
    mockedFindUnique.mockResolvedValue({ value: heartbeat } as never);

    const { status, body } = await call();

    expect(status).toBe(200);
    expect(body).toEqual({
      status: "ok",
      db: "ok",
      worker: "ok",
      heartbeatAt: heartbeat,
    });
  });

  it("does not require a session", async () => {
    mockedFindUnique.mockResolvedValue({
      value: new Date().toISOString(),
    } as never);

    // No getServerSession mock exists for this route: any call would throw.
    const { status } = await call();

    expect(status).toBe(200);
  });

  it("returns 503 when the database is unreachable", async () => {
    mockedQueryRaw.mockRejectedValue(
      new Error("connect ECONNREFUSED 127.0.0.1:5432"),
    );

    const { status, body } = await call();

    expect(status).toBe(503);
    expect(body.status).toBe("error");
    expect(body.db).toBe("error");
    expect(body.heartbeatAt).toBeNull();
    // Only the error type is exposed; the message may carry a host or port.
    expect(body.error).toBe("Error");
    expect(JSON.stringify(body)).not.toContain("ECONNREFUSED");
  });

  it("returns 200 with worker=stale when the heartbeat is old", async () => {
    mockedFindUnique.mockResolvedValue({
      value: new Date(Date.now() - 45 * 60_000).toISOString(),
    } as never);

    const { status, body } = await call();

    expect(status).toBe(200);
    expect(body.status).toBe("degraded");
    expect(body.db).toBe("ok");
    expect(body.worker).toBe("stale");
  });

  it("returns 200 with worker=stale when the heartbeat row is missing", async () => {
    mockedFindUnique.mockResolvedValue(null);

    const { status, body } = await call();

    expect(status).toBe(200);
    expect(body.worker).toBe("stale");
    expect(body.heartbeatAt).toBeNull();
  });

  it("reports worker=disabled without reading the heartbeat when WORKER_ENABLED=false", async () => {
    process.env.WORKER_ENABLED = "false";

    const { status, body } = await call();

    expect(status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.worker).toBe("disabled");
    expect(body.heartbeatAt).toBeNull();
    expect(mockedFindUnique).not.toHaveBeenCalled();
  });

  it("returns 503 when the db probe succeeds but the heartbeat read fails", async () => {
    mockedFindUnique.mockRejectedValue(new TypeError("pool exhausted"));

    const { status, body } = await call();

    expect(status).toBe(503);
    expect(body.db).toBe("error");
    expect(body.error).toBe("TypeError");
  });
});
