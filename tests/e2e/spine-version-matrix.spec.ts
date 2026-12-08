import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import JSZip from "jszip";
import {
  atlasFor,
  atlasFor38,
  collectPageErrors,
  importFixture,
  makePng,
  skeletonJson,
  skeletonJson38,
} from "./fixtures";

const VERSION_MATRIX = [
  { runtime: "3.5", raw: "3.5.51", legacy: true },
  { runtime: "3.6", raw: "3.6.53", legacy: true },
  { runtime: "3.7", raw: "3.7.94", legacy: true },
  { runtime: "3.8", raw: "3.8.99", legacy: true },
  { runtime: "4.0", raw: "4.0.64", legacy: false },
  { runtime: "4.1", raw: "4.1.24", legacy: false },
  { runtime: "4.2", raw: "4.2.120", legacy: false },
  { runtime: "4.3", raw: "4.3.9", legacy: false },
] as const;

for (const entry of VERSION_MATRIX) {
  test(`Spine ${entry.runtime} 自动导入显示素材版本与实际 Runtime`, async ({ page }) => {
    await page.goto("/");
    await importFixture(page, {
      atlas: entry.legacy ? atlasFor38() : atlasFor(),
      skeleton: entry.legacy ? skeletonJson38(entry.raw) : skeletonJson(entry.raw),
    });

    const info = page.getByRole("group", { name: "Spine 版本信息" });
    await expect(info).toContainText(`素材版本 ${entry.raw}`);
    await expect(info).toContainText(`Runtime ${entry.runtime}（自动）`);
    if (entry.legacy) {
      await expect(page.getByRole("heading", { name: "Spine 3.x 纹理 Alpha 模式" })).toBeVisible();
    }
  });
}

test("Spine 3.5 SKEL 预览并导出 Region ZIP", async ({ page }) => {
  const errors = collectPageErrors(page);
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles([
    { name: "minimal.atlas", mimeType: "text/plain", buffer: await readFile(resolve("tests/fixtures/spine-3x-minimal/minimal.atlas")) },
    { name: "minimal-35.skel", mimeType: "application/octet-stream", buffer: await readFile(resolve("tests/fixtures/spine-3x-minimal/minimal-35.skel")) },
    { name: "minimal.png", mimeType: "image/png", buffer: makePng() },
  ]);

  await page.getByRole("button", { name: "确认 Alpha 模式并加载预览" }).click();
  await expect(page.getByRole("status").first()).toContainText("Spine 3.5 · 预览已就绪");
  await expect(page.getByRole("heading", { name: "Region（1）" })).toBeVisible();
  await expect(page.getByRole("button", { name: /导出全部 ZIP/ })).toBeEnabled();

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: /导出全部 ZIP/ }).click();
  const download = await downloadPromise;
  const path = await download.path();
  if (!path) throw new Error("浏览器没有提供下载文件路径");
  const zip = await JSZip.loadAsync(await readFile(path));

  const files = Object.keys(zip.files).filter((name) => !zip.files[name]?.dir);
  expect(files).toContain("export-report.json");
  expect(files.filter((name) => name.endsWith(".png"))).toHaveLength(1);
  const report = JSON.parse(await zip.file("export-report.json")!.async("string"));
  expect(report.summary).toEqual({ successful: 1, skipped: 0, failed: 0, total: 1 });
  expect(errors).toEqual([]);
});
