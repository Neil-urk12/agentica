// A minimal remote MCP server (2026-07-28) for backend tests, on a free local port.
import { createServer } from "node:http";

const tool = (name, description) => ({
  name,
  description,
  inputSchema: { type: "object", properties: { text: { type: "string" } } },
  annotations: { readOnlyHint: true },
});

/** Start it; only requests with this `Authorization` value are answered. */
export async function startRemoteMcp(authorization) {
  const requests = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      const message = JSON.parse(body);
      requests.push(message.method);
      if (request.headers.authorization !== authorization) {
        response.writeHead(401, { "WWW-Authenticate": "Bearer" });
        return response.end();
      }
      const { name, arguments: args } = message.params;
      const result = {
        "server/discover": {
          supportedVersions: ["2026-07-28"],
          capabilities: { tools: {} },
        },
        "tools/list": {
          tools: [
            tool("lookup", "Looks text up."),
            tool("slow", "Answers late."),
          ],
        },
        "tools/call": {
          content: [{ type: "text", text: `${name}:${args?.text ?? ""}` }],
        },
      }[message.method];
      setTimeout(
        () => {
          response.writeHead(200, { "Content-Type": "application/json" });
          response.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: message.id,
              result: { resultType: "complete", ...result },
            }),
          );
        },
        name === "slow" ? 1500 : 0,
      );
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/mcp`,
    requests,
    close() {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}
