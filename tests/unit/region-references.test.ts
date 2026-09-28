import { describe, expect, it } from "vitest";
import { findRegionReferenceProblems } from "@/lib/atlas/region-references";
import type { AtlasDocument } from "@/lib/atlas/types";

function atlasWithRegions(...names: string[]): AtlasDocument {
  return {
    pages: [{ name: "page.png", width: 1, height: 1, custom: {} }],
    regions: names.map((name) => ({
      name,
      pageName: "page.png",
      index: -1,
      x: 0,
      y: 0,
      packedWidth: 1,
      packedHeight: 1,
      originalWidth: 1,
      originalHeight: 1,
      offsetLeft: 0,
      offsetBottom: 0,
      rotation: 0,
      custom: {},
    })),
  };
}

function skeletonWithAttachments(attachments: Record<string, Record<string, unknown>>): unknown {
  return { skeleton: { spine: "3.8.99" }, skins: [{ name: "default", attachments }] };
}

describe("findRegionReferenceProblems", () => {
  it("按 Atlas 解析结果裁剪后的 Region 名匹配附件 path", () => {
    const problems = findRegionReferenceProblems(
      atlasWithRegions("yanjing", "tou"),
      skeletonWithAttachments({ yanjing: { yanjing: { path: "yanjing ", x: 1 } } }),
    );

    expect(problems).toEqual([{
      kind: "outer-whitespace",
      slotName: "yanjing",
      attachmentName: "yanjing",
      referencedName: "yanjing ",
      atlasRegionName: "yanjing",
    }]);
  });

  it.each([
    ["末尾空格", "yanjing "],
    ["首部空格", " yanjing"],
    ["首尾空格", " yanjing "],
    ["制表符", "yanjing\t"],
  ])("识别 %s 造成的只差空白的引用", (_label, path) => {
    const problems = findRegionReferenceProblems(
      atlasWithRegions("yanjing"),
      skeletonWithAttachments({ yanjing: { yanjing: { path } } }),
    );

    expect(problems).toMatchObject([{ kind: "outer-whitespace", atlasRegionName: "yanjing" }]);
  });

  it("没有 path 时回退到附件名", () => {
    const problems = findRegionReferenceProblems(
      atlasWithRegions("tou"),
      skeletonWithAttachments({ tou: { "tou ": { width: 1, height: 1 } } }),
    );

    expect(problems).toMatchObject([{
      kind: "outer-whitespace",
      attachmentName: "tou ",
      referencedName: "tou ",
      atlasRegionName: "tou",
    }]);
  });

  it("Region 完全不存在时报告 missing 而不是空白差异", () => {
    const problems = findRegionReferenceProblems(
      atlasWithRegions("tou"),
      skeletonWithAttachments({ guo: { guo: { path: "missing" } } }),
    );

    expect(problems).toEqual([{
      kind: "missing",
      slotName: "guo",
      attachmentName: "guo",
      referencedName: "missing",
      atlasRegionName: undefined,
    }]);
  });

  it("精确匹配时不报告问题", () => {
    const problems = findRegionReferenceProblems(
      atlasWithRegions("yanjing", "tou", "tou2"),
      skeletonWithAttachments({
        yanjing: { yanjing: { path: "yanjing" } },
        tou: { tou2: { type: "region" } },
        shenti: { shenti: { type: "mesh", path: "tou" } },
      }),
    );

    expect(problems).toEqual([]);
  });

  it("跳过不需要 Atlas Region 的附件类型", () => {
    const problems = findRegionReferenceProblems(
      atlasWithRegions("tou"),
      skeletonWithAttachments({
        linked: { part: { type: "linkedmesh", path: "tou " } },
        bounds: { box: { type: "boundingbox", path: "tou " } },
        path: { road: { type: "path", path: "tou " } },
        clip: { mask: { type: "clipping", path: "tou " } },
        point: { p: { type: "point", path: "tou " } },
      }),
    );

    expect(problems).toEqual([]);
  });

  it("容忍缺少 skins 或 attachments 的骨架", () => {
    expect(findRegionReferenceProblems(atlasWithRegions("tou"), {})).toEqual([]);
    expect(findRegionReferenceProblems(atlasWithRegions("tou"), null)).toEqual([]);
    expect(findRegionReferenceProblems(atlasWithRegions("tou"), { skins: [{}] })).toEqual([]);
  });
});

