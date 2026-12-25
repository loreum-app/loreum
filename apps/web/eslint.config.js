import { nextJsConfig } from "@loreum/eslint-config/next-js";

const threeMessage =
  "Three.js loads only inside components/galaxy/scene, through the galaxy's dynamic import.";
const layoutMessage =
  "d3-force-3d loads only inside lib/galaxy/force-layout.ts, which the layout worker runs and the map imports on demand.";

const flowMessage =
  "@xyflow/react loads only inside components/quests/canvas and components/relationships/chart, through a dynamic import.";

/** @type {import("eslint").Linter.Config[]} */
export default [
  ...nextJsConfig,
  {
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["three", "three/*", "@react-three/*"],
              message: threeMessage,
            },
            { group: ["d3-force-3d"], message: layoutMessage },
            { group: ["@xyflow/*"], message: flowMessage },
          ],
        },
      ],
    },
  },
  {
    files: ["components/galaxy/scene/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["d3-force-3d"], message: layoutMessage },
            { group: ["@xyflow/*"], message: flowMessage },
          ],
        },
      ],
    },
  },
  {
    files: ["lib/galaxy/force-layout.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["three", "three/*", "@react-three/*"],
              message: threeMessage,
            },
            { group: ["@xyflow/*"], message: flowMessage },
          ],
        },
      ],
    },
  },
  {
    files: ["components/quests/canvas/**", "components/relationships/chart/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["three", "three/*", "@react-three/*"],
              message: threeMessage,
            },
            { group: ["d3-force-3d"], message: layoutMessage },
          ],
        },
      ],
    },
  },
];
