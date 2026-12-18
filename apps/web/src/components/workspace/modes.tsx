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
    heading: "what are we making?",
    blurb: "chat with open models. pay only for what you use, in USDC on solana. the first messages are on us.",
    placeholder: "ask anything…",
    sendLabel: "send message",
    suggestions: [
      "explain solana accounts like i'm five",
      "write a haiku about micropayments",
      "draft a readme for my side project",
      "debug this typescript error",
    ],
  },
  {
    id: "image",
    label: "image",
    icon: ImageIcon,
    heading: "what should we draw?",
    blurb: "describe a scene. the model renders it in seconds, stores it, and you can mint it later.",
    placeholder: "describe the image…",
    sendLabel: "generate image",
    suggestions: [
      "a neon koi fish swimming through clouds, cinematic",
      "minimal isometric desk setup in violet light",
      "retro-futurist solana validator tower at dusk",
      "a tiny robot barista, soft watercolor",
    ],
  },
  {
    id: "audio",
    label: "audio",
    icon: AudioLines,
    heading: "what should we say?",
    blurb: "turn any script into speech. pick a voice, get audio instantly, pay a fraction of a cent per line.",
    placeholder: "write the script to speak…",
    sendLabel: "generate audio",
    suggestions: [
      "welcome to mindit. your first ten messages are on us.",
      "a calm 20 second meditation opening",
      "an announcement trailer for a tiny solana startup",
      "a friendly voicemail greeting for a dev studio",
    ],
  },
  {
    id: "research",
    label: "research",
    icon: Telescope,
    heading: "what should we dig into?",
    blurb: "mindit searches the web, reads the top sources, and writes a cited answer without fluff.",
    placeholder: "ask a research question…",
    sendLabel: "start research",
    suggestions: [
      "what changed in solana token extensions recently?",
      "compare compressed nfts vs standard nfts",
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
