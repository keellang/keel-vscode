import * as path from "node:path";

export type DebugPlatform = "darwin" | "linux" | "win32";
export type DebugTargetMode = "auto" | "project" | "file" | "wasm";
export type RequestedBackend =
  | "auto"
  | "lldb-dap"
  | "codelldb"
  | "gdb"
  | "cppdbg"
  | "cppvsdbg";
export type ResolvedBackend = Exclude<RequestedBackend, "auto">;

export interface FileSystemLike {
  exists(filePath: string): boolean;
  readText(filePath: string): string;
}

export interface TargetResolutionInput {
  target?: DebugTargetMode;
  program?: string;
  activeFile?: string;
  workspaceFolder?: string;
  outputPath?: string;
  buildOutputDir?: string;
  platform: DebugPlatform;
  fs: FileSystemLike;
}

export interface ResolvedTarget {
  kind: "project" | "file";
  sourcePath: string;
  projectRoot: string;
  outputPath: string;
  packageName?: string;
  dsymPath?: string;
}

export interface BuildCommandSpec {
  command: string;
  args: string[];
  cwd: string;
}

export interface BackendAvailability {
  codelldb?: boolean;
  lldbDapPath?: string;
  gdbPath?: string;
  gdbSupportsDap?: boolean;
  cpptools?: boolean;
}

export interface BackendSelection {
  backend: ResolvedBackend;
  mode: "direct-dap" | "delegate";
  adapterCommand?: string;
  adapterArgs?: string[];
  miDebuggerPath?: string;
  warning?: string;
}

export interface LaunchTranslationInput {
  name: string;
  program: string;
  args?: string[];
  cwd: string;
  env?: Record<string, string | null | undefined>;
  stopOnEntry?: boolean;
}

export interface DirectDapLaunchConfig {
  mode: "direct-dap";
  config: {
    type: "keel";
    request: "launch";
    name: string;
    program: string;
    args: string[];
    cwd: string;
    env: Record<string, string>;
    stopOnEntry: boolean;
    stopAtBeginningOfMainSubprogram?: boolean;
    __keelBackend: "lldb-dap" | "gdb";
    __keelAdapterCommand: string;
    __keelAdapterArgs: string[];
  };
}

export interface DelegatedLaunchConfig {
  mode: "delegate";
  config: {
    type: "lldb" | "cppdbg" | "cppvsdbg";
    request: "launch";
    name: string;
    program: string;
    args: string[];
    cwd: string;
    stopOnEntry: boolean;
    env?: Record<string, string>;
    environment?: Array<{ name: string; value: string }>;
    MIMode?: "gdb";
    miDebuggerPath?: string;
  };
}

export type TranslatedLaunch = DirectDapLaunchConfig | DelegatedLaunchConfig;

function pathLibFor(platform: DebugPlatform): typeof path.posix | typeof path.win32 {
  return platform === "win32" ? path.win32 : path.posix;
}

export function ensureExecutableExtension(
  outputPath: string,
  platform: DebugPlatform
): string {
  if (platform !== "win32") {
    return outputPath;
  }
  return outputPath.toLowerCase().endsWith(".exe") ? outputPath : `${outputPath}.exe`;
}

export function parsePackageNameFromManifest(manifestContent: string): string | undefined {
  const inPackageSection = manifestContent.match(
    /^\s*\[package\][\s\S]*?^\s*name\s*=\s*["']([^"']+)["']/m
  );
  if (inPackageSection?.[1]) {
    return inPackageSection[1].trim();
  }
  const topLevel = manifestContent.match(/^\s*name\s*=\s*["']([^"']+)["']/m);
  return topLevel?.[1]?.trim();
}

