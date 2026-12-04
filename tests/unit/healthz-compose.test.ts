import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "../..");
const COMPOSE_FILE = path.join(root, "docker-compose.yml");

/**
 * The compose file is the sole deployment artifact for a self-hosted install;
 * these assertions guard the two properties S2 fixed by hand: no database port
 * published to the host, and a healthcheck that actually probes /api/healthz.
 */
describe("docker-compose.yml", () => {
  let source: string;

  beforeAll(() => {
    source = fs.readFileSync(COMPOSE_FILE, "utf8");
  });

  it("publishes only port 3000, never 5432", () => {
    const published = [...source.matchAll(/^\s*-\s*"([^"]+)"\s*$/gm)].map(
      (match) => match[1],
    );

    expect(published).toEqual(["3000:3000"]);
    expect(source).not.toMatch(/5432:5432/);
  });

  it("probes /api/healthz on a short interval", () => {
    expect(source).toMatch(
      /test:\s*\[\s*"CMD",\s*"wget",\s*"-qO-",\s*"http:\/\/127\.0\.0\.1:3000\/api\/healthz"\s*\]/,
    );
    expect(source).toMatch(/interval:\s*60s/);
    expect(source).toMatch(/timeout:\s*10s/);
    expect(source).toMatch(/retries:\s*3/);
    expect(source).toMatch(/start_period:\s*120s/);
  });
});
