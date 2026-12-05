// Sample catalogue for the demo. Composers are fictional; tracks are generated test tones.
// The real product would load composers we hold signed permission letters for.

import type { Composer, Track } from "./types";

export const COMPOSERS: Composer[] = [
  {
    id: "cmp_meera",
    name: "Meera Raghavan",
    city: "Chennai",
    permission: {
      channels: ["youtube_ad", "social_ad", "web_video", "ctv", "tv"],
      territories: ["WORLD"],
      allowsExclusive: false,
      allowsPolitical: false,
      documentRef: "DEMO-PERM-001",
    },
    ladder: {
      steps: [
        { kind: "add_channel", channel: "social_ad" },
        { kind: "add_channel", channel: "ctv" },
        { kind: "extend", months: 3 },
        { kind: "expand", territory: "EU" },
      ],
      factor: 1,
    },
  },
  {
    id: "cmp_kabir",
    name: "Kabir Sethi",
    city: "Mumbai",
    permission: {
      channels: ["youtube_ad", "social_ad", "web_video"],
      territories: ["WORLD"],
      allowsExclusive: false,
      allowsPolitical: false,
      documentRef: "DEMO-PERM-002",
    },
    ladder: {
      steps: [
        { kind: "add_channel", channel: "social_ad" },
        { kind: "extend", months: 3 },
        { kind: "expand", territory: "EU" },
      ],
      factor: 1,
    },
  },
  {
    id: "cmp_ananya",
    name: "Ananya Iyer",
    city: "Bengaluru",
    permission: {
      channels: ["youtube_ad", "social_ad", "web_video", "ctv", "tv", "film"],
      territories: ["WORLD"],
      allowsExclusive: true,
      allowsPolitical: false,
      documentRef: "DEMO-PERM-003",
    },
    // Charges 10% above list for options, in exchange for locking them for 12 months.
    ladder: {
      steps: [
        { kind: "add_channel", channel: "ctv" },
        { kind: "extend", months: 6 },
        { kind: "expand", territory: "WORLD" },
      ],
      factor: 1.1,
    },
  },
  {
    id: "cmp_rohan",
    name: "Rohan Das",
    city: "Kolkata",
    permission: {
      channels: ["youtube_ad", "web_video"],
      territories: ["EU"],
      allowsExclusive: false,
      allowsPolitical: false,
      documentRef: "DEMO-PERM-004",
    },
    ladder: {
      steps: [
        { kind: "add_channel", channel: "web_video" },
        { kind: "extend", months: 3 },
        { kind: "expand", territory: "EU" },
      ],
      factor: 1,
    },
  },
];

// Tone recipe: root frequency (Hz), scale steps in semitones, notes per beat.
export interface ToneRecipe {
  rootHz: number;
  scale: number[];
  notesPerBeat: number;
}

export const TRACKS: (Omit<Track, "filePath"> & { recipe: ToneRecipe })[] = [
  { id: "trk_monsoon_pulse", composerId: "cmp_meera", title: "Monsoon Pulse", mood: "uplifting", tags: ["electronic", "travel", "upbeat"], bpm: 118, durationSec: 20, recipe: { rootHz: 220, scale: [0, 2, 4, 7, 9], notesPerBeat: 2 } },
  { id: "trk_harbour_lights", composerId: "cmp_meera", title: "Harbour Lights", mood: "calm", tags: ["ambient", "lifestyle", "warm"], bpm: 72, durationSec: 20, recipe: { rootHz: 196, scale: [0, 3, 5, 7, 10], notesPerBeat: 1 } },
  { id: "trk_city_sprint", composerId: "cmp_kabir", title: "City Sprint", mood: "energetic", tags: ["sport", "drums", "fast"], bpm: 140, durationSec: 20, recipe: { rootHz: 247, scale: [0, 2, 3, 7, 8], notesPerBeat: 4 } },
  { id: "trk_saffron_morning", composerId: "cmp_kabir", title: "Saffron Morning", mood: "hopeful", tags: ["acoustic", "food", "bright"], bpm: 96, durationSec: 20, recipe: { rootHz: 262, scale: [0, 4, 5, 7, 11], notesPerBeat: 2 } },
  { id: "trk_quiet_loom", composerId: "cmp_ananya", title: "Quiet Loom", mood: "reflective", tags: ["piano", "fashion", "minimal"], bpm: 64, durationSec: 20, recipe: { rootHz: 175, scale: [0, 2, 5, 7, 9], notesPerBeat: 1 } },
  { id: "trk_neon_bazaar", composerId: "cmp_ananya", title: "Neon Bazaar", mood: "playful", tags: ["electronic", "retail", "quirky"], bpm: 124, durationSec: 20, recipe: { rootHz: 294, scale: [0, 1, 4, 5, 7, 8], notesPerBeat: 2 } },
  { id: "trk_river_road", composerId: "cmp_rohan", title: "River Road", mood: "nostalgic", tags: ["guitar", "automotive", "warm"], bpm: 88, durationSec: 20, recipe: { rootHz: 165, scale: [0, 2, 4, 7, 9], notesPerBeat: 2 } },
  { id: "trk_tea_garden", composerId: "cmp_rohan", title: "Tea Garden", mood: "gentle", tags: ["strings", "wellness", "slow"], bpm: 60, durationSec: 20, recipe: { rootHz: 220, scale: [0, 2, 3, 7, 9], notesPerBeat: 1 } },
];
