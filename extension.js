"use strict";

const os = require("os");
const path = require("path");
const fs = require("fs");
const vscode = require("vscode");
const {
  LanguageClient,
  TransportKind,
} = require("vscode-languageclient/node");

let client = null;
let outputChannel = null;
let fileWatcher = null;

function expandHome(p) {
  if (!p) return p;
  if (p === "~") return os.homedir();
  if (p.startsWith("~/") || p.startsWith("~\\")) {
    return path.join(os.homedir(), p.slice(2));
  }
  return p;
}

function getConfig() {
  const cfg = vscode.workspace.getConfiguration("bython");
  return {
    enabled: cfg.get("lsp.enabled", true) !== false,
    pythonPath: cfg.get("lsp.pythonPath", "python3") || "python3",
    serverScript:
      cfg.get("lsp.serverScript", "~/shared/dev/bython-lsp/bython_lsp.py") ||
      "~/shared/dev/bython-lsp/bython_lsp.py",
    basedpyrightPath: cfg.get("lsp.basedpyrightPath", "") || "",
    includePython: cfg.get("lsp.includePython", false) === true,
  };
}

function mergeDefaults(section, value) {
  const defaults = {
    python: {},
    basedpyright: {
      analysis: {
        autoSearchPaths: true,
        diagnosticMode: "openFilesOnly",
        typeCheckingMode: "standard",
      },
      disableTaggedHints: true,
    },
  };
  const base = defaults[section];
  if (base === undefined) {
    return value;
  }
  if (!value || typeof value !== "object") {
    return base;
  }
  if (section === "basedpyright") {
    const analysis = Object.assign(
      {},
      base.analysis,
      value.analysis || {},
    );
    return Object.assign({}, base, value, { analysis });
  }
  return value;
}

function resolveServerScript(scriptSetting) {
  let script = process.env.BYTHON_LSP_SCRIPT || expandHome(scriptSetting);
  if (!path.isAbsolute(script)) {
    const folders = vscode.workspace.workspaceFolders;
    if (folders && folders.length > 0) {
      script = path.resolve(folders[0].uri.fsPath, script);
    } else {
      script = path.resolve(script);
    }
  }
  return script;
}

async function startClient() {
  if (client) {
    return;
  }
  const cfg = getConfig();
  if (!cfg.enabled) {
    return;
  }
  const serverScript = resolveServerScript(cfg.serverScript);
  if (!fs.existsSync(serverScript)) {
    vscode.window.showErrorMessage(
      `Bython LSP proxy not found at ${serverScript}. Set bython.lsp.serverScript or BYTHON_LSP_SCRIPT.`,
    );
    return;
  }

  outputChannel = outputChannel || vscode.window.createOutputChannel("Bython LSP");

  const args = [serverScript, "--stdio"];
  if (cfg.basedpyrightPath) {
    args.push("--basedpyright", expandHome(cfg.basedpyrightPath));
  }

  const serverOptions = {
    command: cfg.pythonPath,
    args,
    transport: TransportKind.stdio,
    options: {
      cwd:
        vscode.workspace.workspaceFolders &&
        vscode.workspace.workspaceFolders.length > 0
          ? vscode.workspace.workspaceFolders[0].uri.fsPath
          : undefined,
    },
  };

  fileWatcher = vscode.workspace.createFileSystemWatcher(
    "**/*.{by,py,pyi}",
  );

  const documentSelector = [{ scheme: "file", language: "bython" }];
  if (cfg.includePython) {
    documentSelector.push({ scheme: "file", language: "python" });
  }

  const clientOptions = {
    documentSelector,
    outputChannel,
    synchronize: {
      fileEvents: fileWatcher,
      configurationSection: "basedpyright",
    },
    middleware: {
      workspace: {
        configuration: async (params, token, next) => {
          const values = await next(params, token);
          if (!Array.isArray(values)) {
            return values;
          }
          return values.map((value, index) => {
            const item = (params.items || [])[index] || {};
            return mergeDefaults(item.section, value);
          });
        },
      },
    },
    initializationOptions: {},
  };

  client = new LanguageClient(
    "bythonLsp",
    "Bython LSP",
    serverOptions,
    clientOptions,
  );

  try {
    await client.start();
  } catch (err) {
    client = null;
    const message = err && err.message ? err.message : String(err);
    outputChannel.appendLine(`Failed to start Bython LSP: ${message}`);
    vscode.window.showErrorMessage(`Failed to start Bython LSP: ${message}`);
  }
}

async function stopClient() {
  if (fileWatcher) {
    fileWatcher.dispose();
    fileWatcher = null;
  }
  if (client) {
    const old = client;
    client = null;
    try {
      await old.stop();
    } catch (err) {
      if (outputChannel) {
        outputChannel.appendLine(`Error stopping Bython LSP: ${err}`);
      }
    }
  }
}