describe("同名不同 Regions 的尺寸线索", () => {
  function atlasWithSizedRegions(
    entries: Array<[string, number, number]>,
    pageScale?: number,
  ): AtlasDocument {
    return {
      pages: [{ name: "page.png", width: 1, height: 1, scale: pageScale, custom: {} }],
      regions: entries.map(([name, width, height]) => ({
        name,
        pageName: "page.png",
        index: -1,
        x: 0,
        y: 0,
        packedWidth: width,
        packedHeight: height,
        originalWidth: width,
        originalHeight: height,
        offsetLeft: 0,
        offsetBottom: 0,
        rotation: 0,
        custom: {},
      })),
    };
  }

  it("缺失引用按附件像素尺寸给出唯一的同名候选", () => {
    const problems = findRegionReferenceProblems(
      atlasWithSizedRegions([["1.1", 133, 97], ["2.2", 85, 111], ["3.2", 111, 97]]),
      skeletonWithAttachments({ UFO: { UFO: { width: 133, height: 97 } } }),
    );

    expect(problems).toEqual([expect.objectContaining({
      kind: "missing",
      referencedName: "UFO",
      suggestion: { regionNames: ["1.1"], width: 133, height: 97 },
    })]);
  });

  it("尺寸相同的候选多于一个时全部列出", () => {
    const problems = findRegionReferenceProblems(
      atlasWithSizedRegions([["a", 50, 50], ["b", 50, 50]]),
      skeletonWithAttachments({ coin: { coin: { width: 50, height: 50 } } }),
    );

    expect(problems[0]?.suggestion).toEqual({ regionNames: ["a", "b"], width: 50, height: 50 });
  });

  it("按页 scale 还原逻辑尺寸后再匹配", () => {
    const problems = findRegionReferenceProblems(
      atlasWithSizedRegions([["1", 768, 768], ["2", 100, 100]], 0.75),
      skeletonWithAttachments({ body: { body: { width: 1024, height: 1024 } } }),
    );

    expect(problems[0]?.suggestion).toEqual({ regionNames: ["1"], width: 1024, height: 1024 });
  });

  it("已被其他附件引用的 Region 不再作为改名候选", () => {
    const problems = findRegionReferenceProblems(
      atlasWithSizedRegions([["1", 40, 30], ["2", 40, 30]]),
      skeletonWithAttachments({
        good: { good: { path: "1", width: 40, height: 30 } },
        broken: { broken: { width: 40, height: 30 } },
      }),
    );

    expect(problems[0]?.suggestion).toEqual({ regionNames: ["2"], width: 40, height: 30 });
  });

  it("骨架没有记录尺寸时不猜测", () => {
    const problems = findRegionReferenceProblems(
      atlasWithSizedRegions([["1", 40, 30]]),
      skeletonWithAttachments({ broken: { broken: { path: "missing" } } }),
    );

    expect(problems[0]?.suggestion).toBeUndefined();
  });
});

describe("附件自身的 name 字段", () => {
  it("JSON 用 name 指向 Region 时不再误报缺失（Boosters 素材的形态）", () => {
    const problems = findRegionReferenceProblems(
      atlasWithRegions("1", "2", "3", "fire"),
      skeletonWithAttachments({
        UFO: { UFO: { name: "1", width: 427, height: 306 } },
        "2": { "2": { name: "3", width: 344, height: 298 } },
        "3": { "3": { name: "2", width: 304, height: 322 } },
        fire: { "3": { name: "fire", width: 261, height: 257 } },
      }),
    );

    expect(problems).toEqual([]);
  });

  it("path 优先于 name，两者都缺时才回退到附件键名", () => {
    const problems = findRegionReferenceProblems(
      atlasWithRegions("a", "b"),
      skeletonWithAttachments({
        first: { first: { path: "a", name: "b" } },
        second: { second: { name: "a" } },
      }),
    );

    expect(problems).toEqual([]);
  });

  it("name 指向的 Region 不存在时照常报告，并用它做尺寸建议", () => {
    const sized: AtlasDocument = {
      pages: [{ name: "page.png", width: 1, height: 1, custom: {} }],
      regions: [{
        name: "1.1",
        pageName: "page.png",
        index: -1,
        x: 0,
        y: 0,
        packedWidth: 97,
        packedHeight: 133,
        originalWidth: 133,
        originalHeight: 97,
        offsetLeft: 0,
        offsetBottom: 0,
        rotation: 90,
        custom: {},
      }],
    };
    const problems = findRegionReferenceProblems(
      sized,
      skeletonWithAttachments({
        UFO: { UFO: { name: "1.0", width: 133, height: 97 } },
      }),
    );

    expect(problems).toEqual([expect.objectContaining({
      kind: "missing",
      attachmentName: "UFO",
      referencedName: "1.0",
      suggestion: { regionNames: ["1.1"], width: 133, height: 97 },
    })]);
  });

  it("name 只差首尾空格时按空白差异报告", () => {
    const problems = findRegionReferenceProblems(
      atlasWithRegions("1.1"),
      skeletonWithAttachments({ UFO: { UFO: { name: "1.1 " } } }),
    );

    expect(problems).toMatchObject([{
      kind: "outer-whitespace",
      referencedName: "1.1 ",
      atlasRegionName: "1.1",
    }]);
  });
});
