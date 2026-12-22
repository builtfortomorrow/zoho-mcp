import { LoginPersistenceError } from "./access-cache.js";
import { withCacheLock } from "./cache-lock.js";
import { loginMode } from "./grant.js";
import { saveVerifiedLogin } from "./login.js";
import { authorizeLogin } from "./oauth.js";
import { credentials, readProfile } from "./profile.js";

const command = process.argv[2];
try {
	if (command === "logout") {
		await withCacheLock((mutate) => mutate("remove"));
		console.log(
			"Local login removed. Disconnect running MCP sessions. This does not revoke authorization at Zoho.",
		);
	} else if (command === "login") {
		const client = credentials(process.env);
		const profile = readProfile(process.env);
		const selection = loginMode(process.argv.slice(3), profile);
		const exchange = await authorizeLogin(client, selection);
		await saveVerifiedLogin({ client, profile, selection, ...exchange });
		console.log(
			`Zoho EU login saved in Keychain (${selection.mode}; writable: ${selection.writable.join(", ") || "none"}). Shared mailbox access has not been tested.`,
		);
	} else {
		throw new Error("Unexpected command");
	}
} catch (error) {
	if (error instanceof LoginPersistenceError) console.error(error.message);
	else if (command === "logout")
		console.error("Cannot remove Zoho login from Keychain.");
	else
		console.error(
			"Zoho login failed. Check AI_MCP_ZOHO_PROFILE, mailbox selection, OAuth settings, browser account, consent and Keychain access.",
		);
	process.exitCode = 1;
}
