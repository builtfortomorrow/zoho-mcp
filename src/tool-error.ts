import { InputError } from "./tools.js";
import { OAuthRateLimitError, TransportError } from "./transport.js";

// Never relay response bodies, credentials, or arbitrary exception messages.
function guidance(error: unknown) {
	if (!(error instanceof TransportError))
		return "Zoho request failed. Check IDs, credentials, permissions and size limits.";
	if (error instanceof OAuthRateLimitError || error.status === 429) {
		const service = error.source === "oauth" ? "OAuth" : "Mail";
		return `Zoho ${service} rate limit reached. Wait before retrying.`;
	}
	if (error.status && error.status >= 500)
		return "Zoho service error. Check service availability.";
	if (error.source === "oauth")
		return "Zoho OAuth failed. Check client credentials and renew the grant if needed.";
	switch (error.status) {
		case 401:
			return "Zoho authorization failed. Check the OAuth grant and data center.";
		case 403:
			return "Zoho denied permission. Check mailbox access and OAuth scopes.";
		case 404:
			return "Zoho resource not found. Check the mailbox and resource IDs.";
		default:
			return "Zoho request failed. Check request parameters, connectivity and response size (5 MiB maximum).";
	}
}

export function toolError(error: unknown, write: boolean) {
	if (error instanceof InputError) return error.message;
	const text = guidance(error);
	return write ? `${text} Verify state before retrying writes.` : text;
}
