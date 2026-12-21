# 云海冲浪 · Cloud Surfing

基于 **WebGL2 实时体积云光线步进** 与 **Three.js 3D 空中实体合成** 的沉浸式高空飞行体验。支持桌面端与移动端横竖屏操控，自动适配浏览器中英文语言，带你自由穿梭于云海、雪山、航线客机与远古云海巨兽之间。

An immersive real-time **WebGL2 volumetric cloud ray-marching** & **Three.js 3D sky-entity** flight experience built with React, TypeScript, and Vite. Automatically adapts to your browser's Chinese/English locale and supports both desktop and mobile landscape/portrait flight controls.

---

## 核心特性 / Features

- **物理级实时体积云与大气散射 / Real-Time Volumetric Clouds & Atmosphere**
  - WebGL2 多层体积云光线步进，支持自然天气演变（晴空积云、层积云海、高积波云、晴空卷云、阴云厚层、雷暴对流）与实时昼夜太阳高度、云隙光、闪电与环境风雷音效。
  - 飞行穿云与空中实体动态搅动云雾尾流（3D Cloud-Cleaving Wake）。
- **全球著名云海雪峰与立体地形 / Famous Cloud-Sea Peaks & Alpine Terrain**
  - 内置黄山、富士山、马特洪峰、梅里雪山、珠穆朗玛峰等真实高程比例地标，支持自动追踪环峰飞行、打卡记录与山峰对太阳光及 3D 实体的精准遮挡。
- **真实 1:1 空中航线与体积凝结尾迹 / Realistic Aircraft & Volumetric Contrails**
  - 宽体客机、远程公务机、隐身战机在符合真实空域规则的高度层独立巡航，配备基于世界坐标的动态 FBM 湍流凝结尾迹与战机马赫环加力尾焰，支持一键追击伴飞。
- **高空神秘生物与海拔分层生态 / Mythic Sky Creatures & Altitude Wildlife**
  - 16.8 km 沧溟巨鲲、珠峰雪山白蛇，以及按海拔分层出现的 3D 动画生物（翠谷金刚鹦鹉、云海白鹳群、雪峰朱鹤群、高空云海苍鲸），可在设置中随时隐藏。
- **浏览器语言自动适配 / Automatic Bilingual i18n (`zh` / `en`)**
  - 首次访问自动根据 `navigator.languages` / `navigator.language` 切换简体中文或英文，也可通过设置面板手动切换或使用 URL 参数 `?lang=zh` / `?lang=en` 指定语言。

---

## 操控方式 / Controls

### 桌面端 / Desktop

| 按键 / 操作 | 功能 / Action |
| --- | --- |
| 鼠标拖拽 / Drag | 俯仰与偏航转向 / Pitch & Yaw Steering |
| `W` / `S` 或 `↑` / `↓` | 俯仰控制 / Pitch Up & Down |
| `A` / `D` 或 `←` / `→` | 左右转向 / Turn Left & Right |
| 滚轮 / Mouse Wheel | 调节飞行速度 / Adjust Airspeed |
| `Space` | 暂停 / 继续飞行 / Pause & Resume |
| `R` 或双击画布 / Double-Click | 回正水平视角 / Level Horizon |
| `H` | 切换纯净模式（隐藏/显示 HUD）/ Toggle Zen Mode |
| `P` | 召唤附近航线飞机 / Spawn Nearby Aircraft |
| `C` | 追击 / 伴飞当前飞机 / Intercept / Escort Aircraft |
| `K` | 召唤沧溟巨鲲 / Summon Sky Kun |
| `Esc` | 关闭设置面板 / Close Settings |

### 移动端 / Mobile

- 左侧虚拟摇杆控制方向与俯仰，右侧油门滑杆调节推力速度；双指捏合可缩放速度，双击画布回正视角。
- Left virtual gimbal stick for steering & pitch, right throttle slider for airspeed, pinch to adjust speed, double-tap to level horizon.

---

## 技术栈 / Tech Stack

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Lucide Icons
- **3D & Rendering**: Custom WebGL2 GLSL Shaders (atmospheric LUTs, volumetric clouds, alpine heightfield terrain & water reflections) + Three.js (`GLTFLoader`, custom volumetric contrail & creature shaders)
- **Audio**: Web Audio API procedural wind, cockpit airflow, and distance-attenuated thunder
- **Build & Test**: Vite 8, `node:test` + `tsx`

---

## 本地开发与构建 / Local Development & Build

需要 **Node.js 22+**（或 24+）。

```bash
# 安装依赖 / Install dependencies
npm install

# 启动开发服务器（端口 3000）/ Start dev server on port 3000
npm run dev

# 类型检查 / Type check
npm run lint

# 运行核心引擎单元测试 / Run engine unit tests
npx tsx --test src/engine/presets.test.ts

# 构建生产包 / Build for production
npm run build

# 预览生产构建 / Preview production build
npm run preview
```

---

## 部署 / Deployment

项目配置了相对资源路径（`base: './'`），构建产物位于 `dist/`，可直接部署至 **GitHub Pages**、Cloudflare Pages、Vercel 或任意静态托管服务。

```bash
npm run build
# 将 dist/ 目录发布到静态托管平台即可
```

---

## 目录结构 / Project Structure

```text
├── public/models/         # 高精度 3D 动画生物 GLB 模型（Parrot, Stork, Flamingo, Blue Whale）
├── src/
│   ├── components/        # TopHud, ControlSheet, TouchFlightControls 等极简界面组件
│   └── engine/            # WebGL2 渲染管线、体积云着色器、地形高程、飞机/尾迹、巨鲲/白蛇/生物、碰撞与多语言
├── index.html             # 应用入口
├── vite.config.ts         # Vite 构建配置
└── package.json
```
