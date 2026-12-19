


(function () {
  "use strict";

  var records = new WeakMap();
  var liveRecords = new Set();
  var openRecord = null;
  var observer = null;
  var started = false;
  var uid = 0;
  var idPrefix = "harbor-select-" + Math.random().toString(36).slice(2, 8);
  var scrollFrame = 0;

  var SVG_NS = "http://www.w3.org/2000/svg";

  function isElement(node) {
    return Boolean(node && node.nodeType === 1);
  }

  function isSelect(node) {
    return isElement(node) && node.tagName === "SELECT";
  }

  function text(value) {
    return String(value == null ? "" : value).replace(/\s+/g, " ").trim();
  }

  function optionText(option) {
    if (!option) return "";
    return text(option.label || option.textContent || option.value);
  }

  function nextId() {
    uid += 1;
    return idPrefix + "-" + uid;
  }

  function scopeFor(root) {
    if (root == null) return document;
    if (typeof root === "string") {
      try {
        return document.querySelector(root);
      } catch (error) {
        return null;
      }
    }
    return root;
  }

  function selectFrom(node) {
    if (!isElement(node)) return null;
    if (isSelect(node)) return node;
    if (node.closest) {
      var closest = node.closest("select");
      if (closest) return closest;
      var wrapper = node.closest(".harbor-select");
      if (wrapper) return wrapper.querySelector("select");
    }
    return null;
  }

  function changedSelectFrom(node) {
    if (isSelect(node)) return node;
    if (isElement(node) && (node.tagName === "OPTION" || node.tagName === "OPTGROUP")) {
      return node.closest("select");
    }
    return null;
  }

  function makeSvg(pathData) {
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 14 14");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    var path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", pathData);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "1.6");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    svg.appendChild(path);
    return svg;
  }

  function focusTrigger(record) {
    if (record && record.trigger && record.trigger.isConnected) {
      try {
        record.trigger.focus({ preventScroll: true });
      } catch (error) {
        record.trigger.focus();
      }
    }
  }

  function isDisabled(record) {
    if (!record) return true;
    return Boolean(record.select.disabled || record.select.matches(":disabled"));
  }

  function syncLabel(record) {
    var select = record.select;
    var trigger = record.trigger;
    var labelledBy = text(select.getAttribute("aria-labelledby"));
    var labelIds = [];

    if (labelledBy) {
      labelIds = labelledBy.split(/\s+/);
    } else {
      var labels = select.labels ? Array.prototype.slice.call(select.labels) : [];
      if (!labels.length) {
        var wrapping = select.closest("label");
        if (wrapping) labels.push(wrapping);
      }
      labels.forEach(function (label, index) {
        if (!label.id) label.id = record.id + "-label-" + index;
        if (labelIds.indexOf(label.id) < 0) labelIds.push(label.id);
      });
    }

    trigger.removeAttribute("aria-labelledby");
    trigger.removeAttribute("aria-label");

    if (labelIds.length) {
      trigger.setAttribute("aria-labelledby", labelIds.join(" "));
    } else {
      var ariaLabel = text(select.getAttribute("aria-label"));
      if (ariaLabel) {
        trigger.setAttribute("aria-label", ariaLabel);
      } else if (text(select.title)) {
        trigger.setAttribute("aria-label", text(select.title));
      } else if (text(select.name)) {
        trigger.setAttribute("aria-label", text(select.name).replace(/[_-]+/g, " "));
      } else {
        trigger.setAttribute("aria-label", "Select an option");
      }
    }

    if (select.title) trigger.title = select.title;
    else trigger.removeAttribute("title");

    if (select.required) trigger.setAttribute("aria-required", "true");
    else trigger.removeAttribute("aria-required");

    var menu = record.menu;
    menu.removeAttribute("aria-labelledby");
    menu.removeAttribute("aria-label");
    if (trigger.hasAttribute("aria-labelledby")) {
      menu.setAttribute("aria-labelledby", trigger.getAttribute("aria-labelledby"));
    } else {
      menu.setAttribute("aria-label", trigger.getAttribute("aria-label") || "Options");
    }
  }

  function syncDisabled(record) {
    var disabled = isDisabled(record);
    record.disabled = disabled;
    record.trigger.disabled = disabled;
    if (disabled) {
      record.trigger.setAttribute("aria-disabled", "true");
      if (record.open) closeRecord(record, false);
    } else {
      record.trigger.removeAttribute("aria-disabled");
    }
  }

  function optionMarkInfo(option) {
    if (!option || !option.dataset) return null;
    var icon = text(option.dataset.icon);
    var color = text(option.dataset.color);
    var initial = text(option.dataset.initial);
    if (!icon && !initial) return null;
    return { icon: icon, color: color || "currentColor", initial: initial || "?" };
  }

  function makeOptionMark(option) {
    var info = optionMarkInfo(option);
    if (!info) return null;
    var mark = document.createElement("span");
    mark.className = "harbor-select-mark";
    mark.setAttribute("aria-hidden", "true");
    mark.style.setProperty("--mark-color", info.color);
    if (info.icon) {
      var icon = document.createElement("span");
      icon.className = "harbor-select-mark-icon";
      var mask = 'url("' + info.icon.replace(/"/g, "%22") + '")';
      icon.style.webkitMaskImage = mask;
      icon.style.maskImage = mask;
      mark.appendChild(icon);
    } else {
      mark.classList.add("is-initial");
      mark.textContent = info.initial;
    }
    return mark;
  }

  function syncTriggerValue(record) {
    var select = record.select;
    var trigger = record.trigger;
    var value = record.valueEl;
    var selected = select.selectedIndex >= 0 ? select.options[select.selectedIndex] : null;
    var placeholder = false;
    var label = "";

    if (selected) {
      label = optionText(selected);
      if (selected.value === "") {
        placeholder = true;
        if (select.hasAttribute("data-placeholder")) label = text(select.getAttribute("data-placeholder"));
        else if (!label) label = "Select an option";
      }
    } else {
      placeholder = true;
      label = select.hasAttribute("data-placeholder")
        ? text(select.getAttribute("data-placeholder"))
        : "Select an option";
    }

    var info = optionMarkInfo(selected);
    var provider = selected && selected.dataset ? text(selected.dataset.provider) : "";
    var signature = [label, provider, info ? info.icon : "", info ? info.color : "", info ? info.initial : ""].join("|");
    if (record.valueSignature !== signature) {
      record.valueSignature = signature;
      value.replaceChildren();
      var mark = makeOptionMark(selected);
      if (mark) value.appendChild(mark);
      var valueLabel = document.createElement("span");
      valueLabel.className = "harbor-select-value-label";
      valueLabel.textContent = provider && !placeholder ? provider + " \u00b7 " + label : label;
      value.appendChild(valueLabel);
    }
    trigger.classList.toggle("is-placeholder", placeholder);
    trigger.setAttribute("aria-expanded", record.open ? "true" : "false");
  }

  function buildMenu(record) {
    var select = record.select;
    var menu = record.menu;
    var entries = [];
    var groupIndex = 0;
    var optionIndex = 0;

    menu.replaceChildren();
    record.entries = entries;

    function addOption(option, group, groupDisabled) {
      if (option.hidden) return;
      var entryIndex = entries.length;
      var entry = {
        native: option,
        index: entryIndex,
        disabled: Boolean(groupDisabled || option.disabled),
        el: null
      };
      var el = document.createElement("div");
      el.className = "harbor-select-option";
      el.id = record.id + "-option-" + optionIndex;
      el.setAttribute("role", "option");
      el.setAttribute("aria-selected", option.selected ? "true" : "false");
      el.dataset.index = String(entryIndex);

      if (entry.disabled) {
        el.classList.add("is-disabled");
        el.setAttribute("aria-disabled", "true");
      }
      if (option.selected) el.classList.add("is-selected");
      if (option.title) el.title = option.title;

      var mark = makeOptionMark(option);
      if (mark) el.appendChild(mark);

      var label = document.createElement("span");
      label.className = "harbor-select-option-label";
      label.textContent = optionText(option) || text(option.value) || "Option";
      el.appendChild(label);

      var check = document.createElement("span");
      check.className = "harbor-select-check";
      check.setAttribute("aria-hidden", "true");
      check.appendChild(makeSvg("M2.4 7.2 5.5 10.3 11.6 3.9"));
      el.appendChild(check);

      entry.el = el;
      entries.push(entry);
      optionIndex += 1;

      if (group) group.appendChild(el);
      else menu.appendChild(el);
    }

    Array.prototype.forEach.call(select.children, function (child) {
      if (child.tagName === "OPTGROUP") {
        var group = document.createElement("div");
        group.className = "harbor-select-group";
        group.setAttribute("role", "group");
        if (child.label) {
          var groupLabel = document.createElement("div");
          groupLabel.className = "harbor-select-group-label";
          groupLabel.id = record.id + "-group-" + groupIndex;
          groupLabel.setAttribute("role", "presentation");
          groupLabel.textContent = text(child.label);
          group.setAttribute("aria-labelledby", groupLabel.id);
          group.appendChild(groupLabel);
        }
        if (child.disabled) group.classList.add("is-disabled");
        Array.prototype.forEach.call(child.children, function (option) {
          if (option.tagName === "OPTION") addOption(option, group, child.disabled);
        });
        if (group.querySelector(".harbor-select-option")) {
          menu.appendChild(group);
          groupIndex += 1;
        }
      } else if (child.tagName === "OPTION") {
        addOption(child, null, false);
      }
    });

    if (!entries.length) {
      var empty = document.createElement("div");
      empty.className = "harbor-select-empty";
      empty.setAttribute("role", "presentation");
      empty.textContent = "No options";
      menu.appendChild(empty);
    }

    var selectedEntry = entries.find(function (entry) {
      return entry.native.selected;
    });
    record.selectedIndex = selectedEntry ? selectedEntry.index : -1;
    if (record.activeIndex >= entries.length) record.activeIndex = entries.length - 1;
  }

  function setActive(record, index, shouldScroll) {
    if (!record || !record.entries.length) {
      record.activeIndex = -1;
      record.trigger.removeAttribute("aria-activedescendant");
      return;
    }
    if (index < 0 || index >= record.entries.length) index = -1;
    if (index >= 0 && record.entries[index].disabled) index = -1;

    record.activeIndex = index;
    record.entries.forEach(function (entry, entryIndex) {
      entry.el.classList.toggle("is-active", entryIndex === index);
    });

    if (index >= 0) {
      record.trigger.setAttribute("aria-activedescendant", record.entries[index].el.id);
      if (shouldScroll) ensureVisible(record.entries[index].el, record.menu);
    } else {
      record.trigger.removeAttribute("aria-activedescendant");
    }
  }

  function activeNeighbor(record, direction) {
    var entries = record.entries;
    if (!entries.length) return -1;
    var start = record.activeIndex;
    if (start < 0) start = direction > 0 ? -1 : entries.length;
    for (var step = 0; step < entries.length; step += 1) {
      start = (start + direction + entries.length) % entries.length;
      if (!entries[start].disabled) return start;
    }
    return -1;
  }

  function ensureVisible(option, menu) {
    if (!option || !menu) return;
    var menuRect = menu.getBoundingClientRect();
    var optionRect = option.getBoundingClientRect();
    if (optionRect.top < menuRect.top) {
      menu.scrollTop -= menuRect.top - optionRect.top;
    } else if (optionRect.bottom > menuRect.bottom) {
      menu.scrollTop += optionRect.bottom - menuRect.bottom;
    }
  }

  function positionMenu(record) {
    var trigger = record.trigger;
    var menu = record.menu;
    if (!trigger.isConnected || menu.hidden) return;

    var rect = trigger.getBoundingClientRect();
    var viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    var viewportHeight = window.innerHeight;
    var margin = 8;
    var gap = 4;

    if (!rect.width || !rect.height || rect.bottom < 0 || rect.top > viewportHeight || rect.right < 0 || rect.left > viewportWidth) {
      closeRecord(record, false);
      return;
    }

    var width = Math.min(Math.max(rect.width, 208), Math.min(380, viewportWidth - margin * 2));
    width = Math.max(0, width);
    menu.style.width = width + "px";

    var left = rect.left;
    if (left + width > viewportWidth - margin) left = rect.right - width;
    left = Math.max(margin, Math.min(left, viewportWidth - margin - width));
    menu.style.left = Math.round(left) + "px";

    var below = viewportHeight - rect.bottom - margin - gap;
    var above = rect.top - margin - gap;
    var naturalHeight = Math.min(menu.scrollHeight || 0, 320);
    var side = naturalHeight <= below || below >= above ? "bottom" : "top";
    var room = side === "bottom" ? below : above;
    var maxHeight = Math.max(96, Math.min(320, room));

    menu.style.maxHeight = maxHeight + "px";
    var height = Math.min(menu.offsetHeight || menu.scrollHeight || 0, maxHeight);
    var top = side === "bottom" ? rect.bottom + gap : rect.top - height - gap;
    top = Math.max(margin, Math.min(top, viewportHeight - margin - height));

    menu.dataset.side = side;
    menu.style.top = Math.round(top) + "px";
  }

  function repositionSoon() {
    if (!openRecord || scrollFrame) return;
    scrollFrame = window.requestAnimationFrame(function () {
      scrollFrame = 0;
      if (openRecord) positionMenu(openRecord);
    });
  }

  function openRecordMenu(record, direction) {
    if (!record || record.disabled || !record.menu) return;
    if (openRecord && openRecord !== record) closeRecord(openRecord, false);

    refreshRecord(record);
    if (record.disabled || record.select.hidden) return;

    if (record.menu.parentNode !== document.body) document.body.appendChild(record.menu);
    record.menu.hidden = false;
    record.menu.removeAttribute("inert");
    record.menu.setAttribute("aria-hidden", "false");
    record.open = true;
    openRecord = record;
    record.trigger.setAttribute("aria-expanded", "true");

    positionMenu(record);
    void record.menu.offsetHeight;
    record.menu.classList.add("is-open");

    var active = record.selectedIndex;
    if (direction === "first") {
      record.activeIndex = -1;
      active = activeNeighbor(record, 1);
    } else if (direction === "last") {
      record.activeIndex = record.entries.length;
      active = activeNeighbor(record, -1);
    } else if (active < 0 || !record.entries[active] || record.entries[active].disabled) {
      record.activeIndex = -1;
      active = activeNeighbor(record, 1);
    }
    setActive(record, active, true);
    repositionSoon();
  }

  function closeRecord(record, restoreFocus) {
    if (!record) return;
    var wasOpen = record.open;
    record.open = false;
    if (openRecord === record) openRecord = null;
    if (record.trigger) {
      record.trigger.setAttribute("aria-expanded", "false");
      record.trigger.removeAttribute("aria-activedescendant");
    }
    if (record.menu) {
      record.menu.classList.remove("is-open");
      record.menu.setAttribute("aria-hidden", "true");
      record.menu.setAttribute("inert", "");
      clearTimeout(record.hideTimer);
      record.hideTimer = setTimeout(function () {
        if (!record.open && record.menu) record.menu.hidden = true;
      }, 150);
    }
    if (wasOpen && restoreFocus) {
      var active = document.activeElement;
      if (!active || active === document.body || active === record.trigger || active === record.menu) {
        focusTrigger(record);
      }
    }
  }

  function chooseEntry(record, entry) {
    if (!record || !entry || entry.disabled) return;
    var select = record.select;
    select.value = entry.native.value;
    if (select.selectedIndex !== entry.native.index) select.selectedIndex = entry.native.index;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    if (record.wrapper && record.wrapper.isConnected) refreshRecord(record);
    closeRecord(record, true);
  }

  function typeahead(record, character) {
    if (!record || record.disabled) return;
    var key = character.toLocaleLowerCase();
    if (record.typeBufferTimer) clearTimeout(record.typeBufferTimer);
    record.typeBuffer = (record.typeBuffer || "") + key;
    record.typeBufferTimer = setTimeout(function () {
      record.typeBuffer = "";
    }, 520);

    if (!record.open) openRecordMenu(record);
    if (!record.open || !record.entries.length) return;

    var query = record.typeBuffer;
    var index;

    if (query.length > 1) {
      index = record.activeIndex;
    } else {
      index = record.selectedIndex;
    }
    if (index < 0) index = -1;

    var match = -1;
    for (var step = 1; step <= record.entries.length; step += 1) {
      var candidate = (index + step + record.entries.length) % record.entries.length;
      var entry = record.entries[candidate];
      if (!entry.disabled && optionText(entry.native).toLocaleLowerCase().indexOf(query) === 0) {
        match = candidate;
        break;
      }
    }

    if (match < 0) {
      for (var all = 0; all < record.entries.length; all += 1) {
        var any = record.entries[all];
        if (!any.disabled && optionText(any.native).toLocaleLowerCase().indexOf(query) === 0) {
          match = all;
          break;
        }
      }
    }
    if (match >= 0) setActive(record, match, true);
  }

  function onTriggerKeydown(record, event) {
    if (record.disabled || event.isComposing || event.keyCode === 229) return;
    var key = event.key;

    if (key === "Enter" || key === " " || key === "Spacebar") {
      event.preventDefault();
      if (!record.open) {
        openRecordMenu(record);
      } else {
        var entry = record.entries[record.activeIndex];
        if (!entry && record.selectedIndex >= 0) entry = record.entries[record.selectedIndex];
        if (!entry) {
          record.activeIndex = -1;
          entry = record.entries[activeNeighbor(record, 1)];
        }
        if (entry) chooseEntry(record, entry);
      }
      return;
    }

    if (key === "ArrowDown" || key === "Down") {
      event.preventDefault();
      if (!record.open) openRecordMenu(record, "first");
      else setActive(record, activeNeighbor(record, 1), true);
      return;
    }

    if (key === "ArrowUp" || key === "Up") {
      event.preventDefault();
      if (!record.open) openRecordMenu(record, "last");
      else setActive(record, activeNeighbor(record, -1), true);
      return;
    }

    if (key === "Home") {
      if (!record.open) {
        event.preventDefault();
        openRecordMenu(record, "first");
      } else {
        event.preventDefault();
        record.activeIndex = -1;
        setActive(record, activeNeighbor(record, 1), true);
      }
      return;
    }

    if (key === "End") {
      if (!record.open) {
        event.preventDefault();
        openRecordMenu(record, "last");
      } else {
        event.preventDefault();
        record.activeIndex = record.entries.length;
        setActive(record, activeNeighbor(record, -1), true);
      }
      return;
    }

    if (key === "Escape" || key === "Esc") {
      if (record.open) {
        event.preventDefault();
        event.stopPropagation();
        closeRecord(record, true);
      }
      return;
    }

    if (key === "Tab") {
      closeRecord(record, false);
      return;
    }

    if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      typeahead(record, key);
    }
  }

  function refreshRecord(record) {
    if (!record || !record.select) return;
    var select = record.select;
    if (record.wrapper) record.wrapper.hidden = Boolean(select.hidden);
    if (select.hidden && record.open) closeRecord(record, false);
    syncLabel(record);
    syncDisabled(record);
    buildMenu(record);
    syncTriggerValue(record);

    if (record.open) {
      var selected = record.selectedIndex;
      if (selected < 0 || !record.entries[selected] || record.entries[selected].disabled) {
        record.activeIndex = -1;
        selected = activeNeighbor(record, 1);
      }
      setActive(record, selected, false);
      repositionSoon();
    }
  }

  function enhanceOne(select) {
    if (!isSelect(select)) return false;
    if (records.has(select)) return false;
    if (select.multiple || select.size > 1) return false;
    if (select.dataset && select.dataset.harborSelect === "off") return false;
    if (select.closest && select.closest(".harbor-select")) return false;
    if (!select.parentNode) return false;

    var parent = select.parentNode;
    var record = {
      id: nextId(),
      select: select,
      wrapper: null,
      trigger: null,
      valueEl: null,
      menu: null,
      entries: [],
      selectedIndex: -1,
      activeIndex: -1,
      disabled: false,
      open: false,
      hideTimer: 0,
      typeBuffer: "",
      typeBufferTimer: 0,
      controller: new AbortController(),
      resizeObserver: null,
      originalTabindex: select.getAttribute("tabindex"),
      originalAriaHidden: select.getAttribute("aria-hidden")
    };
    var signal = record.controller.signal;

    var wrapper = document.createElement("span");
    wrapper.className = "harbor-select";
    wrapper.setAttribute("data-harbor-select", "");
    if (select.id) wrapper.setAttribute("data-harbor-select-for", select.id);

    var trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "harbor-select-trigger";
    trigger.id = record.id + "-trigger";
    trigger.setAttribute("role", "combobox");
    trigger.setAttribute("aria-haspopup", "listbox");
    trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute("aria-controls", record.id + "-menu");

    var valueEl = document.createElement("span");
    valueEl.className = "harbor-select-value";
    trigger.appendChild(valueEl);

    var chevron = document.createElement("span");
    chevron.className = "harbor-select-chevron";
    chevron.setAttribute("aria-hidden", "true");
    chevron.appendChild(makeSvg("M3 5.4 7 9.4 11 5.4"));
    trigger.appendChild(chevron);

    var menu = document.createElement("div");
    menu.className = "harbor-select-menu";
    menu.id = record.id + "-menu";
    menu.style.position = "fixed";
    menu.style.zIndex = "950";
    menu.style.right = "auto";
    menu.style.bottom = "auto";
    menu.setAttribute("role", "listbox");
    menu.setAttribute("aria-hidden", "true");
    menu.setAttribute("inert", "");
    menu.hidden = true;
    menu.tabIndex = -1;

    record.wrapper = wrapper;
    record.trigger = trigger;
    record.valueEl = valueEl;
    record.menu = menu;

    parent.insertBefore(wrapper, select);
    wrapper.appendChild(trigger);
    wrapper.appendChild(select);
    select.classList.add("harbor-select-native");
    select.setAttribute("data-harbor-select-native", "");
    select.setAttribute("aria-hidden", "true");
    select.setAttribute("tabindex", "-1");
    select.dataset.harborEnhanced = "true";

    records.set(select, record);
    liveRecords.add(record);
    if (document.body) document.body.appendChild(menu);

    trigger.addEventListener("click", function (event) {
      if (record.disabled) return;
      event.preventDefault();
      focusTrigger(record);
      if (record.open) closeRecord(record, true);
      else openRecordMenu(record);
    }, { signal: signal });

    trigger.addEventListener("keydown", function (event) {
      onTriggerKeydown(record, event);
    }, { signal: signal });

    trigger.addEventListener("focus", function () {
      if (!record.open) refreshRecord(record);
    }, { signal: signal });

    menu.addEventListener("pointerdown", function (event) {
      if (event.target.closest(".harbor-select-option, .harbor-select-group-label, .harbor-select-empty")) {
        event.preventDefault();
      }
    }, { signal: signal });

    menu.addEventListener("focus", function () {
      focusTrigger(record);
    }, { signal: signal });

    menu.addEventListener("pointerover", function (event) {
      var option = event.target.closest(".harbor-select-option");
      if (!option || !record.open) return;
      var entry = record.entries[Number(option.dataset.index)];
      if (entry && !entry.disabled) setActive(record, entry.index, false);
    }, { signal: signal });

    menu.addEventListener("click", function (event) {
      var option = event.target.closest(".harbor-select-option");
      if (!option) {
        if (record.open) focusTrigger(record);
        return;
      }
      if (!record.open) return;
      var entry = record.entries[Number(option.dataset.index)];
      chooseEntry(record, entry);
    }, { signal: signal });

    select.addEventListener("change", function () {
      if (record.wrapper.isConnected) refreshRecord(record);
      trigger.removeAttribute("aria-invalid");
    }, { signal: signal });

    select.addEventListener("focus", function () {
      focusTrigger(record);
    }, { signal: signal });

    select.addEventListener("invalid", function () {
      trigger.setAttribute("aria-invalid", "true");
    }, { signal: signal });

    if (select.form) {
      select.form.addEventListener("reset", function () {
        setTimeout(function () {
          if (record.wrapper.isConnected) refreshRecord(record);
        }, 0);
      }, { signal: signal });
    }

    if (select.labels) {
      Array.prototype.forEach.call(select.labels, function (label) {
        label.addEventListener("click", function (event) {
          if (event.defaultPrevented) return;
          if (event.target.closest("button, a, input, select, textarea, [role='combobox']")) return;
          event.preventDefault();
          focusTrigger(record);
        }, { signal: signal });
      });
    }

    if (typeof ResizeObserver === "function") {
      record.resizeObserver = new ResizeObserver(function () {
        if (record.open) repositionSoon();
      });
      record.resizeObserver.observe(trigger);
    }

    refreshRecord(record);
    return true;
  }

  function destroyRecord(record) {
    if (!record) return;
    closeRecord(record, false);
    clearTimeout(record.hideTimer);
    clearTimeout(record.typeBufferTimer);
    record.controller.abort();
    if (record.resizeObserver) record.resizeObserver.disconnect();
    if (record.menu && record.menu.parentNode) record.menu.remove();

    var select = record.select;
    if (select) {
      select.classList.remove("harbor-select-native");
      select.removeAttribute("data-harbor-select-native");
      delete select.dataset.harborEnhanced;
      if (record.originalTabindex === null) select.removeAttribute("tabindex");
      else select.setAttribute("tabindex", record.originalTabindex);
      if (record.originalAriaHidden === null) select.removeAttribute("aria-hidden");
      else select.setAttribute("aria-hidden", record.originalAriaHidden);
    }

    if (record.wrapper) {
      if (record.wrapper.parentNode && select && select.parentNode === record.wrapper) {
        record.wrapper.parentNode.insertBefore(select, record.wrapper);
      }
      record.wrapper.remove();
    }

    records.delete(select);
    liveRecords.delete(record);
  }

  function sweepDetached() {
    liveRecords.forEach(function (record) {
      if (!record.select.isConnected || !record.wrapper.isConnected) destroyRecord(record);
    });
  }

  function enhance(root) {
    var scope = scopeFor(root);
    if (!scope) return 0;
    var selects = [];
    if (isSelect(scope)) selects.push(scope);
    if (scope.querySelectorAll) selects = selects.concat(Array.prototype.slice.call(scope.querySelectorAll("select")));
    var seen = new Set();
    var count = 0;
    selects.forEach(function (select) {
      if (seen.has(select)) return;
      seen.add(select);
      if (enhanceOne(select)) count += 1;
    });
    return count;
  }

  function refresh(target) {
    var select = null;
    if (isSelect(target)) {
      select = target;
    } else if (isElement(target)) {
      select = selectFrom(target);
    } else if (typeof target === "string") {
      var found = scopeFor(target);
      if (found) select = isSelect(found) ? found : selectFrom(found);
    }
    if (!select) return false;
    var record = records.get(select);
    if (!record) return enhanceOne(select);
    refreshRecord(record);
    return true;
  }

  function refreshAll(root) {
    var scope = scopeFor(root);
    if (!scope) return 0;
    var count = enhance(scope);
    var selects = [];
    if (isSelect(scope)) selects.push(scope);
    if (scope.querySelectorAll) selects = selects.concat(Array.prototype.slice.call(scope.querySelectorAll("select")));
    var seen = new Set();
    selects.forEach(function (select) {
      if (seen.has(select)) return;
      seen.add(select);
      var record = records.get(select);
      if (record) {
        refreshRecord(record);
        count += 1;
      }
    });
    return count;
  }

  function closeAll() {
    if (openRecord) closeRecord(openRecord, false);
  }

  function onDocumentPointerDown(event) {
    if (!openRecord) return;
    if (openRecord.trigger.contains(event.target) || openRecord.menu.contains(event.target)) return;
    closeRecord(openRecord, false);
  }

  function onDocumentKeydown(event) {
    if (!openRecord) return;
    if (event.key === "Escape" || event.key === "Esc") {
      event.preventDefault();
      event.stopPropagation();
      closeRecord(openRecord, true);
    } else if (event.key === "Tab") {
      closeRecord(openRecord, false);
    }
  }

  function startObserver() {
    if (observer || typeof MutationObserver !== "function" || !document.body) return;
    observer = new MutationObserver(function (mutations) {
      var enhanceRoots = [];
      var refreshTargets = [];
      var touched = false;

      mutations.forEach(function (mutation) {
        if (mutation.type === "childList") {
          touched = true;
          Array.prototype.forEach.call(mutation.addedNodes, function (node) {
            if (!isElement(node)) return;
            if (isSelect(node) || (node.querySelector && node.querySelector("select"))) {
              enhanceRoots.push(node);
            }
          });
          var targetSelect = changedSelectFrom(mutation.target);
          if (targetSelect) refreshTargets.push(targetSelect);
        } else if (mutation.type === "attributes") {
          var changedSelect = changedSelectFrom(mutation.target);
          if (changedSelect) refreshTargets.push(changedSelect);
        }
      });

      if (touched) sweepDetached();

      var enhanced = new Set();
      enhanceRoots.forEach(function (root) {
        if (!root.isConnected) return;
        var added = enhance(root);
        if (added) enhanced.add(root);
      });

      refreshTargets.forEach(function (select) {
        var record = records.get(select);
        if (record) refreshRecord(record);
      });
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["disabled", "aria-label", "aria-labelledby", "title", "data-placeholder", "multiple", "size", "hidden", "label", "selected", "value"]
    });
  }

  function start() {
    if (started) return;
    started = true;
    enhance(document);
    startObserver();
    document.addEventListener("pointerdown", onDocumentPointerDown, true);
    document.addEventListener("keydown", onDocumentKeydown, true);
    window.addEventListener("resize", repositionSoon);
    window.addEventListener("scroll", repositionSoon, true);
    if (window.visualViewport) {
      window.visualViewport.addEventListener("resize", repositionSoon);
      window.visualViewport.addEventListener("scroll", repositionSoon);
    }
  }

  window.HarborSelect = {
    enhance: enhance,
    refresh: refresh,
    refreshAll: refreshAll,
    closeAll: closeAll
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
