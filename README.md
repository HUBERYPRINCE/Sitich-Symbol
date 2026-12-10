# 印布全针符号自动归类工具 (Sitich-Symbol)

面向十字绣印布图例总表的**全自动符号归类与排版导出工具**，现已完整重构为**纯前端浏览器本地运行版本**（支持直接通过 GitHub Pages 访问），同时在 `python-version/` 目录保留原 Python FastAPI 本地版源码。

## 在线使用（GitHub Pages）

- **公网访问链接**：https://huberyprince.github.io/Sitich-Symbol/
- 所有解析、形状聚类与高清导出均在浏览器本地完成，图纸不会上传到任何服务器。

## 核心功能

- **多格式支持**：JPG / PNG / BMP / WEBP / TIF / TIFF / PDF（自动按 ~300 DPI 渲染第 1 页），支持单张与批量多文件拖入。
- **自动识别 4 列表格**：通过 1D 形态学黑帽/开闭运算与连通域分析，自动定位多栏 `序号 | 印布全针 | 图纸全针 | DMC` 表格，自动识别合股行并分离“印布勾边 / 空白印布”副表。
- **无视颜色按前景形状归组**：在 CIE Lab 空间执行 2-means 前景提取，识别纯色方块与斜向二分（`/` 与 `\`），通过 48×48 高斯模糊 + Sobel 梯度模板匹配与层次聚类自动归组。
- **多版式 300 DPI 导出**：
  - 3 种版式：`纵向4列表格块` / `横向图2条状块` / `精简图2模式`
  - 2 种纸张方向：`竖版 A4` / `横版 A4`
  - 2 种分页模式：`单页自适应` / `多页原尺寸`
  - 支持导出高清 PNG、可打印 A4 PDF 以及多文件批量 ZIP。

## 目录结构

```text
Sitich-Symbol/
├── index.html            # 纯前端入口（GitHub Pages 根目录）
├── js/
│   ├── image-loader.js   # 图片 / TIFF (UTIF.js) / PDF (pdf.js) 解码
│   ├── parser.js         # 4 列表格自动识别与切图（1:1 移植自 core/parser.py）
│   ├── clusterer.js      # 颜色无关形状聚类（1:1 移植自 core/clusterer.py）
│   ├── exporter.js       # Canvas 2D 高清 PNG / pdf-lib A4 PDF / JSZip 批量导出
│   └── app.js            # 前端交互与预览渲染
└── python-version/       # 原 Python FastAPI 后端版本源码
```

## 运行 Python 原版（可选）

```bash
cd python-version
pip install -r requirements.txt
python app.py
# 浏览器打开 http://127.0.0.1:3002
```
