import { ConfigService } from "@nestjs/config";
import { describe, expect, it } from "vitest";
import { AppConfig } from "./app.config";

const configWith = (env: Record<string, string>) =>
  new AppConfig(new ConfigService(env));

describe("AppConfig.trustProxy", () => {
  it.each([
    [{}, undefined],
    [{ TRUST_PROXY: "" }, undefined],
    [{ TRUST_PROXY: "1" }, 1],
    [{ TRUST_PROXY: "true" }, true],
    [{ TRUST_PROXY: "false" }, false],
    [{ TRUST_PROXY: "loopback, 10.0.0.0/8" }, "loopback, 10.0.0.0/8"],
  ])("reads %j as %j", (env, expected) => {
    expect(configWith(env).trustProxy).toBe(expected);
  });
});

describe("AppConfig.observability", () => {
  it("has the metrics endpoint and webhook off, and default abuse limits", () => {
    expect(configWith({}).observability).toEqual({
      metricsToken: null,
      alertWebhookUrl: null,
      abuse: {
        throttledPerFiveMinutes: 100,
        imageBytesPerHour: 5 * 1024 ** 3,
        exportsPerDay: 50,
      },
    });
  });

  it("takes limits from the environment and ignores values that are not positive numbers", () => {
    const { abuse } = configWith({
      ABUSE_THROTTLED_PER_5_MIN: "20",
      ABUSE_IMAGE_GIB_PER_HOUR: "0",
      ABUSE_EXPORTS_PER_DAY: "many",
    }).observability;

    expect(abuse).toEqual({
      throttledPerFiveMinutes: 20,
      imageBytesPerHour: 5 * 1024 ** 3,
      exportsPerDay: 50,
    });
  });
});
