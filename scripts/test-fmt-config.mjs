import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = process.cwd();
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "keel-vscode-fmt-test-"));
const failingScript = path.join(tempDir, "failing.mjs");
fs.writeFileSync(failingScript, "process.stderr.write('bad input'); process.exit(2);");

try {
  execFileSync(process.execPath, [
    path.join(root, "node_modules", "typescript", "bin", "tsc"),
    "src/fmtCore.ts",
    "--outDir", tempDir,
    "--module", "commonjs",
    "--target", "es2022",
    "--strict",
    "--skipLibCheck",
  ], { cwd: root, stdio: "inherit" });

  const core = require(path.join(tempDir, "fmtCore.js"));
  let passed = 0;
  const test = async (_name, fn) => { await fn(); passed += 1; };
  const exists = (candidate) => candidate.replaceAll(String.fromCharCode(92), "/") === "/custom/keel-fmt" || candidate.replaceAll(String.fromCharCode(92), "/") === "/opt/keel/bin/keel-fmt";
  const windowsExists = (candidate) => candidate === "C:\\Tools\\keel-fmt.exe";

  await test("explicit path supports workspaceFolder expansion", () => {
    assert.equal(core.resolveFmtCommand({
      fmtPath: "${workspaceFolder}/tools/keel-fmt",
      platform: "linux",
      workspaceFolder: "/workspace",
      pathExists: () => true,
    }), "/workspace/tools/keel-fmt");
  });

  await test("defaults discover KEEL_HOME before tool siblings and PATH", () => {
    assert.equal(core.resolveFmtCommand({
      env: { KEEL_HOME: "/opt/keel" },
      platform: "linux",
      pathExists: exists,
    }), "/opt/keel/bin/keel-fmt");
    assert.equal(core.resolveFmtCommand({
      compilerPath: "/usr/local/bin/keel",
      pathExists: () => false,
      platform: "linux",
    }), "keel-fmt");
    assert.equal(core.resolveFmtCommand({
      lspPath: "C:\\Tools\\keel-lsp.exe",
      platform: "win32",
      pathExists: windowsExists,
    }), "C:\\Tools\\keel-fmt.exe");
  });

  await test("stdin formatter resolves through Node spawn without shell", async () => {
    const script = path.join(tempDir, "mock-fmt.mjs");
    fs.writeFileSync(script, [
      "import process from 'node:process';",
      "let text = '';",
      "process.stdin.setEncoding('utf8');",
      "process.stdin.on('data', (chunk) => { text += chunk; });",
      "process.stdin.on('end', () => { process.stdout.write('formatted:' + text.trim()); });",
    ].join("\n"));
    const result = await core.formatDocument({ command: process.execPath, source: "  input  ", args: [script, "--stdin"] });
    assert.deepEqual(result, { ok: true, formatted: "formatted:input" });
  });

  await test("missing binary and nonzero exit are structured errors", async () => {
    const missing = await core.formatDocument({ command: path.join(tempDir, "missing-binary") });
    assert.equal(missing.ok, false);
    assert.match(missing.error, /ENOENT|spawn/i);
    const failed = await core.formatDocument({ command: process.execPath, source: "x", args: [failingScript, "--stdin"] });
    assert.equal(failed.ok, false);
    assert.equal(failed.error, "bad input");
  });

  await test("package metadata declares formatter support", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    assert.equal(pkg.version, "1.2.1");
    const props = pkg.contributes.configuration.properties;
    assert.equal(props["keel.fmt.enabled"].default, true);
    assert.equal(props["keel.fmt.path"].default, "");
    assert.ok(pkg.contributes.commands.some((command) => command.command === "keel.formatDocument"));
  });

  console.log(`PASS test-fmt-config: ${passed} tests passed`);
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
