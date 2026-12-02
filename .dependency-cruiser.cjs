/** Layer rules (docs/tier2/SPEC.md section 2 in paranoid-audit-infra). Any violation fails CI.
 *  scripts/prove_boundaries.sh plants one violation per rule and checks that it is reported. */
const NPM = ["npm", "npm-dev", "npm-peer", "npm-optional", "npm-bundled", "npm-no-pkg", "npm-unknown"];
module.exports = {
  forbidden: [
    { name: "domain-no-outer-layers", severity: "error",
      comment: "domain must not import application or apps",
      from: { path: "^packages/domain/" }, to: { path: "^(packages/application|apps)/" } },
    { name: "domain-no-node-builtins", severity: "error",
      comment: "domain stays runtime-agnostic: crypto etc. are injected as ports",
      from: { path: "^packages/domain/" }, to: { dependencyTypes: ["core"] } },
    { name: "domain-no-npm-packages", severity: "error",
      comment: "domain has zero external runtime dependencies",
      from: { path: "^packages/domain/" }, to: { dependencyTypes: NPM } },
    { name: "application-only-domain", severity: "error",
      comment: "application may import domain only: no apps, no node builtins, no npm packages",
      from: { path: "^packages/application/" },
      to: { pathNot: "^packages/(application|domain)/" } },
    { name: "web-no-backend", severity: "error",
      comment: "apps/web must not import apps/api, apps/worker or database modules",
      from: { path: "^apps/web/" },
      to: { path: "^apps/(api|worker)/|node_modules/(drizzle-orm|pg|postgres)/" } },
    { name: "no-circular", severity: "error", from: {}, to: { circular: true } },
    { name: "not-to-unresolvable", severity: "error", from: {}, to: { couldNotResolve: true } },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.base.json" },
    combinedDependencies: false,
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default", "types"],
      extensions: [".ts", ".js", ".mjs", ".cjs", ".json"],
    },
  },
};
