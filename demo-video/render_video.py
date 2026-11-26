#!/usr/bin/env python3
"""
AegisMM — 1080p Demo Video Renderer (ETHGlobal Agentic Markets)
Renders a 1920x1080 @ 30fps MP4 walkthrough from docs/screenshots/*.png with
title card, smooth crossfade transitions, step progress indicator, lower-third
narration captions, outro card, and synthesized English voiceover audio track.

Usage:
  python3 demo-video/render_video.py
"""
from __future__ import annotations

import json
import subprocess
from pathlib import Path
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
SCREENSHOT_DIR = ROOT / "docs" / "screenshots"
OUT_DIR = Path(__file__).resolve().parent
RAW_MP4 = OUT_DIR / "aegismm-video-only.mp4"
OUT_MP4 = OUT_DIR / "aegismm-demo-1080p.mp4"
AUDIO_AIFF = OUT_DIR / "narration.aiff"

WIDTH = 1920
HEIGHT = 1080
FPS = 30

SCENES = [
    {
        "type": "title",
        "duration_s": 18.0,
        "badge": "ETHGLOBAL AGENTIC MARKETS HACKATHON",
        "title": "AegisMM — ENS-Governed Agentic Market Maker",
        "subtitle": "ENS Risk Policy + Uniswap v3/v4 Slippage & TWAP Guardrails + Hedera HCS Audit Trail",
        "caption": "Verifiable pre-trade risk guardrails and immutable SHA-256 post-trade attestations for autonomous DeFi agents.",
        "voiceover": (
            "Autonomous AI trading agents are moving real capital on chain, yet most lack verifiable pre-trade guardrails "
            "or tamper-proof post-trade audit logs. AegisMM solves this by binding every agent's identity, risk policy, "
            "Uniswap execution, and Hedera Consensus Service audit trail into one deterministic loop."
        ),
    },
    {
        "type": "screenshot",
        "file": "01-command-center-baseline.png",
        "duration_s": 22.0,
        "step": "01 / 05 · Command Center & ENS Policy Resolution",
        "caption": "Resolves agent.aegismm.eth text records (50 bps slippage, $2500 cap, 250 bps TWAP, topic 0.0.5123456) -> 2 swaps executed.",
        "voiceover": (
            "Here is the live AegisMM Command Center deployed on GitHub Pages. On the left, the agent resolves agent dot aegismm dot eth "
            "via ENS text records, loading a 50 basis point slippage ceiling, a 2500 dollar trade cap, a 250 basis point TWAP deviation limit, "
            "a 60 second oracle age cap, and its Hedera HCS topic ID. Two baseline swaps settle cleanly at 18 basis points."
        ),
    },
    {
        "type": "screenshot",
        "file": "03-uniswap-slippage-inventory.png",
        "duration_s": 22.0,
        "step": "02 / 05 · Uniswap Execution Slippage & Inventory Skew",
        "caption": "Every Uniswap quote is checked against the 50 bps ENS ceiling; 115 bps slippage and 13% flash-crash are vetoed pre-trade.",
        "voiceover": (
            "In the Uniswap Execution Slippage and Inventory Skew panel, every quote is checked against the ENS-governed 50 basis point ceiling "
            "shown by the dashed amber line. When a pool quote spikes to 115 basis points, or spot price drops 13 percent below TWAP, "
            "AegisMM vetoes the trade before a single wei hits Uniswap."
        ),
    },
    {
        "type": "screenshot",
        "file": "02-ens-identity-revocation.png",
        "duration_s": 22.0,
        "step": "03 / 05 · ENS Identity & Instant Policy Revocation",
        "caption": "Setting agent.status=revoked immediately halts all trades with RISK VETOED — zero contract redeployment needed.",
        "voiceover": (
            "ENS acts as a decentralized kill switch. Flipping agent status to revoked updates the agent badge to red and immediately halts "
            "all execution with a deterministic Risk Vetoed verdict, with zero smart contract redeployment required. "
            "Operators can also query live Ethereum Mainnet ENS names directly from the console."
        ),
    },
    {
        "type": "screenshot",
        "file": "04-stress-lab-4-scenarios.png",
        "duration_s": 22.0,
        "step": "04 / 05 · 4-Scenario Adversarial Stress Lab",
        "caption": "One-click testing of Flash-Crash (1297 bps), Stale Oracle (185s), Slippage Block (115 bps), and ENS Revocation.",
        "voiceover": (
            "The Adversarial Stress Lab lets judges test all four failure modes in one click: a 1,297 basis point flash-crash circuit breaker, "
            "a 185 second stale-oracle reject, a 115 basis point slippage block, and instant ENS policy revocation, "
            "each emitting a canonical SHA-256 commitment."
        ),
    },
    {
        "type": "screenshot",
        "file": "05-hedera-hcs-sha256-audit.png",
        "duration_s": 19.0,
        "step": "05 / 05 · Hedera HCS SHA-256 Verifiable Audit Stream",
        "caption": "Every SWAP_EXECUTED and RISK_VETOED event is SHA-256 verified in-browser and queryable on Hedera Testnet Mirror Node.",
        "voiceover": (
            "Every swap executed and risk vetoed decision is sealed with SHA-256 and logged to Hedera Consensus Service, "
            "where anyone can verify commitments in browser or query the live Hedera Testnet Mirror Node."
        ),
    },
    {
        "type": "outro",
        "duration_s": 10.0,
        "badge": "HEDERA ($15K) · UNISWAP ($5K) · ENS ($5K)",
        "title": "AegisMM — Open-Source & Ready for Production",
        "subtitle": "25/25 Vitest Suite Passing · Live GitHub Pages Console · MIT License",
        "caption": "Verify live at alphonshhhomenicmtu.github.io/aegismm-agentic-markets/ — thank you for watching!",
        "voiceover": (
            "AegisMM is open source, passes 25 out of 25 Vitest unit and adversarial tests, and is ready for production agentic markets. "
            "Thank you for watching."
        ),
    },
]


