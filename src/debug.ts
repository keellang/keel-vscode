import * as fs from "node:fs";
import * as path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import * as vscode from "vscode";
import {
  BackendAvailability,
  DebugPlatform,
  DebugTargetMode,
  RequestedBackend,
  buildDebugCommand,
  resolveKeelVariables,
  resolveTarget,
  selectBackend,
  translateLaunch,
} from "./debugCore";
import { resolveCompilerPath } from "./lspCore";

function currentPlatform(): DebugPlatform {
  if (process.platform === "darwin" || process.platform === "win32") {
    return process.platform;
  }
  return "linux";
}

function isExecutableFile(candidate: string | undefined): string | undefined {
  if (!candidate) {
    return undefined;
  }
  const trimmed = candidate.trim();
  if (!trimmed) {
    return undefined;
  }
  return fs.existsSync(trimmed) ? trimmed : undefined;
}

function findOnPath(command: string): string | undefined {
  try {
    const locator = process.platform === "win32" ? "where.exe" : "which";
    const out = execFileSync(locator, [command], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    });
    const first = out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);
    return first || undefined;
  } catch {
    return undefined;
  }
}

function findMacLldbDap(): string | undefined {
  for (const name of ["lldb-dap", "lldb-vscode"]) {
    const found = findOnPath(name);
    if (found) {
      return found;
    }
  }
  for (const tool of ["lldb-dap", "lldb-vscode"]) {
    try {
      const resolved = execFileSync("xcrun", ["-f", tool], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 5000,
      }).trim();
      if (resolved && fs.existsSync(resolved)) {
        return resolved;
      }
    } catch {
      // ignore missing Xcode tool
    }
  }
  for (const candidate of [
    "/opt/homebrew/opt/llvm/bin/lldb-dap",
    "/usr/local/opt/llvm/bin/lldb-dap",
  ]) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function findWindowsLldbDap(): string | undefined {
  const onPath = findOnPath("lldb-dap.exe") || findOnPath("lldb-dap");
  if (onPath) {
    return onPath;
  }
  const candidates = [
    "C:\\Program Files\\LLVM\\bin\\lldb-dap.exe",
    path.join(process.env.LOCALAPPDATA || "", "Programs", "LLVM", "bin", "lldb-dap.exe"),
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function detectLldbDap(
  platform: DebugPlatform,
  configuredPath?: string
): string | undefined {
  if (configuredPath) {
    return isExecutableFile(configuredPath) || findOnPath(configuredPath);
  }
  if (platform === "darwin") {
    return findMacLldbDap();
  }
  if (platform === "win32") {
    return findWindowsLldbDap();
  }
  return findOnPath("lldb-dap") || findOnPath("lldb-vscode");
}

function detectGdb(configuredPath?: string): { path?: string; supportsDap?: boolean } {
  const gdbPath = configuredPath
    ? isExecutableFile(configuredPath) || findOnPath(configuredPath)
    : findOnPath(process.platform === "win32" ? "gdb.exe" : "gdb") || findOnPath("gdb");
  if (!gdbPath) {
    return {};
  }
  try {
    const versionOut = execFileSync(gdbPath, ["--version"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    });
    const m = versionOut.match(/\b(\d+)\.(\d+)/);
    const major = m ? Number.parseInt(m[1], 10) : 0;
    return { path: gdbPath, supportsDap: major >= 14 };
  } catch {
    return { path: gdbPath, supportsDap: undefined };
  }
}

function detectAvailability(
  platform: DebugPlatform,
  workspaceFolder: string | undefined,
  explicitDebuggerPath: string | undefined,
  requestedBackend: RequestedBackend
): BackendAvailability {
  const cfg = vscode.workspace.getConfiguration("keel");
  const resolvedExplicit = explicitDebuggerPath
    ? resolveKeelVariables(explicitDebuggerPath, workspaceFolder)
    : undefined;
  const explicitBase = resolvedExplicit ? path.basename(resolvedExplicit).toLowerCase() : "";
  const explicitIsLldb =
    Boolean(resolvedExplicit) &&
    (requestedBackend === "lldb-dap" ||
      (requestedBackend === "auto" && explicitBase.includes("lldb")));
  const explicitIsGdb =
    Boolean(resolvedExplicit) &&
    (requestedBackend === "gdb" ||
      requestedBackend === "cppdbg" ||
      (requestedBackend === "auto" && explicitBase.includes("gdb")));
  const configuredLldb = explicitIsLldb
    ? resolvedExplicit!
    : resolveKeelVariables(cfg.get<string>("debug.lldbDapPath", ""), workspaceFolder);
  const configuredGdb = explicitIsGdb
    ? resolvedExplicit!
    : resolveKeelVariables(cfg.get<string>("debug.gdbPath", ""), workspaceFolder);

  const gdb = detectGdb(configuredGdb || undefined);
  return {
    codelldb: Boolean(vscode.extensions.getExtension("vadimcn.vscode-lldb")),
    lldbDapPath: detectLldbDap(platform, configuredLldb || undefined),
    gdbPath: gdb.path,
    gdbSupportsDap: gdb.supportsDap,
    cpptools: Boolean(vscode.extensions.getExtension("ms-vscode.cpptools")),
  };
}

function runKeelBuild(
  command: string,
  args: string[],
  cwd: string,
  channel: vscode.OutputChannel
): Promise<void> {
  return new Promise((resolve, reject) => {
    channel.appendLine(`[keel-debug] $ ${command} ${args.join(" ")}`);
    const child = spawn(command, args, { cwd, windowsHide: true });
    child.stdout.on("data", (chunk: Buffer) => channel.append(chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => channel.append(chunk.toString("utf8")));
    child.on("error", (err) => {
      reject(
        new Error(
          `Failed to run Keel compiler "${command}": ${err.message}. Check \`keel.debug.keelPath\` or \`keel.lsp.path\`.`
        )
      );
    });
    child.on("close", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(
          new Error(
            `Keel debug build failed (exit code ${code ?? "unknown"}). See the "Keel Debugger" output channel for details.`
          )
        );
      }
    });
  });
}

export class KeelDebugConfigurationProvider implements vscode.DebugConfigurationProvider {
  constructor(private readonly outputChannel: vscode.OutputChannel) {}

  provideDebugConfigurations(
    folder?: vscode.WorkspaceFolder
  ): vscode.ProviderResult<vscode.DebugConfiguration[]> {
    const cfg = vscode.workspace.getConfiguration("keel");
    return [
      {
        type: "keel",
        request: "launch",
        name: "Debug Keel",
        target: "auto",
        backend: cfg.get<RequestedBackend>("debug.backend", "auto"),
        args: [],
        cwd: folder ? "${workspaceFolder}" : undefined,
        stopOnEntry: cfg.get<boolean>("debug.stopOnEntry", false),
      },
    ];
  }

  resolveDebugConfiguration(
    _folder: vscode.WorkspaceFolder | undefined,
    config: vscode.DebugConfiguration
  ): vscode.ProviderResult<vscode.DebugConfiguration> {
    if (!config.type && !config.request && !config.name) {
      const editor = vscode.window.activeTextEditor;
      if (editor && editor.document.languageId === "keel") {
        config.type = "keel";
        config.name = "Debug Keel";
        config.request = "launch";
        config.target = "auto";
        config.program = "${file}";
      }
    }
    if (config.target === "wasm") {
      void vscode.window.showErrorMessage(
        "WASM debugging is not supported yet (Phase 1 supports native Keel debugging via -g)."
      );
      return undefined;
    }
    return config;
  }

  async resolveDebugConfigurationWithSubstitutedVariables(
    folder: vscode.WorkspaceFolder | undefined,
    config: vscode.DebugConfiguration
  ): Promise<vscode.DebugConfiguration | undefined> {
    const platform = currentPlatform();
    const cfg = vscode.workspace.getConfiguration("keel");
    const workspaceFolder =
      folder?.uri.fsPath || vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    const activeFile = vscode.window.activeTextEditor?.document.uri.fsPath;

    try {
      const requestedTarget = (config.target as DebugTargetMode | undefined) ?? "auto";
      const target = resolveTarget({
        target: requestedTarget,
        program: typeof config.program === "string" ? config.program : undefined,
        activeFile,
        workspaceFolder,
        outputPath: typeof config.outputPath === "string" ? config.outputPath : undefined,
        buildOutputDir: cfg.get<string>("debug.buildOutputDir", ""),
        platform,
        fs: {
          exists: (p) => fs.existsSync(p),
          readText: (p) => fs.readFileSync(p, "utf8"),
        },
      });

      const keelPath = resolveCompilerPath({
        overridePath: typeof config.keelPath === "string" ? config.keelPath : undefined,
        debugKeelPath: cfg.get<string>("debug.keelPath", ""),
        compilerPath: cfg.get<string>("compiler.path", ""),
        lspPath: cfg.get<string>("lsp.path", ""),
        workspaceFolder,
        activeFile,
      });

      const requestedBackend =
        (config.backend as RequestedBackend | undefined) ??
        cfg.get<RequestedBackend>("debug.backend", "auto");
      const explicitDebuggerPath =
        typeof config.debuggerPath === "string" && config.debuggerPath.trim()
          ? config.debuggerPath.trim()
          : undefined;

      const availability = detectAvailability(
        platform,
        workspaceFolder,
        explicitDebuggerPath,
        requestedBackend
      );
      const selection = selectBackend(platform, requestedBackend, availability);

      this.outputChannel.show(true);
      if (selection.warning) {
        this.outputChannel.appendLine(`[keel-debug] Warning: ${selection.warning}`);
        void vscode.window.showWarningMessage(selection.warning);
      }

      fs.mkdirSync(path.dirname(target.outputPath), { recursive: true });
      const buildArgs = Array.isArray(config.buildArgs)
        ? config.buildArgs.filter((x): x is string => typeof x === "string")
        : [];
      const buildSpec = buildDebugCommand(target, keelPath, buildArgs);
      await runKeelBuild(buildSpec.command, buildSpec.args, buildSpec.cwd, this.outputChannel);

      if (target.dsymPath && fs.existsSync(target.dsymPath)) {
        this.outputChannel.appendLine(`[keel-debug] Using macOS dSYM bundle: ${target.dsymPath}`);
      }

      const programArgs = Array.isArray(config.args)
        ? config.args.filter((x): x is string => typeof x === "string")
        : [];
      const cwd =
        (typeof config.cwd === "string" && config.cwd.trim()) || target.projectRoot;
      const stopOnEntry =
        typeof config.stopOnEntry === "boolean"
          ? config.stopOnEntry
          : cfg.get<boolean>("debug.stopOnEntry", false);

      const translated = translateLaunch(selection, {
        name: typeof config.name === "string" && config.name ? config.name : "Debug Keel",
        program: target.outputPath,
        args: programArgs,
        cwd,
        env:
          config.env && typeof config.env === "object"
            ? (config.env as Record<string, string | null | undefined>)
            : undefined,
        stopOnEntry,
      });

      this.outputChannel.appendLine(
        `[keel-debug] Launching "${target.outputPath}" via ${selection.backend} (${selection.mode}).`
      );

      if (translated.mode === "delegate") {
        await vscode.debug.startDebugging(folder, translated.config);
        return undefined;
      }

      return translated.config;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.outputChannel.appendLine(`[keel-debug] Error: ${msg}`);
      void vscode.window.showErrorMessage(`Keel Debugger: ${msg}`);
      return undefined;
    }
  }
}

export class KeelDebugAdapterDescriptorFactory implements vscode.DebugAdapterDescriptorFactory {
  createDebugAdapterDescriptor(
    session: vscode.DebugSession
  ): vscode.ProviderResult<vscode.DebugAdapterDescriptor> {
    const command = session.configuration.__keelAdapterCommand as string | undefined;
    const args = (session.configuration.__keelAdapterArgs as string[] | undefined) ?? [];
    if (!command) {
      return undefined;
    }
    return new vscode.DebugAdapterExecutable(command, args);
  }
}
