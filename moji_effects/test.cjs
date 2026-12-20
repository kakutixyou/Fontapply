const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const script = fs.readFileSync(__dirname + "/engine.js", "utf8");
const { compose, splitText, preset, recipes, ruleRange } = vm.runInNewContext(
  script + ";({compose,splitText,preset,recipes,ruleRange})",
);
assert.equal(splitText("か\u3099👩‍💻").length, 2);
const kana = compose({
  text: "かか\u3099",
  base: "Mono",
  rules: [{ group: "custom", chars: "か\u3099", rate: 100, font: "Serif" }],
});
assert.equal(kana.chars[0].font, "Mono");
assert.equal(kana.chars[1].font, "Serif");
for (const key of Object.keys(recipes)) {
  const doc = preset(key, "あいうえABC1");
  assert.equal(compose(doc).chars[0].font, doc.base);
  assert.equal(compose(doc).chars[7].font, doc.rules[1].font);
  doc.rules = [{ group: "all", font: "Mono", rate: 50 }];
  const first = compose(doc);
  assert.equal(first.totals[0], "4/8");
  assert.equal(first.chars.filter((c) => c.font === "Mono").length, 4);
  assert.deepEqual(compose(doc), first);
  doc.rules.push({ group: "custom", chars: "あ1", font: "Serif", rate: 100 });
  assert.equal(compose(doc).chars[0].font, "Serif");
  assert.equal(compose(doc).chars[7].font, "Serif");
  doc.rules = [];
  assert.ok(compose(doc).chars.every((c) => c.font === doc.base));
}
assert.equal(ruleRange("ABC", 1, 1), null);
assert.deepEqual({ ...ruleRange("か\u3099👩‍💻A", 1, 4) }, { start: 1, end: 2 });
const span = {
  text: "ABC ABC",
  base: "Mono",
  rules: [{ group: "latin", font: "Serif", rate: 100, start: 5, end: 0 }],
};
assert.equal(
  compose(span)
    .chars.map((c) => c.font[0])
    .join(""),
  "MMMMSSS",
);
span.rules[0].end = 4;
assert.equal(compose(span).totals[0], "0/0");
console.log("Moji Studio tests passed");
