#!/usr/bin/env python3
"""Compare the base model and the Joegetta Mobetta writing LoRA on 3 sample prompts.

Optional local check. Training runs free on Google Colab; this script only runs the
trained adapter, and is written for the 4 GB GTX 1650 in Nitro: the base model is
loaded in 4-bit on CUDA and one prompt is answered at a time. On CPU it loads in
float32, which is slow.

NOT TESTED on the GTX 1650 (the machine that wrote this has no CUDA GPU).
Use --dry-run to check the prompts and paths without downloading a model.

Install the local packages first:
    python -m venv tools/text-lora/.venv
    tools/text-lora/.venv/bin/pip install -r tools/text-lora/requirements-local.txt

Examples:
    python tools/text-lora/test_local.py --dry-run
    python tools/text-lora/test_local.py
    python tools/text-lora/test_local.py --adapter tools/text-lora/joemobetta-writing-lora --max-new-tokens 180
"""
import argparse
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent

TRIGGER = "Joegetta Mobetta business writing."
SYSTEM_PROMPT = (
    TRIGGER + " Write business copy and messages for Joegetta Mobetta LLC, "
    "owner-operated lawn care and exterior maintenance in Gladstone, the Northland, and Greater Kansas City. "
    "Write in the voice of the owner, Joseph Goree: plain words, friendly, local, short sentences."
)
PROMPTS = [
    "Write a friendly reply to a customer asking about gutter cleaning prices.",
    "Write a short Facebook post about fall leaf removal in Gladstone.",
    "Write a short reply to a customer who asks if you can clean gutters and wash the house in one visit.",
]


def chat(tokenizer, messages):
    text = tokenizer.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
    return tokenizer(text, return_tensors="pt").to(tokenizer.device)


def main() -> int:
    parser = argparse.ArgumentParser(description="Run the Joegetta Mobetta writing LoRA next to the base model on 3 prompts.")
    parser.add_argument("--base-model", default="Qwen/Qwen2.5-1.5B-Instruct",
                        help="base model id or local folder (default Qwen/Qwen2.5-1.5B-Instruct)")
    parser.add_argument("--adapter", default=str(HERE / "joemobetta-writing-lora"),
                        help="folder with adapter_config.json and adapter_model.safetensors")
    parser.add_argument("--max-new-tokens", type=int, default=220, help="max answer length (default 220)")
    parser.add_argument("--out", default=str(HERE / "out" / "sample-output.txt"), help="where to write the answers")
    parser.add_argument("--dry-run", action="store_true", help="print the prompts and paths, download nothing")
    args = parser.parse_args()

    adapter = Path(args.adapter).expanduser()
    print("base model:", args.base_model)
    print("adapter:   ", adapter)
    print("trigger:   ", TRIGGER)
    for i, prompt in enumerate(PROMPTS, 1):
        print(f"prompt {i}:  {prompt}")

    if args.dry_run:
        print("dry run: no model loaded")
        return 0

    if not (adapter / "adapter_config.json").is_file():
        print(f"Adapter not found: {adapter}", file=sys.stderr)
        print("Train it on Colab first (tools/text-lora/train-lora-colab.ipynb) and unzip joemobetta-writing-lora.zip here.", file=sys.stderr)
        return 2

    try:
        import torch
        from peft import PeftModel
        from transformers import AutoModelForCausalLM, AutoTokenizer, BitsAndBytesConfig
    except ImportError as err:
        print(f"Missing package: {err.name}. Install with: pip install -r tools/text-lora/requirements-local.txt", file=sys.stderr)
        return 2

    use_cuda = torch.cuda.is_available()
    tokenizer = AutoTokenizer.from_pretrained(args.base_model)
    if use_cuda:
        print("device: cuda", torch.cuda.get_device_name(0), "| 4-bit (nf4, fp16 compute)")
        quant = BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_quant_type="nf4",
            bnb_4bit_use_double_quant=True,
            bnb_4bit_compute_dtype=torch.float16,
        )
        model = AutoModelForCausalLM.from_pretrained(args.base_model, quantization_config=quant, device_map={"": 0})
    else:
        print("device: cpu | fp32 (slow)")
        model = AutoModelForCausalLM.from_pretrained(args.base_model, dtype=torch.float32, device_map="cpu")
    tokenizer.device = next(model.parameters()).device
    model = PeftModel.from_pretrained(model, str(adapter))
    model.eval()

    def reply(messages):
        inputs = chat(tokenizer, messages)
        with torch.no_grad():
            out = model.generate(
                **inputs,
                max_new_tokens=args.max_new_tokens,
                do_sample=False,
                pad_token_id=tokenizer.eos_token_id,
            )
        new_tokens = out[0][inputs["input_ids"].shape[1]:]
        return tokenizer.decode(new_tokens, skip_special_tokens=True).strip()

    lines = ["Joegetta Mobetta writing LoRA - sample output (base model vs LoRA)", ""]
    for i, prompt in enumerate(PROMPTS, 1):
        messages = [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": prompt}]
        with model.disable_adapter():
            base = reply(messages)
        tuned = reply(messages)
        block = [
            f"Prompt {i}: {prompt}", "",
            "--- base model ---", base, "",
            "--- with Joegetta Mobetta LoRA ---", tuned, "",
            "=" * 60, "",
        ]
        print("\n".join(block))
        lines += block

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text("\n".join(lines))
    print("wrote", out_path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
