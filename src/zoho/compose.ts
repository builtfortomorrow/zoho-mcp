import type { Request, ScopedRequest } from "../core.js";

const signaturePath = "/api/accounts/signature";
type Signature = { name: string; content: string; position: 0 | 1 };

export class Compose {
	private readonly request: ScopedRequest;

	constructor({ request }: { request: ScopedRequest }) {
		this.request = request;
	}

	saveTemplate(input: {
		mailbox: string;
		fromAddress: string;
		to: string;
		subject: string;
		content: string;
	}) {
		const { mailbox, fromAddress, to, subject, content } = input;
		return this.request(mailbox, {
			path: "/messages",
			method: "POST",
			body: {
				mode: "template",
				fromAddress,
				toAddress: to,
				subject,
				content,
				mailFormat: "plaintext",
			},
		});
	}

	listSignatures(entry: { request: Request }, signatureId?: string) {
		return entry.request({
			path: signaturePath,
			method: "GET",
			...(signatureId && { query: { id: signatureId } }),
		});
	}

	createSignature(
		entry: { request: Request },
		{ name, content, position }: Signature,
	) {
		return entry.request({
			path: signaturePath,
			method: "POST",
			body: { name, content, position },
		});
	}

	updateSignature(
		entry: { request: Request },
		{
			signatureId,
			name,
			content,
			position,
		}: Signature & { signatureId: string },
	) {
		return entry.request({
			path: signaturePath,
			method: "PUT",
			body: { id: signatureId, name, content, position },
		});
	}
}
