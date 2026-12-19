
















(function (root, factory) {
  "use strict";

  var api = factory();

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (typeof window !== "undefined") {
    window.HarborOverviewAnalytics = api;
  }
})(typeof window !== "undefined" ? window : typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var SVG_NS = "http://www.w3.org/2000/svg";
  var instanceCount = 0;

  var BAR_COLORS = ["var(--text)", "var(--text-2)", "var(--text-3)", "var(--cache)"];

  function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function asArray(value) {
    return Array.isArray(value) ? value : [];
  }

  function text(value) {
    if (typeof value === "string") return value.trim();
    if (typeof value === "number" && isFinite(value)) return String(value);
    return "";
  }

  function numberValue(value) {
    if (typeof value === "number" && isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
      var parsed = Number(value);
      if (isFinite(parsed)) return parsed;
    }
    return null;
  }

  function nonNegative(value) {
    var parsed = numberValue(value);
    return parsed === null ? 0 : Math.max(0, parsed);
  }

  function roundOne(value) {
    return Math.round(value * 10) / 10;
  }

  function keyOf(value) {
    return text(value).toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  function dateKeyOf(value) {
    var match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text(value));
    if (!match) return null;
    var year = Number(match[1]);
    var month = Number(match[2]);
    var day = Number(match[3]);
    var date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      return null;
    }
    return match[1] + "-" + match[2] + "-" + match[3];
  }

  function anchorDate(state) {
    var generated = isRecord(state) ? dateKeyOf(state.generatedAt) : null;
    if (generated) return generated;
    var now = new Date();
    return (
      dateKeyOf(now.toISOString()) ||
      String(now.getUTCFullYear()) + "-01-01"
    );
  }

  function shiftDate(key, offset) {
    var parts = key.split("-");
    var date = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]) + offset));
    return date.toISOString().slice(0, 10);
  }

  function dateFromKey(key) {
    var normalized = dateKeyOf(key);
    if (!normalized) return null;
    return new Date(normalized + "T00:00:00.000Z");
  }

  function weekdayShort(key) {
    var date = dateFromKey(key);
    return date ? WEEKDAYS[date.getUTCDay()] : "";
  }

  function formatDate(key) {
    var date = dateFromKey(key);
    if (!date) return "";
    return MONTHS[date.getUTCMonth()] + " " + date.getUTCDate() + ", " + date.getUTCFullYear();
  }

  function formatShortDate(key) {
    var date = dateFromKey(key);
    if (!date) return "";
    return MONTHS[date.getUTCMonth()] + " " + date.getUTCDate();
  }

  function formatLongDate(key) {
    var date = dateFromKey(key);
    if (!date) return "";
    return WEEKDAYS[date.getUTCDay()] + ", " + MONTHS[date.getUTCMonth()] + " " + date.getUTCDate();
  }

  function pad2(value) {
    var number = Math.max(0, Math.floor(nonNegative(value)));
    return number < 10 ? "0" + number : String(number);
  }

  function formatDayMonthYear(key) {
    var date = dateFromKey(key);
    if (!date) return "";
    return pad2(date.getUTCDate()) + "/" + pad2(date.getUTCMonth() + 1) + "/" + String(date.getUTCFullYear()).slice(-2);
  }

  function formatRange(daily) {
    var days = asArray(daily);
    if (!days.length) return "No daily history";
    var first = days[0];
    var last = days[days.length - 1];
    var firstDate = dateFromKey(first.date);
    var lastDate = dateFromKey(last.date);
    if (!firstDate || !lastDate) return "Last 7 days";
    var sameMonth = firstDate.getUTCFullYear() === lastDate.getUTCFullYear() &&
      firstDate.getUTCMonth() === lastDate.getUTCMonth();
    if (sameMonth) {
      return MONTHS[firstDate.getUTCMonth()] + " " + firstDate.getUTCDate() + " – " +
        lastDate.getUTCDate() + ", " + lastDate.getUTCFullYear();
    }
    return formatShortDate(first.date) + " – " + formatShortDate(last.date) +
      ", " + lastDate.getUTCFullYear();
  }

  function compactNumber(value) {
    var number = nonNegative(value);
    var units = [
      { size: 1e12, suffix: "T" },
      { size: 1e9, suffix: "B" },
      { size: 1e6, suffix: "M" },
      { size: 1e3, suffix: "K" }
    ];
    for (var i = 0; i < units.length; i += 1) {
      if (number >= units[i].size) {
        var scaled = number / units[i].size;
        var digits = scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
        return trimDecimal(scaled.toFixed(digits)) + units[i].suffix;
      }
    }
    return formatInteger(number);
  }

  function trimDecimal(value) {
    return String(value).replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  }

  function formatInteger(value) {
    var number = Math.round(nonNegative(value));
    return String(number).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }

  function formatPercent(value) {
    var number = roundOne(nonNegative(value));
    return trimDecimal(number.toFixed(1)) + "%";
  }

  function formatSpend(value) {
    var number = numberValue(value);
    if (number === null) return "—";
    if (number > 0 && number < 0.01) {
      var small = number.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
      return "$" + small;
    }
    return formatCurrency(number);
  }

  function formatCurrency(value) {
    var number = Math.max(0, numberValue(value) === null ? 0 : numberValue(value));
    var digits = Math.abs(number % 1) > 0.0001 ? 2 : 0;
    return "$" + number.toFixed(digits).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }

  function formatDecimal(value) {
    var number = Math.max(0, numberValue(value) === null ? 0 : numberValue(value));
    return trimDecimal(number.toFixed(number % 1 === 0 ? 0 : 2));
  }

  function plural(count, singular) {
    var number = Math.max(0, Math.round(nonNegative(count)));
    return formatInteger(number) + " " + singular + (number === 1 ? "" : "s");
  }

  function fullValue(value) {
    return formatInteger(value);
  }





  function readTokens(rawTokens) {
    var raw = isRecord(rawTokens) ? rawTokens : {};
    var input = nonNegative(raw.input);
    var output = nonNegative(raw.output);
    var reasoning = nonNegative(raw.reasoning);
    var cacheRead = nonNegative(raw.cacheRead);
    var cacheWrite = nonNegative(raw.cacheWrite);
    var cache = cacheRead + cacheWrite;
    if (cache === 0 && numberValue(raw.cache) !== null) cache = nonNegative(raw.cache);
    var reported = numberValue(raw.total);
    var componentTotal = input + output + reasoning + cache;
    var hasData = reported !== null || ["input", "output", "reasoning", "cacheRead", "cacheWrite", "cache"]
      .some(function (key) { return numberValue(raw[key]) !== null; });

    return {
      input: input,
      output: output,
      reasoning: reasoning,
      cacheRead: cacheRead,
      cacheWrite: cacheWrite,
      cache: cache,
      total: reported !== null ? Math.max(0, reported) : componentTotal,
      hasData: hasData
    };
  }

  function countCollection(value) {
    if (Array.isArray(value)) return value.length;
    var numeric = numberValue(value);
    return numeric === null ? 0 : Math.max(0, Math.round(numeric));
  }

  function providerModels(provider) {
    return asArray(provider && provider.models).filter(isRecord);
  }

  function providerNameLookup(state) {
    var names = Object.create(null);
    function add(entry) {
      if (!isRecord(entry)) return;
      var id = text(entry.id);
      var name = text(entry.name) || text(entry.label) || text(entry.title);
      if (id && name && !names[id]) names[id] = name;
    }
    asArray(state && state.catalog && state.catalog.providers).forEach(add);
    asArray(state && state.connections).forEach(add);
    asArray(state && state.providers).forEach(add);
    return names;
  }

  function detectedIds(state) {
    var ids = Object.create(null);
    asArray(state && state.detectedProviders).forEach(function (id) {
      ids[keyOf(id)] = true;
    });
    if (isRecord(state && state.detection)) {
      Object.keys(state.detection).forEach(function (id) {
        if (isRecord(state.detection[id]) && state.detection[id].detected === true) ids[keyOf(id)] = true;
      });
    }
    return ids;
  }





  function modelNameLookup(state) {
    var names = Object.create(null);
    function add(providerId, model, override) {
      if (!isRecord(model)) return;
      var id = text(model.id) || text(model.name);
      var name = text(model.name) || text(model.label) || id;
      if (!id || !name) return;
      var keys = [];
      var providerKey = text(providerId) || text(model.provider) || text(model.providerId);
      if (providerKey) {
        keys.push(providerKey + "|" + id);
        keys.push(providerKey + "|" + keyOf(id));
      }
      keys.push(id);
      keys.push(keyOf(id));
      keys.forEach(function (key) {
        if (!key) return;
        if (override || !names[key]) names[key] = name;
      });
    }
    asArray(state && state.providers).forEach(function (provider) {
      if (!isRecord(provider)) return;
      var providerId = text(provider.id);
      providerModels(provider).forEach(function (model) { add(providerId, model, true); });
    });

    asArray(state && state.catalog && state.catalog.models).forEach(function (model) {
      add("", model, false);
    });
    return names;
  }

  function modelDisplayName(modelNames, providerId, modelId, providedName) {
    var explicit = text(providedName);
    if (explicit) return explicit;
    var id = text(modelId);
    var providerKey = text(providerId);
    if (providerKey && id) {
      if (modelNames[providerKey + "|" + id]) return modelNames[providerKey + "|" + id];
      if (modelNames[providerKey + "|" + keyOf(id)]) return modelNames[providerKey + "|" + keyOf(id)];
    }
    if (id && modelNames[id]) return modelNames[id];
    if (id && modelNames[keyOf(id)]) return modelNames[keyOf(id)];
    if (!id || keyOf(id) === "unknown") return "Unknown model";
    return id;
  }

  function buildTokenDays(state, providerNames, modelNames, anchor) {
    var series = isRecord(state && state.usageSeries) && isRecord(state.usageSeries.providers)
      ? state.usageSeries.providers
      : {};
    var providersById = Object.create(null);
    asArray(state && state.providers).forEach(function (provider) {
      if (isRecord(provider) && text(provider.id)) providersById[text(provider.id)] = provider;
    });
    var days = Object.create(null);

    function ensureDay(date) {
      if (!days[date]) days[date] = { date: date, tokens: 0, models: Object.create(null) };
      return days[date];
    }

    function addModel(date, providerId, providerName, modelId, modelName, rawTokens, totalOverride) {
      if (!date) return false;
      var parsed = readTokens(rawTokens);
      var total = totalOverride !== undefined && totalOverride !== null ? nonNegative(totalOverride) : parsed.total;
      if (!(total > 0)) return false;
      var id = text(modelId) || text(modelName) || "unknown";
      var key = (text(providerId) || "provider") + "|" + id;
      var day = ensureDay(date);
      var entry = day.models[key];
      if (!entry) {
        entry = {
          id: id,
          name: modelDisplayName(modelNames, providerId, id, modelName),
          providerId: text(providerId),
          providerName: text(providerName) || text(providerNames[text(providerId)]) || text(providerId) || "Unknown provider",
          input: 0,
          output: 0,
          reasoning: 0,
          cacheRead: 0,
          cacheWrite: 0,
          cache: 0,
          total: 0
        };
        day.models[key] = entry;
      }
      entry.input += parsed.input;
      entry.output += parsed.output;
      entry.reasoning += parsed.reasoning;
      entry.cacheRead += parsed.cacheRead;
      entry.cacheWrite += parsed.cacheWrite;
      entry.cache += parsed.cache;
      entry.total += total;
      return true;
    }

    Object.keys(series).forEach(function (providerId) {
      var providerSeries = series[providerId];
      if (!isRecord(providerSeries)) return;
      var provider = providersById[providerId] || null;
      var providerName = text(provider && provider.name) || text(providerNames[providerId]) || text(providerId) || "Unknown provider";
      var dailyPoints = asArray(providerSeries.daily).filter(isRecord);
      if (!dailyPoints.length) {
        var sessionSums = Object.create(null);
        asArray(providerSeries.sessions).forEach(function (point) {
          if (!isRecord(point)) return;
          var ts = numberValue(point.ts);
          if (ts === null) return;
          var tokens = nonNegative(point.tokens);
          if (!(tokens > 0)) return;
          var date = new Date(ts).toISOString().slice(0, 10);
          sessionSums[date] = (sessionSums[date] || 0) + tokens;
        });
        dailyPoints = Object.keys(sessionSums).map(function (date) {
          return { date: date, tokens: sessionSums[date] };
        });
      }
      var providerDates = Object.create(null);
      var modelDates = Object.create(null);
      dailyPoints.forEach(function (point) {
        var date = dateKeyOf(point.date);
        var tokens = nonNegative(point.tokens);
        if (!date || !(tokens > 0)) return;
        providerDates[date] = true;
        ensureDay(date).tokens += tokens;
        asArray(point.models).forEach(function (model) {
          if (!isRecord(model)) return;
          var id = text(model.id) || text(model.model) || text(model.name);
          if (!id) return;
          var rawTokens = isRecord(model.tokens) ? model.tokens : model;
          if (addModel(date, providerId, providerName, id, model.name || model.modelName || model.label, rawTokens, null)) {
            modelDates[date] = true;
          }
        });
      });

      var providerSessions = asArray(provider && provider.sessions);
      providerSessions.forEach(function (session) {
        if (!isRecord(session)) return;
        var date = dateKeyOf(session.updatedAt || session.createdAt);
        if (!date || !providerDates[date] || modelDates[date]) return;
        var rawTokens = isRecord(session.tokens) ? session.tokens : {};
        var total = nonNegative(session.totalTokens);
        if (!(total > 0)) total = nonNegative(rawTokens.total);
        var sessionModelId = session.model || session.modelId || session.modelName;
        addModel(
          date,
          providerId,
          providerName,
          sessionModelId,
          session.modelName && session.modelName !== sessionModelId ? session.modelName : "",
          rawTokens,
          total > 0 ? total : null
        );
      });
      if (!providerSessions.length) {
        asArray(providerSeries.sessions).forEach(function (point) {
          if (!isRecord(point) || !point.model) return;
          var ts = numberValue(point.ts);
          if (ts === null) return;
          var date = new Date(ts).toISOString().slice(0, 10);
          if (!providerDates[date] || modelDates[date]) return;
          var rawTokens = isRecord(point.breakdown) ? point.breakdown : {};
          addModel(
            date,
            providerId,
            providerName,
            point.model,
            point.modelName && point.modelName !== point.model ? point.modelName : "",
            rawTokens,
            nonNegative(point.tokens)
          );
        });
      }
    });

    var activeModels = Object.create(null);
    var rows = Object.keys(days).map(function (date) {
      var day = days[date];
      var models = Object.keys(day.models).map(function (key) {
        var model = day.models[key];
        activeModels[model.providerId + "|" + model.id] = true;
        return model;
      }).filter(function (model) {
        return model.total > 0;
      }).sort(function (left, right) {
        if (right.total !== left.total) return right.total - left.total;
        return left.name.localeCompare(right.name);
      });
      return {
        date: date,
        shortDate: formatDayMonthYear(date),
        total: day.tokens,
        modelsCount: models.length,
        models: models
      };
    });
    rows.sort(function (left, right) { return right.date.localeCompare(left.date); });
    if (rows.length && !days[anchor]) {
      rows.unshift({
        date: anchor,
        shortDate: formatDayMonthYear(anchor),
        total: 0,
        modelsCount: 0,
        models: []
      });
    }
    return {
      days: rows,
      activeModels: Object.keys(activeModels).length,
      dayCount: rows.length
    };
  }

  function buildDaily(state, anchor) {
    var days = [];
    var tokensByDate = Object.create(null);
    var start = shiftDate(anchor, -6);
    for (var index = 0; index < 7; index += 1) {
      var key = shiftDate(start, index);
      tokensByDate[key] = 0;
      days.push(key);
    }

    var series = isRecord(state && state.usageSeries) && isRecord(state.usageSeries.providers)
      ? state.usageSeries.providers
      : {};

    Object.keys(series).forEach(function (providerId) {
      var providerSeries = series[providerId];
      if (!isRecord(providerSeries)) return;
      asArray(providerSeries.daily).forEach(function (point) {
        if (!isRecord(point)) return;
        var key = dateKeyOf(point.date);
        if (!key || !Object.prototype.hasOwnProperty.call(tokensByDate, key)) return;
        var tokens = numberValue(point.tokens);
        if (tokens === null || tokens <= 0) return;
        tokensByDate[key] += tokens;
      });
    });

    return days.map(function (key) {
      return {
        date: key,
        label: weekdayShort(key),
        tokens: tokensByDate[key]
      };
    });
  }





  function buildProviderRows(state, totalTokens, names) {
    var merged = Object.create(null);
    var detected = detectedIds(state);

    asArray(state && state.providers).forEach(function (provider, index) {
      if (!isRecord(provider)) return;
      var id = text(provider.id) || text(provider.name) || "provider-" + (index + 1);
      if (!merged[id]) {
        merged[id] = {
          id: id,
          name: text(provider.name) || names[id] || id,
          status: text(provider.status),
          tokens: 0,
          sessions: 0,
          models: 0,
          detected: Boolean(detected[keyOf(id)])
        };
      }
      var row = merged[id];
      row.tokens += readTokens(provider.tokens).total;
      row.sessions += countCollection(provider.sessions);
      row.models += providerModels(provider).length;
      if (!row.name && text(provider.name)) row.name = text(provider.name);
      if (!row.status) row.status = text(provider.status);
      if (detected[keyOf(id)]) row.detected = true;
    });

    return Object.keys(merged).map(function (id) {
      var row = merged[id];
      row.share = totalTokens > 0 ? roundOne((row.tokens / totalTokens) * 100) : 0;
      return row;
    }).sort(function (left, right) {
      if (right.tokens !== left.tokens) return right.tokens - left.tokens;
      return left.name.localeCompare(right.name);
    });
  }

  function buildModelSummary(state, names) {
    var count = 0;
    var providerCount = 0;
    var topModel = null;

    asArray(state && state.providers).forEach(function (provider) {
      if (!isRecord(provider)) return;
      var models = providerModels(provider);
      if (!models.length) return;
      providerCount += 1;
      count += models.length;
      var providerName = text(provider.name) || names[text(provider.id)] || text(provider.id);
      models.forEach(function (model) {
        var tokens = readTokens(model.tokens).total;
        if (tokens <= 0) return;
        if (!topModel || tokens > topModel.tokens) {
          topModel = {
            id: text(model.id) || text(model.name) || "",
            name: text(model.name) || text(model.label) || text(model.id) || "Unnamed model",
            providerName: providerName,
            tokens: tokens
          };
        }
      });
    });

    var catalogModels = asArray(state && state.catalog && state.catalog.models).filter(isRecord);
    return {
      count: count > 0 ? count : catalogModels.length,
      providerCount: providerCount > 0
        ? providerCount
        : asArray(state && state.catalog && state.catalog.providers).filter(isRecord).length,
      catalogCount: catalogModels.length,
      topModel: topModel
    };
  }

  function classifyStatus(value) {
    var status = text(value).toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
    if (status === "running" || status === "in progress" || status === "working" || status === "active" || status === "starting") {
      return "running";
    }
    if (status === "completed" || status === "complete" || status === "done" || status === "succeeded" || status === "success") {
      return "completed";
    }
    if (status === "failed" || status === "fail" || status === "error" || status === "errored") {
      return "failed";
    }
    return "other";
  }

  function buildAgentSummary(state, names) {


    var agents = asArray(state && state.agents).filter(function (agent) {
      if (!isRecord(agent)) return false;
      var source = text(agent.source).toLowerCase();
      return source.indexOf("local process scan") < 0 && !agent.pid && !text(agent.processName);
    });
    var counts = { total: agents.length, running: 0, completed: 0, failed: 0, other: 0 };
    var byProvider = Object.create(null);

    agents.forEach(function (agent) {
      counts[classifyStatus(agent.status)] += 1;
      var rawProvider = text(agent.providerName) || text(agent.provider);
      var providerName = text(agent.providerName) || names[text(agent.provider)] || rawProvider || "Unknown";
      byProvider[providerName] = (byProvider[providerName] || 0) + 1;
    });

    var busiestProvider = null;
    Object.keys(byProvider).forEach(function (name) {
      var count = byProvider[name];
      if (!busiestProvider || count > busiestProvider.count ||
        (count === busiestProvider.count && name.localeCompare(busiestProvider.name) < 0)) {
        busiestProvider = { name: name, count: count };
      }
    });

    return {
      total: counts.total,
      running: counts.running,
      completed: counts.completed,
      failed: counts.failed,
      other: counts.other,
      busiestProvider: busiestProvider
    };
  }

  function isTheosLimit(limit) {
    if (!isRecord(limit)) return false;
    var kind = keyOf(limit.kind);
    return kind === "theos" || kind === "deepaitheos" || keyOf(limit.id) === "deepaitheos";
  }

  function limitErrorText(limit) {
    return [text(limit.error), text(limit.note), text(limit.source)].filter(Boolean).join(" ");
  }

  function buildLimitSummary(state, names) {
    var theos = null;
    var alerts = [];
    var seen = Object.create(null);

    asArray(state && state.providers).forEach(function (provider) {
      if (!isRecord(provider)) return;
      var providerName = text(provider.name) || names[text(provider.id)] || text(provider.id) || "Provider";
      asArray(provider.limits).forEach(function (limit) {
        if (!isRecord(limit)) return;

        if (!theos && isTheosLimit(limit)) {
          theos = {
            providerName: providerName,
            balance: numberValue(limit.balance),
            allowance: numberValue(limit.dailyAllowance) !== null
              ? numberValue(limit.dailyAllowance)
              : numberValue(limit.granted),
            usedPercent: numberValue(limit.usedPercent),
            remainingPercent: numberValue(limit.remainingPercent),
            resetsAt: text(limit.resetsAt) || text(limit.refreshAt) || null,
            plan: text(limit.plan) || null,
            stale: limit.stale === true,
            note: text(limit.note) || null
          };
        }

        var usedPercent = numberValue(limit.usedPercent);
        var reasons = [];
        if (usedPercent !== null && usedPercent >= 80) reasons.push("High usage");
        if (limit.stale === true) reasons.push("Stale");
        var errorText = limitErrorText(limit);
        if (text(limit.error) || /unavailable|failed|error/i.test(errorText)) reasons.push("Error");
        if (!reasons.length) return;

        var label = text(limit.label) || text(limit.kind) || text(limit.id) || "Limit";
        var dedupe = providerName + "|" + label;
        if (seen[dedupe]) return;
        seen[dedupe] = true;
        alerts.push({
          providerName: providerName,
          id: text(limit.id) || keyOf(label),
          label: label,
          usedPercent: usedPercent,
          reason: reasons.join(" · "),
          stale: limit.stale === true,
          note: text(limit.note).slice(0, 220) || null
        });
      });
    });

    return { theos: theos, alerts: alerts.slice(0, 8) };
  }

  function buildFreebuffSummary(state) {
    var provider = null;
    asArray(state && state.providers).some(function (candidate) {
      if (!isRecord(candidate)) return false;
      if (keyOf(candidate.id) === "freebuff" || keyOf(candidate.name) === "freebuff") {
        provider = candidate;
        return true;
      }
      return false;
    });

    var usage = provider && isRecord(provider.accountUsage) ? provider.accountUsage : null;
    if (!usage) return null;
    var lifetime = isRecord(usage.lifetime) ? usage.lifetime : {};
    var streak = isRecord(usage.streak) ? usage.streak : {};
    var peak = isRecord(lifetime.peakDay) ? lifetime.peakDay : {};

    return {
      lifetimeTokens: nonNegative(lifetime.totalTokens),
      savedUsd: Math.max(0, numberValue(lifetime.costUsd) === null ? 0 : numberValue(lifetime.costUsd)),
      streakCurrent: Math.max(0, Math.round(nonNegative(streak.current))),
      streakLongest: Math.max(0, Math.round(nonNegative(streak.longest))),
      todayUsed: streak.todayUsed === true,
      peakDay: dateKeyOf(peak.date) ? {
        date: dateKeyOf(peak.date),
        tokens: nonNegative(peak.tokens)
      } : null
    };
  }

  function roundMoney(value) {
    return Math.round(nonNegative(value) * 1e6) / 1e6;
  }

  function buildSpendingSummary(state) {
    var rows = [];
    var spentUsd = 0;
    var savedUsd = 0;
    var spentKnown = false;
    var savedKnown = false;
    var freebuffIncluded = false;
    var freebuffSpentUsd = 0;
    var freebuffSavedUsd = 0;

    asArray(state && state.providers).forEach(function (provider) {
      if (!isRecord(provider)) return;
      var id = text(provider.id) || text(provider.name) || "provider";
      var name = text(provider.name) || id;
      var isFreebuff = keyOf(id) === "freebuff" || keyOf(name) === "freebuff";
      var models = asArray(provider.models);
      var spent = numberValue(provider.costUsd);
      if (spent !== null && spent < 0) spent = null;
      if (spent === null && isRecord(provider.ccusage)) {
        var ccusageCost = numberValue(provider.ccusage.totalCost);
        if (ccusageCost !== null && ccusageCost >= 0) spent = ccusageCost;
      }
      if (spent === null) {
        var modelCosts = models.map(function (model) {
          return isRecord(model) ? numberValue(model.costUsd) : null;
        }).filter(function (value) {
          return value !== null && value >= 0;
        });
        if (modelCosts.length) {
          spent = modelCosts.reduce(function (sum, value) { return sum + value; }, 0);
        }
      }

      var saved = null;
      if (isFreebuff) {
        var usage = isRecord(provider.accountUsage) ? provider.accountUsage : null;
        var lifetime = usage && isRecord(usage.lifetime) ? usage.lifetime : null;
        var lifetimeSaved = lifetime ? numberValue(lifetime.costUsd) : null;
        if (lifetimeSaved !== null && lifetimeSaved >= 0) saved = lifetimeSaved;
        freebuffIncluded = true;
        if (spent === null) spent = 0;
        freebuffSpentUsd = spent;
        if (saved !== null) {
          freebuffSavedUsd = saved;
          savedKnown = true;
        }
      }

      if (spent !== null) {
        spentUsd += spent;
        spentKnown = true;
      }
      if (saved !== null) {
        savedUsd += saved;
        savedKnown = true;
      }
      rows.push({
        id: id,
        name: name,
        models: models.length,
        spentUsd: spent,
        savedUsd: saved,
        freebuff: isFreebuff
      });
    });

    return {
      spentUsd: roundMoney(spentUsd),
      savedUsd: roundMoney(savedUsd),
      spentKnown: spentKnown,
      savedKnown: savedKnown,
      freebuffIncluded: freebuffIncluded,
      freebuffSpentUsd: roundMoney(freebuffSpentUsd),
      freebuffSavedUsd: roundMoney(freebuffSavedUsd),
      providers: rows
    };
  }





  function buildAnalytics(state) {
    var source = isRecord(state) ? state : {};
    var anchor = anchorDate(source);
    var daily = buildDaily(source, anchor);
    var names = providerNameLookup(source);
    var modelNames = modelNameLookup(source);
    var tokenDayData = buildTokenDays(source, names, modelNames, anchor);

    var totals = {
      input: 0,
      output: 0,
      reasoning: 0,
      cache: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total: 0,
      sources: 0
    };

    asArray(source.providers).forEach(function (provider) {
      if (!isRecord(provider)) return;
      var tokens = readTokens(provider.tokens);
      if (tokens.hasData) totals.sources += 1;
      totals.input += tokens.input;
      totals.output += tokens.output;
      totals.reasoning += tokens.reasoning;
      totals.cache += tokens.cache;
      totals.cacheRead += tokens.cacheRead;
      totals.cacheWrite += tokens.cacheWrite;
      totals.total += tokens.total;
    });

    var providers = buildProviderRows(source, totals.total, names);
    var todayTokens = daily.length ? daily[daily.length - 1].tokens : 0;
    var previousTokens = daily.length > 1 ? daily[daily.length - 2].tokens : 0;
    var sevenDayTotal = daily.reduce(function (sum, day) { return sum + day.tokens; }, 0);
    var peakDay = daily[0] || { date: anchor, tokens: 0, label: "" };
    daily.forEach(function (day) {
      if (day.tokens > peakDay.tokens) peakDay = day;
    });

    var trendDelta = todayTokens - previousTokens;
    var trendPercent = previousTokens > 0 ? roundOne((trendDelta / previousTokens) * 100) : null;

    var composition = [
      { key: "input", label: "Input", tokens: totals.input },
      { key: "output", label: "Output", tokens: totals.output },
      { key: "reasoning", label: "Reasoning", tokens: totals.reasoning },
      { key: "cache", label: "Cache", tokens: totals.cache }
    ].map(function (part) {
      part.share = totals.total > 0 ? roundOne((part.tokens / totals.total) * 100) : 0;
      return part;
    });

    var agents = buildAgentSummary(source, names);
    var models = buildModelSummary(source, names);
    var limits = buildLimitSummary(source, names);
    var freebuff = buildFreebuffSummary(source);
    var spending = buildSpendingSummary(source);

    return {
      generatedAt: text(source.generatedAt) || null,
      anchorDate: anchor,
      tokens: {
        input: totals.input,
        output: totals.output,
        reasoning: totals.reasoning,
        cache: totals.cache,
        cacheRead: totals.cacheRead,
        cacheWrite: totals.cacheWrite,
        total: totals.total,
        sources: totals.sources,
        today: todayTokens,
        todayDate: daily.length ? daily[daily.length - 1].date : anchor,
        sevenDayTotal: sevenDayTotal,
        sevenDayAverage: Math.round(sevenDayTotal / 7),
        peakDay: {
          date: peakDay.date,
          label: peakDay.label || weekdayShort(peakDay.date),
          tokens: peakDay.tokens
        },
        trend: {
          delta: trendDelta,
          percent: trendPercent,
          direction: trendDelta > 0 ? "up" : trendDelta < 0 ? "down" : "flat"
        },
        daily: daily,
        composition: composition
      },
      providers: providers,
      agents: agents,
      models: models,
      limits: limits,
      freebuff: freebuff,
      spending: spending,
      tokenDays: tokenDayData.days,
      tokenDaySummary: {
        activeModels: tokenDayData.activeModels,
        dayCount: tokenDayData.dayCount
      }
    };
  }





  function createElement(doc, tag, className, content) {
    var node = doc.createElement(tag);
    if (className) node.className = className;
    if (content !== undefined && content !== null) node.textContent = String(content);
    return node;
  }

  function createSvgElement(doc, tag, className) {
    var node = doc.createElementNS(SVG_NS, tag);
    if (className) node.setAttribute("class", className);
    return node;
  }

  function setAttributes(node, attributes) {
    Object.keys(attributes).forEach(function (key) {
      if (attributes[key] !== null && attributes[key] !== undefined) {
        node.setAttribute(key, String(attributes[key]));
      }
    });
  }

  function card(doc, title, note) {
    var article = createElement(doc, "article", "ov-card");
    var head = createElement(doc, "div", "ov-card-head");
    head.appendChild(createElement(doc, "h3", "ov-card-title", title));
    if (note) head.appendChild(createElement(doc, "p", "ov-card-note", note));
    article.appendChild(head);
    return article;
  }

  function kpi(doc, value, label, meta, title) {
    var box = createElement(doc, "div", "ov-kpi");
    var valueNode = createElement(doc, "span", "ov-kpi-value", value);
    if (title) valueNode.setAttribute("title", title);
    box.appendChild(valueNode);
    box.appendChild(createElement(doc, "span", "ov-kpi-label", label));
    if (meta) box.appendChild(createElement(doc, "span", "ov-kpi-meta", meta));
    return box;
  }

  function emptyState(doc, message) {
    return createElement(doc, "p", "ov-empty", message);
  }

  function buildSpark(doc, data, formatCompact) {
    var formatValue = typeof formatCompact === "function" ? formatCompact : compactNumber;
    var daily = data.tokens.daily;
    var width = 280;
    var height = 120;
    var left = 8;
    var barWidth = 26;
    var gap = 14;
    var baseline = 88;
    var plotHeight = 66;
    var max = 1;
    daily.forEach(function (day) { if (day.tokens > max) max = day.tokens; });

    var svg = createSvgElement(doc, "svg", "ov-spark");
    setAttributes(svg, {
      viewBox: "0 0 " + width + " " + height,
      preserveAspectRatio: "xMidYMid meet",
      role: "img",
      "aria-label": "Daily tokens, " + formatRange(daily) + ". Peak " +
        formatValue(data.tokens.peakDay.tokens) + " on " + formatLongDate(data.tokens.peakDay.date) + "."
    });

    var title = createSvgElement(doc, "title", "");
    title.textContent = "Daily tokens for " + formatRange(daily);
    svg.appendChild(title);

    var axis = createSvgElement(doc, "line", "ov-spark-axis");
    setAttributes(axis, { x1: left, y1: baseline + 0.5, x2: width - left, y2: baseline + 0.5 });
    svg.appendChild(axis);

    daily.forEach(function (day, index) {
      var barHeight = day.tokens > 0 ? Math.max(2, (day.tokens / max) * plotHeight) : 1;
      var x = left + index * (barWidth + gap);
      var y = baseline - barHeight;
      var rect = createSvgElement(
        doc,
        "rect",
        "ov-spark-bar" + (index === daily.length - 1 ? " is-today" : "") + (day.tokens > 0 ? "" : " is-zero")
      );
      setAttributes(rect, {
        x: x,
        y: y,
        width: barWidth,
        height: barHeight,
        rx: 2
      });
      var barTitle = createSvgElement(doc, "title", "");
      barTitle.textContent = formatLongDate(day.date) + ": " + formatValue(day.tokens) + " tokens";
      rect.appendChild(barTitle);
      svg.appendChild(rect);

      var label = createSvgElement(doc, "text", "ov-spark-label");
      setAttributes(label, {
        x: x + barWidth / 2,
        y: baseline + 17,
        "text-anchor": "middle"
      });
      label.textContent = day.label.slice(0, 1);
      svg.appendChild(label);
    });

    return svg;
  }

  function barRow(doc, options) {
    var row = createElement(doc, "div", "ov-bar-row");
    var color = options.color || BAR_COLORS[0];

    if (options.mark) {
      row.appendChild(createElement(doc, "span", "ov-bar-mark", options.mark));
    }

    var main = createElement(doc, "div", "ov-bar-main");
    var top = createElement(doc, "div", "ov-bar-top");
    top.appendChild(createElement(doc, "span", "ov-bar-label", options.label));
    if (options.meta) top.appendChild(createElement(doc, "span", "ov-bar-meta", options.meta));
    var value = createElement(doc, "span", "ov-bar-value", options.value);
    if (options.title) value.setAttribute("title", options.title);
    top.appendChild(value);
    main.appendChild(top);

    var track = createElement(doc, "div", "ov-bar-track");
    setAttributes(track, {
      role: "progressbar",
      "aria-label": options.label + ": " + options.value,
      "aria-valuemin": "0",
      "aria-valuemax": "100",
      "aria-valuenow": String(Math.max(0, Math.min(100, roundOne(options.percent))))
    });
    var fill = createElement(doc, "div", "ov-bar-fill" + (options.percent > 0 ? "" : " is-zero"));
    fill.style.width = Math.max(0, Math.min(100, options.percent)) + "%";
    fill.style.setProperty("--ov-bar-color", color);
    track.appendChild(fill);
    main.appendChild(track);
    row.appendChild(main);

    return row;
  }

  function lettermark(name) {
    var cleaned = text(name).replace(/[^a-zA-Z0-9]/g, "");
    return (cleaned.slice(0, 2) || "?").toLowerCase();
  }

  function statusPill(doc, className, label, count) {
    var pill = createElement(doc, "span", "ov-pill " + className);
    pill.setAttribute("role", "listitem");
    pill.appendChild(createElement(doc, "span", "ov-status-dot"));
    pill.appendChild(createElement(doc, "span", "", label));
    pill.appendChild(createElement(doc, "strong", "", formatInteger(count)));
    return pill;
  }

  function alertPill(doc, alert) {
    var pill = createElement(doc, "span", "ov-pill is-warn");
    pill.setAttribute("role", "listitem");
    pill.appendChild(createElement(doc, "span", "ov-status-dot"));
    var label = alert.providerName + " · " + alert.label + ": " + alert.reason;
    if (alert.usedPercent !== null) label += " (" + formatPercent(alert.usedPercent) + ")";
    pill.appendChild(createElement(doc, "span", "", label));
    if (alert.note) pill.setAttribute("title", alert.note);
    return pill;
  }

  function trendCopy(trend) {
    if (trend.percent === null) return "No prior day";
    if (trend.direction === "flat") return "No change vs yesterday";
    var sign = trend.delta > 0 ? "+" : "−";
    return sign + formatPercent(Math.abs(trend.percent)) + " vs yesterday";
  }





  function render(container, state, options) {
    if (!container || typeof container.appendChild !== "function") return null;
    var doc = container.ownerDocument || (typeof document !== "undefined" ? document : null);
    if (!doc || typeof doc.createElement !== "function") return null;

    var exactNumbers = Boolean(options && options.exactNumbers);
    function compactValue(value) {
      return exactNumbers ? formatInteger(value) : compactNumber(value);
    }
    var data = buildAnalytics(state);
    var tokens = data.tokens;
    var section = createElement(doc, "section", "overview-analytics");
    instanceCount += 1;
    var titleId = "ov-analytics-title-" + instanceCount;
    section.setAttribute("aria-labelledby", titleId);

    var head = createElement(doc, "div", "ov-section-head");
    var title = createElement(doc, "h2", "ov-section-title", "Usage analytics");
    title.setAttribute("id", titleId);
    head.appendChild(title);
    head.appendChild(createElement(doc, "p", "ov-section-note", formatRange(tokens.daily)));
    section.appendChild(head);

    var grid = createElement(doc, "div", "ov-grid");


    var kpiCard = card(doc, "Token volume", plural(tokens.sources, "provider") + " reporting");
    kpiCard.className += " ov-card-wide";
    var kpiGrid = createElement(doc, "div", "ov-kpi-grid");
    var providerMeta = tokens.sources
      ? plural(data.providers.length, "provider") + " tracked"
      : "No provider totals";
    kpiGrid.appendChild(kpi(
      doc,
      compactValue(tokens.total),
      "Total tokens",
      providerMeta,
      fullValue(tokens.total) + " tokens"
    ));
    kpiGrid.appendChild(kpi(
      doc,
      compactValue(tokens.today),
      "Today",
      trendCopy(tokens.trend),
      fullValue(tokens.today) + " tokens on " + formatDate(tokens.todayDate)
    ));
    kpiGrid.appendChild(kpi(
      doc,
      compactValue(tokens.sevenDayAverage),
      "7-day average",
      "Peak " + compactValue(tokens.peakDay.tokens) + " on " + formatLongDate(tokens.peakDay.date),
      fullValue(tokens.sevenDayTotal) + " tokens over seven days"
    ));
    kpiGrid.appendChild(kpi(
      doc,
      formatInteger(data.agents.running),
      "Active agents",
      data.agents.total
        ? formatInteger(data.agents.running) + " of " + formatInteger(data.agents.total) + " running"
        : "No agents reported",
      data.agents.total + " agents total"
    ));
    kpiCard.appendChild(kpiGrid);
    grid.appendChild(kpiCard);


    var spend = data.spending;
    var spendCard = card(doc, "Model spend", "Spent vs saved · Freebuff included");
    spendCard.className += " ov-card-wide";
    var spendLayout = createElement(doc, "div", "ov-spend");
    var spendMain = createElement(doc, "div", "ov-spend-main");
    var spendToggle = createElement(doc, "div", "ov-spend-toggle");
    spendToggle.setAttribute("role", "group");
    spendToggle.setAttribute("aria-label", "Cost view");
    var spentChoice = createElement(doc, "button", "ov-spend-choice", "Spent");
    spentChoice.setAttribute("type", "button");
    spentChoice.setAttribute("data-spend-view", "spent");
    var savedChoice = createElement(doc, "button", "ov-spend-choice", "Saved");
    savedChoice.setAttribute("type", "button");
    savedChoice.setAttribute("data-spend-view", "saved");
    spendToggle.appendChild(spentChoice);
    spendToggle.appendChild(savedChoice);
    spendMain.appendChild(spendToggle);
    var spendValue = createElement(doc, "span", "ov-spend-value");
    spendMain.appendChild(spendValue);
    var spendLabel = createElement(doc, "span", "ov-spend-label");
    spendMain.appendChild(spendLabel);
    var spendMeta = createElement(doc, "span", "ov-spend-meta");
    spendMain.appendChild(spendMeta);
    spendLayout.appendChild(spendMain);
    var spendBreakdown = createElement(doc, "div", "ov-spend-breakdown");
    spendLayout.appendChild(spendBreakdown);
    spendCard.appendChild(spendLayout);
    grid.appendChild(spendCard);

    function paintSpend(view) {
      var mode = view === "saved" ? "saved" : "spent";
      var saved = mode === "saved";
      spentChoice.className = "ov-spend-choice" + (saved ? "" : " is-active");
      savedChoice.className = "ov-spend-choice" + (saved ? " is-active" : "");
      spentChoice.setAttribute("aria-pressed", String(!saved));
      savedChoice.setAttribute("aria-pressed", String(saved));
      var value = saved ? spend.savedUsd : spend.spentUsd;
      var known = saved ? spend.savedKnown : spend.spentKnown;
      spendValue.textContent = known ? formatSpend(value) : "—";
      spendValue.setAttribute("title", known ? formatSpend(value) + (saved ? " saved" : " spent") : "No cost data reported");
      spendLabel.textContent = saved ? "Saved" : "Spent";
      if (saved) {
        spendMeta.textContent = spend.freebuffIncluded
          ? (spend.savedKnown ? "Freebuff account saved vs Claude Code API prices" : "Freebuff account saved data not reported")
          : "Freebuff not reported";
      } else {
        spendMeta.textContent = "Reported model costs" + (spend.freebuffIncluded
          ? " · Freebuff included" + (spend.freebuffSavedUsd > 0 ? " (" + formatSpend(spend.freebuffSavedUsd) + " saved)" : "")
          : " · Freebuff not reported");
      }
      spendBreakdown.textContent = "";
      var rows = spend.providers.filter(function (provider) {
        return saved ? provider.savedUsd !== null : provider.spentUsd !== null;
      });
      if (!rows.length) {
        spendBreakdown.appendChild(emptyState(doc, saved ? "No saved amounts reported." : "No model costs reported."));
        return;
      }
      rows.forEach(function (provider) {
        var row = createElement(doc, "div", "ov-spend-row");
        row.appendChild(createElement(doc, "span", "ov-spend-row-name", provider.name));
        var meta = provider.freebuff
          ? (saved ? "Freebuff included" : "Freebuff included · " + (provider.savedUsd !== null ? "saved " + formatSpend(provider.savedUsd) : "saved not reported"))
          : (provider.models > 0 ? plural(provider.models, "model") : "Usage reported");
        row.appendChild(createElement(doc, "span", "ov-spend-row-meta", meta));
        row.appendChild(createElement(doc, "span", "ov-spend-row-value", formatSpend(saved ? provider.savedUsd : provider.spentUsd)));
        spendBreakdown.appendChild(row);
      });
    }

    function chooseSpend(view, notify) {
      paintSpend(view);
      if (notify && options && typeof options.onSpendViewChange === "function") {
        options.onSpendViewChange(view === "saved" ? "saved" : "spent");
      }
    }

    if (typeof spentChoice.addEventListener === "function") {
      spentChoice.addEventListener("click", function () { chooseSpend("spent", true); });
    }
    if (typeof savedChoice.addEventListener === "function") {
      savedChoice.addEventListener("click", function () { chooseSpend("saved", true); });
    }
    paintSpend(options && options.spendView === "saved" ? "saved" : "spent");


    var sparkCard = card(doc, "Daily tokens", formatRange(tokens.daily));
    if (tokens.sevenDayTotal > 0) {
      sparkCard.appendChild(buildSpark(doc, data, compactValue));
      var sparkFoot = createElement(doc, "div", "ov-spark-foot");
      sparkFoot.appendChild(createElement(
        doc,
        "span",
        "",
        "Peak " + compactValue(tokens.peakDay.tokens) + " · " + formatLongDate(tokens.peakDay.date)
      ));
      sparkFoot.appendChild(createElement(doc, "span", "", "7-day total " + compactValue(tokens.sevenDayTotal)));
      sparkCard.appendChild(sparkFoot);
    } else {
      sparkCard.appendChild(buildSpark(doc, data, compactValue));
      sparkCard.appendChild(emptyState(doc, "No token history in the last seven days."));
    }
    grid.appendChild(sparkCard);


    var shareCard = card(doc, "Provider share", tokens.total > 0
      ? "By tokens, " + plural(data.providers.length, "provider")
      : "No provider tokens");
    if (data.providers.length && tokens.total > 0) {
      var shareList = createElement(doc, "div", "ov-bar-list");
      data.providers.forEach(function (provider, index) {
        shareList.appendChild(barRow(doc, {
          mark: lettermark(provider.name),
          label: provider.name,
          meta: plural(provider.sessions, "session") + " · " + plural(provider.models, "model"),
          value: formatPercent(provider.share) + " · " + compactValue(provider.tokens),
          title: fullValue(provider.tokens) + " tokens",
          percent: provider.share,
          color: BAR_COLORS[index % BAR_COLORS.length]
        }));
      });
      shareCard.appendChild(shareList);
    } else {
      shareCard.appendChild(emptyState(doc, "No provider tokens reported."));
    }
    grid.appendChild(shareCard);


    var dayCard = card(doc, "Tokens by day", data.tokenDays.length
      ? "dd/mm/yy · " + plural(data.tokenDaySummary.dayCount, "day") + " · " + plural(data.tokenDaySummary.activeModels, "model") + " used"
      : "dd/mm/yy · no daily history");
    dayCard.className += " ov-card-wide";
    if (data.tokenDays.length) {
      var dayList = createElement(doc, "div", "ov-token-day-list");
      data.tokenDays.forEach(function (day, index) {
        var details = createElement(doc, "details", "ov-token-day");
        details.setAttribute("data-date", day.date);
        if (index === 0) details.setAttribute("open", "");
        var summary = createElement(doc, "summary", "ov-token-day-summary");
        summary.appendChild(createElement(doc, "span", "ov-token-day-date", day.shortDate));
        summary.appendChild(createElement(
          doc,
          "span",
          "ov-token-day-meta",
          day.modelsCount ? plural(day.modelsCount, "model") : "No model detail"
        ));
        var dayTotal = createElement(doc, "span", "ov-token-day-total", compactValue(day.total) + " tokens");
        dayTotal.setAttribute("title", fullValue(day.total) + " tokens on " + formatDate(day.date));
        summary.appendChild(dayTotal);
        details.appendChild(summary);
        var dayBody = createElement(doc, "div", "ov-token-day-body");
        if (day.models.length) {
          var modelList = createElement(doc, "div", "ov-token-model-list");
          day.models.forEach(function (model) {
            var row = createElement(doc, "div", "ov-token-model");
            var head = createElement(doc, "div", "ov-token-model-head");
            head.appendChild(createElement(doc, "span", "ov-token-model-name", model.name));
            head.appendChild(createElement(doc, "span", "ov-token-model-provider", model.providerName));
            var modelTotal = createElement(doc, "span", "ov-token-model-total", compactValue(model.total) + " total");
            modelTotal.setAttribute("title", fullValue(model.total) + " tokens");
            head.appendChild(modelTotal);
            row.appendChild(head);
            var parts = createElement(doc, "div", "ov-token-parts");
            [
              { label: "Input", tokens: model.input },
              { label: "Output", tokens: model.output },
              { label: "Reasoning", tokens: model.reasoning },
              { label: "Cache", tokens: model.cache }
            ].forEach(function (part) {
              var chip = createElement(doc, "span", "ov-token-part");
              chip.appendChild(createElement(doc, "span", "ov-token-part-label", part.label));
              chip.appendChild(createElement(doc, "strong", "", compactValue(part.tokens)));
              chip.setAttribute("title", fullValue(part.tokens) + " " + part.label.toLowerCase() + " tokens");
              parts.appendChild(chip);
            });
            row.appendChild(parts);
            modelList.appendChild(row);
          });
          dayBody.appendChild(modelList);
        } else {
          dayBody.appendChild(emptyState(doc, "Per-model token breakdown is not reported for this day."));
        }
        details.appendChild(dayBody);
        dayList.appendChild(details);
      });
      dayCard.appendChild(dayList);
    } else {
      dayCard.appendChild(emptyState(doc, "No daily token history reported."));
    }
    grid.appendChild(dayCard);


    var agentNote = data.agents.total
      ? plural(data.agents.total, "agent") + (data.agents.busiestProvider
        ? " · busiest " + data.agents.busiestProvider.name + " (" + formatInteger(data.agents.busiestProvider.count) + ")"
        : "")
      : "No agents reported";
    var agentCard = card(doc, "Agent status", agentNote);
    if (data.agents.total) {
      var statusList = createElement(doc, "div", "ov-status-list");
      statusList.setAttribute("role", "list");
      statusList.appendChild(statusPill(doc, "is-running", "Running", data.agents.running));
      statusList.appendChild(statusPill(doc, "is-completed", "Completed", data.agents.completed));
      statusList.appendChild(statusPill(doc, "is-failed", "Failed", data.agents.failed));
      statusList.appendChild(statusPill(doc, "is-other", "Other", data.agents.other));
      agentCard.appendChild(statusList);
    } else {
      agentCard.appendChild(emptyState(doc, "No agents reported."));
    }
    grid.appendChild(agentCard);


    var compositionCard = card(doc, "Token composition", tokens.total > 0
      ? "Share of reported totals"
      : "No breakdown reported");
    if (tokens.total > 0) {
      var compositionList = createElement(doc, "div", "ov-bar-list");
      tokens.composition.forEach(function (part, index) {
        compositionList.appendChild(barRow(doc, {
          label: part.label,
          value: formatPercent(part.share),
          title: fullValue(part.tokens) + " " + part.label.toLowerCase() + " tokens",
          percent: part.share,
          color: BAR_COLORS[index % BAR_COLORS.length]
        }));
      });
      compositionCard.appendChild(compositionList);
    } else {
      compositionCard.appendChild(emptyState(doc, "No token breakdown reported."));
    }
    grid.appendChild(compositionCard);


    var limitNote = data.limits.theos
      ? data.limits.theos.providerName + " Theos"
      : data.limits.alerts.length
        ? plural(data.limits.alerts.length, "limit alert")
        : "No limit data";
    var limitCard = card(doc, "Limits", limitNote);
    if (data.limits.theos) {
      var theos = data.limits.theos;
      var limitGrid = createElement(doc, "div", "ov-kpi-grid ov-kpi-grid-3");
      limitGrid.appendChild(kpi(
        doc,
        theos.balance === null ? "—" : formatDecimal(theos.balance),
        "Theos balance",
        theos.plan || "Daily allowance",
        theos.balance === null ? "Balance not reported" : formatDecimal(theos.balance) + " Theos"
      ));
      limitGrid.appendChild(kpi(
        doc,
        theos.allowance === null ? "—" : formatDecimal(theos.allowance),
        "Daily allowance",
        theos.resetsAt ? "Resets " + formatDate(theos.resetsAt) : "Reset time not reported",
        theos.allowance === null ? "Allowance not reported" : formatDecimal(theos.allowance) + " Theos"
      ));
      limitGrid.appendChild(kpi(
        doc,
        theos.usedPercent === null ? "—" : formatPercent(theos.usedPercent),
        "Allowance used",
        theos.remainingPercent === null
          ? "Remaining not reported"
          : formatPercent(theos.remainingPercent) + " remaining",
        theos.note || "Theos allowance usage"
      ));
      limitCard.appendChild(limitGrid);
    }
    if (data.limits.alerts.length) {
      var alertList = createElement(doc, "div", "ov-status-list ov-limit-alerts");
      alertList.setAttribute("role", "list");
      data.limits.alerts.forEach(function (alert) {
        alertList.appendChild(alertPill(doc, alert));
      });
      limitCard.appendChild(alertList);
    } else if (data.limits.theos) {
      limitCard.appendChild(emptyState(doc, "No limit alerts."));
    } else {
      limitCard.appendChild(emptyState(doc, "No limit data reported."));
    }
    grid.appendChild(limitCard);


    var accountCard = card(doc, "Freebuff account", data.freebuff
      ? "Lifetime usage and streak"
      : "No account data");
    if (data.freebuff) {
      var account = data.freebuff;
      var accountGrid = createElement(doc, "div", "ov-kpi-grid ov-kpi-grid-3");
      accountGrid.appendChild(kpi(
        doc,
        compactValue(account.lifetimeTokens),
        "Lifetime tokens",
        account.peakDay
          ? "Peak " + compactValue(account.peakDay.tokens) + " · " + formatShortDate(account.peakDay.date)
          : "All time",
        fullValue(account.lifetimeTokens) + " lifetime tokens"
      ));
      accountGrid.appendChild(kpi(
        doc,
        formatCurrency(account.savedUsd),
        "Saved",
        "Reported by Freebuff",
        formatCurrency(account.savedUsd) + " saved"
      ));
      accountGrid.appendChild(kpi(
        doc,
        formatInteger(account.streakCurrent) + "d",
        "Current streak",
        "Longest " + plural(account.streakLongest, "day"),
        account.streakCurrent + " day streak"
      ));
      accountCard.appendChild(accountGrid);
    } else {
      accountCard.appendChild(emptyState(doc, "No Freebuff account data reported."));
    }
    grid.appendChild(accountCard);

    section.appendChild(grid);
    container.appendChild(section);
    return section;
  }

  return {
    buildAnalytics: buildAnalytics,
    render: render
  };
});
