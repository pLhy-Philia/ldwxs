# LuDao 三维展厅

- 线上地址：`https://plhy-philia.github.io/ldwxs/v2/hall/`
- 数据：实时从 Supabase 读取（works / files / profiles / posts），不写死。
- 布局：序厅（入口）— Philia 厅（西）与《我们的摄影展》厅（东）— 走廊 — 各作者厅 — 论坛。
  每个发布者自动拥有自己的展厅；新增作品/帖子 30 秒内自动出现在展厅里。
- 文件：`index.html` 界面骨架；`style.css` 视觉；`js/hall.js` 逻辑；`js/three.module.min.js` 引擎。
- 自主策展：`hall/?curate=1`（从个人中心进入）。布局存 Supabase `hall_layouts` 表，表结构见
  `../scripts/migrate-v25.sql`；每个作者一份 JSON（单元 / 展板 / 红线）。
- 布局约定：房间本地坐标，中心为原点，门在 +x 方向；每间作者厅宽 18m，长度由内容自动计算。
- 画质：像素比上限 2（掉帧自动降档）；图片按距离在 224px / 720px / 1280px 三档之间切换；
  标题牌 640px 画布；环境光 + 天花条灯。
