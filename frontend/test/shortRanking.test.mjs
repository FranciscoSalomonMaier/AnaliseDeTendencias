import test from "node:test";
import assert from "node:assert/strict";
import {
  rankingPayload,
  SUBJECTIVE_RANKING,
} from "../src/pages/CreateShort/rankingConfiguration.js";
const observations = ["bicycle", "football", "cat"].map((sourceId, i) => ({
  sourceId,
  id: `scene-${i}-0`,
}));
const rows = observations.map((o, i) => ({
  sourceId: o.sourceId,
  observationId: o.id,
  label: o.sourceId,
  position: 3 - i,
}));
test("TOP_X payload reuses criterion/items/observationIds and marks subjective order explicitly", () => {
  const result = rankingPayload(
    "Momentos inesperados",
    rows,
    observations,
    true,
  );
  assert.equal(
    result.ranking.criterion,
    SUBJECTIVE_RANKING + "Momentos inesperados",
  );
  assert.deepEqual(
    result.ranking.items.map((i) => i.position),
    [3, 2, 1],
  );
  assert.deepEqual(Object.keys(result), ["ranking"]);
  assert.deepEqual(Object.keys(result.ranking.items[0]), [
    "position",
    "label",
    "observationIds",
  ]);
});
test("missing criterion, positions, evidence and subjective confirmation are blocked locally", () => {
  assert.throws(() => rankingPayload("", rows, observations, true));
  assert.throws(() =>
    rankingPayload(
      "x",
      rows.map((r) => ({ ...r, position: 1 })),
      observations,
      true,
    ),
  );
  assert.throws(() => rankingPayload("x", rows, [], true));
  assert.throws(() => rankingPayload("x", rows, observations, false));
});
test("an observation belonging to another source is never rebound to the selected item", () => {
  assert.throws(() =>
    rankingPayload(
      "x",
      [{ ...rows[0], position: 1, observationId: observations[1].id }],
      observations,
      true,
    ),
  );
});

test("ranking UI does not query cache or generate anything on render; lookup uses GET only", async () => {
  const { createServer } = await import("vite");
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const vite = await createServer({
    envDir: false,
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: "custom",
  });
  const old = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (...args) => {
    calls.push(args);
    return { ok: true, json: async () => ({ sources: [], observations: [] }) };
  };
  try {
    const { RankingConfiguration } = await vite.ssrLoadModule(
      "/src/pages/CreateShort/RankingConfiguration.jsx",
    );
    const html = renderToStaticMarkup(
      createElement(RankingConfiguration, {
        project: { id: "p", data: { classification: { videoType: "TOP_X" } } },
        locked: false,
      }),
    );
    assert.ok(html.includes("Ranking editorial"));
    assert.ok(html.includes("sem consumir API"));
    assert.equal(calls.length, 0);
    const { shorts } = await vite.ssrLoadModule(
      "/src/services/shortCreationService.js",
    );
    await shorts.rankingEvidence("p");
    assert.equal(calls.length, 1);
    assert.ok(calls[0][0].endsWith("/shorts/p/ranking-evidence"));
    assert.equal(calls[0][1].method, "GET");
  } finally {
    globalThis.fetch = old;
    await vite.close();
  }
});
