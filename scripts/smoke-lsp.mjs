import { spawn } from "node:child_process";
import * as assert from "node:assert/strict";

const standaloneLspBin = process.env.KEEL_LSP_BIN?.trim();
const keelBin = standaloneLspBin || process.env.KEEL_BIN || "keel";
const lspArgs = standaloneLspBin ? [] : ["lsp"];

function encode(msg) {
  const json = JSON.stringify(msg);
  const body = Buffer.from(json, "utf8");
  const header = Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, "ascii");
  return Buffer.concat([header, body]);
}

function createReader(stream, onMessage) {
  let buf = Buffer.alloc(0);
  stream.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (true) {
      const sep = buf.indexOf("\r\n\r\n");
      if (sep === -1) return;
      const header = buf.subarray(0, sep).toString("ascii");
      const m = /Content-Length:\s*(\d+)/i.exec(header);
      if (!m) throw new Error(`Missing Content-Length header: ${header}`);
      const len = Number(m[1]);
      const start = sep + 4;
      if (buf.length < start + len) return;
      const payload = buf.subarray(start, start + len).toString("utf8");
      buf = buf.subarray(start + len);
      onMessage(JSON.parse(payload));
    }
  });
}

async function main() {
  const proc = spawn(keelBin, lspArgs, { stdio: ["pipe", "pipe", "pipe"] });
  let stderr = "";
  proc.stderr.on("data", (d) => {
    stderr += d.toString("utf8");
  });

  const pending = new Map();
  const notifications = [];

  createReader(proc.stdout, (msg) => {
    if (Object.prototype.hasOwnProperty.call(msg, "id") && pending.has(msg.id)) {
      const { resolve } = pending.get(msg.id);
      pending.delete(msg.id);
      resolve(msg);
    } else {
      notifications.push(msg);
    }
  });

  function request(id, method, params) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`Timeout waiting for ${method} (id=${id}); stderr=${stderr}`)),
        10000
      );
      pending.set(id, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
      });
      proc.stdin.write(encode({ jsonrpc: "2.0", id, method, params }));
    });
  }

  function notify(method, params) {
    proc.stdin.write(encode({ jsonrpc: "2.0", method, params }));
  }

  try {
    const init = await request(1, "initialize", {
      processId: process.pid,
      rootUri: null,
      capabilities: {},
    });
    assert.equal(init.result.serverInfo.name, "keel-lsp");
    assert.equal(init.result.capabilities.hoverProvider, true);
    assert.equal(init.result.capabilities.definitionProvider, true);
    assert.equal(init.result.capabilities.documentSymbolProvider, true);
    assert.ok(init.result.capabilities.completionProvider);

    notify("initialized", {});

    const uri = "file:///smoke_test.keel";
    notify("textDocument/didOpen", {
      textDocument: {
        uri,
        languageId: "keel",
        version: 1,
        text: "pub fn add(a: Int, b: Int) -> Int / {} = a + b\n",
      },
    });

    const symbols = await request(2, "textDocument/documentSymbol", {
      textDocument: { uri },
    });
    assert.ok(Array.isArray(symbols.result), "documentSymbol should return an array");
    assert.ok(
      symbols.result.some((s) => s.name === "add"),
      `expected symbol 'add' in ${JSON.stringify(symbols.result)}`
    );

    const hover = await request(3, "textDocument/hover", {
      textDocument: { uri },
      position: { line: 0, character: 8 },
    });
    assert.ok(hover.result && hover.result.contents, `expected hover result, got ${JSON.stringify(hover)}`);

    const shut = await request(4, "shutdown", null);
    assert.equal(shut.error, undefined);
    notify("exit", null);

    const code = await new Promise((resolve) => proc.once("exit", resolve));
    assert.equal(code, 0, `keel lsp exited with ${code}; stderr=${stderr}`);
    const cmdDisplay = [keelBin, ...lspArgs].join(" ");
    console.log(
      `PASS smoke-lsp (${cmdDisplay}): server=${init.result.serverInfo.name}, symbols=${symbols.result.length}, notifications=${notifications.length}`
    );
  } finally {
    if (!proc.killed) {
      proc.kill();
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
