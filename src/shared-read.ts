import { z } from "zod/v4";
import { numericId } from "./config.js";
import type { ToolContext } from "./tools.js";

const fields = z
	.string()
	.min(1)
	.max(1000)
	.describe("Comma-separated Zoho response fields")
	.optional();
const tagId = z.string().min(1).max(200).describe("Numeric tag ID or tag name");
const assignee = z.union([
	numericId,
	z.email().max(320),
	z.enum(["self", "assignedToMe"]),
]);

export function register(ctx: ToolContext) {
	const { tool, box, message, request } = ctx;
	const paging = {
		offset: ctx.page.offset.describe("Zero-based start index"),
		limit: z.int().min(1).max(200).default(10),
		pageToken: z
			.string()
			.min(1)
			.max(50000)
			.describe("Pass nextPageToken or previousPageToken from the response")
			.optional(),
		isPrev: z.boolean().describe("Fetch the previous page").optional(),
		lastModifiedTime: z
			.string()
			.regex(/^(?:-1|[0-9]{1,19})$/)
			.describe("Epoch milliseconds, or -1 to disable filtering")
			.optional(),
		fields,
	};

	function query(input: z.output<z.ZodObject<typeof paging>>) {
		const result: Record<string, string> = {
			start: String(input.offset),
			limit: String(input.limit),
		};
		if (input.pageToken) result.pageToken = input.pageToken;
		if (input.isPrev !== undefined) result.isPrev = String(input.isPrev);
		if (input.lastModifiedTime)
			result.lastModifiedTime = input.lastModifiedTime;
		if (input.fields) result.fields = input.fields;
		return result;
	}

	tool(
		"list_messages_by_tag",
		"List shared messages by tag",
		{ ...box, tagId, ...paging },
		(a) =>
			request(a.mailbox, {
				path: `/tags/${encodeURIComponent(a.tagId)}/messages`,
				query: query(a),
			}),
	);
	tool(
		"list_messages_by_assignee",
		"List shared messages assigned to a user",
		{ ...box, assignee, ...paging },
		(a) =>
			request(a.mailbox, {
				path: `/assigned/${encodeURIComponent(a.assignee)}/messages`,
				query: query(a),
			}),
	);
	tool("get_tag", "Get a shared mailbox tag", { ...box, tagId, fields }, (a) =>
		request(a.mailbox, {
			path: `/tags/${encodeURIComponent(a.tagId)}`,
			...(a.fields && { query: { fields: a.fields } }),
		}),
	);
	tool(
		"message_exists",
		"Check whether a shared message exists",
		message,
		(a) => request(a.mailbox, { path: `/messages/${a.messageId}/exists` }),
	);
	tool(
		"get_comment",
		"Get a shared message comment",
		{ ...message, commentId: numericId, fields },
		(a) =>
			request(a.mailbox, {
				path: `/messages/${a.messageId}/comments/${a.commentId}`,
				...(a.fields && { query: { fields: a.fields } }),
			}),
	);
	tool(
		"list_invitees",
		"List invitees on a shared message",
		{ ...message, fields },
		(a) =>
			request(a.mailbox, {
				path: `/messages/${a.messageId}/invitees`,
				...(a.fields && { query: { fields: a.fields } }),
			}),
	);
}
