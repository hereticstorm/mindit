import {
  AudioLines,
  Image as ImageIcon,
  MessageSquare,
  Telescope,
  type LucideIcon,
} from "lucide-react";
import type { Mode } from "./types";

export interface ModeConfig {
  id: Mode;
  label: string;
  icon: LucideIcon;
  heading: string;
  blurb: string;
  placeholder: string;
  sendLabel: string;
  suggestions: string[];
}

export const MODES: ModeConfig[] = [
  {
    id: "chat",
    label: "chat",
    icon: MessageSquare,
    heading: "what's on your mind?",
    blurb: "open models, streamed token by token. the first ten messages are on us.",
    placeholder: "ask anything…",
    sendLabel: "send message",
    suggestions: [
      "explain solana accounts like i'm five",
      "write a regex for uk postcodes",
      "make my readme sound less corporate",
      "plan a 3-day trip to lisbon",
    ],
  },
  {
    id: "image",
    label: "image",
    icon: ImageIcon,
    heading: "what should we draw?",
    blurb: "describe it. get a picture, keep it, pay a fraction of a cent.",
    placeholder: "describe a scene…",
    sendLabel: "generate image",
    suggestions: [
      "a neon koi swimming through clouds",
      "minimal desk setup, violet light",
      "a tiny robot barista, watercolor",
      "solana validator tower at dusk, retro",
    ],
  },
  {
    id: "audio",
    label: "audio",
    icon: AudioLines,
    heading: "what should we say?",
    blurb: "write the line, pick a voice, get audio. pennies per script.",
    placeholder: "type what to say…",
    sendLabel: "generate audio",
    suggestions: [
      "welcome to mindit. your first ten messages are on us.",
      "a calm 20-second meditation opener",
      "trailer voice: the future runs on cents",
      "a friendly voicemail for a dev studio",
    ],
  },
  {
    id: "research",
    label: "research",
    icon: Telescope,
    heading: "what should we dig into?",
    blurb: "searches the web, reads the sources, writes the answer with citations.",
    placeholder: "ask a research question…",
    sendLabel: "start research",
    suggestions: [
      "what changed in solana token extensions this year?",
      "compressed nfts vs regular nfts",
      "how do payment channels work for ai inference?",
      "state of open-weight llms this year",
    ],
  },
];

export function modeConfig(mode: Mode): ModeConfig {
  return MODES.find((item) => item.id === mode) ?? MODES[0]!;
}

export const ASPECT_RATIOS = ["1:1", "16:9", "9:16", "3:2", "2:3"] as const;
export type AspectRatio = (typeof ASPECT_RATIOS)[number];
