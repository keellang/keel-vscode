import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = process.cwd();
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "keel-vscode-debug-test-"));

function makeFakeFs(entries, platform) {
  const p = platform === "win32" ? path.win32 : path.posix;
  const map = new Map();
  for (const [k, v] of Object.entries(entries)) {
    map.set(p.normalize(k), v);
  }
  return {
    exists: (filePath) => map.has(p.normalize(filePath)),
    readText: (filePath) => {
      const hit = map.get(p.normalize(filePath));
      if (hit === undefined) {
        throw new Error(`ENOENT: ${filePath}`);
      }
      return hit;
    },
  };
}

try {
  execFileSync(
    process.execPath,
    [
      path.join(root, "node_modules", "typescript", "bin", "tsc"),
      "src/debugCore.ts",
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

  const core = require(path.join(tempDir, "debugCore.js"));
  let passed = 0;
  const test = (name, fn) => {
    fn();
    passed += 1;
  };

  test("project target detected from nested .keel file on Linux", () => {
    const fakeFs = makeFakeFs({ "/ws/app/keel.toml": '[package]\nname = "demo_app"\n' }, "linux");
    const target = core.resolveTarget({
      target: "auto",
      program: "/ws/app/src/main.keel",
      workspaceFolder: "/ws",
      platform: "linux",
      fs: fakeFs,
    });
    assert.equal(target.kind, "project");
    assert.equal(target.projectRoot, "/ws/app");
    assert.equal(target.packageName, "demo_app");
    assert.equal(target.outputPath, "/ws/app/target/debug/demo_app");
    assert.equal(target.dsymPath, undefined);
    const cmd = core.buildDebugCommand(target, "keel", ["--no-cache"]);
    assert.deepEqual(cmd, {
      command: "keel",
      args: ["build", "-g", "-p", "/ws/app", "-o", "/ws/app/target/debug/demo_app", "--no-cache"],
      cwd: "/ws/app",
    });
  });

  test("macOS project target preserves sibling .dSYM path", () => {
    const fakeFs = makeFakeFs({ "/Users/dev/app/keel.toml": 'name = "mac_demo"\n' }, "darwin");
    const target = core.resolveTarget({
      target: "project",
      activeFile: "/Users/dev/app/src/main.keel",
      platform: "darwin",
      fs: fakeFs,
    });
    assert.equal(target.outputPath, "/Users/dev/app/target/debug/mac_demo");
    assert.equal(target.dsymPath, "/Users/dev/app/target/debug/mac_demo.dSYM");
  });

  test("explicit target=file overrides enclosing keel.toml", () => {
    const fakeFs = makeFakeFs({ "/ws/app/keel.toml": 'name = "demo"\n' }, "linux");
    const target = core.resolveTarget({
      target: "file",
      program: "/ws/app/examples/one.keel",
      workspaceFolder: "/ws/app",
      platform: "linux",
      fs: fakeFs,
    });
    assert.equal(target.kind, "file");
    assert.equal(target.sourcePath, "/ws/app/examples/one.keel");
    assert.equal(target.outputPath, "/ws/app/examples/target/debug/one");
    const cmd = core.buildDebugCommand(target, "/usr/local/bin/keel");
    assert.deepEqual(cmd.args, [
      "--emit-native",
      "/ws/app/examples/target/debug/one",
      "-g",
      "--file",
      "/ws/app/examples/one.keel",
    ]);
  });

  test("Windows standalone file appends .exe to default and explicit outputPath", () => {
    const fakeFs = makeFakeFs({}, "win32");
    const t1 = core.resolveTarget({
      target: "auto",
      program: "D:\\work\\hello.keel",
      platform: "win32",
      fs: fakeFs,
    });
    assert.equal(t1.kind, "file");
    assert.equal(t1.outputPath, "D:\\work\\target\\debug\\hello.exe");

    const t2 = core.resolveTarget({
      target: "file",
      program: "D:\\work\\hello.keel",
      outputPath: "D:\\out\\custom_bin",
      platform: "win32",
      fs: fakeFs,
    });
    assert.equal(t2.outputPath, "D:\\out\\custom_bin.exe");
  });

  test("buildOutputDir supports ${workspaceFolder} substitution", () => {
    const fakeFs = makeFakeFs({ "/repo/pkg/keel.toml": 'name = "cli"\n' }, "linux");
    const target = core.resolveTarget({
      target: "project",
      activeFile: "/repo/pkg/main.keel",
      workspaceFolder: "/repo",
      buildOutputDir: "${workspaceFolder}/build/dbg",
      platform: "linux",
      fs: fakeFs,
    });
    assert.equal(target.outputPath, "/repo/build/dbg/cli");
  });

  test("target=project without keel.toml throws actionable error", () => {
    const fakeFs = makeFakeFs({}, "linux");
    assert.throws(
      () =>
        core.resolveTarget({
          target: "project",
          program: "/tmp/orphan.keel",
          platform: "linux",
          fs: fakeFs,
        }),
      /No keel\.toml found/
    );
  });

  test("target=wasm is rejected clearly in Phase 1", () => {
    const fakeFs = makeFakeFs({}, "linux");
    assert.throws(
      () =>
        core.resolveTarget({
          target: "wasm",
          program: "/tmp/a.keel",
          platform: "linux",
          fs: fakeFs,
        }),
      /WASM debugging is not supported/
    );
  });

  test("macOS auto backend selection: codelldb -> lldb-dap -> helpful error", () => {
    assert.equal(
      core.selectBackend("darwin", "auto", { codelldb: true, lldbDapPath: "/usr/bin/lldb-dap" })
        .backend,
      "codelldb"
    );
    const lldb = core.selectBackend("darwin", "auto", { lldbDapPath: "/opt/llvm/bin/lldb-dap" });
    assert.equal(lldb.backend, "lldb-dap");
    assert.equal(lldb.mode, "direct-dap");
    assert.equal(lldb.adapterCommand, "/opt/llvm/bin/lldb-dap");
    assert.throws(() => core.selectBackend("darwin", "auto", { gdbPath: "/usr/bin/gdb" }), /Xcode|Homebrew/);
  });

  test("Linux auto backend selection: codelldb -> lldb-dap -> gdb DAP -> cppdbg", () => {
    assert.equal(
      core.selectBackend("linux", "auto", {
        lldbDapPath: "/usr/bin/lldb-dap",
        gdbPath: "/usr/bin/gdb",
        gdbSupportsDap: true,
      }).backend,
      "lldb-dap"
    );
    const gdb = core.selectBackend("linux", "auto", {
      gdbPath: "/usr/bin/gdb",
      gdbSupportsDap: true,
    });
    assert.equal(gdb.backend, "gdb");
    assert.deepEqual(gdb.adapterArgs, ["-i=dap"]);

    const cppdbg = core.selectBackend("linux", "auto", {
      gdbPath: "/usr/bin/gdb",
      gdbSupportsDap: false,
      cpptools: true,
    });
    assert.equal(cppdbg.backend, "cppdbg");
    assert.equal(cppdbg.mode, "delegate");
    assert.equal(cppdbg.miDebuggerPath, "/usr/bin/gdb");
  });

  test("Windows auto backend selection prefers DWARF backends and warns on cppvsdbg fallback", () => {
    const lldb = core.selectBackend("win32", "auto", {
      lldbDapPath: "C:\\Program Files\\LLVM\\bin\\lldb-dap.exe",
      cpptools: true,
    });
    assert.equal(lldb.backend, "lldb-dap");
    assert.equal(lldb.warning, undefined);

    const cppdbg = core.selectBackend("win32", "auto", {
      gdbPath: "C:\\msys64\\ucrt64\\bin\\gdb.exe",
      gdbSupportsDap: false,
      cpptools: true,
    });
    assert.equal(cppdbg.backend, "cppdbg");

    const vs = core.selectBackend("win32", "auto", { cpptools: true });
    assert.equal(vs.backend, "cppvsdbg");
    assert.match(vs.warning || "", /DWARF 4.*PDB\/CodeView/);

    assert.throws(() => core.selectBackend("win32", "auto", {}), /DWARF 4/);
  });

  test("explicit gdb without DAP support rejects cleanly", () => {
    assert.throws(
      () => core.selectBackend("linux", "gdb", { gdbPath: "/usr/bin/gdb", gdbSupportsDap: false }),
      /does not support DAP/
    );
  });

  test("explicit cppvsdbg rejected on non-Windows", () => {
    assert.throws(
      () => core.selectBackend("linux", "cppvsdbg", { cpptools: true }),
      /only supported on Windows/
    );
  });

  test("translateLaunch preserves program args separately from DAP adapter args", () => {
    const selLldb = core.selectBackend("darwin", "lldb-dap", { lldbDapPath: "/usr/bin/lldb-dap" });
    const lldbLaunch = core.translateLaunch(selLldb, {
      name: "Debug App",
      program: "/tmp/app",
      args: ["--flag", "val"],
      cwd: "/tmp",
      env: { KEEP: "1", DROP: null },
      stopOnEntry: true,
    });
    assert.equal(lldbLaunch.mode, "direct-dap");
    assert.equal(lldbLaunch.config.type, "keel");
    assert.deepEqual(lldbLaunch.config.args, ["--flag", "val"]);
    assert.deepEqual(lldbLaunch.config.env, { KEEP: "1" });
    assert.equal(lldbLaunch.config.__keelAdapterCommand, "/usr/bin/lldb-dap");
    assert.deepEqual(lldbLaunch.config.__keelAdapterArgs, []);

    const selGdb = core.selectBackend("linux", "gdb", { gdbPath: "/usr/bin/gdb", gdbSupportsDap: true });
    const gdbLaunch = core.translateLaunch(selGdb, {
      name: "Debug GDB",
      program: "/tmp/app",
      args: ["arg1"],
      cwd: "/tmp",
      env: { FOO: "bar" },
      stopOnEntry: true,
    });
    assert.equal(gdbLaunch.mode, "direct-dap");
    assert.equal(gdbLaunch.config.type, "keel");
    assert.deepEqual(gdbLaunch.config.args, ["arg1"]);
    assert.deepEqual(gdbLaunch.config.__keelAdapterArgs, ["-i=dap"]);
    assert.equal(gdbLaunch.config.stopAtBeginningOfMainSubprogram, true);
  });

  test("translateLaunch formats delegated configs for codelldb, cppdbg, and cppvsdbg", () => {
    const input = {
      name: "Run",
      program: "D:\\app\\demo.exe",
      args: ["a", "b"],
      cwd: "D:\\app",
      env: { X: "1", Y: "2" },
      stopOnEntry: false,
    };

    const cl = core.translateLaunch({ backend: "codelldb", mode: "delegate" }, input);
    assert.equal(cl.mode, "delegate");
    assert.equal(cl.config.type, "lldb");
    assert.deepEqual(cl.config.env, { X: "1", Y: "2" });
    assert.equal(cl.config.environment, undefined);

    const cd = core.translateLaunch(
      { backend: "cppdbg", mode: "delegate", miDebuggerPath: "/usr/bin/gdb" },
      input
    );
    assert.equal(cd.config.type, "cppdbg");
    assert.equal(cd.config.MIMode, "gdb");
    assert.equal(cd.config.miDebuggerPath, "/usr/bin/gdb");
    assert.deepEqual(cd.config.environment, [
      { name: "X", value: "1" },
      { name: "Y", value: "2" },
    ]);
    assert.equal(cd.config.env, undefined);

    const vs = core.translateLaunch({ backend: "cppvsdbg", mode: "delegate" }, input);
    assert.equal(vs.config.type, "cppvsdbg");
    assert.deepEqual(vs.config.environment, [
      { name: "X", value: "1" },
      { name: "Y", value: "2" },
    ]);
  });

  test("package.json contributions and activation events are well-formed", () => {
    const raw = fs.readFileSync(path.join(root, "package.json"), "utf8");
    assert.ok(!raw.startsWith("\uFEFF"), "package.json must not have UTF-8 BOM");
    const pkg = JSON.parse(raw);
    assert.ok(pkg.categories.includes("Debuggers"));
    assert.ok(pkg.activationEvents.includes("onDebugInitialConfigurations"));
    assert.ok(pkg.activationEvents.includes("onDebugResolve:keel"));
    assert.ok(pkg.contributes.breakpoints.some((b) => b.language === "keel"));
    const dbg = pkg.contributes.debuggers.find((d) => d.type === "keel");
    assert.ok(dbg, "expected keel debugger contribution");
    assert.deepEqual(dbg.languages, ["keel"]);
    assert.ok(dbg.configurationAttributes.launch.properties.program);
    assert.ok(dbg.configurationAttributes.launch.properties.backend);
    assert.ok(pkg.contributes.configuration.properties["keel.debug.backend"]);
    assert.ok(pkg.contributes.configuration.properties["keel.debug.lldbDapPath"]);
    assert.ok(pkg.contributes.configuration.properties["keel.debug.gdbPath"]);
  });

  console.log(`PASS test-debug: ${passed} tests passed`);
} finally {
  fs.rmSync(tempDir, { recursive: true, force: true });
}
