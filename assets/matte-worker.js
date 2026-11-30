/* ---------------------------------------------------------------
   PIXEL PRESS — matte-worker.js
   在 Worker 里跑背景移除模型（WebGPU 优先，WASM 兜底）
--------------------------------------------------------------- */

let pipelinePromise = null;
let MODEL_ID = 'briaai/RMBG-1.4';

self.onmessage = async (e) => {
  const msg = e.data;
  if (msg.type !== 'run') return;
  try {
    const pipe = await getPipeline();
    self.postMessage({ type: 'phase', message: '显影中…' });
    const image = await pipe.RawImage.read(msg.dataURL);

    const inputs = await pipe.processor(image);
    const out = await pipe.model({ input: inputs.pixel_values });
    let t = out.output || out.pred_masks || Object.values(out)[0];

    // 输出通常是 [1,1,H,W]，先压成 [H,W,1]
    while (t.dims.length > 3) t = t.squeeze(0);
    if (t.dims.length === 2) t = t.unsqueeze(-1);
    // 若给的是 logits，先过 sigmoid
    const mx = t.max().item();
    if (mx > 1.5 || mx < 0) t = t.sigmoid();

    let m = pipe.RawImage.fromTensor(t.mul(255).to('uint8'));
    if (m.width !== image.width || m.height !== image.height) {
      m = await m.resize(image.width, image.height);
    }
    const w = m.width, h = m.height;
    const data = new Uint8ClampedArray(w * h);
    const src = m.data;
    const ch = m.channels || 1;
    for (let i = 0; i < w * h; i++) data[i] = src[i * ch];

    self.postMessage({ type: 'result', w, h, data: data.buffer }, [data.buffer]);
  } catch (err) {
    self.postMessage({ type: 'error', message: (err && err.message) || String(err) });
  }
};

async function getPipeline() {
  if (pipelinePromise) return pipelinePromise;
  pipelinePromise = (async () => {
    const mod = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3');
    const { AutoModel, AutoProcessor, RawImage, env } = mod;
    env.allowLocalModels = false;

    const cfg = { config: { model_type: 'custom' } };
    const progress_callback = (p) => {
      if (p.status === 'progress' && p.progress) {
        self.postMessage({ type: 'progress', status: 'progress', progress: p.progress, file: p.file });
      }
    };

    let model = null;
    try {
      self.postMessage({ type: 'phase', message: '尝试 GPU 推理…' });
      model = await AutoModel.from_pretrained(MODEL_ID, {
        ...cfg, dtype: 'fp16', device: 'webgpu', progress_callback,
      });
    } catch (e1) {
      self.postMessage({ type: 'phase', message: 'GPU 不可用，切到 CPU…' });
      model = await AutoModel.from_pretrained(MODEL_ID, {
        ...cfg, dtype: 'fp32', device: 'wasm', progress_callback,
      });
    }

    const processor = await AutoProcessor.from_pretrained(MODEL_ID, {
      config: {
        do_normalize: true,
        do_pad: false,
        do_rescale: true,
        rescale_factor: 1 / 255,
      },
    });
    self.postMessage({ type: 'phase', message: '模型就绪' });
    return { model, processor, RawImage };
  })();
  return pipelinePromise;
}
