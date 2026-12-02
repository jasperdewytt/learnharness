import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const { latestHandyTranscript } = require("../electron/handy-history.cjs");

test("reads the newest saved Handy transcript and prefers post-processing", (t) => {
	const appData = mkdtempSync(join(tmpdir(), "lh-handy-test-"));
	t.after(() => rmSync(appData, { recursive: true, force: true }));
	assert.equal(typeof latestHandyTranscript(appData).error, "string");

	const folder = join(appData, "com.pais.handy");
	mkdirSync(folder);
	const db = new DatabaseSync(join(folder, "history.db"));
	try {
		db.exec(`
			CREATE TABLE transcription_history (
				id INTEGER PRIMARY KEY,
				timestamp INTEGER NOT NULL,
				transcription_text TEXT NOT NULL,
				post_processed_text TEXT
			);
		`);
		assert.equal(typeof latestHandyTranscript(appData).error, "string");
		const add = db.prepare("INSERT INTO transcription_history VALUES (?, ?, ?, ?)");
		add.run(1, 12, "raw text", "Edited text");
		add.run(2, 10, "older", null);
		assert.deepEqual(latestHandyTranscript(appData), { text: "Edited text" });
		add.run(3, 12, "New raw text", null);
		assert.deepEqual(latestHandyTranscript(appData), { text: "New raw text" });
	} finally {
		db.close();
	}
});
