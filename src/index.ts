import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { connections } from "./config.js";
import { euConnections } from "./profile.js";
import { createServer } from "./server.js";
import { OAuthRateLimitError } from "./transport.js";

try {
	const profile = process.argv[2];
	if (profile && profile !== "--eu") throw new Error("Unknown profile");
	const entries =
		profile === "--eu"
			? await euConnections(process.env)
			: connections(process.env);
	const server = createServer(entries);
	await server.connect(new StdioServerTransport());
} catch (error) {
	console.error(
		error instanceof OAuthRateLimitError
			? "Zoho OAuth rate limit reached. Wait before reconnecting."
			: "Zoho Mail MCP startup failed. Check configuration and run npm run login for the EU profile (README).",
	);
	process.exitCode = 1;
}
