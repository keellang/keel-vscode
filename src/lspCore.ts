import * as path from "node:path";

export type LspLaunchMode = "auto" | "standalone" | "keel-cli";

export interface LspLaunchInput {
  mode?: LspLaunchMode;
  lspPath?: string;
  lspArgs?: string[];
  compilerPath?: string;
  workspaceFolder?: string;
  standaloneOnPath?: string;
  platform?: "darwin" | "linux" | "win32";
}

export interface ResolvedLspLaunch {
  mode: "standalone" | "keel-cli";
  command: string;
  args: string[];
}

export interface CompilerPathInput {
  overridePath?: string;
  debugKeelPath?: string;
  compilerPath?: string;
  lspPath?: string;
  workspaceFolder?: string;
  activeFile?: string;
}

export function substituteWorkspaceVars(
  rawValue: string,
  workspaceFolder?: string,
  activeFile?: string
): string {
  let out = rawValue;
  if (workspaceFolder) {
    out = out.replaceAll("${workspaceFolder}", workspaceFolder);
  }
  if (activeFile) {
    out = out.replaceAll("${file}", activeFile);
  }
  return out;
}

export function isStandaloneLspBinaryName(commandPath: string): boolean {
  const normalized = commandPath.trim().replaceAll("\\", "/");
  if (!normalized) {
    return false;
  }
  const base = path.posix.basename(normalized).toLowerCase();
  const stem = base.endsWith(".exe") ? base.slice(0, -4) : base;
  return stem === "keel-lsp" || stem === "keel_lsp";
}

export function resolveLspLaunch(input: LspLaunchInput): ResolvedLspLaunch {
  const mode = input.mode ?? "auto";
  const extraArgs = (input.lspArgs ?? []).filter((a) => typeof a === "string" && a.length > 0);
  const rawLspPath = (input.lspPath ?? "").trim();
  const rawCompilerPath = (input.compilerPath ?? "").trim() || "keel";

  const resolvedLspPath = rawLspPath
    ? substituteWorkspaceVars(rawLspPath, input.workspaceFolder)
    : "";
  const resolvedCompilerPath = substituteWorkspaceVars(rawCompilerPath, input.workspaceFolder);

  if (mode === "standalone") {
    const command = resolvedLspPath || input.standaloneOnPath || "keel-lsp";
    return {
      mode: "standalone",
      command,
      args: [...extraArgs],
    };
  }

  if (mode === "keel-cli") {
    const command =
      resolvedLspPath && !isStandaloneLspBinaryName(resolvedLspPath)
        ? resolvedLspPath
        : resolvedCompilerPath;
    return {
      mode: "keel-cli",
      command,
      args: ["lsp", ...extraArgs],
    };
  }

  // Auto mode:
  // 1. Explicit `keel.lsp.path` wins; infer standalone vs bundled CLI from binary name.
  if (resolvedLspPath) {
    if (isStandaloneLspBinaryName(resolvedLspPath)) {
      return {
        mode: "standalone",
        command: resolvedLspPath,
        args: [...extraArgs],
      };
    }
    return {
      mode: "keel-cli",
      command: resolvedLspPath,
      args: ["lsp", ...extraArgs],
    };
  }

  // 2. Otherwise prefer standalone `keel-lsp` on PATH when available.
  if (input.standaloneOnPath) {
    return {
      mode: "standalone",
      command: input.standaloneOnPath,
      args: [...extraArgs],
    };
  }

  // 3. Fall back to bundled `keel lsp` via `keel.compiler.path`.
  return {
    mode: "keel-cli",
    command: resolvedCompilerPath,
    args: ["lsp", ...extraArgs],
  };
}

export function resolveCompilerPath(input: CompilerPathInput): string {
  const candidates = [
    input.overridePath,
    input.debugKeelPath,
    input.compilerPath,
    input.lspPath && !isStandaloneLspBinaryName(input.lspPath) ? input.lspPath : undefined,
    "keel",
  ];
  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (trimmed) {
      return substituteWorkspaceVars(trimmed, input.workspaceFolder, input.activeFile);
    }
  }
  return "keel";
}
