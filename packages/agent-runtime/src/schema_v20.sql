-- Remote MCP servers: `transport` gains 'http', with an address and headers instead of a
-- command. SQLite cannot change a CHECK in place, so the table is rebuilt; `mcp_tool` names
-- it, not its rowid, and foreign keys are off while migrations run.
CREATE TABLE mcp_server_new (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    transport TEXT NOT NULL CHECK (transport IN ('stdio', 'http')),
    command TEXT NOT NULL,
    args TEXT NOT NULL CHECK (json_valid(args)),
    env TEXT NOT NULL CHECK (json_valid(env)),
    enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
    url TEXT NOT NULL DEFAULT '',
    headers TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(headers)),
    CHECK (CASE transport WHEN 'http' THEN url <> '' AND command = '' ELSE url = '' END)
) STRICT;
INSERT INTO mcp_server_new (id, name, transport, command, args, env, enabled)
    SELECT id, name, transport, command, args, env, enabled FROM mcp_server;
DROP TABLE mcp_server;
ALTER TABLE mcp_server_new RENAME TO mcp_server;
