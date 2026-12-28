import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import {
  Executable,
  LanguageClient,
  LanguageClientOptions,
  ServerOptions,
} from "vscode-languageclient/node";
import {
  KeelDebugAdapterDescriptorFactory,
  KeelDebugConfigurationProvider,
} from "./debug";
import { LspLaunchMode, resolveLspLaunch } from "./lspCore";
import { formatDocument, resolveFmtCommand } from "./fmtCore";

let client: LanguageClient | undefined;
let fileWatcher: vscode.FileSystemWatcher | undefined;
let outputChannel: vscode.OutputChannel | undefined;
let debugOutputChannel: vscode.OutputChannel | undefined;
let missingBinaryWarned = false;
let fmtProvider: vscode.Disposable | undefined;

function findStandaloneLspOnPath(): string | undefined {
  const locator = process.platform === "win32" ? "where.exe" : "which";
  const candidates = process.platform === "win32" ? ["keel-lsp.exe", "keel-lsp"] : ["keel-lsp"];
  for (const name of candidates) {
    try {
      const out = execFileSync(locator, [name], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 5000,
      });
      const first = out
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find(Boolean);
      if (first) {
        return first;
      }
    } catch {
      // not found on PATH
    }
  }
  return undefined;
}

function isExplicitPathMissing(command: string): boolean {
  const hasSep = command.includes("/") || command.includes("\\");
  if (!hasSep) {
    return false;
  }
  const resolved = path.isAbsolute(command)
    ? command
    : vscode.workspace.workspaceFolders?.[0]
      ? path.resolve(vscode.workspace.workspaceFolders[0].uri.fsPath, command)
      : command;
  return !fs.existsSync(resolved);
}

async function warnMissingBinary(command: string, reason?: string): Promise<void> {
  if (missingBinaryWarned) {
    return;
  }
  missingBinaryWarned = true;
  const detail = reason ? ` (${reason})` : "";
  const choice = await vscode.window.showWarningMessage(
    `Keel v1.2.0 Language Server could not start using "${command}"${detail}. Syntax highlighting and standalone tool guidance remain active.`,
    "Configure keel.lsp.path",
    "Open Keel releases"
  );
  if (choice === "Configure keel.lsp.path") {
    await vscode.commands.executeCommand("workbench.action.openSettings", "keel.lsp.path");
  } else if (choice === "Open Keel releases") {
    await vscode.env.openExternal(vscode.Uri.parse("https://github.com/keellang/keel/releases"));
  }
}

function lspHandlesFormatting(): boolean {
  return client?.initializeResult?.capabilities.documentFormattingProvider === true;
}

function registerFmtProvider(context: vscode.ExtensionContext): void {
  fmtProvider?.dispose();
  fmtProvider = undefined;
  const config = vscode.workspace.getConfiguration("keel");
  const lspEnabled = config.get<boolean>("lsp.enabled", true);
  if (!config.get<boolean>("fmt.enabled", true) || (lspEnabled && lspHandlesFormatting())) {
    return;
  }
  fmtProvider = vscode.languages.registerDocumentFormattingEditProvider("keel", {
    async provideDocumentFormattingEdits(document) {
      const workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri)?.uri.fsPath;
      const command = resolveFmtCommand({
        fmtPath: config.get<string>("fmt.path", ""),
        compilerPath: config.get<string>("compiler.path", ""),
        lspPath: config.get<string>("lsp.path", ""),
        workspaceFolder,
      });
      const result = await formatDocument({
        command,
        cwd: workspaceFolder,
        source: document.getText(),
      });
      if (!result.ok) {
        void vscode.window.showErrorMessage(`Keel formatter failed: ${result.error}`);
        return [];
      }
      const lastLine = Math.max(document.lineCount - 1, 0);
      const end = document.lineAt(lastLine).range.end;
      return [vscode.TextEdit.replace(new vscode.Range(new vscode.Position(0, 0), end), result.formatted)];
    },
  });
  context.subscriptions.push(fmtProvider);
}

