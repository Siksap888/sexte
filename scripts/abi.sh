#!/usr/bin/env bash
# Rebuild the contracts and refresh the ABI used by the agent package.
set -euo pipefail
cd "$(dirname "$0")/../contracts"
forge build
node -e '
const fs = require("fs");
const abi = JSON.parse(fs.readFileSync("out/SexteEscrow.sol/SexteEscrow.json", "utf8")).abi;
const file = "../agent/src/abi.ts";
const src = fs.readFileSync(file, "utf8");
const rest = src.slice(src.indexOf("export const erc20Abi"));
fs.writeFileSync(file, "// Generated from contracts/out by scripts/abi.sh. Do not edit by hand.\nexport const sexteEscrowAbi = " + JSON.stringify(abi, null, 2) + " as const;\n\n" + rest);
'
