#!/usr/bin/env node
// `npm run build` runs this first (package.json "prebuild").
//
// `convex codegen` needs a Convex deployment to talk to. Netlify and a
// developer's machine have CONVEX_DEPLOYMENT set; CI and a fresh clone do not,
// and used to fail right here with "No CONVEX_DEPLOYMENT set". The generated
// files under convex/_generated are committed, so without a deployment we keep
// them as they are and carry on. A codegen that is attempted and fails still
// fails the build.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

const deployment =
  process.env.CONVEX_DEPLOYMENT ||
  process.env.CONVEX_DEPLOY_KEY ||
  process.env.CONVEX_SELF_HOSTED_URL;

if (!deployment) {
  const committed = ["api.js", "api.d.ts", "dataModel.d.ts", "server.js", "server.d.ts"];
  const missing = committed.filter((f) => !existsSync(new URL(`../convex/_generated/${f}`, import.meta.url)));
  if (missing.length) {
    console.error(`prebuild: no CONVEX_DEPLOYMENT and convex/_generated is missing ${missing.join(", ")}. Run \`npx convex codegen\` with a deployment configured and commit the result.`);
    process.exit(1);
  }
  console.log("prebuild: CONVEX_DEPLOYMENT is not set, so skipping `convex codegen` and using the committed convex/_generated files.");
  process.exit(0);
}

const bin = process.platform === "win32" ? "npx.cmd" : "npx";
const result = spawnSync(bin, ["convex", "codegen", "--typecheck=disable"], { stdio: "inherit" });
process.exit(result.status ?? 1);
