#!/usr/bin/env python3
"""
mindit LoRA inference server.

Loads an open-weight base model + a PEFT LoRA adapter and serves an
OpenAI-compatible subset on 127.0.0.1:

  GET  /health
  GET  /v1/models
  POST /v1/chat/completions   (stream: true SSE chunks, or plain JSON)

Greedy decoding by default (temperature is accepted). Exits after
--idle-timeout seconds without requests so stray children do not linger.
"""
from __future__ import annotations

import argparse
import json
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import torch
from peft import PeftModel
from transformers import AutoModelForCausalLM, AutoTokenizer, TextIteratorStreamer

ARGS = None
MODEL = None
TOKENIZER = None
DEVICE = "cpu"
MODEL_LOCK = threading.Lock()
LAST_REQUEST = time.time()


def load():
    global MODEL, TOKENIZER, DEVICE
    DEVICE = "mps" if torch.backends.mps.is_available() else "cpu"
    print(f"[lora-server] loading base={ARGS.base_model} adapter={ARGS.adapter_dir} device={DEVICE}", flush=True)
    TOKENIZER = AutoTokenizer.from_pretrained(ARGS.base_model)
    if TOKENIZER.pad_token is None:
        TOKENIZER.pad_token = TOKENIZER.eos_token
    base = AutoModelForCausalLM.from_pretrained(ARGS.base_model, dtype=torch.float32)
    MODEL = PeftModel.from_pretrained(base, ARGS.adapter_dir)
    MODEL.to(DEVICE)
    MODEL.eval()
    print("[lora-server] READY", flush=True)


def build_prompt(messages: list[dict]) -> str:
    if getattr(TOKENIZER, "chat_template", None):
        try:
            return TOKENIZER.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
        except Exception:  # noqa: BLE001
            pass
    parts = []
    for message in messages:
        role = message.get("role", "user")
        parts.append(f"{role}: {message.get('content', '')}")
    parts.append("assistant:")
    return "\n".join(parts)


def generate(payload: dict, stream_cb=None):
    """run generation; stream_cb(text_piece) is called for each new piece when provided."""
    messages = payload.get("messages") or []
    max_new_tokens = int(payload.get("max_tokens") or ARGS.max_new_tokens)
    temperature = float(payload.get("temperature") or 0.0)
    prompt = build_prompt(messages)
    inputs = TOKENIZER(prompt, return_tensors="pt").to(DEVICE)
    input_len = int(inputs["input_ids"].shape[1])
    do_sample = temperature > 0.01

    kwargs = dict(
        **inputs,
        max_new_tokens=max_new_tokens,
        do_sample=do_sample,
        pad_token_id=TOKENIZER.pad_token_id,
    )
    if do_sample:
        kwargs["temperature"] = max(0.05, min(2.0, temperature))

    usage = {"prompt_tokens": input_len, "completion_tokens": 0}
    with MODEL_LOCK:
        if stream_cb is not None:
            streamer = TextIteratorStreamer(TOKENIZER, skip_prompt=True, skip_special_tokens=True)
            kwargs["streamer"] = streamer
            result = {}

            def run():
                with torch.no_grad():
                    result["out"] = MODEL.generate(**kwargs)

            thread = threading.Thread(target=run, daemon=True)
            thread.start()
            collected = ""
            for piece in streamer:
                if piece:
                    collected += piece
                    stream_cb(piece)
            thread.join()
            out = result.get("out")
        else:
            with torch.no_grad():
                out = MODEL.generate(**kwargs)
            collected = TOKENIZER.decode(out[0][input_len:], skip_special_tokens=True)
            if stream_cb is not None:
                stream_cb(collected)
    if out is not None:
        usage["completion_tokens"] = max(0, int(out.shape[1]) - input_len)
    return collected, usage


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # quiet default logging
        pass

    def _json(self, status: int, payload: dict):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):  # noqa: N802
        global LAST_REQUEST
        LAST_REQUEST = time.time()
        if self.path == "/health":
            self._json(200, {"ok": True, "model": "mindit-lora", "base": ARGS.base_model, "device": DEVICE})
        elif self.path == "/v1/models":
            self._json(200, {"object": "list", "data": [{"id": "mindit-lora", "object": "model", "owned_by": "mindit"}]})
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self):  # noqa: N802
        global LAST_REQUEST
        LAST_REQUEST = time.time()
        if self.path != "/v1/chat/completions":
            self._json(404, {"error": "not found"})
            return
        length = int(self.headers.get("content-length") or 0)
        try:
            payload = json.loads(self.rfile.read(length) or b"{}")
        except Exception:  # noqa: BLE001
            self._json(400, {"error": "invalid json"})
            return

        completion_id = f"chatcmpl-{uuid.uuid4().hex[:16]}"
        created = int(time.time())
        model = "mindit-lora"

        if not payload.get("stream"):
            text, usage = generate(payload)
            self._json(200, {
                "id": completion_id, "object": "chat.completion", "created": created, "model": model,
                "choices": [{"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": "stop"}],
                "usage": usage,
            })
            return

        self.send_response(200)
        self.send_header("content-type", "text/event-stream; charset=utf-8")
        self.send_header("cache-control", "no-cache")
        self.send_header("connection", "close")
        self.end_headers()

        def send_chunk(delta: dict, finish: str | None = None, usage: dict | None = None):
            data = {
                "id": completion_id, "object": "chat.completion.chunk", "created": created, "model": model,
                "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
            }
            if usage is not None:
                data["usage"] = usage
            self.wfile.write(f"data: {json.dumps(data)}\n\n".encode("utf-8"))
            self.wfile.flush()

        try:
            send_chunk({"role": "assistant", "content": ""})
            _, usage = generate(payload, stream_cb=lambda piece: send_chunk({"content": piece}))
            send_chunk({}, finish="stop", usage=usage)
            self.wfile.write(b"data: [DONE]\n\n")
            self.wfile.flush()
        except Exception as error:  # noqa: BLE001
            try:
                self.wfile.write(f"data: {json.dumps({'error': str(error)})}\n\n".encode("utf-8"))
                self.wfile.flush()
            except Exception:  # noqa: BLE001
                pass
        finally:
            self.close_connection = True


def idle_watchdog():
    while True:
        time.sleep(5)
        if ARGS.idle_timeout > 0 and time.time() - LAST_REQUEST > ARGS.idle_timeout:
            print("[lora-server] idle timeout, exiting", flush=True)
            import os
            os._exit(0)


def main():
    global ARGS
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-model", required=True)
    parser.add_argument("--adapter-dir", required=True)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, required=True)
    parser.add_argument("--max-new-tokens", type=int, default=160)
    parser.add_argument("--idle-timeout", type=int, default=900)
    ARGS = parser.parse_args()
    load()
    threading.Thread(target=idle_watchdog, daemon=True).start()
    server = ThreadingHTTPServer((ARGS.host, ARGS.port), Handler)
    print(f"[lora-server] listening on http://{ARGS.host}:{ARGS.port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