async function restartClient() {
  await stopClient();
  await startClient();
}

function resolveDebugScripts() {
  const cfg = getConfig();
  const serverScript = resolveServerScript(cfg.serverScript);
  const dir = path.dirname(serverScript);
  return {
    runner: path.join(dir, "bython_run.py"),
    adapter: path.join(dir, "bython_debug_adapter.py"),
  };
}

function activeBythonDocument() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return null;
  const doc = editor.document;
  if (doc.languageId === "bython" || doc.uri.fsPath.endsWith(".by")) {
    return doc;
  }
  return null;
}

async function debugCurrentFile() {
  const doc = activeBythonDocument();
  if (!doc) {
    vscode.window.showErrorMessage("No active Bython (.by) file to debug.");
    return;
  }
  const folder =
    vscode.workspace.getWorkspaceFolder(doc.uri) ||
    (vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders[0]);
  const cwd = folder ? folder.uri.fsPath : path.dirname(doc.uri.fsPath);
  const started = await vscode.debug.startDebugging(folder, {
    type: "bython",
    request: "launch",
    name: "Debug Bython File",
    program: doc.uri.fsPath,
    args: [],
    cwd,
    justMyCode: true,
  });
  if (!started) {
    vscode.window.showErrorMessage("Failed to start Bython debug session.");
  }
}

function resolveBythonDebugConfig(folder, config) {
  if (!config || !config.type) {
    const doc = activeBythonDocument();
    if (!doc) {
      return config;
    }
    const cwd = folder ? folder.uri.fsPath : path.dirname(doc.uri.fsPath);
    return {
      type: "bython",
      request: "launch",
      name: "Debug Bython File",
      program: doc.uri.fsPath,
      args: [],
      cwd,
      justMyCode: true,
    };
  }
  if (config.type !== "bython") {
    return config;
  }
  if (!config.request) config.request = "launch";
  if (!config.name) config.name = "Debug Bython File";
  if (!config.program) {
    const doc = activeBythonDocument();
    if (!doc) {
      vscode.window.showErrorMessage(
        "Bython debug configuration needs a program file.",
      );
      return undefined;
    }
    config.program = doc.uri.fsPath;
  }
  return config;
}

function resolveBythonDebugConfigWithVariables(folder, config) {
  if (!config || config.type !== "bython") {
    return config;
  }
  let program = config.program;
  if (!program) {
    const doc = activeBythonDocument();
    if (!doc) {
      vscode.window.showErrorMessage(
        "Bython debug configuration needs a program file.",
      );
      return undefined;
    }
    program = doc.uri.fsPath;
  }
  if (program.endsWith(".by")) {
    const scripts = resolveDebugScripts();
    if (!fs.existsSync(scripts.runner)) {
      vscode.window.showErrorMessage(
        `Bython runner not found at ${scripts.runner}.`,
      );
      return undefined;
    }
    const args = Array.isArray(config.args) ? config.args.map(String) : [];
    config.args = [program, ...args];
    config.program = scripts.runner;
    if (!config.cwd) {
      config.cwd = folder ? folder.uri.fsPath : path.dirname(program);
    }
  }
  return config;
}

function createDebugAdapterDescriptor(session) {
  const cfg = getConfig();
  const scripts = resolveDebugScripts();
  if (!fs.existsSync(scripts.adapter)) {
    throw new Error(`Bython debug adapter script not found at ${scripts.adapter}`);
  }
  const cwd = session.workspaceFolder
    ? session.workspaceFolder.uri.fsPath
    : undefined;
  return new vscode.DebugAdapterExecutable(
    cfg.pythonPath,
    [scripts.adapter],
    { cwd },
  );
}

function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand("bython.restartServer", async () => {
      await restartClient();
      vscode.window.showInformationMessage("Bython LSP restarted.");
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand("bython.debugCurrentFile", debugCurrentFile),
  );

  context.subscriptions.push(
    vscode.debug.registerDebugAdapterDescriptorFactory("bython", {
      createDebugAdapterDescriptor: createDebugAdapterDescriptor,
    }),
  );

  context.subscriptions.push(
    vscode.debug.registerDebugConfigurationProvider("bython", {
      resolveDebugConfiguration: resolveBythonDebugConfig,
      resolveDebugConfigurationWithSubstitutedVariables:
        resolveBythonDebugConfigWithVariables,
    }),
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(async (event) => {
      if (event.affectsConfiguration("bython.lsp")) {
        await restartClient();
      }
    }),
  );

  if (vscode.workspace.getConfiguration("bython").get("lsp.enabled", true) !== false) {
    startClient();
  }
}

async function deactivate() {
  await stopClient();
}

module.exports = { activate, deactivate };
