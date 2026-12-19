/* Harbor chat Markdown renderer.
 * Builds DOM nodes only: never parses HTML strings, never runs inline HTML, and
 * only turns http/https links into anchors. Supports headings, paragraphs,
 * line breaks, bold, italic, strikethrough, inline code, fenced code blocks
 * with a copy button, links, bare URLs, ordered and unordered lists, nested
 * lists, task lists, blockquotes, tables, and horizontal rules.
 */
(function (root) {
  "use strict";
  if (root.HarborMarkdown && root.HarborMarkdown.__module) return;

  var doc = root.document;
  var MAX_DEPTH = 8;
  var UrlCtor = root.URL || (typeof URL !== "undefined" ? URL : null);

  function create(tag, className, text) {
    var node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function setAttr(node, name, value) {
    if (node && typeof node.setAttribute === "function") node.setAttribute(name, value);
  }

  function safeUrl(raw) {
    var value = String(raw == null ? "" : raw).trim();
    if (!/^https?:\/\//i.test(value)) return "";
    if (/[\u0000-\u001f\u007f]/.test(value)) return "";
    if (UrlCtor) {
      try {
        var parsed = new UrlCtor(value);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
        return parsed.href;
      } catch (error) {
        return "";
      }
    }
    return /\s/.test(value) ? "" : value;
  }

  function makeAnchor(safe) {
    var anchor = create("a", "chat-link");
    setAttr(anchor, "href", safe);
    setAttr(anchor, "target", "_blank");
    setAttr(anchor, "rel", "noopener noreferrer");
    setAttr(anchor, "title", safe);
    return anchor;
  }

  function findDoubleStarClose(text, from) {
    var pos = from;
    while ((pos = text.indexOf("**", pos)) >= 0) {
      var runEnd = pos;
      while (text.charAt(runEnd) === "*") runEnd += 1;
      var candidate = runEnd - 2;
      if (candidate > from && !/\s/.test(text.charAt(candidate - 1))) return candidate;
      pos = runEnd;
    }
    return -1;
  }

  function findSingleStarClose(text, from) {
    var pos = from;
    while ((pos = text.indexOf("*", pos)) >= 0) {
      var runEnd = pos;
      while (text.charAt(runEnd) === "*") runEnd += 1;
      if (runEnd - pos === 1) return pos;
      pos = runEnd;
    }
    return -1;
  }

  function linkTargetEnd(text, from) {
    var depth = 0;
    for (var cursor = from; cursor < text.length; cursor += 1) {
      var ch = text.charAt(cursor);
      if (ch === "\\" && cursor + 1 < text.length) {
        cursor += 1;
        continue;
      }
      if (ch === "(") depth += 1;
      else if (ch === ")") {
        if (depth === 0) return cursor;
        depth -= 1;
      }
    }
    return -1;
  }

  function appendInline(container, source, depth, allowLinks) {
    var text = String(source == null ? "" : source);
    var buffer = "";
    function flush() {
      if (!buffer) return;
      container.appendChild(doc.createTextNode(buffer));
      buffer = "";
    }
    function appendFormatted(tag, className, content, nextDepth, links) {
      var node = create(tag, className);
      appendInline(node, content, nextDepth, links);
      container.appendChild(node);
    }
    var i = 0;
    while (i < text.length) {
      var ch = text.charAt(i);

      if (ch === "\\" && i + 1 < text.length && "\\`*_{}[]()#+-.!~|>".indexOf(text.charAt(i + 1)) >= 0) {
        buffer += text.charAt(i + 1);
        i += 2;
        continue;
      }
      if (ch === "\n") {
        flush();
        container.appendChild(doc.createElement("br"));
        i += 1;
        continue;
      }
      if (ch === "`") {
        var tickEnd = i;
        while (text.charAt(tickEnd) === "`") tickEnd += 1;
        var run = tickEnd - i;
        var fence = "";
        for (var t = 0; t < run; t += 1) fence += "`";
        var closeAt = text.indexOf(fence, tickEnd);
        if (closeAt >= 0) {
          flush();
          var codeText = text.slice(tickEnd, closeAt).replace(/\s*\n\s*/g, " ");
          if (codeText.length > 2 && codeText.charAt(0) === " " && codeText.charAt(codeText.length - 1) === " " && codeText.trim()) {
            codeText = codeText.slice(1, -1);
          }
          container.appendChild(create("code", "chat-inline-code", codeText));
          i = closeAt + run;
          continue;
        }
      }

      if (depth < MAX_DEPTH) {
        // Bold italic: ***text*** or ___text___
        var tri = text.slice(i, i + 3);
        if (tri === "***" || tri === "___") {
          var triPrev = i > 0 ? text.charAt(i - 1) : "";
          var triBoundary = tri === "***"
            ? triPrev !== "*"
            : (!triPrev || (!/[A-Za-z0-9]/.test(triPrev) && triPrev !== "_"));
          if (triBoundary && text.charAt(i + 3) && !/\s/.test(text.charAt(i + 3))) {
            var triEnd = text.indexOf(tri, i + 3);
            if (triEnd > i + 3 && !/\s/.test(text.charAt(triEnd - 1))) {
              var triAfter = text.charAt(triEnd + 3);
              if (tri === "***" || !triAfter || (!/[A-Za-z0-9]/.test(triAfter) && triAfter !== "_")) {
                flush();
                var triStrong = create("strong", "chat-strong");
                var triEm = create("em", "chat-em");
                appendInline(triEm, text.slice(i + 3, triEnd), depth + 1, allowLinks);
                triStrong.appendChild(triEm);
                container.appendChild(triStrong);
                i = triEnd + 3;
                continue;
              }
            }
          }
        }

        // Bold: **text** or __text__
        var duo = text.slice(i, i + 2);
        if (duo === "**" || duo === "__") {
          var duoPrev = i > 0 ? text.charAt(i - 1) : "";
          var duoBoundary = duo === "**"
            ? duoPrev !== "*"
            : (!duoPrev || (!/[A-Za-z0-9]/.test(duoPrev) && duoPrev !== "_"));
          if (duoBoundary && text.charAt(i + 2) && !/\s/.test(text.charAt(i + 2))) {
            var duoEnd = duo === "**" ? findDoubleStarClose(text, i + 2) : text.indexOf(duo, i + 2);
            if (duoEnd > i + 2 && !/\s/.test(text.charAt(duoEnd - 1))) {
              var duoAfter = text.charAt(duoEnd + 2);
              if (duo === "**" || !duoAfter || (!/[A-Za-z0-9]/.test(duoAfter) && duoAfter !== "_")) {
                flush();
                appendFormatted("strong", "chat-strong", text.slice(i + 2, duoEnd), depth + 1, allowLinks);
                i = duoEnd + 2;
                continue;
              }
            }
          }
        }

        // Strikethrough: ~~text~~
        if (text.slice(i, i + 2) === "~~" && text.charAt(i + 2) && !/\s/.test(text.charAt(i + 2))) {
          var strikeEnd = text.indexOf("~~", i + 2);
          if (strikeEnd > i + 2 && !/\s/.test(text.charAt(strikeEnd - 1))) {
            flush();
            appendFormatted("del", "chat-strike", text.slice(i + 2, strikeEnd), depth + 1, allowLinks);
            i = strikeEnd + 2;
            continue;
          }
        }

        // Italic: *text*
        if (ch === "*" && (i === 0 || text.charAt(i - 1) !== "*") &&
            text.charAt(i + 1) && text.charAt(i + 1) !== "*" && !/\s/.test(text.charAt(i + 1))) {
          var emEnd = findSingleStarClose(text, i + 1);
          if (emEnd > i + 1 && text.charAt(emEnd - 1) !== "*" && !/\s/.test(text.charAt(emEnd - 1))) {
            flush();
            appendFormatted("em", "chat-em", text.slice(i + 1, emEnd), depth + 1, allowLinks);
            i = emEnd + 1;
            continue;
          }
        }

        // Italic: _text_ (word boundaries keep snake_case intact)
        var usPrev = i > 0 ? text.charAt(i - 1) : "";
        if (ch === "_" && (!usPrev || (!/[A-Za-z0-9]/.test(usPrev) && usPrev !== "_")) &&
            text.charAt(i + 1) && text.charAt(i + 1) !== "_" && !/\s/.test(text.charAt(i + 1))) {
          var usEnd = i + 1;
          while ((usEnd = text.indexOf("_", usEnd)) >= 0) {
            var usBefore = text.charAt(usEnd - 1);
            var usAfter = text.charAt(usEnd + 1);
            if (usBefore && !/\s/.test(usBefore) && usBefore !== "_" && usAfter !== "_" &&
                (!usAfter || !/[A-Za-z0-9]/.test(usAfter))) break;
            usEnd += 1;
          }
          if (usEnd > i + 1) {
            flush();
            appendFormatted("em", "chat-em", text.slice(i + 1, usEnd), depth + 1, allowLinks);
            i = usEnd + 1;
            continue;
          }
        }

        // Markdown link: [label](https://example.com) with optional balanced parentheses
        if (ch === "[" && allowLinks) {
          var labelEnd = text.indexOf("]", i + 1);
          if (labelEnd > i + 1 && text.charAt(labelEnd + 1) === "(") {
            var urlEnd = linkTargetEnd(text, labelEnd + 2);
            if (urlEnd > labelEnd + 2) {
              var target = text.slice(labelEnd + 2, urlEnd).trim();
              if (target.charAt(0) === "<" && target.charAt(target.length - 1) === ">") target = target.slice(1, -1).trim();
              var targetToken = target.split(/\s+/)[0] || "";
              var safe = safeUrl(targetToken);
              if (safe) {
                flush();
                var anchor = makeAnchor(safe);
                appendInline(anchor, text.slice(i + 1, labelEnd), depth + 1, false);
                container.appendChild(anchor);
                i = urlEnd + 1;
                continue;
              }
            }
          }
        }

        // Bare http(s) URL
        var protocol = text.slice(i, i + 8).toLowerCase();
        if (allowLinks && (protocol === "https://" || text.slice(i, i + 7).toLowerCase() === "http://") &&
            (i === 0 || !/[A-Za-z0-9_/]/.test(text.charAt(i - 1)))) {
          var urlScan = i;
          while (urlScan < text.length && !/[\s<>"']/.test(text.charAt(urlScan))) urlScan += 1;
          var candidate = text.slice(i, urlScan);
          while (/[.,;:!?]$/.test(candidate)) {
            candidate = candidate.slice(0, -1);
            urlScan -= 1;
          }
          while (candidate.charAt(candidate.length - 1) === ")" &&
                 (candidate.match(/\(/g) || []).length < (candidate.match(/\)/g) || []).length) {
            candidate = candidate.slice(0, -1);
            urlScan -= 1;
          }
          var bareSafe = safeUrl(candidate);
          if (bareSafe) {
            flush();
            var bare = makeAnchor(bareSafe);
            bare.textContent = candidate;
            container.appendChild(bare);
            i = urlScan;
            continue;
          }
        }
      }

      buffer += ch;
      i += 1;
    }
    flush();
  }

  function indentWidth(ws) {
    return String(ws || "").replace(/\t/g, "    ").length;
  }

  function listMatch(line) {
    return /^([ \t]*)([-+*]|\d{1,9}[.)])(?:[ \t]+(.*)|[ \t]*)$/.exec(line);
  }

  function isOrderedMarker(marker) {
    return /\d/.test(marker);
  }

  function headingMatch(line) {
    return /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/.exec(line);
  }

  function fenceMatch(line) {
    var match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!match) return null;
    if (match[1].charAt(0) === "`" && match[2].indexOf("`") >= 0) return null;
    return { char: match[1].charAt(0), len: match[1].length, info: match[2].trim() };
  }

  function hrMatch(line) {
    return /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line);
  }

  function quoteMatch(line) {
    return /^ {0,3}>[ \t]?(.*)$/.exec(line);
  }

  function splitTableRow(line) {
    var source = String(line == null ? "" : line).trim();
    if (source.charAt(0) === "|") source = source.slice(1);
    if (source.length && source.charAt(source.length - 1) === "|" && source.charAt(source.length - 2) !== "\\") {
      source = source.slice(0, -1);
    }
    var cells = [];
    var current = "";
    var escaped = false;
    for (var index = 0; index < source.length; index += 1) {
      var ch = source.charAt(index);
      if (escaped) {
        if (ch === "|") current += "|";
        else current += "\\" + ch;
        escaped = false;
        continue;
      }
      if (ch === "\\") {
        escaped = true;
        continue;
      }
      if (ch === "|") {
        cells.push(current.trim());
        current = "";
        continue;
      }
      current += ch;
    }
    if (escaped) current += "\\";
    cells.push(current.trim());
    return cells;
  }

  function tableAlignments(line) {
    if (!line || line.indexOf("|") < 0) return null;
    var cells = splitTableRow(line);
    if (!cells.length) return null;
    var aligns = [];
    for (var index = 0; index < cells.length; index += 1) {
      var cell = cells[index].trim();
      if (!/^:?-{1,}:?$/.test(cell)) return null;
      var left = cell.charAt(0) === ":";
      var right = cell.charAt(cell.length - 1) === ":";
      aligns.push(left && right ? "center" : right ? "right" : left ? "left" : "");
    }
    return aligns;
  }

  function isTableStart(lines, index) {
    if (index + 1 >= lines.length) return false;
    var header = lines[index];
    if (!header || header.indexOf("|") < 0) return false;
    var aligns = tableAlignments(lines[index + 1]);
    if (!aligns) return false;
    return splitTableRow(header).length === aligns.length;
  }

  function alignClass(align) {
    return align ? "is-" + align : "";
  }

  function renderTable(lines, index) {
    var headerCells = splitTableRow(lines[index]);
    var aligns = tableAlignments(lines[index + 1]) || [];
    var wrap = create("div", "chat-table-wrap");
    var table = create("table", "chat-table");
    var thead = create("thead");
    var headRow = create("tr");
    headerCells.forEach(function (cell, column) {
      var th = create("th", alignClass(aligns[column]));
      setAttr(th, "scope", "col");
      appendInline(th, cell, 0, true);
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    table.appendChild(thead);
    var tbody = create("tbody");
    var rowIndex = index + 2;
    while (rowIndex < lines.length) {
      var line = lines[rowIndex];
      if (!line || !line.trim() || line.indexOf("|") < 0) break;
      if (fenceMatch(line) || headingMatch(line) || quoteMatch(line)) break;
      var cells = splitTableRow(line);
      var row = create("tr");
      var columnCount = Math.max(headerCells.length, cells.length);
      for (var column = 0; column < columnCount; column += 1) {
        var td = create("td", alignClass(aligns[column]));
        appendInline(td, cells[column] || "", 0, true);
        row.appendChild(td);
      }
      tbody.appendChild(row);
      rowIndex += 1;
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    return { node: wrap, next: rowIndex };
  }

  function renderList(lines, start) {
    var first = listMatch(lines[start]);
    var baseIndent = indentWidth(first[1]);
    var ordered = isOrderedMarker(first[2]);
    var list = create(ordered ? "ol" : "ul", "chat-list");
    if (ordered) {
      var startNumber = parseInt(first[2], 10);
      if (startNumber > 1) setAttr(list, "start", String(startNumber));
    }
    var i = start;
    while (i < lines.length) {
      var match = listMatch(lines[i]);
      if (!match) break;
      if (indentWidth(match[1]) !== baseIndent || isOrderedMarker(match[2]) !== ordered) break;
      var paragraph = [match[3] || ""];
      i += 1;
      while (i < lines.length) {
        var line = lines[i];
        if (!line.trim()) {
          var nextNonBlank = i + 1;
          while (nextNonBlank < lines.length && !lines[nextNonBlank].trim()) nextNonBlank += 1;
          var afterBlank = nextNonBlank < lines.length ? listMatch(lines[nextNonBlank]) : null;
          if (afterBlank && indentWidth(afterBlank[1]) >= baseIndent) {
            i = nextNonBlank;
            break;
          }
          break;
        }
        if (listMatch(line)) break;
        if (/^ {0,3}(?:#{1,6}(?:[ \t]|$)|`{3,}|~{3,}|>)/.test(line) || hrMatch(line)) break;
        paragraph.push(line.replace(/^[ \t]+/, ""));
        i += 1;
      }

      var item = create("li", "chat-list-item");
      var task = /^\[([ xX])\](?:[ \t]+(.*)|[ \t]*)$/.exec(paragraph[0]);
      if (task) {
        item.className += " is-task";
        var box = create("input", "chat-task-box");
        box.type = "checkbox";
        box.disabled = true;
        box.checked = task[1].toLowerCase() === "x";
        box.tabIndex = -1;
        setAttr(box, "aria-label", box.checked ? "Completed task" : "Open task");
        item.appendChild(box);
        paragraph[0] = task[2] || "";
      }
      var text = create("span", "chat-list-text");
      appendInline(text, paragraph.join("\n"), 0, true);
      item.appendChild(text);

      while (i < lines.length) {
        var nested = listMatch(lines[i]);
        if (!nested || indentWidth(nested[1]) <= baseIndent) break;
        var sub = renderList(lines, i);
        if (!sub.node.childNodes.length) break;
        item.appendChild(sub.node);
        i = sub.next;
      }
      list.appendChild(item);
    }
    return { node: list, next: i };
  }

  function codeBlock(lines, start, fence, opts) {
    var codeLines = [];
    var cursor = start + 1;
    var closePattern = new RegExp("^ {0,3}" + fence.char + "{" + fence.len + ",}[ \\t]*$");
    while (cursor < lines.length && !closePattern.test(lines[cursor])) {
      codeLines.push(lines[cursor]);
      cursor += 1;
    }
    var codeText = codeLines.join("\n");
    var language = fence.info.split(/\s+/)[0] || "";
    var block = create("div", "chat-code-block");
    var bar = create("div", "chat-code-bar");
    bar.appendChild(create("span", "chat-code-lang", language || "code"));
    var copyButton = create("button", "chat-code-copy");
    copyButton.type = "button";
    setAttr(copyButton, "aria-label", "Copy code");
    setAttr(copyButton, "title", "Copy code");
    if (opts && typeof opts.makeIcon === "function") {
      try { copyButton.appendChild(opts.makeIcon("copy")); } catch (error) { /* icon is optional */ }
    }
    var copyLabel = create("span", "chat-code-copy-label", "Copy");
    copyButton.appendChild(copyLabel);
    copyButton.addEventListener("click", function () {
      if (!opts || typeof opts.copyText !== "function") return;
      copyButton.disabled = true;
      Promise.resolve().then(function () { return opts.copyText(codeText); }).then(function (ok) {
        copyButton.disabled = false;
        copyButton.classList.toggle("is-copied", Boolean(ok));
        copyLabel.textContent = ok ? "Copied" : "Copy failed";
        scheduleLabelReset();
      }).catch(function () {
        copyButton.disabled = false;
        copyButton.classList.remove("is-copied");
        copyLabel.textContent = "Copy failed";
        scheduleLabelReset();
      });
      function scheduleLabelReset() {
        if (!root.setTimeout) return;
        root.clearTimeout(copyButton._copyTimer);
        copyButton._copyTimer = root.setTimeout(function () {
          copyButton.classList.remove("is-copied");
          copyLabel.textContent = "Copy";
        }, 1600);
      }
    });
    bar.appendChild(copyButton);
    block.appendChild(bar);
    var pre = create("pre", "chat-code");
    pre.appendChild(create("code", "", codeText));
    block.appendChild(pre);
    return { node: block, next: cursor < lines.length ? cursor + 1 : cursor };
  }

  function startsBlock(lines, index) {
    var line = lines[index];
    if (!line || !line.trim()) return true;
    return Boolean(fenceMatch(line) || headingMatch(line) || hrMatch(line) || quoteMatch(line) || listMatch(line) || isTableStart(lines, index));
  }

  function renderBlocks(container, lines, depth, opts) {
    var i = 0;
    while (i < lines.length) {
      var line = lines[i];
      if (!line.trim()) {
        i += 1;
        continue;
      }

      var fence = fenceMatch(line);
      if (fence) {
        var code = codeBlock(lines, i, fence, opts);
        container.appendChild(code.node);
        i = code.next;
        continue;
      }

      var heading = headingMatch(line);
      if (heading) {
        var level = Math.min(6, heading[1].length);
        var headingNode = create("h" + level, "chat-heading is-h" + level);
        appendInline(headingNode, heading[2] || "", 0, true);
        container.appendChild(headingNode);
        i += 1;
        continue;
      }

      if (hrMatch(line)) {
        container.appendChild(create("hr", "chat-rule"));
        i += 1;
        continue;
      }

      if (quoteMatch(line)) {
        var quoted = [];
        while (i < lines.length) {
          var quote = quoteMatch(lines[i]);
          if (quote) {
            quoted.push(quote[1]);
            i += 1;
            continue;
          }
          if (!lines[i].trim() && i + 1 < lines.length && quoteMatch(lines[i + 1])) {
            quoted.push("");
            i += 1;
            continue;
          }
          break;
        }
        var quoteNode = create("blockquote", "chat-quote");
        if (depth < 4) renderBlocks(quoteNode, quoted, depth + 1, opts);
        else quoteNode.textContent = quoted.join("\n");
        container.appendChild(quoteNode);
        continue;
      }

      if (isTableStart(lines, i)) {
        var table = renderTable(lines, i);
        container.appendChild(table.node);
        i = table.next;
        continue;
      }

      if (listMatch(line)) {
        var list = renderList(lines, i);
        if (list.node.childNodes.length) {
          container.appendChild(list.node);
          i = list.next;
          continue;
        }
      }

      var paragraphLines = [line.trim()];
      i += 1;
      while (i < lines.length && lines[i].trim() && !startsBlock(lines, i)) {
        paragraphLines.push(lines[i].trim());
        i += 1;
      }
      var paragraph = create("p", "chat-paragraph");
      appendInline(paragraph, paragraphLines.join("\n"), 0, true);
      container.appendChild(paragraph);
    }
  }

  function render(container, source, renderOptions) {
    if (!container) return null;
    var opts = renderOptions || {};
    var text = String(source == null ? "" : source).replace(/\r\n?/g, "\n");
    var lines = text.split("\n");
    var start = 0;
    var end = lines.length;
    while (start < end && !lines[start].trim()) start += 1;
    while (end > start && !lines[end - 1].trim()) end -= 1;
    if (start >= end) return null;
    var wrapper = create("div", "chat-text-block chat-markdown");
    renderBlocks(wrapper, lines.slice(start, end), 0, opts);
    if (!wrapper.childNodes.length) return null;
    container.appendChild(wrapper);
    return wrapper;
  }

  root.HarborMarkdown = {
    __module: true,
    render: render
  };
})(typeof window !== "undefined" ? window : this);
