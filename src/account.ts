import type { Request } from "./core.js";

import type { Profile } from "./profile.js";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function matchesAddress(value: unknown, expected: string): boolean {
	return (
		typeof value === "string" && value.toLowerCase() === expected.toLowerCase()
	);
}

function isVerifiedAlias(sender: unknown, alias: string): boolean {
	return (
		isRecord(sender) &&
		matchesAddress(sender.fromAddress, alias) &&
		sender.status === true &&
		sender.validated === true
	);
}

export async function discoverAccount(
	request: Request,
	{ primary, aliases }: Pick<Profile, "primary" | "aliases">,
): Promise<{ id: string; addresses: string[] }> {
	const accounts: unknown = await request({
		method: "GET",
		path: "/api/accounts",
	});
	if (!Array.isArray(accounts)) {
		throw new Error("Invalid Zoho account list");
	}

	const matches = accounts.filter(
		(account: unknown): account is Record<string, unknown> =>
			isRecord(account) && matchesAddress(account.primaryEmailAddress, primary),
	);
	const account = matches[0];
	if (matches.length !== 1 || !account) {
		throw new Error(
			"Expected exactly one Zoho account with the required primary address",
		);
	}

	const { accountId, sendMailDetails } = account;
	if (typeof accountId !== "string" || !/^[1-9]\d*$/.test(accountId)) {
		throw new Error("Invalid Zoho account ID");
	}

	const addresses = [primary];
	if (
		account.enabled !== false &&
		account.status !== false &&
		account.outgoingBlocked !== true &&
		Array.isArray(sendMailDetails)
	) {
		for (const alias of aliases) {
			if (sendMailDetails.some((sender) => isVerifiedAlias(sender, alias)))
				addresses.push(alias);
		}
	}
	return { id: accountId, addresses };
}
