# MovieMaker over MCP

Claude, ChatGPT or Gemini can work on the project MovieMaker has open: read it, import a shot list, edit shots and assets, set first and last frames, look at takes, and generate. An open MovieMaker window updates by itself.

The MovieMaker server hosts it, on `127.0.0.1:3002`, at a path that ends in the token in `.mcp-token` (beside `config.json`, made on first start).

## Claude Desktop, Claude Code, Gemini CLI

These start `mcp/stdio.mjs`, which starts the MovieMaker server if it is not running.

```json
{
  "mcpServers": {
    "moviemaker": {
      "command": "node",
      "args": ["C:\\_Main\\projects\\web\\MovieMaker\\.claude\\worktrees\\schema-v2\\mcp\\stdio.mjs"],
      "env": { "MM_CONFIG": "C:\\_Main\\projects\\web\\MovieMaker\\config.json" }
    }
  }
}
```

## claude.ai and ChatGPT

These need a public HTTPS address. Tunnel **port 3002 only**:

```
cloudflared tunnel --url http://127.0.0.1:3002
```

and add `https://<the address it prints>/mcp/<token>` as a custom connector. Treat that address like a password: whoever has it can edit the project and spend on your provider keys. Never tunnel 3001, which serves those keys. To revoke, delete `.mcp-token` and restart.

## Spending

`generate_image` and `generate_video` bill your provider account. They are marked as changing things, so chat apps can ask before each call; keep that on. `preview_generation` is free and shows the exact request. At most four run at once.

## Settings

`MM_MCP=0` turns it off. `MM_MCP_PORT` moves it. `MM_CONFIG` points at another `config.json`.
