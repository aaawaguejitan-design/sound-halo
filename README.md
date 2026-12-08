# 声晕 · Sound Halo

> 浏览器里的音乐可视化：把任意音轨变成一间暗色聆听室，声场跟着声音以**条形 / 环形 / 波形 / 潮汐**四种形态流动。

在 **Grok Build** 沙箱里做出来的：Grok 生成了初版与多轮迭代，视觉方向、品牌系统和性能调优由开发者完成。

## 功能

- 四种可视化：条形光谱、环形脉冲、波形、潮汐扩散
- 音源三选一：内置演示音轨 / 麦克风实时输入 / 上传本地音轨
- 移动端适配，可安装为 PWA
- 自定义 OG 分享卡（`public/og.jpg`）、圆形 favicon、`brand-check` 品牌一致性校验脚本

## 技术栈

- **前端**：TanStack Start + React 19 + Vite 8 + Tailwind CSS 4
- **渲染**：Web Audio API 分析 + Canvas 2D 绘制（`src/lib/visualizer/`）
- **服务端**：TanStack Start server functions + PGlite + Kysely + better-auth
- **质量**：TypeScript / ESLint / Prettier；Playwright 浏览器冒烟测试（桌面 + 移动两种视口）；品牌与认证不变量校验脚本

## 截图

|环形|条形|
|---|---|
|![](screenshots/playing-ring.png)|![](screenshots/playing-bars.png)|

|波形|潮汐|
|---|---|
|![](screenshots/playing-wave.png)|![](screenshots/playing-tide.png)|

移动端：![](screenshots/mobile-idle.png)

## 本地运行

```bash
npm install
npm run dev      # http://localhost:8080
npm run build
npm test         # 单元测试 + 冒烟测试
```

## 目录

```
src/components/visualizer-app.tsx   可视化主界面
src/lib/visualizer/                 音频分析、渲染、主题
src/lib/multiplayer/                P2P 同步（实验）
src/lib/auth/                       登录与权限门
server/                             服务端入口
scripts/                            构建、迁移、品牌校验、冒烟测试
public/og.jpg, favicon.svg          分享卡与图标
```

## 说明

本项目是为「Grok for Builders」准备的作品之一：用 Grok 做出可运行的产品，并保留源码与验证脚本。音频只在本地浏览器处理，不上传服务器。
