(() => {
  const $ = (id) => document.getElementById(id);

  const referenceAudio = $('referenceAudio');
  const audioUploader = $('audioUploader');
  const audioEmpty = $('audioEmpty');
  const audioFilled = $('audioFilled');
  const audioFileName = $('audioFileName');
  const audioFileSize = $('audioFileSize');
  const clearAudioBtn = $('clearAudioBtn');
  const referencePreview = $('referencePreview');

  const ultimateMode = $('ultimateMode');
  const promptTextWrap = $('promptTextWrap');
  const promptText = $('promptText');
  const controlInstruction = $('controlInstruction');
  const targetText = $('targetText');

  const denoise = $('denoise');
  const normalize = $('normalize');
  const cfgValue = $('cfgValue');
  const cfgValueNum = $('cfgValueNum');
  const ditSteps = $('ditSteps');
  const ditStepsNum = $('ditStepsNum');
  const seedValue = $('seedValue');
  const randomSeed = $('randomSeed');

  const generateBtn = $('generateBtn');
  const statusLine = $('statusLine');
  const outputAudio = $('outputAudio');
  const outputPlaceholder = $('outputPlaceholder');
  const outputMeta = $('outputMeta');
  const modelPill = $('modelPill');
  const footerStatus = $('footerStatus');

  let selectedFile = null;
  let busy = false;

  function setStatus(msg, type = '') {
    statusLine.textContent = msg || '';
    statusLine.className = 'status-line' + (type ? ' ' + type : '');
    footerStatus.textContent = msg || 'Ready';
  }

  function setBusy(isBusy, label) {
    busy = isBusy;
    generateBtn.disabled = isBusy;
    generateBtn.classList.toggle('loading', isBusy);
    generateBtn.querySelector('.btn-label').textContent = label || (isBusy ? 'Generating…' : '🔊 Generate Speech');
  }

  function fmtBytes(bytes) {
    if (!bytes && bytes !== 0) return '';
    const units = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    let n = bytes;
    while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
    return (i === 0 ? n : n.toFixed(1)) + ' ' + units[i];
  }

  function updateAudioUI() {
    if (selectedFile) {
      audioEmpty.classList.add('hidden');
      audioFilled.classList.remove('hidden');
      audioFileName.textContent = selectedFile.name || 'reference.wav';
      audioFileSize.textContent = fmtBytes(selectedFile.size);
      const url = URL.createObjectURL(selectedFile);
      referencePreview.src = url;
      referencePreview.load();
    } else {
      audioEmpty.classList.remove('hidden');
      audioFilled.classList.add('hidden');
      referencePreview.removeAttribute('src');
      referencePreview.load();
      audioFileName.textContent = '';
      audioFileSize.textContent = '';
      referenceAudio.value = '';
    }
  }

  function syncSliders() {
    cfgValueNum.value = Number(cfgValue.value).toFixed(1);
    ditStepsNum.value = String(parseInt(ditSteps.value, 10));
  }

  function syncSeed() {
    seedValue.disabled = randomSeed.checked;
  }

  function syncUltimateMode() {
    const on = ultimateMode.checked;
    promptTextWrap.classList.toggle('hidden', !on);
    controlInstruction.disabled = on;
    controlInstruction.placeholder = on
      ? 'Disabled in Ultimate Cloning Mode'
      : 'e.g. A warm young woman / 年轻女性，温柔甜美 / Excited and fast-paced';
  }

  async function transcribeIfNeeded() {
    if (!ultimateMode.checked || !selectedFile) return;
    promptText.value = '';
    promptText.placeholder = 'Recognizing reference audio...';
    setStatus('Transcribing reference audio…');
    try {
      const fd = new FormData();
      fd.append('reference_audio', selectedFile, selectedFile.name || 'reference.wav');
      const res = await fetch('/api/asr', { method: 'POST', body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || ('ASR failed (' + res.status + ')'));
      promptText.value = data.text || '';
      promptText.placeholder = 'The transcript of your reference audio will appear here …';
      setStatus('Reference audio transcribed.', 'success');
    } catch (err) {
      promptText.placeholder = 'ASR failed. You can type the transcript manually.';
      setStatus(err.message || 'ASR failed.', 'error');
    }
  }

  // File selection
  audioEmpty.addEventListener('click', () => referenceAudio.click());
  audioUploader.addEventListener('dragover', (e) => { e.preventDefault(); audioUploader.classList.add('dragover'); });
  audioUploader.addEventListener('dragleave', () => audioUploader.classList.remove('dragover'));
  audioUploader.addEventListener('drop', (e) => {
    e.preventDefault();
    audioUploader.classList.remove('dragover');
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) {
      selectedFile = file;
      updateAudioUI();
      transcribeIfNeeded();
    }
  });
  referenceAudio.addEventListener('change', () => {
    const file = referenceAudio.files && referenceAudio.files[0];
    selectedFile = file || null;
    updateAudioUI();
    transcribeIfNeeded();
  });
  clearAudioBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    selectedFile = null;
    updateAudioUI();
  });

  // Ultimate mode toggle
  ultimateMode.addEventListener('change', () => {
    syncUltimateMode();
    if (ultimateMode.checked && selectedFile && !promptText.value.trim()) {
      transcribeIfNeeded();
    }
  });

  // Sliders sync
  cfgValue.addEventListener('input', syncSliders);
  cfgValueNum.addEventListener('input', () => {
    const v = Math.min(3, Math.max(1, parseFloat(cfgValueNum.value || '2')));
    cfgValue.value = String(v);
    syncSliders();
  });
  ditSteps.addEventListener('input', syncSliders);
  ditStepsNum.addEventListener('input', () => {
    const v = Math.min(50, Math.max(1, parseInt(ditStepsNum.value || '10', 10)));
    ditSteps.value = String(v);
    syncSliders();
  });
  randomSeed.addEventListener('change', syncSeed);

  // Generate
  generateBtn.addEventListener('click', async () => {
    if (busy) return;
    const text = (targetText.value || '').trim();
    if (!text) {
      setStatus('Please input text to synthesize.', 'error');
      targetText.focus();
      return;
    }

    // Prepare seed
    let seedToSend = seedValue.value;
    if (randomSeed.checked) {
      seedToSend = String(Math.floor(Math.random() * 4294967296));
      seedValue.value = seedToSend;
    }

    setBusy(true, 'Generating…');
    setStatus('Generating speech… this may take a while on CPU.');

    try {
      const fd = new FormData();
      fd.append('text', text);
      fd.append('control_instruction', ultimateMode.checked ? '' : (controlInstruction.value || ''));
      fd.append('prompt_text', ultimateMode.checked ? (promptText.value || '') : '');
      fd.append('use_prompt_text', ultimateMode.checked ? 'true' : 'false');
      fd.append('cfg_value', String(cfgValue.value));
      fd.append('inference_timesteps', String(ditSteps.value));
      fd.append('seed', String(seedToSend));
      fd.append('random_seed', randomSeed.checked ? 'true' : 'false');
      fd.append('denoise', denoise.checked ? 'true' : 'false');
      fd.append('normalize', normalize.checked ? 'true' : 'false');
      if (selectedFile) fd.append('reference_audio', selectedFile, selectedFile.name || 'reference.wav');

      const res = await fetch('/api/generate', { method: 'POST', body: fd });
      if (!res.ok) {
        let detail = 'Generation failed (' + res.status + ')';
        try { const j = await res.json(); detail = j.detail || detail; } catch {}
        throw new Error(detail);
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      outputAudio.src = url;
      outputAudio.classList.remove('hidden');
      outputPlaceholder.classList.add('hidden');
      outputAudio.load();
      try { await outputAudio.play(); } catch {}

      const seedOut = res.headers.get('X-Seed');
      const srOut = res.headers.get('X-Sample-Rate');
      if (seedOut) seedValue.value = seedOut;
      outputMeta.textContent = `Generated successfully${srOut ? ` • ${srOut} Hz` : ''}${seedOut ? ` • Seed ${seedOut}` : ''}`;
      setStatus('Speech generated successfully.', 'success');
    } catch (err) {
      setStatus(err.message || 'Generation failed.', 'error');
      outputMeta.textContent = '';
    } finally {
      setBusy(false);
    }
  });

  async function loadHealth() {
    try {
      const res = await fetch('/api/health');
      const data = await res.json();
      modelPill.textContent = `Model: ${data.model_id || 'unknown'}`;
      footerStatus.textContent = `Ready • ${data.device || 'device'}`;
    } catch {
      modelPill.textContent = 'Model: server not connected';
      footerStatus.textContent = 'Server not connected';
    }
  }

  // Init
  syncSliders();
  syncSeed();
  syncUltimateMode();
  updateAudioUI();
  loadHealth();
})();
