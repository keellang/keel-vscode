import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { substituteWorkspaceVars } from "./lspCore";

export interface ResolveFmtInput {
  fmtPath?: string;
  compilerPath?: string;
  lspPath?: string;
  standaloneLspPath?: string;
  workspaceFolder?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  homeDir?: string;
  pathExists?(filePath: string): boolean;
}

export interface FormatDocumentInput {
  args?: string[];
  command: string;
  source: string;
  cwd?: string;
  timeoutMs?: number;
}

export type FormatDocumentResult =
  | { ok: true; formatted: string }
  | { ok: false; error: string };

function executableCandidates(command: string, platform: NodeJS.Platform): string[] {
  if (!command.trim()) return [];
  if (platform !== "win32" || /\.(exe|cmd|bat)$/i.test(command)) return [command];
  return [command, `${command}.exe`, `${command}.cmd`, `${command}.bat`];
}

export function resolveFmtCommand(input: ResolveFmtInput = {}): string {
  const platform = input.platform ?? process.platform;
  const env = input.env ?? process.env;
  const homeDir = input.homeDir ?? os.homedir();
  const exists = input.pathExists ?? fs.existsSync;
  const workspaceFolder = input.workspaceFolder;
  const resolve = (raw: string) => substituteWorkspaceVars(raw, workspaceFolder);
  const findExisting = (raw: string): string | undefined => {
    for (const candidate of executableCandidates(resolve(raw), platform)) {
      if (candidate.includes("/") || candidate.includes("\\")) {
        if (exists(candidate)) return candidate;
      } else {
        return candidate;
      }
    }
    return undefined;
  };

  const explicit = input.fmtPath?.trim();
  if (explicit) {
    return findExisting(explicit) ?? resolve(explicit);
  }

  const platPath = platform === "win32" ? path.win32 : path.posix;
  const keelHome = env.KEEL_HOME?.trim() || platPath.join(homeDir, ".keel");
  const homeBinary = platPath.join(keelHome, "bin", "keel-fmt");
  for (const candidate of executableCandidates(homeBinary, platform)) {
    if (exists(candidate)) return candidate;
  }

  for (const raw of [input.compilerPath, input.lspPath, input.standaloneLspPath]) {
    if (!raw?.trim()) continue;
    const resolved = resolve(raw);
    if (!resolved.includes("/") && !resolved.includes("\\")) continue;
    const sibling = platPath.join(platPath.dirname(resolved), "keel-fmt");
    for (const candidate of executableCandidates(sibling, platform)) {
      if (exists(candidate)) return candidate;
    }
  }

  return platform === "win32" ? "keel-fmt.exe" : "keel-fmt";
}

export function formatDocument(input: FormatDocumentInput): Promise<FormatDocumentResult> {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(input.command, input.args ?? ["--stdin"], {
        cwd: input.cwd,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (error) {
      resolve({ ok: false, error: errorMessage(error) });
      return;
    }

    let stdout = "";
    let stderr = "";
    let settled = false;
    const timeoutMs = input.timeoutMs ?? 10000;
    const finish = (result: FormatDocumentResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill();
      finish({ok:false, error:`keel-fmt timed out after ${timeoutMs}ms`});
    }, timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", (error) => finish({ok:false, error:errorMessage(error)}));
    child.on("close", (code) => {
      if (code === 0) finish({ok:true, formatted:stdout});
      else finish({ok:false, error:stderr.trim() || `exit code ${code ?? "unknown"}`});
    });
    child.stdin.end(input.source);
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}