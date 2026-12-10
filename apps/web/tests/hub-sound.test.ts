import assert from "node:assert/strict";
import test from "node:test";
import {
  HUB_SOUND_STORAGE_KEY,
  TILE_NOTES,
  createHubSound,
  isHubSoundSupported,
  noteForTile,
  panForTile,
} from "../components/kite/hub-sound";

test("each tile gets its own note and the ring runs up the scale", () => {
  assert.equal(TILE_NOTES.length, 8);
  const notes = TILE_NOTES.map((_, index) => noteForTile(index));
  assert.deepEqual(notes, [...TILE_NOTES]);
  assert.equal(new Set(notes).size, notes.length);
  for (let index = 1; index < notes.length; index += 1) {
    assert.ok(notes[index] > notes[index - 1]);
  }
});

test("tile indices wrap instead of falling silent", () => {
  assert.equal(noteForTile(TILE_NOTES.length), noteForTile(0));
  assert.equal(noteForTile(TILE_NOTES.length + 3), noteForTile(3));
  assert.equal(noteForTile(-1), noteForTile(TILE_NOTES.length - 1));
  assert.equal(noteForTile(-TILE_NOTES.length - 2), noteForTile(6));
  assert.equal(noteForTile(Number.NaN), TILE_NOTES[0]);
});

test("the stereo field follows the board and never hard-pans", () => {
  assert.equal(panForTile(0), 0);
  assert.ok(panForTile(-54) < 0);
  assert.ok(panForTile(54) > 0);
  assert.ok(Math.abs(panForTile(54)) <= 0.42);
  assert.ok(Math.abs(panForTile(-54)) <= 0.42);
  assert.equal(panForTile(10_000), 0.42);
  assert.equal(panForTile(-10_000), -0.42);
  assert.equal(panForTile(Number.NaN), 0);
});

test("the preference key is stable so the choice survives a reload", () => {
  assert.equal(HUB_SOUND_STORAGE_KEY, "kite:hub-sound");
});

test("server and unsupported runtimes stay silent instead of throwing", () => {
  assert.equal(isHubSoundSupported(), false);
  const sound = createHubSound();
  assert.equal(sound.unlock(), false);
  assert.doesNotThrow(() => {
    sound.playTile(0, 54);
    sound.playHome();
    sound.playOff();
    sound.close();
  });
});
