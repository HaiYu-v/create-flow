# 抖音创作者中心 · 作品发布 SOP（Ego 浏览器自动化）

> 最后一次实测：直接操控本机已登录 Ego 浏览器，发布页 https://creator.douyin.com/creator-micro/content/upload
> 目标账号：主号（游在海里的鱼）

## 前置约定
- 所有素材使用本机绝对路径，通过 FileChooser 传入；素材目录 E:\projects\create-flow\resources
- 全程复用同一个 TaskSpace 与同一 Page（避免重复开页导致上传态丢失）
- 元素引用（@ref）会随页面刷新失效：**每次快照后立刻操作**，报 `Stale ref` 就重新截图/snapshot

## 分步流程（有一步记一步）

### Step 1 打开上传页
- `taskSpace("抖音创作者中心发布作品")` → 取已有 page 或 `newPage()`
- `page.goto("https://creator.douyin.com/creator-micro/content/upload")` + `waitForLoadState()`
- 校验：title = 抖音创作者中心；快照中可见「作品发布」菜单

### Step 2 选择素材类型并上传视频
- 上传页中间有「上传视频」按钮，**先挂 waitForFileChooser，再点击**：
  ```js
  const p = page.waitForFileChooser({ timeout: 15000 });
  await page.click("@ref上传按钮");
  const chooser = await p;
  await chooser.setFiles("E:/projects/create-flow/resources/xxx.mp4");
  ```
- 选完文件后 URL 自动跳到 `/creator-micro/content/post/video?enter_from=publish_page`
- 坑：`setFiles` 返回 `{}` 属正常；不要用 `page.fill` 往 input[type=file] 塞路径

### Step 3 等待转码 / 上传完成
- 轮询 body 文本，直到出现「重新上传」「上传成功」，且「上传过程中请不要删除」消失（可等 1~2 分钟）
- 页面右下「快速检测」也会显示进度（如 检测中3%）

### Step 4 填写标题
- 选择器：`input[placeholder="填写作品标题，为作品获得更多流量"]`
- 直接 `page.fill(selector, 标题)`；标题上限 30 字，浏览器内实测通过快照确认 value

### Step 5 填写简介 + 话题标签
- 简介是富文本编辑器：`div.zone-container.editor-kit-container`（placeholder=添加作品简介），非 textarea
- 步骤：点击编辑器 → `keyboard.type(正文)` → `Enter` 换行 → 逐个 `type("#话题")`
- **坑 1（重要）**：输入 #话题 后会弹联想下拉，若直接点联想项会替换成平台默认长话题（例：#大模型 → #大模型即将改变世界）。正确做法：`keyboard.press("Escape")` 关闭联想 → `keyboard.press("Space")`（空格）确认，得到纯 #大模型
- **坑 2**：若中途误引用旧 ref 或想重写正文，用 `keyboard.press("Control+A")` + `Delete` 清空后重打，别用 fill
- 校验：`document.querySelector('div.zone-container.editor-kit-container').innerText` 应包含正文 + 全部 #标签

### Step 6 设置自定义封面（竖 3:4 + 横 4:3）
- 页面「设置封面」区域有两块占位：`div.cover-Jg3T4p`（[0]=竖封面，[1]=横封面）
- **坑 3**：`page.click("css=div.filter-k_CjvJ")` 会因匹配到 4 个元素报 ambiguity；`text=上传封面` 会被弹窗遮罩拦截「dialog intercepts pointer events」
- 可行写法：
  ```js
  await page.evaluate(() => document.querySelectorAll('div.cover-Jg3T4p')[0].click()); // 打开竖封面弹窗
  // 弹窗内用坐标点击「上传封面」并挂 FileChooser
  const p = page.waitForFileChooser({ timeout: 20000 });
  await page.mouse.click(x, y);
  (await p).setFiles("...png");
  await page.click("role:button[name='完成']");
  ```
- 竖封面完成后，重复对 `[1]`（横封面）执行一次，再点「完成」
- 校验：body 文本不再出现「横/竖双封面缺失」「横封面缺失」

### Step 7 校验整体填写
- 截图存档：`page.screenshot({path: "E:/projects/create-flow/resources/douyin-publish-preview.png"})`
- 快照确认：标题 value、简介文本、封面缩略图、「发布时间」为「立即发布」

### Step 8 发布（本步默认留给人）
- 右下角按钮：`role:button[name='发布']`（正式发布）、`role:button[name='暂存离开']`（存草稿）
- 策略：若要求「存草稿」→ 点暂存离开；若「人工点击发布」→ 停在 Step 7，**不要点发布**

## 风控
- 出现扫码登录 / 短信验证 / 滑块图形验证码 → 立即停止并汇报，等人处理
- 页面出现「横/竖双封面缺失」「作品未见异常」等检测提示仅为建议，不影响填写

## 踩坑清单速查
1. @ref 失效（Stale ref）→ 重新取快照
2. `div.filter-k_CjvJ` 匹配多个 → 改用 `div.cover-Jg3T4p` 索引 + evaluate 点击
3. 弹窗遮罩拦截 click → 改用 `page.mouse.click(x,y)`
4. 话题联想替换成默认长话题 → Escape + Space
5. 简介不是 textarea → 用 contenteditable 的 zone-container + keyboard.type
6. 文件上传必须 FileChooser.setFiles，等待 chooser 前先挂 promise 避免竞态
