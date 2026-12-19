/* Harbor usage trend line
 * Dependency-free geometry for the usage trend chart.
 *
 * Browser:
 *   <script src="usage-chart-line.js"></script>
 *   window.HarborUsageLine.geometry(buckets, options)
 *
 * CommonJS:
 *   const usageLine = require("./public/usage-chart-line.js");
 *
 * geometry(buckets, options)
 *   buckets: [{ tokens: number, ... }]. Missing, invalid, or negative token
 *     values are treated as zero.
 *   options: { width, height, margin: { left, right, top, bottom }, maxValue }.
 *     Defaults: width 920, height 280,
 *     margin { left: 64, right: 18, top: 18, bottom: 42 }.
 *     maxValue optionally fixes the top of the scale (for example, to match
 *     the axis ceiling used by the bars); it never shrinks below the data max.
 *   Returns { points, linePath, areaPath }.
 *     points: [{ x, y, value, index }], centered in equal-width bucket slots.
 *     linePath: a monotone cubic SVG path.
 *     areaPath: the same curve closed to the plot baseline for a subtle fill.
 *
 * smoothPath(points)
 *   Returns just the monotone cubic SVG path for ascending { x, y } points.
 *   Empty input returns an empty string.
 */
(function (root, factory) {
  "use strict";

  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.HarborUsageLine = factory();
  }
})(typeof window !== "undefined" ? window : typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var DEFAULT_WIDTH = 920;
  var DEFAULT_HEIGHT = 280;
  var DEFAULT_MARGIN = { left: 64, right: 18, top: 18, bottom: 42 };

  function isNumber(value) {
    return typeof value === "number" && isFinite(value);
  }

  function numberOr(value, fallback) {
    return isNumber(value) ? value : fallback;
  }

  function format(value) {
    if (!isNumber(value)) return "0";
    var rounded = value;
    if (Math.abs(value) < 1e21) {
      rounded = Math.round(value * 100) / 100;
      if (!isNumber(rounded)) rounded = value;
    }
    if (rounded === 0) return "0";
    return String(rounded);
  }

  function tokenValue(bucket) {
    if (!bucket || typeof bucket !== "object") return 0;
    var value = bucket.tokens;
    if (!isNumber(value) || value < 0) return 0;
    return value;
  }

  function readOptions(options) {
    var source = options && typeof options === "object" ? options : {};
    var width = Math.max(0, numberOr(source.width, DEFAULT_WIDTH));
    var height = Math.max(0, numberOr(source.height, DEFAULT_HEIGHT));
    var sourceMargin = source.margin && typeof source.margin === "object" ? source.margin : {};

    var left = Math.max(0, numberOr(sourceMargin.left, DEFAULT_MARGIN.left));
    var right = Math.max(0, numberOr(sourceMargin.right, DEFAULT_MARGIN.right));
    var top = Math.max(0, numberOr(sourceMargin.top, DEFAULT_MARGIN.top));
    var bottom = Math.max(0, numberOr(sourceMargin.bottom, DEFAULT_MARGIN.bottom));

    left = Math.min(left, width);
    top = Math.min(top, height);

    var plotRight = Math.max(left, width - right);
    var plotBottom = Math.max(top, height - bottom);

    return {
      left: left,
      top: top,
      right: plotRight,
      bottom: plotBottom,
      plotWidth: plotRight - left,
      plotHeight: plotBottom - top
    };
  }

  function interiorSlope(previous, next) {
    if (!isNumber(previous) || !isNumber(next)) return 0;
    if (previous === 0 || next === 0) return 0;
    if ((previous < 0) !== (next < 0)) return 0;

    var slope = (previous + next) / 2;
    var limit = 3 * Math.min(Math.abs(previous), Math.abs(next));
    if (Math.abs(slope) > limit) slope = slope < 0 ? -limit : limit;
    return slope;
  }

  function curveParts(points) {
    var result = { head: "", tail: "" };
    if (!points || points.length === 0) return result;

    var first = points[0];
    result.head = "M " + format(first.x) + " " + format(first.y);
    if (points.length === 1) return result;

    var ascending = true;
    var i;
    for (i = 1; i < points.length; i += 1) {
      if (!(points[i].x > points[i - 1].x)) {
        ascending = false;
        break;
      }
    }

    // Degenerate or unsorted input still produces a finite, usable path.
    if (!ascending) {
      var straight = [];
      for (i = 1; i < points.length; i += 1) {
        straight.push(" L " + format(points[i].x) + " " + format(points[i].y));
      }
      result.tail = straight.join("");
      return result;
    }

    var slopes = new Array(points.length);
    var deltas = new Array(points.length - 1);

    for (i = 0; i < points.length - 1; i += 1) {
      var dx = points[i + 1].x - points[i].x;
      var dy = points[i + 1].y - points[i].y;
      var slope = dy / dx;
      if (!isNumber(slope)) slope = 0;
      deltas[i] = slope;
    }

    slopes[0] = deltas[0];
    slopes[points.length - 1] = deltas[deltas.length - 1];
    for (i = 1; i < points.length - 1; i += 1) {
      slopes[i] = interiorSlope(deltas[i - 1], deltas[i]);
    }

    var segments = [];
    for (i = 0; i < points.length - 1; i += 1) {
      var current = points[i];
      var following = points[i + 1];
      var span = following.x - current.x;
      var third = span / 3;
      var controlOneX = current.x + third;
      var controlOneY = current.y + slopes[i] * third;
      var controlTwoX = following.x - third;
      var controlTwoY = following.y - slopes[i + 1] * third;
      segments.push(
        " C " + format(controlOneX) + " " + format(controlOneY) +
        ", " + format(controlTwoX) + " " + format(controlTwoY) +
        ", " + format(following.x) + " " + format(following.y)
      );
    }

    result.tail = segments.join("");
    return result;
  }

  function smoothPath(points) {
    if (!Array.isArray(points) || points.length === 0) return "";

    var clean = [];
    for (var i = 0; i < points.length; i += 1) {
      var point = points[i];
      if (point && isNumber(point.x) && isNumber(point.y)) {
        clean.push({ x: point.x, y: point.y });
      }
    }
    if (clean.length === 0) return "";

    var parts = curveParts(clean);
    return parts.head + parts.tail;
  }

  function geometry(buckets, options) {
    var list = Array.isArray(buckets) ? buckets : [];
    if (list.length === 0) return { points: [], linePath: "", areaPath: "" };

    var plot = readOptions(options);
    var values = new Array(list.length);
    var maxTokens = 0;
    var i;

    for (i = 0; i < list.length; i += 1) {
      values[i] = tokenValue(list[i]);
      if (values[i] > maxTokens) maxTokens = values[i];
    }

    var scale = maxTokens > 0 ? maxTokens : 1;
    var forcedMax = options && typeof options === "object" && isNumber(options.maxValue) && options.maxValue > 0
      ? options.maxValue
      : 0;
    if (forcedMax > scale) scale = forcedMax;
    var points = new Array(list.length);
    for (i = 0; i < list.length; i += 1) {
      var slotCenter = (i + 0.5) / list.length;
      points[i] = {
        x: plot.left + slotCenter * plot.plotWidth,
        y: plot.top + (1 - values[i] / scale) * plot.plotHeight,
        value: values[i],
        index: i
      };
    }

    var parts = curveParts(points);
    var baseline = plot.bottom;
    var first = points[0];
    var last = points[points.length - 1];
    var areaPath;

    if (points.length === 1) {
      areaPath = "M " + format(first.x) + " " + format(baseline) +
        " L " + format(first.x) + " " + format(first.y) + " Z";
    } else {
      areaPath = "M " + format(first.x) + " " + format(baseline) +
        " L " + format(first.x) + " " + format(first.y) +
        parts.tail +
        " L " + format(last.x) + " " + format(baseline) + " Z";
    }

    return { points: points, linePath: parts.head + parts.tail, areaPath: areaPath };
  }

  return { geometry: geometry, smoothPath: smoothPath };
});
