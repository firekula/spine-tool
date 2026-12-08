# 更新记录

本文件记录工具的重要变更，日期为提交日期。

## 未发布

### 新增

- 新增 Spine 3.5/3.6/3.7 SKEL（二进制）预览与导出支持（2026-12-08）。这三个版本的官方 Web Runtime 只有 `SkeletonJson`、没有 `SkeletonBinary`，旧版工具因此对它们的 SKEL 返回能力错误。官方 3.5 与 3.6 的 `spine-csharp` 读取器逐行相同（共用布局），3.7 额外包含 `audioPath`、IK 的 `compress/stretch/uniform`、事件音频和 5 项 IK 时间线。现在 `lib/spine/legacy-skeleton-binary.ts` 按这三个版本的官方字段顺序实现读取器，由各 adapter 绑定自己的 Runtime 命名空间，只构造同版本 `SkeletonData`、附件与时间线对象，不跨版本读取；3.5/3.6/3.7 adapter 均声明 `skeletonBinary: true`。新增合成 `tests/fixtures/spine-3x-minimal` fixture 与单元测试；用共享目录中的 5 个真实 3.6 特效素材验证了自动识别、Alpha 确认、预览与 Region 导出，并用官方 `coin-pro.skel`（3.7.90）和 3.5 分支样例验证了 3.5/3.7 读取器。Region 尺寸也会进入自动倍率推算。

### 修复