def load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = [
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf" if bold else "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
        "/Library/Fonts/Arial.ttf",
    ]
    for path in candidates:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size=size)
            except OSError:
                continue
    return ImageFont.load_default()


FONT_BADGE = load_font(22, bold=True)
FONT_TITLE = load_font(52, bold=True)
FONT_SUB = load_font(25, bold=False)
FONT_STEP = load_font(22, bold=True)
FONT_CAPTION = load_font(24, bold=False)


def render_card_frame(badge: str, title: str, subtitle: str, caption: str) -> np.ndarray:
    img = Image.new("RGB", (WIDTH, HEIGHT), (7, 11, 18))
    draw = ImageDraw.Draw(img)

    draw.rounded_rectangle([80, 140, WIDTH - 80, HEIGHT - 190], radius=24, fill=(13, 21, 32), outline=(30, 47, 69), width=2)
    draw.rounded_rectangle([140, 210, 140 + len(badge) * 14 + 44, 256], radius=20, fill=(15, 52, 67), outline=(56, 189, 248), width=2)
    draw.text((162, 221), badge, font=FONT_BADGE, fill=(56, 189, 248))

    draw.text((140, 310), title, font=FONT_TITLE, fill=(237, 243, 251))
    draw.text((140, 400), subtitle, font=FONT_SUB, fill=(142, 164, 191))

    draw.rectangle([0, HEIGHT - 120, WIDTH, HEIGHT], fill=(6, 10, 16))
    draw.line([0, HEIGHT - 120, WIDTH, HEIGHT - 120], fill=(56, 189, 248), width=3)
    draw.text((80, HEIGHT - 78), caption, font=FONT_CAPTION, fill=(226, 232, 240))
    return np.array(img)


def render_screenshot_frame(img_path: Path, step: str, caption: str) -> np.ndarray:
    canvas = Image.new("RGB", (WIDTH, HEIGHT), (7, 11, 18))
    shot = Image.open(img_path).convert("RGB")

    avail_w = WIDTH - 64
    avail_h = HEIGHT - 150
    scale = min(avail_w / shot.width, avail_h / shot.height)
    new_w = int(shot.width * scale)
    new_h = int(shot.height * scale)
    resized = shot.resize((new_w, new_h), Image.Resampling.LANCZOS)
    x_off = (WIDTH - new_w) // 2
    y_off = 20 + (avail_h - new_h) // 2
    canvas.paste(resized, (x_off, y_off))

    draw = ImageDraw.Draw(canvas)
    draw.rectangle([0, HEIGHT - 122, WIDTH, HEIGHT], fill=(8, 13, 21))
    draw.line([0, HEIGHT - 122, WIDTH, HEIGHT - 122], fill=(56, 189, 248), width=3)
    draw.text((56, HEIGHT - 104), step, font=FONT_STEP, fill=(56, 189, 248))
    draw.text((56, HEIGHT - 64), caption, font=FONT_CAPTION, fill=(237, 243, 251))
    return np.array(canvas)


