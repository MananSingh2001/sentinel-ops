import path from "node:path";
import { pathToFileURL } from "node:url";

async function main(): Promise<void> {
  const apiEntry = pathToFileURL(
    path.resolve(process.cwd(), "apps/api/dist/src/index.js"),
  ).href;
  const { runStarterSeed } = (await import(apiEntry)) as {
    runStarterSeed: () => Promise<boolean>;
  };

  const ok = await runStarterSeed();
  if (!ok) {
    process.exitCode = 1;
  }
}

main().catch((err: unknown) => {
  console.error("Seed failed:", err);
  process.exitCode = 1;
});
