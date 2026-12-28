import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import type { TestingModule } from "@nestjs/testing";
import request from "supertest";
import { ApiKeysService } from "../api-keys/api-keys.service";
import {
  CANARY,
  MARKER,
  PREP,
  REVEALED,
  SECTION_WORD,
  worldGetRoutes,
  createCanaryWorld,
  type CanaryWorld,
  type Session,
} from "../test/canary-world";

/*
 * Calls every GET route of the world of test/canary-world.ts, which says what
 * these tests check. The tests of single pages, the world bible, and AI
 * connections are in canary-leak-pages.spec.ts, and those of search in
 * canary-leak-search.spec.ts.
 */

describe("Canary leak test: routes (integration)", () => {
  let world: CanaryWorld;
  let app: INestApplication;
  let module: TestingModule;
  let owner: Session;
  let player: Session;
  let otherPlayer: Session;
  let projectId: string;
  let memberId: string;
  let harvestId: string;
  let grantedAddresses: string[];
  let leaks: string[];
  let as: CanaryWorld["as"];
  let workspaceRoutes: CanaryWorld["workspaceRoutes"];
  let sweep: CanaryWorld["sweep"];

  beforeAll(async () => {
    world = await createCanaryWorld();
    ({
      app,
      module,
      owner,
      player,
      otherPlayer,
      projectId,
      memberId,
      harvestId,
      grantedAddresses,
      leaks,
      as,
      workspaceRoutes,
      sweep,
    } = world);
  }, 120_000);

  afterAll(() => world.close());

  beforeEach(() => {
    leaks.length = 0;
  });

  it("shows a player no canary through any workspace route", async () => {
    const routes = workspaceRoutes();
    expect(routes.length).toBeGreaterThan(40);
    await sweep("player", routes, (url) => as(player, "get", url));
    expect(leaks).toEqual([]);
  }, 600_000);

  it("shows an author viewing as the player no canary through any workspace route", async () => {
    await sweep("view-as", workspaceRoutes(), (url) =>
      as(owner, "get", url).set("Loreum-View-As", memberId),
    );
    expect(leaks).toEqual([]);
  }, 600_000);

  it("shows an author viewing as the player at an earlier event nothing revealed after it", async () => {
    await sweep(
      "view-as-at",
      workspaceRoutes(),
      (url) =>
        as(owner, "get", url)
          .set("Loreum-View-As", memberId)
          .set("x-loreum-view-as-at", harvestId),
      [CANARY, PREP, MARKER, REVEALED.now, SECTION_WORD],
      grantedAddresses,
    );
    expect(leaks).toEqual([]);
  }, 600_000);

  it("shows another player nothing revealed to the first through any workspace route", async () => {
    await sweep(
      "other player",
      workspaceRoutes(),
      (url) => as(otherPlayer, "get", url),
      [
        CANARY,
        PREP,
        MARKER,
        REVEALED.character,
        REVEALED.member,
        REVEALED.now,
        SECTION_WORD,
      ],
      grantedAddresses,
    );
    expect(leaks).toEqual([]);
  }, 600_000);

  it("shows a player's API key no canary through any workspace route", async () => {
    const { key } = await module
      .get(ApiKeysService)
      .create(projectId, player.userId, { name: "mira-rest" });
    await sweep(
      "api key",
      workspaceRoutes(),
      (url) =>
        request(app.getHttpServer())
          .get(url)
          .set("Authorization", `Bearer ${key}`),
      [CANARY, PREP, MARKER],
      grantedAddresses,
    );
    expect(leaks).toEqual([]);
  }, 600_000);

  it("shows the public no canary and nothing revealed to players through any public wiki route", async () => {
    const routes = worldGetRoutes(module).filter(
      (route) => route.access === "public",
    );
    expect(routes.length).toBeGreaterThan(5);
    // The public wiki shows the storyboard, so it isn't checked for PREP.
    await sweep("public", routes, (url) => as(null, "get", url), [
      CANARY,
      MARKER,
      SECTION_WORD,
      ...Object.values(REVEALED),
    ]);
    expect(leaks).toEqual([]);
  }, 600_000);
});