def build_scene_frame(scene: dict) -> np.ndarray:
    if scene["type"] in ("title", "outro"):
        return render_card_frame(scene["badge"], scene["title"], scene["subtitle"], scene["caption"])
    return render_screenshot_frame(SCREENSHOT_DIR / scene["file"], scene["step"], scene["caption"])


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    frames = [build_scene_frame(s) for s in SCENES]
    durations = [int(round(s["duration_s"] * FPS)) for s in SCENES]

    fourcc = cv2.VideoWriter_fourcc(*"mp4v")
    writer = cv2.VideoWriter(str(RAW_MP4), fourcc, FPS, (WIDTH, HEIGHT))
    if not writer.isOpened():
        raise RuntimeError(f"Failed to open VideoWriter for {RAW_MP4}")

    fade_frames = 12
    total_frames = 0

    for idx, (frame_rgb, n_frames) in enumerate(zip(frames, durations)):
        frame_bgr = cv2.cvtColor(frame_rgb, cv2.COLOR_RGB2BGR)
        next_bgr = cv2.cvtColor(frames[idx + 1], cv2.COLOR_RGB2BGR) if idx + 1 < len(frames) else None

        hold = n_frames - (fade_frames if next_bgr is not None else 0)
        for _ in range(max(1, hold)):
            writer.write(frame_bgr)
            total_frames += 1

        if next_bgr is not None:
            for f in range(fade_frames):
                alpha = (f + 1) / (fade_frames + 1)
                blended = cv2.addWeighted(frame_bgr, 1.0 - alpha, next_bgr, alpha, 0)
                writer.write(blended)
                total_frames += 1

    writer.release()

    # Synthesize clean per-scene English voiceover and pad/align to exact scene timestamps
    narration_wavs = []
    for idx, scene in enumerate(SCENES):
        seg_aiff = OUT_DIR / f"seg_{idx}.aiff"
        seg_wav = OUT_DIR / f"seg_{idx}.wav"
        subprocess.run(["say", "-v", "Samantha", "-r", "172", "-o", str(seg_aiff), scene["voiceover"]], check=True)
        subprocess.run(
            ["ffmpeg", "-y", "-i", str(seg_aiff), "-ar", "44100", "-ac", "1", "-af", f"apad=whole_dur={scene['duration_s']}", "-t", str(scene["duration_s"]), str(seg_wav)],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        narration_wavs.append(seg_wav)
        seg_aiff.unlink(missing_ok=True)

    concat_list = OUT_DIR / "concat.txt"
    concat_list.write_text("\n".join(f"file '{w.name}'" for w in narration_wavs), encoding="utf-8")
    merged_wav = OUT_DIR / "narration_full.wav"
    subprocess.run(
        ["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(concat_list), "-c", "copy", str(merged_wav)],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    # Mux H.264 video + AAC audio cleanly for YouTube & web playback
    subprocess.run(
        [
            "ffmpeg", "-y",
            "-i", str(RAW_MP4),
            "-i", str(merged_wav),
            "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k",
            "-shortest",
            str(OUT_MP4),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    # Clean up intermediate files
    RAW_MP4.unlink(missing_ok=True)
    merged_wav.unlink(missing_ok=True)
    concat_list.unlink(missing_ok=True)
    for w in narration_wavs:
        w.unlink(missing_ok=True)

    manifest = {
        "output": str(OUT_MP4),
        "resolution": f"{WIDTH}x{HEIGHT}",
        "fps": FPS,
        "totalFrames": total_frames,
        "durationSeconds": round(total_frames / FPS, 2),
        "scenes": len(SCENES),
    }
    (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps(manifest, indent=2))


if __name__ == "__main__":
    main()
