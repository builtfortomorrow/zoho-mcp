import childProcess from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import {
	oauthToken,
	parseOAuthResponse,
	validTokenValue,
} from "./access-token.js";
import { loginMode, scopes } from "./grant.js";

type Client = { clientId: string; clientSecret: string };
const accounts = "https://accounts.zoho.eu";
const callback = new URL("http://127.0.0.1:53682/callback");

function requestCode(login: URL, state: string): Promise<string> {
	return new Promise((resolve, reject) => {
		let finished = false;
		const server = createServer((req, res) => {
			res.setHeader("Cache-Control", "no-store");
			res.setHeader("Referrer-Policy", "no-referrer");
			res.setHeader("Content-Type", "text/plain; charset=utf-8");
			res.setHeader("Connection", "close");
			const target = req.url ?? "";
			if (
				finished ||
				req.method !== "GET" ||
				req.headers.host !== callback.host ||
				!target.startsWith(`${callback.pathname}?`)
			) {
				res.writeHead(404).end("Not found.");
				return;
			}

			const params = new URLSearchParams(
				target.slice(callback.pathname.length),
			);
			if (
				params.getAll("state").length !== 1 ||
				params.get("state") !== state
			) {
				res.writeHead(400).end("Invalid OAuth state.");
				return;
			}

			const codes = params.getAll("code");
			const code = codes[0];
			if (
				params.has("error") ||
				codes.length !== 1 ||
				!code?.trim() ||
				params.getAll("location").some((dc) => dc.toLowerCase() !== "eu") ||
				params.getAll("accounts-server").some((origin) => origin !== accounts)
			) {
				res.writeHead(400).end("Authorization failed. Return to the terminal.");
				finish(new Error("Zoho EU authorization denied or invalid callback."));
				return;
			}
			res.end("Authorization code received. Return to the terminal.");
			finish(code);
		});

		function finish(result: string | Error) {
			if (finished) return;
			finished = true;
			clearTimeout(timer);
			server.close();
			server.closeAllConnections();
			if (result instanceof Error) reject(result);
			else resolve(result);
		}

		const timer = setTimeout(
			() => finish(new Error("Zoho login timed out.")),
			300_000,
		);
		server.on("error", () =>
			finish(new Error("Cannot listen for Zoho login on 127.0.0.1:53682.")),
		);
		server.listen(Number(callback.port), callback.hostname, () => {
			childProcess.execFile(
				"/usr/bin/open",
				[login.href],
				{ timeout: 15_000, env: { PATH: "/usr/bin:/bin" } },
				(error) => {
					if (error)
						finish(new Error("Could not open the browser for Zoho login."));
				},
			);
		});
	});
}

export async function authorizeLogin(input: Client, selection = loginMode([])) {
	const state = randomBytes(32).toString("base64url");
	const verifier = randomBytes(32).toString("base64url");
	const login = new URL("/oauth/v2/auth", accounts);
	login.search = new URLSearchParams({
		client_id: input.clientId,
		response_type: "code",
		redirect_uri: callback.href,
		scope: scopes(selection),
		access_type: "offline",
		prompt: "consent",
		state,
		code_challenge: createHash("sha256").update(verifier).digest("base64url"),
		code_challenge_method: "S256",
	}).toString();

	const code = await requestCode(login, state);
	const started = Date.now();
	try {
		const response = await fetch(`${accounts}/oauth/v2/token`, {
			method: "POST",
			redirect: "error",
			signal: AbortSignal.timeout(15_000),
			body: new URLSearchParams({
				grant_type: "authorization_code",
				client_id: input.clientId,
				client_secret: input.clientSecret,
				redirect_uri: callback.href,
				code,
				code_verifier: verifier,
			}),
		});
		if (!response.ok) throw new Error();
		const data = parseOAuthResponse(await response.text());
		if (
			data &&
			typeof data === "object" &&
			!("error" in data) &&
			"refresh_token" in data &&
			validTokenValue(data.refresh_token)
		) {
			return {
				refreshToken: data.refresh_token,
				token: oauthToken(
					"access_token" in data ? data.access_token : undefined,
					"expires_in" in data ? data.expires_in : undefined,
					started,
				),
			};
		}
	} catch {
		// Network and JSON errors can contain credentials or response fragments.
		throw new Error("Zoho EU token exchange failed.");
	}
	throw new Error("Zoho EU did not return a refresh token.");
}
