# LuDao 三维展厅

- 线上地址：`https://plhy-philia.github.io/ldwxs/v2/hall/`
- 数据：实时从 Supabase 读取（works / files / profiles / posts），不写死。
- 布局：序厅（入口）— Philia 厅（西）与《我们的摄影展》厅（东）— 走廊 — 各作者厅 — 论坛。
  每个发布者自动拥有自己的展厅；新增作品/帖子 30 秒内自动出现在展厅里。
- 文件：`index.html` 界面骨架；`style.css` 视觉；`js/hall.js` 逻辑；`js/three.module.min.js` 引擎。