- 修复 Spine 3.8 SKEL 中非 ASCII 名称（Cyrillic、CJK 等）被读成 `U+FF00+byte` 乱码、进而报 `Region not found in atlas` 的问题（2026-12-07）。官方 3.8 Runtime 的 `BinaryInput.readByte()` 返回 `getInt8()`，而 `readString()` 用 `b >> 4` 判断 UTF-8 长度；任何 ≥ 0x80 的首字节都会得到负数、落入 ASCII 分支，于是 `Кружка_посуда` 之类的 Region 名与 Atlas 中正确的 UTF-8 名称永远无法匹配（4.0+ 已改用 `readUnsignedByte()`）。受控 3.8 patch 现在额外把该首字节读取改为 `readByte() & 0xFF`，预览与导出的名称都恢复正确；新增合成 `utf8.skel` fixture 与单元测试，并同步重建 vendor JS/source map 与 `SOURCE.json`、`scripts/runtime-sources.json`、`docs/runtime-versions.md` 中的固定 hash。
- 修复 Region 引用诊断漏读附件 `name` 字段、把正常素材误判为「Region 不存在」的问题（2026-09-28）。`SkeletonJson.readAttachment` 先取附件对象自身的 `name`，再取 `path`，最后才回退到附件键名：`"UFO": { "name": "1" }` 实际解析的是 Atlas 里的 Region「1」（`Boosters` 系列素材就是这么写的，游戏在 Unity 中运行正常）。旧检查只看 `path` 与键名，于是报出并不存在的改名问题，并把导入挡在 Runtime 之前，状态显示「预览不可用」。现在按 `path ?? name ?? 键名` 解析后再比对，误报消失；真正缺失的引用、以及按尺寸反查的同名候选建议都照常给出。新增单元测试覆盖 `name` 解析、覆盖优先级与「name 指向不存在的 Region」。
- 收紧「PNG 被整体缩放」的判定门槛（2026-09-28）：按比例换算后仍有内容落在打包矩形之外时不再重采样，避免把本不属于该页的 PNG 硬拉伸成看似正常的导出。实测真实被缩放的页换算后偏差 ≤0.004，而文件错配时 ≥0.015，因此阈值取 0.01（原 0.25）。
- 修复 PNG 被整体缩放过时每个 Region 都切错位置、导出却报告“成功 N 项、失败 0 项”的问题（2026-09-28）。官方 Runtime 用 Atlas 声明的页面尺寸归一化 Region UV，GPU 采样实际落在 `x × PNG宽 / 声明宽`，所以这类素材的预览一直是对的；恢复流程却按声明坐标直接切 PNG 原始像素，每一刀都落在错误位置。现在导出前按像素判定该页的映射：只有当“按比例换算”明显比“按声明坐标读取”更贴合打包矩形时才重采样回声明尺寸，只裁掉尾部透明像素的页仍按官方拆图行为补齐，两种映射都不合适的页保持原读取并在报告中说明。新增 `lib/atlas/page-grid.ts`（`decidePageGrid` / `resamplePagePixels`）、导入诊断 `TEXTURE_PAGE_RESIZED`、导出后诊断 `TEXTURE_PAGE_RESCALED`、报告字段 `sourceGrid`，以及保存文件里写明尺寸的 `AtlasPage.declaredWidth/declaredHeight`；`collectPagePaddings` 现在只覆盖只差尾部透明像素的页。新增单元测试与浏览器级回归用例。
- Region 引用缺失时按附件的像素尺寸反查 Atlas，给出同名候选建议（2026-09-28）。附件名与 Atlas 里的 Region 名不一致时（例如 JSON 叫 `UFO`、Atlas 里叫 `1`），运行时只会报一句 `Region not found in atlas`，素材看起来像坏了。现在诊断会列出像素尺寸完全一致的 Atlas Region，并说明改哪一侧；该检查只做诊断，不改写任何骨骼或 Atlas 数据。
- 修复 PNG 小于 Atlas 声明页面尺寸时整份 Atlas 被拒绝、Region 右侧和底部透明区域丢失的问题（2026-09-22）。部分素材的 PNG 比 Atlas 的页级 `size` 少若干像素（导出后被裁掉整行/整列透明像素），旧逻辑直接用解码尺寸覆盖页面 `size`，任何落在 PNG 之外的 Region 都会触发 `REGION_OUT_OF_BOUNDS` 并在恢复前终止整批导出。现在页面框取 Atlas 声明尺寸与 PNG 解码尺寸的并集，PNG 之外的像素按完全透明读取（与官方拆图一致），旋转 Region 的图外取样同样返回透明而不再回绕到相邻行像素；导入时仍拒绝同时超出声明尺寸和 PNG 实际尺寸的 Region，并新增“PNG 小于 Atlas 声明尺寸”诊断（`TEXTURE_PAGE_PADDED`）与报告字段 `sourcePadding`。新增 `lib/atlas/page-padding.ts` 及单元测试、浏览器级回归用例。
- 新增 Region 引用诊断：当 JSON 的 Region/Mesh 附件引用的名称与 Atlas 中的 Region 名只差首尾空格时（Spine Runtime 解析 Atlas 时会裁剪 Region 名，但读取 JSON 附件 `path` 时不裁剪，两者无法精确匹配），工具会在加载任何 Runtime 之前给出中文诊断，指明槽位、附件、JSON 中的 `path`、Atlas 中的 Region 名以及修复方式，不再只显示 Runtime 的英文 `Region not found in atlas` 报错；引用完全不存在的 Region 时也会单独报告（2026-09-08）。新增 `lib/atlas/region-references.ts` 及单元测试；该检查只做诊断，不改写任何骨骼或 Atlas 数据。
- 修复导入在部分旧版 Chromium 内核中必然失败的问题（2026-09-08）。这些内核缺少 `AbortSignal.prototype.throwIfAborted`，导入流程在解析任何文件之前就会抛出 `o.throwIfAborted is not a function`，界面表现为 `IMPORT_FAILED`、错误对象为所选 `.atlas`。导入改为使用与 `restore-region`、`export-zip` 一致的 `signal.aborted` 本地检查，不再依赖该较新 API；该问题与 Spine 版本无关，修复后 `3.8.75` 等素材可在 Chromium 约 87 及以上的内核中正常识别与导入。
- 同步重建离线包并更新 `scripts/offline-assets.json` 与 `scripts/offline-runtime-audit.mjs` 中的固定 SHA-256（主 chunk 变化会级联改变引用它的 Runtime chunk 与 `index.html`），`ready-to-run` 内容已与清单逐字节核对。

### 构建

