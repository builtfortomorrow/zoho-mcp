import { z } from "zod/v4";
import { numericId } from "../config.js";
import type { ToolContext } from "../tools.js";
import { SharedRead } from "../zoho/shared-read.js";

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
	const { tool, box, message } = ctx;
	const mail = new SharedRead({ request: ctx.request });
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

	tool(
		"list_messages_by_tag",
		"List shared messages by tag",
		{ ...box, tagId, ...paging },
		(a) => mail.listMessagesByTag(a),
	);
	tool(
		"list_messages_by_assignee",
		"List shared messages assigned to a user",
		{ ...box, assignee, ...paging },
		(a) => mail.listMessagesByAssignee(a),
	);
	tool("get_tag", "Get a shared mailbox tag", { ...box, tagId, fields }, (a) =>
		mail.getTag(a),
	);
	tool(
		"message_exists",
		"Check whether a shared message exists",
		message,
		(a) => mail.messageExists(a),
	);
	tool(
		"get_comment",
		"Get a shared message comment",
		{ ...message, commentId: numericId, fields },
		(a) => mail.getComment(a),
	);
	tool(
		"list_invitees",
		"List invitees on a shared message",
		{ ...message, fields },
		(a) => mail.listInvitees(a),
	);
}