async function startClient(context: vscode.ExtensionContext): Promise<void> {
  const config = vscode.workspace.getConfiguration("keel");
  if (!config.get<boolean>("lsp.enabled", true)) {
    outputChannel?.appendLine("[keel-vscode] Language Server disabled via keel.lsp.enabled.");
    return;
  }

  const workspaceFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const mode = config.get<LspLaunchMode>("lsp.mode", "auto");
  const rawLspPath = config.get<string>("lsp.path", "");
  const rawArgs = config.get<string[]>("lsp.args", []);
  const rawCompilerPath = config.get<string>("compiler.path", "");
  const standaloneOnPath =
    mode === "keel-cli" || rawLspPath.trim() ? undefined : findStandaloneLspOnPath();

  const launch = resolveLspLaunch({
    mode,
    lspPath: rawLspPath,
    lspArgs: rawArgs,
    compilerPath: rawCompilerPath,
    workspaceFolder,
    standaloneOnPath,
    platform:
      process.platform === "darwin" || process.platform === "win32" ? process.platform : "linux",
  });

  if (isExplicitPathMissing(launch.command)) {
    outputChannel?.appendLine(`[keel-vscode] Configured executable not found: ${launch.command}`);
    void warnMissingBinary(launch.command, "file not found");
    return;
  }

  const executable: Executable = {
    command: launch.command,
    args: launch.args,
    options: {
      cwd: workspaceFolder,
    },
  };

  const serverOptions: ServerOptions = {
    run: executable,
    debug: executable,
  };

  fileWatcher = vscode.workspace.createFileSystemWatcher("**/{keel.toml,keel.lock,*.keel}");

  const clientOptions: LanguageClientOptions = {
    documentSelector: [
      { scheme: "file", language: "keel" },
      { scheme: "untitled", language: "keel" },
    ],
    synchronize: {
      fileEvents: fileWatcher,
    },
    outputChannel,
    traceOutputChannel: outputChannel,
  };

  const nextClient = new LanguageClient(
    "keel.lsp",
    "Keel Language Server",
    serverOptions,
    clientOptions
  );
  client = nextClient;

  const cmdLine = [launch.command, ...launch.args].join(" ");
  try {
    await nextClient.start();
    missingBinaryWarned = false;
    outputChannel?.appendLine(`[keel-vscode] Started ${launch.mode} LSP: \`${cmdLine}\`.`);
    registerFmtProvider(context);
  } catch (err) {
    client = undefined;
    const msg = err instanceof Error ? err.message : String(err);
    outputChannel?.appendLine(`[keel-vscode] Failed to start \`${cmdLine}\`: ${msg}`);
    void warnMissingBinary(launch.command, msg);
    registerFmtProvider(context);
  }
}

async function stopClient(): Promise<void> {
  if (fileWatcher) {
    fileWatcher.dispose();
    fileWatcher = undefined;
  }
  if (!client) {
    return;
  }
  const active = client;
  client = undefined;
  try {
    await active.stop();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    outputChannel?.appendLine(`[keel-vscode] Error stopping Language Server: ${msg}`);
  }
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  outputChannel = vscode.window.createOutputChannel("Keel Language Server");
  debugOutputChannel = vscode.window.createOutputChannel("Keel Debugger");
  context.subscriptions.push(outputChannel, debugOutputChannel);

  context.subscriptions.push(
    vscode.debug.registerDebugConfigurationProvider(
      "keel",
      new KeelDebugConfigurationProvider(debugOutputChannel)
    ),
    vscode.debug.registerDebugAdapterDescriptorFactory(
      "keel",
      new KeelDebugAdapterDescriptorFactory()
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("keel.formatDocument", async () => {
      await vscode.commands.executeCommand("editor.action.formatDocument");
    }),
    vscode.commands.registerCommand("keel.restartLsp", async () => {
      missingBinaryWarned = false;
      outputChannel?.appendLine("[keel-vscode] Restarting Keel Language Server...");
      await stopClient();
      await startClient(context);
    })
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(async (event) => {
      if (
        event.affectsConfiguration("keel.lsp.path") ||
        event.affectsConfiguration("keel.lsp.mode") ||
        event.affectsConfiguration("keel.lsp.args") ||
        event.affectsConfiguration("keel.lsp.enabled") ||
        event.affectsConfiguration("keel.compiler.path") ||
        event.affectsConfiguration("keel.fmt.enabled") ||
        event.affectsConfiguration("keel.fmt.path")
      ) {
        missingBinaryWarned = false;
        registerFmtProvider(context);
        await stopClient();
        await startClient(context);
      }
    })
  );

  registerFmtProvider(context);
  await startClient(context);
}

export async function deactivate(): Promise<void> {
  fmtProvider?.dispose();
  fmtProvider = undefined;
  await stopClient();
}
