#!/usr/bin/env node
// The entry Claude Desktop, Claude Code and Gemini CLI start.
//
// It holds no project of its own. The MovieMaker server owns the file, so this
// passes each call to it, starting it first if it is not running. That way a
// tool call and the open window can never be two writers with two copies.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const appDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.MM_MCP_PORT) || 3002;
const base = `http://127.0.0.1:${port}`;
const configFile = process.env.MM_CONFIG || path.join(appDir, 'config.json');
const tokenFile = path.join(path.dirname(configFile), '.mcp-token');

const isUp = async () => {
  try {
    const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(1500) });
    return res.ok && (await res.json()).app === 'moviemaker';
  } catch { return false; }
};

if (!(await isUp())) {
  console.error('[moviemaker] starting the MovieMaker server');
  spawn(process.execPath, ['server.js'], { cwd: appDir, detached: true, stdio: 'ignore', windowsHide: true }).unref();
  const until = Date.now() + 20000;
  while (!(await isUp())) {
    if (Date.now() > until) {
      console.error('[moviemaker] the server did not come up. Run start.bat and look at its window.');
      process.exit(1);
    }
    await new Promise(resolve => setTimeout(resolve, 300));
  }
}

const token = fs.readFileSync(tokenFile, 'utf8').trim();
const upstream = new Client({ name: 'moviemaker-stdio', version: '1.0.0' });
await upstream.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp/${token}`)));

const server = new Server(
  { name: 'moviemaker', version: '1.0.0' },
  { capabilities: { tools: {} }, instructions: upstream.getInstructions() }
);
server.setRequestHandler(ListToolsRequestSchema, (request) => upstream.listTools(request.params));
server.setRequestHandler(CallToolRequestSchema, (request) => upstream.callTool(request.params));
await server.connect(new StdioServerTransport());
