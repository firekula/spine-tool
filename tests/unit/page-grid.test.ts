import { describe, expect, it } from "vitest";
import {
  RESCALE_MAX_MISALIGNMENT,
  collectPageSizeMismatches,
  decidePageGrid,
  declaredPageSize,
  describePageGridDecision,
  describePageSizeMismatch,
  pageGridMisalignment,
  resamplePagePixels,
  type PagePixels,
  type PackedRect,
} from "@/lib/atlas/page-grid";
import type { AtlasDocument, AtlasPage } from "@/lib/atlas/types";

const TRANSPARENT: readonly [number, number, number, number] = [0, 0, 0, 0];
const RED: readonly [number, number, number, number] = [255, 0, 0, 255];
const GREEN: readonly [number, number, number, number] = [0, 255, 0, 255];
const BLUE: readonly [number, number, number, number] = [0, 0, 255, 255];

type Pixel = readonly [number, number, number, number];

/** Builds a page from rows of colours, top row first. */
function pixels(rows: readonly (readonly Pixel[])[]): PagePixels {
  const height = rows.length;
  const width = rows[0]!.length;
  const data = new Uint8ClampedArray(width * height * 4);
  rows.forEach((row, y) => row.forEach((pixel, x) => {
    data.set(pixel, (y * width + x) * 4);
  }));
  return { width, height, data };
}

