import type { Connection } from "../config.js";
import type { Mailbox } from "../core.js";

export class InputError extends Error {}

export class MailboxRegistry {
	private readonly aliases: Map<string, Connection>;

	constructor({ entries }: { entries: Connection[] }) {
		this.aliases = new Map(entries.map((entry) => [entry.mailbox.name, entry]));
	}

	has(kind: Mailbox["kind"]) {
		for (const { mailbox } of this.aliases.values()) {
			if (mailbox.kind === kind) return true;
		}
		return false;
	}

	hasWritable(kind?: Mailbox["kind"]) {
		for (const { mailbox } of this.aliases.values()) {
			if (mailbox.writable && (!kind || mailbox.kind === kind)) return true;
		}
		return false;
	}

	list() {
		return Array.from(this.aliases.values(), ({ mailbox }) => {
			const { name, kind, writable, signatures, from, aliases } = mailbox;
			const personalDraft = kind === "personal" && writable && !!from;
			return {
				name,
				kind,
				writable,
				personalDraft,
				...(kind === "personal" &&
					signatures && {
						signatures: writable ? signatures : "read",
					}),
				...(personalDraft &&
					aliases?.length && {
						addresses: [from, ...aliases],
					}),
			};
		});
	}

	resolve(name: string, write = false, kind?: Mailbox["kind"]) {
		const entry = this.aliases.get(name);
		if (kind && entry?.mailbox.kind !== kind)
			throw new InputError(`Expected configured ${kind} mailbox`);
		if (!entry) throw new InputError("Unknown mailbox alias");
		if (write && !entry.mailbox.writable)
			throw new InputError("Mailbox is read-only");
		return entry;
	}
}
