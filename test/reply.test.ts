import assert from "node:assert/strict";
import test from "node:test";
import { replyHeaders } from "../src/reply.js";

test("reject ambiguous message identifiers in both reply headers", () => {
	for (const invalid of ["<a\u0000b@example.org>", "<a,b@example.org>"]) {
		assert.throws(() => replyHeaders({ messageId: invalid, references: null }));
		assert.throws(() =>
			replyHeaders({ messageId: "<ok@example.org>", references: invalid }),
		);
	}
});
