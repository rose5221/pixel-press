/* ---------------------------------------------------------------
   PIXEL PRESS — capture.js
   实时取景 + 快门 + 上传照片
--------------------------------------------------------------- */

import { makeCanvas, ctx2d, downscaleCanvas, loadImage } from './util.js';

export class Capture {
  constructor(video) {
    this.video = video;
    this.stream = null;
    this.devices = [];
    this.deviceIndex = 0;
    this.mirror = true;
    this.facing = 'user';
  }

  get active() {
    return !!(this.stream && this.stream.active);
  }

  async start(facing = this.facing) {
    this.stop();
    this.facing = facing;
    this.mirror = facing === 'user'; // 只有前置才镜像
    const constraints = {
      audio: false,
      video: {
        facingMode: facing,
        width: { ideal: 1920 },
        height: { ideal: 1440 },
      },
    };
    this.stream = await navigator.mediaDevices.getUserMedia(constraints);
    this.video.srcObject = this.stream;
    this.video.style.transform = this.mirror ? 'scaleX(-1)' : 'none';
    await this.video.play().catch(() => {});
    await this.refreshDevices();
  }

  async refreshDevices() {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      this.devices = all.filter((d) => d.kind === 'videoinput');
    } catch (e) {
      this.devices = [];
    }
  }

  async switchCamera() {
    if (this.devices.length < 2) return;
    this.deviceIndex = (this.deviceIndex + 1) % this.devices.length;
    const id = this.devices[this.deviceIndex].deviceId;
    this.stop();
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { deviceId: { exact: id }, width: { ideal: 1920 }, height: { ideal: 1440 } },
    });
    this.video.srcObject = this.stream;
    this.video.style.transform = this.mirror ? 'scaleX(-1)' : 'none';
    await this.video.play().catch(() => {});
  }

  stop() {
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    this.video.srcObject = null;
  }

  /** 快门：从视频取一帧，按预览是否镜像决定是否翻转 */
  shoot(maxEdge = 2400) {
    const vw = this.video.videoWidth || 1280;
    const vh = this.video.videoHeight || 960;
    const c = makeCanvas(vw, vh);
    const g = ctx2d(c);
    if (this.mirror) {
      g.translate(vw, 0);
      g.scale(-1, 1);
    }
    g.drawImage(this.video, 0, 0, vw, vh);
    return downscaleCanvas(c, maxEdge);
  }

  async fromFile(file, maxEdge = 2400) {
    const dataURL = await new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.onerror = rej;
      fr.readAsDataURL(file);
    });
    const img = await loadImage(dataURL);
    const c = makeCanvas(img.naturalWidth, img.naturalHeight);
    ctx2d(c).drawImage(img, 0, 0);
    return downscaleCanvas(c, maxEdge);
  }
}

/** 用 WebAudio 合成一声很轻的快门，不依赖音频文件 */
export function shutterSound() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ac = new AudioContext();
    const buf = ac.createBuffer(1, 4096, ac.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) {
      const t = i / d.length;
      d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 6) * 0.35;
    }
    const src = ac.createBufferSource();
    src.buffer = buf;
    const g = ac.createGain();
    g.gain.value = 0.5;
    src.connect(g).connect(ac.destination);
    src.start();
    setTimeout(() => ac.close(), 400);
  } catch (e) {
    /* 静音也不影响主流程 */
  }
}
