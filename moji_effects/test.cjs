const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const script = fs.readFileSync(__dirname + "/engine.js", "utf8");
const { compose, splitText, preset, recipes } = vm.runInNewContext(
  script + ";({compose,splitText,preset,recipes})",
);
assert.equal(splitText("か\u3099👩‍💻").length, 2);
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
console.log("Moji Studio tests passed");
