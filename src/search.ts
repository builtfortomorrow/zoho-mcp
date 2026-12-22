import { z } from "zod/v4";
import type { SharedMail } from "./shared.js";
import { maxOffset } from "./tools.js";

type Search = {
	query: string;
	offset: number;
	limit: number;
	view?: string;
	pages?: number;
	pageToken?: string;
};
const rows = z.array(z.record(z.string(), z.unknown()));
const response = z.union([
	rows.transform((messages) => ({ messages, nextPageToken: undefined })),
	z.object({ messages: rows, nextPageToken: z.string().max(50000).nullish() }),
]);

function fields(value: unknown): Record<string, unknown> {
	return value && typeof value === "object"
		? (value as Record<string, unknown>)
		: {};
}

function matchesQuery(row: Record<string, unknown>, needle: string) {
	const message = fields(row.message);
	const content = fields(message.content);
	const sender = fields(row.sender);
	return [
		content.title,
		content.summary,
		message.fromAddress,
		sender.senderName,
	].some(
		(value) =>
			typeof value === "string" && value.toLowerCase().includes(needle),
	);
}

export async function searchShared(
	client: Pick<SharedMail, "list">,
	input: Search,
) {
	const { offset, limit, pages = 1, view = "all" } = input;
	const needle = input.query.toLowerCase();
	const matches: Record<string, unknown>[] = [];
	let scanned = 0;
	let pageToken = input.pageToken;
	for (let i = 0; i < pages; i++) {
		const { messages, nextPageToken } = response.parse(
			await client.list(
				view,
				limit,
				pageToken ? 0 : offset + scanned,
				pageToken,
			),
		);
		scanned += messages.length;
		matches.push(...messages.filter((row) => matchesQuery(row, needle)));
		if (nextPageToken) {
			pageToken = nextPageToken;
			continue;
		}
		// Once paging by cursor, a missing token ends the search even on a full page.
		if (pageToken || messages.length < limit || offset + scanned > maxOffset)
			return { matches, scanned, offset, nextOffset: null };
	}
	if (pageToken)
		return {
			matches,
			scanned,
			offset,
			nextOffset: null,
			nextPageToken: pageToken,
		};
	return { matches, scanned, offset, nextOffset: offset + scanned };
}
