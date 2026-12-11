import { createRequire } from "node:module";

// package.json is the single source of the version (the release workflow
// reads it too). It sits one level above both src/ and dist/.
const require = createRequire(import.meta.url);
const pkg = require("../package.json") as { version: string };

export const VERSION: string = pkg.version;
export const USER_AGENT = `cfx-mcp/${VERSION}`;
