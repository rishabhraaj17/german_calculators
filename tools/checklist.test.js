// Run: node --test tools/checklist.test.js
const test = require("node:test");
const assert = require("node:assert");
const { render, toggle, progress, carryTicks } = require("../public/static/checklist.js");

const MD = `# Family list

## Now
- [ ] First **important** thing
  - [x] Nested, done
- [ ] Second

| Date | What |
|---|---|
| **03.03.2027** | Register |

---
See [the city](https://example.org/a_(b)) or https://example.org/c.
`;

test("headings start at h2 and tasks carry their line and state", () => {
  const html = render(MD);
  assert.match(html, /<h2>Family list<\/h2>/);
  assert.match(html, /<h3>Now<\/h3>/);
  assert.match(html, /<input type="checkbox" data-line="3"> <span>First <strong>important<\/strong> thing<\/span>/);
  assert.match(html, /<input type="checkbox" data-line="4" checked> <span>Nested, done<\/span>/);
});

test("indented items are nested inside the item above", () => {
  assert.match(render("- [ ] a\n  - [ ] b\n- [ ] c"),
    /^<ul><li class="task"><label>.*?<\/label><ul><li class="task">.*?<\/li><\/ul><\/li><li class="task">.*<\/li><\/ul>$/);
});

test("tables, rules and links are rendered", () => {
  const html = render(MD);
  assert.match(html, /<table><thead><tr><th>Date<\/th><th>What<\/th><\/tr><\/thead><tbody><tr><td><strong>03\.03\.2027<\/strong><\/td><td>Register<\/td><\/tr><\/tbody><\/table>/);
  assert.match(html, /<hr>/);
  assert.match(html, /<a href="https:\/\/example\.org\/a_\(b\)" target="_blank" rel="noopener">the city<\/a>/);
  assert.match(html, /<a href="https:\/\/example\.org\/c" target="_blank" rel="noopener">https:\/\/example\.org\/c<\/a>\./);
});

test("an imported file cannot inject markup or script links", () => {
  const html = render('<img src=x onerror=alert(1)>\n[x](javascript:alert(1))\n- [ ] "><script>');
  assert.doesNotMatch(html, /<img|<script|href="javascript/);
  assert.match(html, /&lt;img/);
});

test("ticking changes only that line, and progress follows", () => {
  assert.deepStrictEqual(progress(MD), { done: 1, total: 3 });
  const ticked = toggle(MD, 3, true);
  assert.strictEqual(ticked.split("\n")[3], "- [x] First **important** thing");
  assert.deepStrictEqual(progress(ticked), { done: 2, total: 3 });
  assert.strictEqual(toggle(ticked, 3, false), MD);
  assert.strictEqual(toggle(MD, 0, true), MD); // not a task
});

test("replacing the file keeps the ticks of tasks that are still in it", () => {
  const before = "- [x] same task\n- [x] dropped task\n- [ ] open task";
  const after = "## New\n- [ ] added task\n  - [ ] same task\n- [x] open task";
  assert.strictEqual(carryTicks(before, after), "## New\n- [ ] added task\n  - [x] same task\n- [x] open task");
  assert.strictEqual(carryTicks("", after), after);
});
