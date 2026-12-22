export function parseStrictJson(
	raw: string,
	reviver?: (
		key: string,
		value: unknown,
		context?: { source?: string },
	) => unknown,
): unknown {
	const value: unknown = JSON.parse(raw, reviver);
	// Syntax is valid, but JSON.parse keeps only the last value for each key.
	// Consume whole strings so punctuation inside a value cannot change scope.
	const objects: Set<string>[] = [];
	for (const [token, quoted, separator] of raw.matchAll(
		/[{}]|("(?:[^"\\]|\\.)*")(\s*:)?/g,
	)) {
		if (token === "{") objects.push(new Set());
		else if (token === "}") objects.pop();
		else if (separator) {
			const keys = objects[objects.length - 1];
			const key: string = JSON.parse(quoted);
			if (keys.has(key)) throw new Error("Duplicate JSON key");
			// A record may silently discard this property during validation.
			if (key === "__proto__") throw new Error("Invalid JSON key");
			keys.add(key);
		}
	}
	return value;
}
