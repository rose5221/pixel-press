# PIXEL PRESS · 像素压印机

一台跑在浏览器里的「视觉艺术生成装置」。手机端优先，纯前端、无构建、可离线（除首次下载自动抠图模型）。

流程是一台机器的七个工位：

| 工位 | 做什么 |
| --- | --- |
| **01 取景** | 摄像头实时取景 / 连拍三帧取最清晰 / 从相册上传 |
| **02 剥离** | 抠像：AI 自动、画笔补、橡皮擦、魔棒扣背景（带青色边缘提示） |
| **03 像素窑** | 机头加工：降采样 → 调色板量化 → 抖动 → 硬边像素块 |
| **04 展墙** | 落到自带/上传的底板上，拖动、缩放、旋转、翻转、叠层 |
| **05 排字** | 字变成「痕迹」：拓印 / 碎裂 / 点阵 / 枯笔 / 负形，随手盖印 |
| **06 显影** | 印刷感滤镜：银盐、暖鸦、冷青、高反差、褪色 + 颗粒/晕光/暗角 |
| **07 沉积** | 作品与工程存档，可存图、可继续做 |

「暂存」把当前画面存成工程并回到取景，可以继续拍、继续压、继续贴，形成循环；「产出」进入排字与显影，按印刷尺寸重绘出图（不是截图放大）。

## 本地跑起来

必须用本地服务器（`file://` 打开拿不到摄像头）：

```bash
cd pixel-press
python3 serve.py 8127          # 或双击 start.command（macOS）
# 打开 http://localhost:8127/index.html
```

手机同网段访问：`http://<你的电脑 IP>:8127/index.html`（iOS Safari 只在 https 或 localhost 下允许摄像头，同网段 http 只能上传照片）。

## 部署到 GitHub Pages

```bash
git init && git add -A && git commit -m "PIXEL PRESS: mobile art press"
gh repo create pixel-press --public --source=. --push
gh api -X POST repos/:owner/pixel-press/pages -f 'source[branch]=main' -f 'source[path]=/'
```

Pages 地址：`https://<user>.github.io/pixel-press/`（https 天然满足摄像头权限要求，手机可直接拍）。

## 代码结构

```
index.html            七个工位的骨架（手机端单列，顶部标题条 + 底部抽屉）
assets/style.css      暗场 + 琥珀单色的界面样式
assets/app.js         状态机与所有 UI 绑定
assets/capture.js     取景 / 快门 / 连拍 / 上传 / 快门声
assets/matte.js       抠像台：mask、笔刷、魔棒、缩放平移、羽化、去白边
assets/matte-worker.js  RMBG-1.4（transformers.js，WebGPU→WASM 兜底）
assets/pixel.js       像素机头 + 8 套调色板 + 中位切分取色 + 三种抖动
assets/substrate.js   9 种程序化底板（宣纸/牛皮/水彩/水泥/拉丝金属/旧报/网点/扫描暗场/纯色）
assets/board.js       Konva 拼贴台，归一化坐标，换画幅自动重排
assets/typo.js        字体抽象化，五种笔触
assets/filters.js     印刷感滤镜
assets/export.js      按印刷尺寸重绘 + 版数角标
assets/store.js       IndexedDB（projects / works）
vendor/konva.min.js   Konva 9（本地化，离线可用）
serve.py              带 no-store 的本地服务器
```

## 已知限制

- **自动抠图**首次要点一次「自动」，会下载模型（几十 MB），之后走浏览器缓存；网络差时先用魔棒或画笔。
- **透明物、细纱、逆光发丝**仍然建议手工补两笔，自动模型对这类边缘不稳。
- **全分辨率推理会爆内存**，代码里已把输入降到 1024 再上采样 mask；原图不缩放。
- 模型 `briaai/RMBG-1.4` 是非商用许可，要商用请换自己的权重或改接 BiRefNet / SAM。
- iOS Safari 上「存图」走系统分享面板；其他浏览器直接下载。

## 可插拔的下一个机头

像素机头是 `pixel.js` 里一个纯函数（输入 canvas，输出 canvas）。同一接口可以再接：半调网点机头、剪纸毛边机头、丝网双色机头、扫描线机头 —— 界面里换一排预设即可。

## 许可

自研代码 MIT。Konva 为 MIT；transformers.js 为 Apache-2.0；RMBG-1.4 权重受其自身非商用条款约束。
