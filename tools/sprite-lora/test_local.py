#!/usr/bin/env python3
"""Generate test sprites on Nitro with SD 1.5 + the Emberfall style LoRA (diffusers).

Optional. Training runs free on Kaggle; this script only samples images with the trained
LoRA, and is written for the 4 GB GTX 1650 in Nitro: fp16 on CUDA, model CPU offload,
VAE slicing and tiling, and one image at a time.

NOT TESTED on the GTX 1650 (the machine that wrote this has no CUDA GPU).
If it runs out of memory, use --size 384 and close other GPU apps (the browser).

Install the local packages first:
    python -m venv tools/sprite-lora/.venv
    tools/sprite-lora/.venv/bin/pip install -r tools/sprite-lora/requirements-local.txt

Examples:
    python tools/sprite-lora/test_local.py --subject "a round moss slime with sleepy eyes"
    python tools/sprite-lora/test_local.py --subject "a hooded lantern keeper" --pose "standing, facing the viewer" --count 4 --size 384
    python tools/sprite-lora/test_local.py --lora tools/sprite-lora/emberfall-style.safetensors --base-model stable-diffusion-v1-5/stable-diffusion-v1-5
"""
import argparse
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent

TRIGGER = "emberfall_sprite"
STYLE_WORDS = (
    "pixel art, twilight fantasy palette, 32-colour master palette, dark ink outline, "
    "flat stepped shading, hard edges, flat steel-grey background"
)
NEGATIVE_PROMPT = (
    "blurry, smooth shading, gradient, soft edges, photo, 3d render, text, watermark, "
    "signature, extra limbs"
)
DEFAULT_POSE = "full body game sprite, neutral pose"


def build_prompt(subject: str, pose: str) -> str:
    """Same caption order as the training set: trigger, subject, pose, fixed style words."""
    subject = subject.strip().strip(",")
    pose = (pose or DEFAULT_POSE).strip().strip(",")
    return f"{TRIGGER}, {subject}, {pose}, {STYLE_WORDS}"


def slug(text: str, limit: int = 40) -> str:
    out = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return (out or "sprite")[:limit].rstrip("-")


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate Emberfall test sprites with SD 1.5 + the style LoRA.")
    parser.add_argument("--subject", default="a round moss slime with sleepy eyes",
                        help="what to draw, for example 'a hooded lantern keeper'")
    parser.add_argument("--pose", default=DEFAULT_POSE, help="pose or view, for example 'standing, facing the viewer'")
    parser.add_argument("--count", type=int, default=2, help="number of images (default 2)")
    parser.add_argument("--lora", default=str(HERE / "emberfall-style.safetensors"),
                        help="path to the trained LoRA .safetensors file")
    parser.add_argument("--base-model", default="stable-diffusion-v1-5/stable-diffusion-v1-5",
                        help="SD 1.5 diffusers model id or local folder")
    parser.add_argument("--lora-scale", type=float, default=1.0, help="LoRA strength (default 1.0)")
    parser.add_argument("--size", type=int, default=512, help="square image size; use 384 on 4 GB if needed")
    parser.add_argument("--steps", type=int, default=25, help="sampling steps")
    parser.add_argument("--guidance", type=float, default=7.0, help="classifier-free guidance scale")
    parser.add_argument("--seed", type=int, default=42, help="first seed; images use seed + index")
    parser.add_argument("--out", default=str(HERE / "out"), help="output folder for PNGs")
    parser.add_argument("--cpu", action="store_true", help="force CPU (slow, for a smoke test only)")
    args = parser.parse_args()

    lora_path = Path(args.lora).expanduser()
    if not lora_path.is_file():
        print(f"LoRA file not found: {lora_path}", file=sys.stderr)
        print("Train it on Kaggle first (tools/sprite-lora/train-lora.ipynb) and put emberfall-style.safetensors here.", file=sys.stderr)
        return 2

    try:
        import torch
        from diffusers import DPMSolverMultistepScheduler, StableDiffusionPipeline
    except ImportError as err:
        print(f"Missing package: {err.name}. Install with: pip install -r tools/sprite-lora/requirements-local.txt", file=sys.stderr)
        return 2

    use_cuda = torch.cuda.is_available() and not args.cpu
    dtype = torch.float16 if use_cuda else torch.float32
    print(f"device: {'cuda ' + torch.cuda.get_device_name(0) if use_cuda else 'cpu'} | dtype: {dtype}")

    pipe = StableDiffusionPipeline.from_pretrained(
        args.base_model,
        torch_dtype=dtype,
        variant="fp16" if use_cuda else None,
        safety_checker=None,
        requires_safety_checker=False,
    )
    pipe.scheduler = DPMSolverMultistepScheduler.from_config(pipe.scheduler.config, use_karras_sigmas=True)

    # Load the kohya sd-scripts LoRA file (needs the peft package; see requirements-local.txt).
    pipe.load_lora_weights(str(lora_path))
    if args.lora_scale != 1.0:
        pipe.set_adapters(pipe.get_active_adapters(), adapter_weights=[args.lora_scale])

    if use_cuda:
        # Low-VRAM path for the 4 GB GTX 1650: weights move to the GPU only while in use.
        pipe.enable_model_cpu_offload()
        pipe.enable_vae_slicing()
        pipe.enable_vae_tiling()
        pipe.enable_attention_slicing()
    else:
        pipe.to("cpu")

    prompt = build_prompt(args.subject, args.pose)
    print("prompt:", prompt)
    print("negative:", NEGATIVE_PROMPT)

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    stem = slug(args.subject)
    for i in range(args.count):
        seed = args.seed + i
        generator = torch.Generator("cuda" if use_cuda else "cpu").manual_seed(seed)
        try:
            image = pipe(
                prompt=prompt,
                negative_prompt=NEGATIVE_PROMPT,
                num_inference_steps=args.steps,
                guidance_scale=args.guidance,
                width=args.size,
                height=args.size,
                generator=generator,
            ).images[0]
        except torch.cuda.OutOfMemoryError:
            torch.cuda.empty_cache()
            print("CUDA out of memory. Try --size 384, --count 1, or close other GPU apps.", file=sys.stderr)
            return 1
        target = out_dir / f"{stem}-{seed}.png"
        image.save(target)
        print("wrote", target)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
