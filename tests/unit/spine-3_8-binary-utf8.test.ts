import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { spine } from "../../vendor/spine-runtime-3.8/spine-webgl.js";

const fixtureDirectory = resolve(import.meta.dirname, "../fixtures/spine-3.8.75-minimal");

describe("Spine 3.8 SKEL UTF-8 字符串", () => {
  it("按 UTF-8 解码 2/3 字节名称，而不是把每个高位字节映射为 U+FF00+byte", () => {
    const source = readFileSync(resolve(fixtureDirectory, "utf8.skel"));

    const data = new spine.SkeletonBinary({} as never).readSkeletonData(new Uint8Array(source));

    expect(data.version).toBe("3.8.99");
    expect(data.bones.map(({ name }) => name)).toEqual(["Кружка_茶"]);
  });
});
