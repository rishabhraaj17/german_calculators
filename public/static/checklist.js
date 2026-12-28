// A checklist kept as Markdown text: rendering, ticking and counting. No DOM here, so it can be tested in Node.
(function (exports) {
  "use strict";
  const TASK = /^(\s*- \[)([ xX])(\] )/;
  const ITEM = /^(\s*)- (?:\[([ xX])\] )?(.*)$/;
  const LINK = /\[([^\]]+)\]\((https?:\/\/(?:[^\s()]|\([^\s()]*\))+)\)|(https?:\/\/[^\s<]*[^\s<.,;:!?)\]])/g;

  const escape = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const anchor = (url, text) => `<a href="${url}" target="_blank" rel="noopener">${text}</a>`;
  const inline = (s) => escape(s)
    .replace(LINK, (_, text, url, bare) => (bare ? anchor(bare, bare) : anchor(url, text)))
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>");

  const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => inline(c.trim()));
  function table(rows) {
    const [head, ...body] = rows.filter((r) => !/^[\s|:-]+$/.test(r)).map(cells);
    const tr = (tag) => (row) => `<tr>${row.map((c) => `<${tag}>${c}</${tag}>`).join("")}</tr>`;
    return `<div class="table-scroll"><table><thead>${tr("th")(head)}</thead><tbody>${body.map(tr("td")).join("")}</tbody></table></div>`;
  }

  function render(md) {
    const lines = String(md).split(/\r?\n/);
    const levels = []; // indentation of the open lists
    let html = "";
    const closeLists = () => { while (levels.pop() !== undefined) html += "</li></ul>"; };
    for (let n = 0; n < lines.length; n++) {
      const line = lines[n];
      const item = ITEM.exec(line);
      if (item) {
        const indent = item[1].length;
        if (!levels.length || indent > levels[levels.length - 1]) {
          html += "<ul>";
          levels.push(indent);
        } else {
          while (levels.length > 1 && indent < levels[levels.length - 1]) { html += "</li></ul>"; levels.pop(); }
          html += "</li>";
        }
        html += item[2] === undefined ? `<li>${inline(item[3])}`
          : `<li class="task"><label><input type="checkbox" data-line="${n}"${item[2] === " " ? "" : " checked"}> <span>${inline(item[3])}</span></label>`;
        continue;
      }
      closeLists();
      const heading = /^(#{1,3}) (.*)$/.exec(line);
      if (heading) html += `<h${heading[1].length + 1}>${inline(heading[2])}</h${heading[1].length + 1}>`;
      else if (/^---+\s*$/.test(line)) html += "<hr>";
      else if (line.startsWith("|")) {
        const rows = [line];
        while (lines[n + 1]?.startsWith("|")) rows.push(lines[++n]);
        html += table(rows);
      } else if (line.trim()) html += `<p>${inline(line.trim())}</p>`;
    }
    closeLists();
    return html;
  }

  function toggle(md, line, checked) {
    const lines = md.split("\n");
    if (lines[line] !== undefined) lines[line] = lines[line].replace(TASK, `$1${checked ? "x" : " "}$3`);
    return lines.join("\n");
  }

  function progress(md) {
    const marks = md.split("\n").map((l) => TASK.exec(l)).filter(Boolean);
    return { done: marks.filter((m) => m[2] !== " ").length, total: marks.length };
  }

  // a newer version of the list keeps what was ticked in the old one, matched by the task's text
  function carryTicks(before, after) {
    const text = (l) => l.replace(TASK, "").trim();
    const ticked = new Set(before.split("\n").filter((l) => TASK.exec(l)?.[2].trim()).map(text));
    return after.split("\n").map((l) => (TASK.test(l) && ticked.has(text(l)) ? l.replace(TASK, "$1x$3") : l)).join("\n");
  }

  Object.assign(exports, { render, toggle, progress, carryTicks });
})(typeof module !== "undefined" ? module.exports : (window.Checklist = {}));
