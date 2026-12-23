// Zoho expects JSON integers even for IDs beyond Number.MAX_SAFE_INTEGER.
export function long(id: string) {
	const json = JSON as JSON & { rawJSON(value: string): unknown };
	return json.rawJSON(BigInt(id).toString());
}

export type Mailbox = {
	name: string;
	kind: "personal" | "shared";
	id: string;
	writable: boolean;
	from?: string;
	aliases?: string[];
	signatures?: "read" | "write";
};

export type Request = (options: {
	path: string;
	method?: "GET" | "POST" | "PUT";
	query?: Record<string, string>;
	body?: Record<string, unknown>;
	binary?: boolean;
}) => Promise<unknown>;

export type ScopedRequest = (
	name: string,
	options: Parameters<Request>[0],
) => Promise<unknown>;
