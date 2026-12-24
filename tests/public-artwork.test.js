"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createCanvas } = require("@napi-rs/canvas");

test("all public illustrations are distinct reproducible PNGs with no source file input", async () => {
  const { artwork, renderPublicArtwork } = await import("../scripts/public-artwork.mjs");
  const seen = new Set();
  for (const [, role] of artwork) {
    const png = renderPublicArtwork(role, createCanvas);
    assert.equal(png.toString("ascii", 1, 4), "PNG");
    assert.equal(png.readUInt32BE(16), role === "icon" ? 96 : 1600);
    assert.deepEqual(png, renderPublicArtwork(role, createCanvas));
    seen.add(png.toString("base64"));
  }
  assert.equal(seen.size, 6);
});