/** Scales a page up by a whole factor, the way a texture pipeline would. */
function upscale(source: PagePixels, factor: number): PagePixels {
  const width = source.width * factor;
  const height = source.height * factor;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const from = (Math.floor(y / factor) * source.width + Math.floor(x / factor)) * 4;
      data.set(source.data.subarray(from, from + 4), (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

// 4x4 declared page: a red block and a green block on empty space.
const sparseGrid = pixels([
  [TRANSPARENT, TRANSPARENT, RED, RED],
  [TRANSPARENT, TRANSPARENT, RED, RED],
  [GREEN, GREEN, TRANSPARENT, TRANSPARENT],
  [GREEN, GREEN, TRANSPARENT, TRANSPARENT],
]);
const sparseRegions: readonly PackedRect[] = [
  { x: 2, y: 0, width: 2, height: 2 },
  { x: 0, y: 2, width: 2, height: 2 },
];

describe("declaredPageSize", () => {
  it("优先使用文件里写明的 size，缺失时回退到读取框", () => {
    expect(declaredPageSize({ declaredWidth: 4, declaredHeight: 6, width: 8, height: 8 }))
      .toEqual({ width: 4, height: 6 });
    expect(declaredPageSize({ width: 8, height: 8 })).toEqual({ width: 8, height: 8 });
  });
});

describe("pageGridMisalignment", () => {
  it("记录没有被任何 Region 覆盖的内容比例", () => {
    const rescaled = upscale(sparseGrid, 2);
    // 声明坐标直接读：两个矩形都落在空白处，内容全部落在框外。
    expect(pageGridMisalignment(rescaled, sparseRegions, { x: 1, y: 1 })).toBe(1);
    // 按比例换算：矩形正好盖住各自的色块。
    expect(pageGridMisalignment(rescaled, sparseRegions, { x: 2, y: 2 })).toBe(0);
  });

  it("没有 Region 或没有内容时不下结论", () => {
    expect(pageGridMisalignment(sparseGrid, [], { x: 1, y: 1 })).toBe(1);
    const empty = pixels([[TRANSPARENT, TRANSPARENT], [TRANSPARENT, TRANSPARENT]]);
    expect(pageGridMisalignment(empty, [{ x: 0, y: 0, width: 1, height: 1 }], { x: 1, y: 1 })).toBe(0);
  });
});

describe("decidePageGrid", () => {
  it("PNG 与声明尺寸一致时不重写像素", () => {
    const decision = decidePageGrid({ decoded: sparseGrid, declared: { width: 4, height: 4 }, regions: sparseRegions });
    expect(decision.kind).toBe("atlas-page-grid");
    expect(decision.scale).toEqual({ x: 1, y: 1 });
  });

  it("PNG 被整体放大时按比例还原到声明尺寸", () => {
    const decision = decidePageGrid({
      decoded: upscale(sparseGrid, 2),
      declared: { width: 4, height: 4 },
      regions: sparseRegions,
    });
    expect(decision.kind).toBe("rescaled-page");
    expect(decision.scale).toEqual({ x: 2, y: 2 });
    expect(decision.misalignment.atlasPageGrid).toBeGreaterThan(0.25);
    expect(decision.misalignment.rescaledPage).toBe(0);
  });

  it("只裁掉右侧和底部透明像素时不改成缩放读取", () => {
    // 声明 4x4，PNG 是它的左上 3x3：被裁掉的一列一行本来就是透明的。
    const trimmed = pixels([
      [RED, RED, GREEN],
      [RED, RED, GREEN],
      [BLUE, BLUE, GREEN],
    ]);
    const regions: readonly PackedRect[] = [
      { x: 0, y: 0, width: 2, height: 2 },
      { x: 2, y: 0, width: 1, height: 2 },
      { x: 0, y: 2, width: 2, height: 1 },
      { x: 2, y: 2, width: 1, height: 1 },
    ];
    const decision = decidePageGrid({ decoded: trimmed, declared: { width: 4, height: 4 }, regions });
    expect(decision.kind).toBe("atlas-page-grid");
    expect(decision.misalignment.atlasPageGrid).toBe(0);
  });

  it("两种映射都不合适时保持按声明坐标读取，交给报告说明", () => {
    // 内容落在两种映射都覆盖不到的位置：没有证据时不做改写。
    const stray = pixels([
      [TRANSPARENT, TRANSPARENT, TRANSPARENT],
      [TRANSPARENT, TRANSPARENT, TRANSPARENT],
      [TRANSPARENT, TRANSPARENT, RED],
    ]);
    const decision = decidePageGrid({
      decoded: stray,
      declared: { width: 2, height: 2 },
      regions: [{ x: 0, y: 0, width: 1, height: 1 }],
    });
    expect(decision.kind).toBe("atlas-page-grid");
    expect(decision.scale).toEqual({ x: 1, y: 1 });
    expect(decision.misalignment).toEqual({ atlasPageGrid: 1, rescaledPage: 1 });
  });

  it("页面没有声明尺寸时不判定", () => {
    const decision = decidePageGrid({ decoded: sparseGrid, declared: { width: 0, height: 0 }, regions: sparseRegions });
    expect(decision.kind).toBe("atlas-page-grid");
  });
});

describe("resamplePagePixels", () => {
  it("尺寸一致时原样返回", () => {
    expect(resamplePagePixels(sparseGrid, { width: 4, height: 4 })).toBe(sparseGrid);
  });

  it("整数倍缩小时逐块还原出原始像素", () => {
    const restored = resamplePagePixels(upscale(sparseGrid, 2), { width: 4, height: 4 });
    expect(restored.width).toBe(4);
    expect(restored.height).toBe(4);
    expect([...restored.data]).toEqual([...sparseGrid.data]);
  });

  it("非整数倍缩放按 Alpha 加权，不与透明像素混出暗边", () => {
    const source = pixels([
      [RED, TRANSPARENT, TRANSPARENT, TRANSPARENT],
      [TRANSPARENT, TRANSPARENT, TRANSPARENT, TRANSPARENT],
      [TRANSPARENT, TRANSPARENT, TRANSPARENT, TRANSPARENT],
      [TRANSPARENT, TRANSPARENT, TRANSPARENT, TRANSPARENT],
    ]);
    const restored = resamplePagePixels(source, { width: 3, height: 3 });
    expect([...restored.data.slice(0, 4)]).toEqual([255, 0, 0, 143]);
  });

  it("拒绝超出像素预算的目标尺寸", () => {
    expect(() => resamplePagePixels(sparseGrid, { width: 8_192, height: 8_192 }))
      .toThrow(/安全预算/);
  });
});

describe("collectPageSizeMismatches", () => {
  function page(overrides: Partial<AtlasPage>): AtlasPage {
    return { name: "page.png", width: 0, height: 0, custom: {}, ...overrides };
  }
  function document(pages: AtlasPage[]): AtlasDocument {
    return { pages, regions: [] };
  }

  it("区分只裁掉透明像素的页与整体缩放的页", () => {
    const mismatches = collectPageSizeMismatches(document([
      page({ name: "trimmed.png", declaredWidth: 365, declaredHeight: 542, width: 365, height: 542, imageWidth: 361, imageHeight: 538 }),
      page({ name: "stretched.png", declaredWidth: 812, declaredHeight: 428, width: 1024, height: 512, imageWidth: 1024, imageHeight: 512 }),
      page({ name: "shrunk.png", declaredWidth: 1048, declaredHeight: 176, width: 1048, height: 176, imageWidth: 1024, imageHeight: 128 }),
      page({ name: "match.png", declaredWidth: 4, declaredHeight: 4, width: 4, height: 4, imageWidth: 4, imageHeight: 4 }),
      page({ name: "undecoded.png", declaredWidth: 4, declaredHeight: 4, width: 4, height: 4 }),
    ]));

    expect(mismatches.map((mismatch) => [mismatch.pageName, mismatch.trimOnly])).toEqual([
      ["trimmed.png", true],
      ["stretched.png", false],
      ["shrunk.png", false],
    ]);
  });

  it("说明每页的实际尺寸与声明尺寸", () => {
    expect(describePageSizeMismatch({
      pageName: "Lose.png",
      declared: { width: 812, height: 428 },
      decoded: { width: 1024, height: 512 },
      trimOnly: false,
    })).toBe("纹理页「Lose.png」实际 1024×512，Atlas 声明 812×428。");
  });
});

describe("describePageGridDecision", () => {
  it("按比例还原与无法解释两种结论分别说明", () => {
    const rescaled = describePageGridDecision("page.png", { width: 4, height: 4 }, { width: 8, height: 8 }, {
      kind: "rescaled-page",
      scale: { x: 2, y: 2 },
      misalignment: { atlasPageGrid: 0.5, rescaledPage: 0 },
    });
    expect(rescaled).toContain("PNG 已被整体缩放");
    expect(rescaled).toContain("按比例还原到声明尺寸");

    const kept = describePageGridDecision("page.png", { width: 4, height: 4 }, { width: 5, height: 5 }, {
      kind: "atlas-page-grid",
      scale: { x: 1, y: 1 },
      misalignment: { atlasPageGrid: 0.4, rescaledPage: 0.3 },
    });
    expect(kept).toContain("无法用缩放解释");
    expect(kept).toContain("导出结果可能错位");
  });
  it("内容对不上任何映射时不把 PNG 拉伸成看似合理的输出", () => {
    // 声明 4x4、PNG 是 8x8：矩形按比例换算能盖住放大后的色块，但图里还有
    // 不属于任何 Region 的内容，说明这份 PNG 未必属于这一页——不猜，交给报告。
    const rows = Array.from({ length: 8 }, (_, y) =>
      Array.from({ length: 8 }, (_, x) => (x < 4 && y < 4 ? RED : TRANSPARENT)),
    );
    const outside = rows.map((row) => [...row]);
    outside[7]![7] = GREEN;
    const decision = decidePageGrid({
      decoded: pixels(outside),
      declared: { width: 4, height: 4 },
      regions: [{ x: 0, y: 0, width: 2, height: 2 }],
    });

    expect(decision.kind).toBe("atlas-page-grid");
    expect(decision.misalignment.rescaledPage).toBeGreaterThan(RESCALE_MAX_MISALIGNMENT);
  });
});