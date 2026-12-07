import { nextJsConfig } from "@loreum/eslint-config/next-js";

const threeMessage =
  "Three.js loads only inside components/galaxy/scene, through the galaxy's dynamic import.";
const layoutMessage =
  "d3-force-3d loads only inside lib/galaxy/layout.ts, which the galaxy's dynamic import pulls in.";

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
        { patterns: [{ group: ["d3-force-3d"], message: layoutMessage }] },
      ],
    },
  },
  {
    files: ["lib/galaxy/layout.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["three", "three/*", "@react-three/*"],
              message: threeMessage,
            },
          ],
        },
      ],
    },
  },
];
