import assert from "node:assert/strict";
import test from "node:test";
import { formatter, modelLabel } from "./labels.ts";

test("old and new times include the local date and seconds", () => {
	for (const locale of ["en-US", "nb-NO", "de-DE"]) {
		const format = formatter(locale);
		const output = format(new Date(2026, 11, 27, 17, 35, 39).toISOString());
		assert.match(output ?? "", /27.*2026.*17[:.]35[:.]39/);
		assert.equal(format("invalid"), undefined);
	}
});
test("byline uses the recorded level, never the current picker", () => {
	assert.equal(
		modelLabel({ model: "alpha", thinkingLevel: "high", providerThinkingLevel: "3" }).trim(),
		"· alpha (high)",
	);
	assert.match(modelLabel({ model: "beta", providerThinkingLevel: "low" }), /\(low\)$/);
	assert.match(modelLabel({ model: "alpha", thinkingLevel: "off" }), /\(off\)$/);
	assert.equal(modelLabel({ model: "legacy" }).trim(), "· legacy");
	assert.equal(modelLabel(), "");
});
