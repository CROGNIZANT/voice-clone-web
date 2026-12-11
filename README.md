---
title: Voice Clone Web Demo
emoji: 🤠
colorFrom: indigo
colorTo: blue
sdk: docker
app_port: 7860
pinned: false
license: apache-2.0
short_description: Realistic TTS and voice cloning web demo
---

# 🤠 INSISTOR Web Demo

Same VoxCPM-demo style flow, but branded as **INSISTOR** (🤠) and built with **FastAPI + static HTML/CSS/JS** (no Gradio).

## Features
- Voice design (text + control instruction)
- Voice cloning (reference audio)
- Ultimate cloning (reference audio + ASR transcript)
- Advanced controls: denoise, normalize, CFG, steps, seed

## Run locally
```bash
pip install -r requirements.txt
python server.py
# open http://localhost:7860
```

## Model
Set `VOICECLONE_MODEL_ID` (local path or HF repo id). Default: `openbmb/VoxCPM2` (or set your own).

> Note: Real TTS needs a compatible model + enough CPU/GPU memory.
