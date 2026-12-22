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

let client: LanguageClient | undefined;
let fileWatcher: vscode.FileSystemWatcher | undefined;
let outputChannel: vscode.OutputChannel | undefined;
let debugOutputChannel: vscode.OutputChannel | undefined;
let missingBinaryWarned = false;

function resolveKeelPath(rawPath: string): string {
  const trimmed = rawPath.trim() || "keel";
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (folder && trimmed.includes("${workspaceFolder}")) {
    return trimmed.replaceAll("${workspaceFolder}", folder);
  }
  return trimmed;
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
    `Keel Language Server could not start using "${command}"${detail}. Syntax highlighting remains active.`,
    "Configure keel.lsp.path",
    "Download Keel"
  );
  if (choice === "Configure keel.lsp.path") {
    await vscode.commands.executeCommand("workbench.action.openSettings", "keel.lsp.path");
  } else if (choice === "Download Keel") {
    await vscode.env.openExternal(vscode.Uri.parse("https://github.com/keellang/keel/releases"));
  }
}

async function startClient(context: vscode.ExtensionContext): Promise<void> {
  const config = vscode.workspace.getConfiguration("keel");
  if (!config.get<boolean>("lsp.enabled", true)) {
    outputChannel?.appendLine("[keel-vscode] Language Server disabled via keel.lsp.enabled.");
    return;
  }

  const command = resolveKeelPath(config.get<string>("lsp.path", "keel"));
  if (isExplicitPathMissing(command)) {
    outputChannel?.appendLine(`[keel-vscode] Configured executable not found: ${command}`);
    void warnMissingBinary(command, "file not found");
    return;
  }

  // `keel lsp` rejects extra arguments (including `--stdio`), so pass `["lsp"]` verbatim.
  const executable: Executable = {
    command,
    args: ["lsp"],
    options: {
      cwd: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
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

  try {
    await nextClient.start();
    missingBinaryWarned = false;
    outputChannel?.appendLine(`[keel-vscode] Started \`${command} lsp\`.`);
  } catch (err) {
    client = undefined;
    const msg = err instanceof Error ? err.message : String(err);
    outputChannel?.appendLine(`[keel-vscode] Failed to start \`${command} lsp\`: ${msg}`);
    void warnMissingBinary(command, msg);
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
        event.affectsConfiguration("keel.lsp.enabled")
      ) {
        missingBinaryWarned = false;
        await stopClient();
        await startClient(context);
      }
    })
  );

  await startClient(context);
}

export async function deactivate(): Promise<void> {
  await stopClient();
}
