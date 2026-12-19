"use strict";
const path = require("path");
const assert = require("assert");
const cp = require(path.join(__dirname, "..", "colorpick.js"));

function almost(a, b, eps) {
  assert.ok(Math.abs(a - b) <= (eps || 1e-6), a + " ≉ " + b);
}

// hex round trip
let p = cp.parseHex("#6a8cff");
assert.deepStrictEqual(p, { r: 106, g: 140, b: 255, a: 1 });
assert.strictEqual(cp.formatHex(p.r, p.g, p.b, p.a, true), "#6A8CFF");
p = cp.parseHex("abc");
assert.deepStrictEqual(p, { r: 170, g: 187, b: 204, a: 1 });
p = cp.parseHex("#11223380");
almost(p.a, 128 / 255, 1e-9);
assert.ok(!cp.parseHex("xyz"));

// hsv / rgb
const rgb = cp.hsvToRgb(0, 1, 1);
assert.deepStrictEqual(rgb, { r: 255, g: 0, b: 0 });
const hsv = cp.rgbToHsv(255, 0, 0);
almost(hsv.h, 0); almost(hsv.s, 1); almost(hsv.v, 1);
const mid = cp.hsvToRgb(120, 1, 0.5);
assert.strictEqual(mid.g, 128);
assert.strictEqual(cp.formatRgb(10, 20, 30, 0.5, true), "rgba(10, 20, 30, 0.5)");
assert.strictEqual(cp.formatRgb(10, 20, 30, 1, false), "rgb(10, 20, 30)");

// popover placement: prefer right of the swatch, flip when it would overflow
const size = { w: 280, h: 400 };
let pos = cp.placePopover({ left: 20, right: 50, top: 40, bottom: 62, w: 30, h: 22 }, size, { w: 800, h: 600 }, 8);
assert.strictEqual(pos.left, 58); // 50+8
assert.strictEqual(pos.top, 40);
pos = cp.placePopover({ left: 700, right: 740, top: 40, bottom: 62, w: 40, h: 22 }, size, { w: 800, h: 600 }, 8);
assert.ok(pos.left < 700, "flips to the left of the anchor");
pos = cp.placePopover({ left: 20, right: 50, top: 500, bottom: 522, w: 30, h: 22 }, size, { w: 800, h: 600 }, 8);
assert.ok(pos.top + 400 <= 600 - 8 + 1, "shifts up when the bottom overflows");

console.log("ok test_color.js");
