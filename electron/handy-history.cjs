const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");

function latestHandyTranscript(appData) {
	const databasePath = path.join(appData, "com.pais.handy", "history.db");
	let db;
	try {
		db = new DatabaseSync(databasePath, { readOnly: true, timeout: 100 });
		const row = db.prepare(`
			SELECT transcription_text, post_processed_text
			FROM transcription_history
			ORDER BY timestamp DESC, id DESC
			LIMIT 1
		`).get();
		const text = (row?.post_processed_text?.trim() || row?.transcription_text?.trim()) ?? "";
		return text ? { text } : { error: "Handy has no recent transcript to insert." };
	} catch {
		return { error: "Couldn’t read Handy history. Check that Handy has saved a transcript, then try again." };
	} finally {
		db?.close();
	}
}

module.exports = { latestHandyTranscript };
