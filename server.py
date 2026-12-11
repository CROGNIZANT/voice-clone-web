import os
import io
import re
import sys
import uuid
import random
import logging
import tempfile
from pathlib import Path
from typing import Optional

import numpy as np
import soundfile as sf
from fastapi import FastAPI, File, Form, UploadFile, HTTPException
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware

os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

import voiceclone
from voiceclone.model.utils import resolve_runtime_device
from funasr import AutoModel

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(levelname)s - %(message)s",
    handlers=[logging.StreamHandler(sys.stdout)],
)
logger = logging.getLogger(__name__)

APP_ROOT = Path(__file__).resolve().parent
WEB_ROOT = APP_ROOT / "web"
TMP_ROOT = Path(os.environ.get("VOICECLONE_TMP", "/tmp/voice-clone-web"))
TMP_ROOT.mkdir(parents=True, exist_ok=True)

MODEL_ID = os.environ.get("VOICECLONE_MODEL_ID", "openbmb/VoxCPM2")
DEVICE = os.environ.get("VOICECLONE_DEVICE", "auto")
ASR_MODEL_ID = os.environ.get("VOICECLONE_ASR_MODEL_ID", "iic/SenseVoiceSmall")

app = FastAPI(title="Voice Clone Demo", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

class DemoState:
    def __init__(self):
        self.device = resolve_runtime_device(DEVICE, "cuda")
        self.optimize = self.device.startswith("cuda")
        self.model: Optional[voiceclone.VoiceClone] = None
        self.asr_model: Optional[AutoModel] = None
        self.asr_device = "cuda:0" if self.device.startswith("cuda") else "cpu"
        logger.info("Runtime device: %s (optimize=%s)", self.device, self.optimize)

    def get_model(self) -> voiceclone.VoiceClone:
        if self.model is None:
            logger.info("Loading VoiceClone model: %s", MODEL_ID)
            self.model = voiceclone.VoiceClone.from_pretrained(
                MODEL_ID,
                optimize=self.optimize,
                device=self.device,
            )
            logger.info("VoiceClone model loaded")
        return self.model

    def get_asr(self) -> AutoModel:
        if self.asr_model is None:
            logger.info("Loading ASR model: %s on %s", ASR_MODEL_ID, self.asr_device)
            self.asr_model = AutoModel(
                model=ASR_MODEL_ID,
                disable_update=True,
                log_level="DEBUG",
                device=self.asr_device,
            )
            logger.info("ASR model loaded")
        return self.asr_model

state = DemoState()


def _save_upload(upload: UploadFile) -> str:
    suffix = Path(upload.filename or "audio.wav").suffix or ".wav"
    path = TMP_ROOT / f"upload_{uuid.uuid4().hex}{suffix}"
    content = upload.file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded audio is empty.")
    path.write_bytes(content)
    return str(path)


def _coerce_seed(seed_value: Optional[str], random_seed: bool) -> Optional[int]:
    if random_seed:
        return random.randint(0, 2**32 - 1)
    if seed_value is None or str(seed_value).strip() == "":
        return None
    try:
        return int(float(seed_value))
    except ValueError:
        return None


@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "model_id": MODEL_ID,
        "device": state.device,
        "model_loaded": state.model is not None,
        "asr_loaded": state.asr_model is not None,
    }


@app.post("/api/asr")
async def asr(reference_audio: UploadFile = File(...)):
    audio_path = None
    try:
        audio_path = _save_upload(reference_audio)
        asr_model = state.get_asr()
        res = asr_model.generate(
            input=audio_path,
            language="auto",
            use_itn=True,
        )
        text = res[0]["text"].split("|>")[-1].strip() if res else ""
        return {"text": text}
    except HTTPException:
        raise
    except Exception as e:
        logger.exception("ASR failed")
        raise HTTPException(status_code=500, detail=f"ASR failed: {e}")
    finally:
        if audio_path and os.path.exists(audio_path):
            try:
                os.remove(audio_path)
            except OSError:
                pass


@app.post("/api/generate")
async def generate(
    text: str = Form(""),
    control_instruction: str = Form(""),
    prompt_text: str = Form(""),
    use_prompt_text: str = Form("false"),
    cfg_value: float = Form(2.0),
    inference_timesteps: int = Form(10),
    seed: Optional[str] = Form(None),
    random_seed: str = Form("true"),
    denoise: str = Form("false"),
    normalize: str = Form("false"),
    reference_audio: Optional[UploadFile] = File(None),
):
    ref_path = None
    out_path = None
    try:
        text = (text or "").strip()
        if not text:
            raise HTTPException(status_code=400, detail="Please input text to synthesize.")

        use_prompt = str(use_prompt_text).lower() == "true"
        do_random = str(random_seed).lower() == "true"
        do_denoise = str(denoise).lower() == "true"
        do_normalize = str(normalize).lower() == "true"
        actual_seed = _coerce_seed(seed, do_random)

        control = "" if use_prompt else (control_instruction or "").strip()
        control = re.sub(r"[()（）]", "", control).strip()
        final_text = f"({control}){text}" if control else text

        prompt_text_clean = (prompt_text or "").strip() if use_prompt else ""
        if reference_audio and reference_audio.filename:
            ref_path = _save_upload(reference_audio)

        model = state.get_model()
        generate_kwargs = dict(
            text=final_text,
            reference_wav_path=ref_path,
            cfg_value=float(cfg_value),
            inference_timesteps=int(inference_timesteps),
            normalize=do_normalize,
            denoise=do_denoise,
            seed=actual_seed,
        )
        if prompt_text_clean and ref_path:
            generate_kwargs["prompt_wav_path"] = ref_path
            generate_kwargs["prompt_text"] = prompt_text_clean

        logger.info("Generating: text=%r ref=%s prompt=%s seed=%s", final_text[:80], bool(ref_path), bool(prompt_text_clean), actual_seed)
        wav = model.generate(**generate_kwargs)
        sample_rate = int(model.tts_model.sample_rate)
        last_seed = getattr(model.tts_model, "last_successful_seed", actual_seed)

        out_path = TMP_ROOT / f"gen_{uuid.uuid4().hex}.wav"
        sf.write(str(out_path), wav, sample_rate)

        headers = {
            "X-Seed": str(last_seed if last_seed is not None else ""),
            "X-Sample-Rate": str(sample_rate),
            "Access-Control-Expose-Headers": "X-Seed, X-Sample-Rate",
        }
        return FileResponse(
            str(out_path),
            media_type="audio/wav",
            filename="voice-clone-output.wav",
            headers=headers,
            background=None,
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.exception("Generation failed")
        raise HTTPException(status_code=500, detail=f"Generation failed: {e}")
    finally:
        if ref_path and os.path.exists(ref_path):
            try:
                os.remove(ref_path)
            except OSError:
                pass
        # out_path is served by FileResponse; cleanup old files opportunistically
        try:
            for p in TMP_ROOT.glob("gen_*.wav"):
                # keep recent files only
                if out_path and p == out_path:
                    continue
                if p.stat().st_mtime < (os.path.getmtime(out_path) - 300) if out_path and out_path.exists() else False:
                    p.unlink(missing_ok=True)
        except Exception:
            pass


# Serve frontend
if WEB_ROOT.exists():
    app.mount("/", StaticFiles(directory=str(WEB_ROOT), html=True), name="web")


if __name__ == "__main__":
    import uvicorn
    port = int(os.environ.get("PORT", "7860"))
    uvicorn.run("server:app", host="0.0.0.0", port=port, reload=False)