- 镜像版本升到 `spine-tool:0.1.5`（`package.json`、`Dockerfile` 标签、`docker-compose.yml` 同步），并重建 `docker-image/spine-tool-0.1.5.tar.gz`（`linux/amd64`，21567660 字节，SHA-256 `f389ec999075eb01c8109487ff493d142d15bfd6b85b0f5d5b3d959d80b498cf`）。与 0.1.4 的差异是把内置 SKEL 读取器从 3.6 扩展到 3.5/3.7；容器配置、端口和服务方式不变；`docker-image/spine-tool-0.1.4.tar.gz` 保留用于回滚（2026-12-08）。
- 镜像版本升到 `spine-tool:0.1.4`（`package.json`、`Dockerfile` 标签、`docker-compose.yml` 同步），并重建 `docker-image/spine-tool-0.1.4.tar.gz`（`linux/amd64`，21567926 字节，SHA-256 `d249ff158a5416e4dcbf2534928d4534716982d646e7e0f35fd2f7b233b2031d`）。与 0.1.3 的差异只有上面的 3.6 SKEL 支持；容器配置、端口和服务方式不变；`docker-image/spine-tool-0.1.3.tar.gz` 保留用于回滚（2026-12-08）。
- 镜像版本升到 `spine-tool:0.1.3`（`package.json`、`Dockerfile` 标签、`docker-compose.yml` 同步），并重建 `docker-image/spine-tool-0.1.3.tar.gz`（`linux/amd64`，21564848 字节，SHA-256 `70ceef47cb114d1870f5ea6cede1330d854577dd0fe49c610e26543bfaa6ed59`）。与 0.1.2 的差异只有 3.8 Runtime 的 UTF-8 解码修复（Cyrillic/CJK Region 名不再报 `Region not found in atlas`）；容器配置、端口和服务方式不变；`docker-image/spine-tool-0.1.2.tar.gz` 保留用于回滚（2026-12-07）。
- `scripts/vendor-legacy-runtime.mjs` 在 Windows 上显式使用 `%SystemRoot%\System32\tar.exe`（bsdtar），避免 Git Bash 的 GNU tar 把 `D:\…` 归档路径当成远程主机；读取 tsc 产物时统一把 CRLF 规范为 LF 再计算 hash，使固定 hash 的官方 LF 构建在 Windows 与 Linux 上得到相同字节（2026-12-07）。
- 新增 `scripts/build-docker-image.mjs` 与 `npm run docker:build` / `npm run docker:package`：用 Node 实现、不依赖 gzip，跨平台构建镜像，支持 `--tag`、`--platform`、`--no-cache`，导出 `.tar.gz` 归档后打印大小与 SHA-256。
- `Dockerfile` 新增构建参数 `NPM_REGISTRY`（默认 `https://registry.npmjs.org`），`scripts/build-docker-image.mjs` 新增 `--npm-registry <地址>`（2026-09-22）。构建阶段直连官方源会 `ECONNRESET` 时改用镜像源，只影响 `npm ci` 的下载来源，不影响镜像内容。
- 镜像版本升到 `spine-tool:0.1.2`（`package.json`、`Dockerfile` 标签、`docker-compose.yml` 同步），并重建 `docker-image/spine-tool-0.1.2.tar.gz`（`linux/amd64`，21565038 字节，SHA-256 `696bfbe8d48ab038f5f088c75594979fc3dbfa7edead530ab7394a3a3cb5e8f4`）。与 0.1.1 的差异只有上面的应用代码修复（缩放页的导出映射、Region 引用按 `name` 解析、重采样门槛），容器配置、端口和服务方式不变；`docker-image/spine-tool-0.1.1.tar.gz` 保留用于回滚。
- 镜像版本升到 `spine-tool:0.1.1`（`package.json`、`Dockerfile` 标签、`docker-compose.yml` 同步），并重建 `docker-image/spine-tool-0.1.1.tar.gz`（`linux/amd64`，20.6 MB，SHA-256 `a1121a89b8354c7f89428212dfdce32207eea41ee0bc9a9caceb740400cce2be`）。与 0.1.0 的差异只有上面的透明补齐修复，容器配置、端口和服务方式不变。

### 文档

- README 补充浏览器兼容性说明与更新记录入口。
- README 的倍率与导出章节新增「Atlas 声明尺寸与 PNG 不一致时按并集补齐透明像素」的说明（含新增诊断与 `sourcePadding` 字段）；[DOCKER.md](DOCKER.md) 补充构建阶段 `NPM_REGISTRY` 参数用法。
- 新增 Docker 部署：`Dockerfile`（`node:22-alpine` 构建 → `nginx:1.27-alpine` 提供服务）、`docker-compose.yml`、`docker/nginx.conf`、`.dockerignore` 与 [DOCKER.md](DOCKER.md)，并导出 `docker-image/spine-tool-0.1.0.tar.gz`（`linux/amd64`）。nginx 配置包含 SPA 回退、哈希资源长期缓存、gzip、`/healthz` 与安全响应头（含与离线包一致的 CSP）；已用真实 Chrome 验证页面渲染、`blob:` Worker 与 `self` 模块 Worker 可用、无 CSP 违规。

## 历史

- 2026-09-07：修复 `Start-Offline.ps1` 的 UTF-8 BOM，兼容 Windows PowerShell 5.1 解析中文脚本；恢复最终交付快照并纳入离线分发包。
- 2026-09-04：补充 Spine 3.5–4.3 支持文档；加固离线压缩包路径遍历防护；固定离线运行时产物与哈希门禁。
- 更早：接入 Spine 3.5–4.3 工作流，新增 3.5–3.7 JSON、3.8/4.0–4.3 JSON 与 SKEL 支持，并加固 Spine 4.3 集成。
