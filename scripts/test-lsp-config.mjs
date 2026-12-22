import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = process.cwd();
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "keel-vscode-lsp-test-"));

try {
  execFileSync(
    process.execPath,
    [
      path.join(root, "node_modules", "typescript", "bin", "tsc"),
      "src/lspCore.ts",
      "--outDir",
      tempDir,
      "--module",
      "commonjs",
      "--target",
      "es2022",
      "--strict",
      "--skipLibCheck",
    ],
    { cwd: root, stdio: "inherit" }
  );

  const core = require(path.join(tempDir, "lspCore.js"));
  let passed = 0;
  const test = (_name, fn) => {
    fn();
    passed += 1;
  };

  test("auto mode prefers standalone keel-lsp when discovered on PATH", () => {
    const res = core.resolveLspLaunch({
      mode: "auto",
      standaloneOnPath: "/usr/local/bin/keel-lsp",
    });
    assert.deepEqual(res, {
      mode: "standalone",
      command: "/usr/local/bin/keel-lsp",
      args: [],
    });
  });

  test("auto mode falls back to bundled keel lsp when standalone keel-lsp is absent", () => {
    const res = core.resolveLspLaunch({
      mode: "auto",
      compilerPath: "${workspaceFolder}/target/bootstrap/keel",
      workspaceFolder: "/repo",
    });
    assert.deepEqual(res, {
      mode: "keel-cli",
      command: "/repo/target/bootstrap/keel",
      args: ["lsp"],
    });
  });

  test("auto mode infers standalone mode from explicit keel-lsp / keel-lsp.exe path", () => {
    const posix = core.resolveLspLaunch({
      mode: "auto",
      lspPath: "/opt/keel/bin/keel-lsp",
      lspArgs: ["--log-level=debug"],
    });
    assert.deepEqual(posix, {
      mode: "standalone",
      command: "/opt/keel/bin/keel-lsp",
      args: ["--log-level=debug"],
    });

    const win = core.resolveLspLaunch({
      mode: "auto",
      lspPath: "C:\\Tools\\keel-lsp.exe",
    });
    assert.deepEqual(win, {
      mode: "standalone",
      command: "C:\\Tools\\keel-lsp.exe",
      args: [],
    });
  });

  test("auto mode preserves legacy keel.lsp.path pointing to keel CLI binary", () => {
    const res = core.resolveLspLaunch({
      mode: "auto",
      lspPath: "/opt/keel/bin/keel",
      standaloneOnPath: "/usr/local/bin/keel-lsp",
    });
    assert.deepEqual(res, {
      mode: "keel-cli",
      command: "/opt/keel/bin/keel",
      args: ["lsp"],
    });
  });

  test("explicit standalone and keel-cli modes override auto-detection", () => {
    const standalone = core.resolveLspLaunch({
      mode: "standalone",
      lspPath: "/custom/my-lsp",
    });
    assert.deepEqual(standalone, {
      mode: "standalone",
      command: "/custom/my-lsp",
      args: [],
    });

    const cli = core.resolveLspLaunch({
      mode: "keel-cli",
      lspPath: "/usr/local/bin/keel-lsp",
      compilerPath: "/usr/local/bin/keel",
    });
    assert.deepEqual(cli, {
      mode: "keel-cli",
      command: "/usr/local/bin/keel",
      args: ["lsp"],
    });
  });

  test("resolveCompilerPath never passes standalone keel-lsp binary to compiler/debugger", () => {
    assert.equal(
      core.resolveCompilerPath({
        lspPath: "/usr/local/bin/keel-lsp",
      }),
      "keel"
    );
    assert.equal(
      core.resolveCompilerPath({
        compilerPath: "${workspaceFolder}/bin/keel",
        lspPath: "/usr/local/bin/keel-lsp",
        workspaceFolder: "/ws",
      }),
      "/ws/bin/keel"
    );
    assert.equal(
      core.resolveCompilerPath({
        lspPath: "/opt/legacy/keel",
      }),
      "/opt/legacy/keel"
    );
    assert.equal(
      core.resolveCompilerPath({
        overridePath: "/explicit/keel",
        debugKeelPath: "/debug/keel",
        compilerPath: "/compiler/keel",
      }),
      "/explicit/keel"
    );
  });

  test("package.json declares decoupled LSP/compiler settings without bumping 1.2.0 yet", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    assert.equal(pkg.version, "1.1.0");
    const props = pkg.contributes.configuration.properties;
    assert.ok(props["keel.compiler.path"]);
    assert.deepEqual(props["keel.lsp.mode"].enum, ["auto", "standalone", "keel-cli"]);
    assert.ok(props["keel.lsp.args"]);
  });

  console.log(`PASS test-lsp-config: ${passed} tests passed`);
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