export function findEnclosingProjectRoot(
  startPath: string,
  fs: FileSystemLike,
  platform: DebugPlatform
): string | undefined {
  const p = pathLibFor(platform);
  if (!startPath) {
    return undefined;
  }
  let current = p.extname(startPath).toLowerCase() === ".keel" ? p.dirname(startPath) : startPath;
  while (true) {
    const manifest = p.join(current, "keel.toml");
    if (fs.exists(manifest)) {
      return current;
    }
    const parent = p.dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

export function resolveKeelVariables(
  rawValue: string,
  workspaceFolder?: string,
  activeFile?: string
): string {
  let result = rawValue;
  if (workspaceFolder) {
    result = result.replaceAll("${workspaceFolder}", workspaceFolder);
  }
  if (activeFile) {
    result = result.replaceAll("${file}", activeFile);
  }
  return result;
}

export function resolveTarget(input: TargetResolutionInput): ResolvedTarget {
  const { platform, fs } = input;
  const p = pathLibFor(platform);
  const mode = input.target ?? "auto";

  if (mode === "wasm") {
    throw new Error(
      "WASM debugging is not supported yet (Phase 1 supports native Keel debugging via -g)."
    );
  }

  const candidatePath = input.program?.trim() || input.activeFile?.trim() || "";
  const baseSearch = candidatePath || input.workspaceFolder?.trim() || "";

  const computeOutputPath = (defaultDir: string, baseName: string): string => {
    const explicitOut = input.outputPath?.trim();
    if (explicitOut) {
      return ensureExecutableExtension(explicitOut, platform);
    }
    const outDir = input.buildOutputDir?.trim()
      ? resolveKeelVariables(input.buildOutputDir.trim(), input.workspaceFolder, candidatePath)
      : defaultDir;
    return ensureExecutableExtension(p.join(outDir, baseName), platform);
  };

  if (mode === "project" || mode === "auto") {
    const projectRoot = findEnclosingProjectRoot(baseSearch, fs, platform);
    if (projectRoot) {
      const manifestPath = p.join(projectRoot, "keel.toml");
      const manifestText = fs.readText(manifestPath);
      const packageName =
        parsePackageNameFromManifest(manifestText) || p.basename(projectRoot) || "keel_app";
      const outputPath = computeOutputPath(p.join(projectRoot, "target", "debug"), packageName);
      return {
        kind: "project",
        sourcePath: candidatePath || projectRoot,
        projectRoot,
        outputPath,
        packageName,
        dsymPath: platform === "darwin" ? `${outputPath}.dSYM` : undefined,
      };
    }
    if (mode === "project") {
      throw new Error(
        `No keel.toml found above "${baseSearch || "(no active file or workspace)"}". Set "target": "file" to debug a standalone .keel file.`
      );
    }
  }

  const filePath = candidatePath;
  if (!filePath || p.extname(filePath).toLowerCase() !== ".keel") {
    throw new Error(
      'Open a .keel file or specify "program" in launch.json pointing to a .keel file or project directory.'
    );
  }
  const dir = p.dirname(filePath);
  const stem = p.basename(filePath, p.extname(filePath)) || "main";
  const outputPath = computeOutputPath(p.join(dir, "target", "debug"), stem);
  return {
    kind: "file",
    sourcePath: filePath,
    projectRoot: dir,
    outputPath,
    dsymPath: platform === "darwin" ? `${outputPath}.dSYM` : undefined,
  };
}

export function buildDebugCommand(
  target: ResolvedTarget,
  keelPath: string,
  extraBuildArgs: string[] = []
): BuildCommandSpec {
  const executable = keelPath.trim() || "keel";
  if (target.kind === "project") {
    return {
      command: executable,
      args: ["build", "-g", "-p", target.projectRoot, "-o", target.outputPath, ...extraBuildArgs],
      cwd: target.projectRoot,
    };
  }
  return {
    command: executable,
    args: ["--emit-native", target.outputPath, "-g", "--file", target.sourcePath, ...extraBuildArgs],
    cwd: target.projectRoot,
  };
}

export function formatMissingBackendHelp(platform: DebugPlatform): string {
  switch (platform) {
    case "darwin":
      return (
        "No compatible native debugger found on macOS. Install CodeLLDB (vadimcn.vscode-lldb) " +
        "or ensure `lldb-dap` is available via Xcode Command Line Tools (`xcrun -f lldb-dap`) " +
        "or Homebrew LLVM (`brew install llvm`), or configure `keel.debug.lldbDapPath`."
      );
    case "linux":
      return (
        "No compatible native debugger found on Linux. Install CodeLLDB (vadimcn.vscode-lldb), " +
        "`lldb-dap` (LLVM), GDB 14+ (`gdb -i=dap`), or Microsoft C/C++ (ms-vscode.cpptools) with GDB."
      );
    case "win32":
      return (
        "No compatible native debugger found on Windows. Keel `-g` emits DWARF 4 debug info; " +
        "install CodeLLDB (vadimcn.vscode-lldb), LLVM (`lldb-dap.exe`), or GDB (e.g. MSYS2/MinGW). " +
        "You can also set `keel.debug.lldbDapPath` or `keel.debug.gdbPath`."
      );
  }
}

export function selectBackend(
  platform: DebugPlatform,
  requested: RequestedBackend,
  available: BackendAvailability
): BackendSelection {
  const gdbDapReady = Boolean(available.gdbPath && available.gdbSupportsDap !== false);

  if (requested !== "auto") {
    switch (requested) {
      case "codelldb":
        if (!available.codelldb) {
          throw new Error(
            'Debugger backend "codelldb" was requested, but the CodeLLDB extension (vadimcn.vscode-lldb) is not installed.'
          );
        }
        return { backend: "codelldb", mode: "delegate" };

      case "lldb-dap":
        if (!available.lldbDapPath) {
          throw new Error(
            'Debugger backend "lldb-dap" was requested, but no `lldb-dap` executable was found. ' +
              "Install LLVM / Xcode Command Line Tools or set `keel.debug.lldbDapPath`."
          );
        }
        return {
          backend: "lldb-dap",
          mode: "direct-dap",
          adapterCommand: available.lldbDapPath,
          adapterArgs: [],
        };

      case "gdb":
        if (!available.gdbPath) {
          throw new Error(
            'Debugger backend "gdb" was requested, but no `gdb` executable was found. ' +
              "Install GDB 14+ or set `keel.debug.gdbPath`."
          );
        }
        if (available.gdbSupportsDap === false) {
          throw new Error(
            `GDB at "${available.gdbPath}" does not support DAP (\`-i=dap\`, requires GDB 14+). ` +
              'Upgrade GDB, use "cppdbg" with ms-vscode.cpptools, or switch to "lldb-dap" / "codelldb".'
          );
        }
        return {
          backend: "gdb",
          mode: "direct-dap",
          adapterCommand: available.gdbPath,
          adapterArgs: ["-i=dap"],
        };

      case "cppdbg":
        if (!available.cpptools) {
          throw new Error(
            'Debugger backend "cppdbg" was requested, but the Microsoft C/C++ extension (ms-vscode.cpptools) is not installed.'
          );
        }
        return {
          backend: "cppdbg",
          mode: "delegate",
          miDebuggerPath: available.gdbPath,
        };

      case "cppvsdbg":
        if (platform !== "win32") {
          throw new Error('Debugger backend "cppvsdbg" is only supported on Windows.');
        }
        if (!available.cpptools) {
          throw new Error(
            'Debugger backend "cppvsdbg" was requested, but the Microsoft C/C++ extension (ms-vscode.cpptools) is not installed.'
          );
        }
        return {
          backend: "cppvsdbg",
          mode: "delegate",
          warning:
            "Keel `-g` emits DWARF 4 metadata, while `cppvsdbg` expects PDB/CodeView symbols. " +
            "Breakpoints/symbols may be limited; prefer `codelldb`, `lldb-dap`, or `gdb` on Windows.",
        };
    }
  }

  // Platform-aware automatic selection
  if (available.codelldb) {
    return { backend: "codelldb", mode: "delegate" };
  }
  if (available.lldbDapPath) {
    return {
      backend: "lldb-dap",
      mode: "direct-dap",
      adapterCommand: available.lldbDapPath,
      adapterArgs: [],
    };
  }

  if (platform === "linux") {
    if (gdbDapReady && available.gdbPath) {
      return {
        backend: "gdb",
        mode: "direct-dap",
        adapterCommand: available.gdbPath,
        adapterArgs: ["-i=dap"],
      };
    }
    if (available.cpptools) {
      return {
        backend: "cppdbg",
        mode: "delegate",
        miDebuggerPath: available.gdbPath,
      };
    }
  } else if (platform === "win32") {
    if (gdbDapReady && available.gdbPath) {
      return {
        backend: "gdb",
        mode: "direct-dap",
        adapterCommand: available.gdbPath,
        adapterArgs: ["-i=dap"],
      };
    }
    if (available.cpptools && available.gdbPath) {
      return {
        backend: "cppdbg",
        mode: "delegate",
        miDebuggerPath: available.gdbPath,
      };
    }
    if (available.cpptools) {
      return {
        backend: "cppvsdbg",
        mode: "delegate",
        warning:
          "Fell back to `cppvsdbg` because no DWARF-capable debugger (`codelldb`, `lldb-dap`, or `gdb`) was found. " +
          "Keel `-g` emits DWARF 4 metadata while `cppvsdbg` expects PDB/CodeView; install CodeLLDB or LLVM `lldb-dap` for full symbol support.",
      };
    }
  }

  throw new Error(formatMissingBackendHelp(platform));
}

export function sanitizeEnv(
  env?: Record<string, string | null | undefined>
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!env) {
    return out;
  }
  for (const [k, v] of Object.entries(env)) {
    if (typeof v === "string") {
      out[k] = v;
    }
  }
  return out;
}

export function translateLaunch(
  selection: BackendSelection,
  input: LaunchTranslationInput
): TranslatedLaunch {
  const env = sanitizeEnv(input.env);
  const args = input.args ? [...input.args] : [];
  const stopOnEntry = Boolean(input.stopOnEntry);

  if (selection.mode === "direct-dap") {
    const adapterCommand = selection.adapterCommand;
    if (!adapterCommand) {
      throw new Error(`Missing adapter executable for backend "${selection.backend}".`);
    }
    const backend = selection.backend as "lldb-dap" | "gdb";
    return {
      mode: "direct-dap",
      config: {
        type: "keel",
        request: "launch",
        name: input.name,
        program: input.program,
        args,
        cwd: input.cwd,
        env,
        stopOnEntry,
        ...(backend === "gdb" ? { stopAtBeginningOfMainSubprogram: stopOnEntry } : {}),
        __keelBackend: backend,
        __keelAdapterCommand: adapterCommand,
        __keelAdapterArgs: selection.adapterArgs ? [...selection.adapterArgs] : [],
      },
    };
  }

  if (selection.backend === "codelldb") {
    return {
      mode: "delegate",
      config: {
        type: "lldb",
        request: "launch",
        name: input.name,
        program: input.program,
        args,
        cwd: input.cwd,
        env,
        stopOnEntry,
      },
    };
  }

  const environment = Object.entries(env).map(([name, value]) => ({ name, value }));
  if (selection.backend === "cppdbg") {
    return {
      mode: "delegate",
      config: {
        type: "cppdbg",
        request: "launch",
        name: input.name,
        program: input.program,
        args,
        cwd: input.cwd,
        environment,
        stopOnEntry,
        MIMode: "gdb",
        ...(selection.miDebuggerPath ? { miDebuggerPath: selection.miDebuggerPath } : {}),
      },
    };
  }

  return {
    mode: "delegate",
    config: {
      type: "cppvsdbg",
      request: "launch",
      name: input.name,
      program: input.program,
      args,
      cwd: input.cwd,
      environment,
      stopOnEntry,
    },
  };
}
