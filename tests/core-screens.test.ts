import test from "node:test";
import assert from "node:assert/strict";
import { cleanPlanTitle, stripEmoji } from "../src/domain/planTitle";

test("cleanPlanTitle splits slot, emoji, zone and duration", () => {
  assert.deepEqual(cleanPlanTitle("PM · 🚴 Easy spin Z2 · 1:00"), { title: "Easy spin", slot: "PM", duration: "1:00", zone: "Z2" });
  assert.deepEqual(cleanPlanTitle("AM | 🏃‍♂️ Tempo run | 45 min"), { title: "Tempo run", slot: "AM", duration: "45 min" });
  assert.deepEqual(cleanPlanTitle("Threshold 4x8"), { title: "Threshold 4x8" });
  assert.equal(cleanPlanTitle("🏊").title, "Workout");
  assert.equal(cleanPlanTitle("Z2").title, "Z2");
});

test("stripEmoji removes pictographs, skin tones and joiners", () => {
  assert.equal(stripEmoji("🚴🏽‍♀️ Ride 🇳🇱"), "Ride");
  assert.equal(stripEmoji("No emoji"), "No emoji");
});
