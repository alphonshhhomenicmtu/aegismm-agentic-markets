import { runRealTestnetTx } from "../dist/live/runRealTestnetTx.js";

function jsonReplacer(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}

const report = await runRealTestnetTx(process.env);
process.stdout.write(`${JSON.stringify(report, jsonReplacer, 2)}\n`);
